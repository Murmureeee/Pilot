// @env node
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ToolResultMessage } from "@earendil-works/pi-ai";

import type { SessionMeta } from "@shared/contract";

import type { SessionImportOrigin } from "../../shared/session-import";
import { headerVersion } from "./session-format";
import { sessionImportOriginSchema } from "./session-index";
import type {
  CheckpointAppend,
  MessageHistory,
  MessageRollbackJournal,
  RunCheckpoint,
  SavedCompaction,
  SavedGitChanges,
  SavedMessageTask,
  SessionRecord,
} from "./types";

export function parseTranscript(
  id: string,
  path: string,
  text: string,
): SessionRecord & Pick<SessionMeta, "importedFrom"> {
  const lines = text.split("\n");
  const start = headerVersion(text, path) ? 1 : 0;
  const messages: AgentMessage[] = [];
  let checkpoint: RunCheckpoint | undefined;
  let gitChanges: SavedGitChanges | undefined;
  let importedFrom: SessionImportOrigin | undefined;
  const compactions: SavedCompaction[] = [];
  const messageHistory: MessageHistory = { tasks: [] };
  const completedTools = new Map<string, ToolResultMessage>();
  for (const [index, line] of lines.entries()) {
    if (index < start || !line.trim()) continue;
    try {
      const value = JSON.parse(line) as
        | RunCheckpoint
        | CheckpointAppend
        | SavedGitChanges
        | SavedCompaction
        | SavedMessageTask
        | { type: "pilot_session_import"; origin: unknown }
        | MessageRollbackJournal
        | AgentMessage;
      if ("role" in value) messages.push(value);
      else if (value.type === "pilot_run_checkpoint") checkpoint = value;
      else if (value.type === "pilot_checkpoint_append") {
        // A partial write can leave valid JSON without its final newline.
        if (index === lines.length - 1 || !validCheckpointAppend(value))
          throw new Error("Invalid checkpoint append");
        for (const message of value.messages) {
          if (message.role === "toolResult") completedTools.delete(message.toolCallId);
          messages.push(message);
        }
        if (value.completedTool)
          completedTools.set(value.completedTool.toolCallId, value.completedTool);
        checkpoint = value.checkpoint;
      } else if (value.type === "pilot_git_changes") gitChanges = value;
      else if (value.type === "pilot_session_import") {
        importedFrom = sessionImportOriginSchema.safeParse(value.origin).data;
      } else if (value.type === "pilot_message_task" && validMessageTask(value))
        messageHistory.tasks.push(value);
      else if (value.type === "pilot_message_rollback" && Array.isArray(value.files))
        messageHistory.rollback = value;
      else if (value.type === "pilot_context_compaction" && validCompaction(value))
        compactions.push(value);
    } catch {
      console.error(`[session] 跳过损坏行: ${id}`);
    }
  }
  for (const tool of completedTools.values()) messages.push(tool);
  const saved = compactions.filter(({ cutoff }) => cutoff <= messages.length);
  messageHistory.tasks = messageHistory.tasks.filter(({ endIndex }) => endIndex <= messages.length);
  return {
    messages,
    checkpoint,
    gitChanges,
    compactions: saved,
    messageHistory,
    ...(importedFrom && { importedFrom }),
  };
}

function hasMessageRole(value: unknown): value is AgentMessage {
  return (
    value !== null &&
    typeof value === "object" &&
    "role" in value &&
    (value.role === "system" ||
      value.role === "user" ||
      value.role === "assistant" ||
      value.role === "toolResult")
  );
}

function validCheckpointAppend(value: CheckpointAppend): boolean {
  const { checkpoint, messages, completedTool } = value;
  return (
    checkpoint?.type === "pilot_run_checkpoint" &&
    typeof checkpoint.runId === "string" &&
    Number.isSafeInteger(checkpoint.startIndex) &&
    checkpoint.startIndex >= 0 &&
    (checkpoint.workingDirectory === null || typeof checkpoint.workingDirectory === "string") &&
    Array.isArray(checkpoint.pending) &&
    checkpoint.pending.every((message) => hasMessageRole(message) && message.role === "user") &&
    Array.isArray(checkpoint.actions) &&
    checkpoint.actions.every((action) => typeof action === "string") &&
    Array.isArray(messages) &&
    messages.every(hasMessageRole) &&
    (completedTool === undefined ||
      (completedTool?.role === "toolResult" && typeof completedTool.toolCallId === "string"))
  );
}

function validCompaction(value: SavedCompaction): boolean {
  return (
    typeof value.id === "string" &&
    typeof value.summary === "string" &&
    [value.position, value.cutoff, value.trimBefore, value.trimmedTools, value.timestamp].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    Number.isSafeInteger(value.toolOutputLimit) &&
    value.toolOutputLimit > 0
  );
}

function validMessageTask(value: SavedMessageTask): boolean {
  return (
    Number.isSafeInteger(value.startIndex) &&
    value.startIndex >= 0 &&
    Number.isSafeInteger(value.endIndex) &&
    value.endIndex > value.startIndex &&
    typeof value.task?.agentRunId === "string" &&
    typeof value.task.taskId === "string" &&
    (value.workspace?.kind === "folder" ||
      value.workspace?.kind === "unknown" ||
      (value.workspace?.kind === "git" &&
        typeof value.workspace.snapshot?.root === "string" &&
        typeof value.workspace.snapshot.head === "string" &&
        Array.isArray(value.workspace.files)))
  );
}
