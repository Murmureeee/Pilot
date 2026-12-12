// @env node
import type { AgentMessage } from "@earendil-works/pi-agent-core";

import type { UiMessage, UiPart } from "@shared/contract";

import {
  HOOK_TRACE_TOOL,
  RUN_SUBTASK_TOOL_NAME,
  TURN_HOOK_TRACE_TOOL,
} from "../../shared/constants";
import { insertCompactionMarker } from "../../shared/message-events";
import { applyPlanUpdate } from "../../shared/plan";
import { isWebTool, webSources } from "../../shared/web";
import { toolRuleSchema } from "../settings/schema";
import { readFileChange } from "../workspace/file-changes";
import { gitDiffReferenceSchema } from "../workspace/reference";
import { savedHookTraces } from "./hooks";
import { messageImages } from "./image-attachments";
import { legacyMentionParts } from "./mentions";
import { confirmedPlanOf } from "./plan-acceptance";
import { readSubtaskTrace } from "./subtask-record";
import { labelOf } from "./tools";
import { PLAN_TOOL_NAME, PROPOSE_MEMORY_TOOL_NAME } from "./tools/constants";
import { readMemoryProposal } from "./tools/memory";
import { readPlanSteps } from "./tools/plan";
import type {
  ApprovedToolResult,
  ReferencedUserMessage,
  SavedCompaction,
  SavedMessageTask,
  TimedAssistantMessage,
} from "./types";

export function messageText(message: AgentMessage): string {
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) =>
        block && typeof block === "object" && "text" in block
          ? String((block as { text: unknown }).text)
          : "",
      )
      .join("");
  }
  return "";
}

export function messageParts(message: AgentMessage, getToolLabel = labelOf): UiPart[] {
  if (message.role === "user") {
    const user = message as ReferencedUserMessage;
    const parts = user.pilotReference?.parts;
    const images = messageImages(user);
    if (
      Array.isArray(parts) &&
      parts.length &&
      parts.every((part) =>
        part?.type === "text"
          ? typeof part.text === "string"
          : part?.type === "mention" &&
            (part.kind === "directory" || part.kind === "file" || part.kind === "skill") &&
            typeof part.label === "string" &&
            typeof part.id === "string" &&
            (part.workingDirectory === undefined || typeof part.workingDirectory === "string") &&
            (part.line === undefined ||
              (part.kind === "file" &&
                Boolean(part.workingDirectory) &&
                part.diff === undefined &&
                Number.isSafeInteger(part.line) &&
                part.line > 0)) &&
            (part.diff === undefined ||
              (part.kind === "file" && gitDiffReferenceSchema.safeParse(part.diff).success)),
      )
    ) {
      return images.length ? [...parts, ...images] : parts;
    }
    const text = messageText(message);
    return [...(legacyMentionParts(text) ?? [{ type: "text" as const, text }]), ...images];
  }
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  const timings =
    message.role === "assistant"
      ? (message as TimedAssistantMessage).pilotThinkingDurations
      : undefined;
  const parts: UiPart[] = [];
  for (const [blockIndex, block] of content.entries()) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "text" && typeof block.text === "string") {
      parts.push({ type: "text", text: block.text });
    } else if (block.type === "thinking" && typeof block.thinking === "string") {
      const durationMs = timings?.[blockIndex];
      parts.push({
        type: "thinking",
        text: block.thinking,
        blockIndex,
        ...(typeof durationMs === "number" && durationMs >= 0 ? { durationMs } : {}),
      });
    } else if (
      message.role === "assistant" &&
      block.type === "toolCall" &&
      typeof block.id === "string" &&
      typeof block.name === "string" &&
      block.name !== PLAN_TOOL_NAME
    ) {
      parts.push({
        type: "tool",
        callId: block.id,
        toolName: block.name,
        label: getToolLabel(block.name),
        inputSummary: JSON.stringify(block.arguments) ?? "{}",
        state: "pending",
      });
    }
  }
  if (message.role === "assistant")
    parts.push(...savedHookTraces((message as TimedAssistantMessage).pilotHooks));
  return parts;
}

export function toUiMessages(
  messages: AgentMessage[],
  prefix: string,
  getToolLabel = labelOf,
  compactions: readonly SavedCompaction[] = [],
  tasks: readonly SavedMessageTask[] = [],
  sessionId?: string,
): UiMessage[] {
  const taskEnds = new Map<number, string>();
  for (const { task, startIndex, endIndex } of tasks) {
    for (let index = Math.min(endIndex, messages.length) - 1; index >= startIndex; index--) {
      if (messages[index]?.role === "assistant") {
        taskEnds.set(index, task.taskId);
        break;
      }
    }
  }
  let uiMessages: UiMessage[] = [];
  const calls = new Map<string, Extract<UiPart, { type: "tool" }>>();
  for (const [index, message] of messages.entries()) {
    if (message.role === "user" || message.role === "assistant") {
      const parts = messageParts(message, getToolLabel);
      const timing =
        message.role === "assistant" ? (message as TimedAssistantMessage).pilotTiming : undefined;
      const validTiming =
        timing &&
        typeof timing.runId === "string" &&
        Number.isFinite(timing.startedAt) &&
        Number.isFinite(timing.endedAt) &&
        timing.endedAt >= timing.startedAt;
      const taskId = taskEnds.get(index);
      const projectTrustTaskId =
        message.role === "user" ? (message as ReferencedUserMessage).pilotTaskId : undefined;
      const confirmedPlan = confirmedPlanOf(message, sessionId);
      uiMessages.push({
        id: prefix + "-" + uiMessages.length,
        role: message.role,
        parts,
        ...(taskId && { taskId }),
        ...(typeof projectTrustTaskId === "string" && { projectTrustTaskId }),
        ...(confirmedPlan && { confirmedPlan }),
        ...(validTiming && {
          timing: { runId: timing.runId, startedAt: timing.startedAt, endedAt: timing.endedAt },
        }),
      });
      for (const part of parts) {
        if (
          part.type === "tool" &&
          part.toolName !== HOOK_TRACE_TOOL &&
          part.toolName !== TURN_HOOK_TRACE_TOOL
        )
          calls.set(part.callId, part);
      }
    } else if (message.role === "toolResult") {
      if (message.toolName === PLAN_TOOL_NAME) {
        const steps = message.isError ? undefined : readPlanSteps(message.details);
        if (steps) uiMessages = applyPlanUpdate(uiMessages, steps);
        continue;
      }
      const part = calls.get(message.toolCallId);
      if (!part) continue;
      calls.delete(message.toolCallId);
      const { details } = message;
      if (
        details &&
        typeof details === "object" &&
        "toolLabel" in details &&
        typeof details.toolLabel === "string"
      ) {
        part.label = details.toolLabel;
      }
      const output = messageText(message);
      part.output = output;
      part.state = message.isError ? "error" : "success";
      part.error = message.isError ? output || "工具执行失败" : undefined;
      if (!message.isError && isWebTool(message.toolName)) part.sources = webSources(details);
      if (!message.isError && message.toolName === PROPOSE_MEMORY_TOOL_NAME)
        part.memory = readMemoryProposal(details);
      if (message.toolName === RUN_SUBTASK_TOOL_NAME) part.subtask = readSubtaskTrace(details);
      if (typeof message.durationMs === "number") part.durationMs = message.durationMs;
      const { pilotApproval } = message as ApprovedToolResult;
      if (
        pilotApproval &&
        ["once", "deny", "session", "global", "interrupted"].includes(pilotApproval.decision)
      ) {
        const rule = toolRuleSchema.safeParse(pilotApproval.rule);
        part.approval = {
          decision: pilotApproval.decision,
          ...(rule.success && { rule: rule.data }),
        };
      }
      const change = readFileChange(message.toolName, details);
      if (change) part.fileChange = change.summary;
    }
  }
  for (const part of calls.values()) {
    part.state = "error";
    part.error = "工具未执行。";
  }
  return compactions.reduce(insertCompactionMarker, uiMessages);
}
