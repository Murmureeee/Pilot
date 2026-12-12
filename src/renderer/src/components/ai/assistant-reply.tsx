// @env browser
import { ArrowUpRightIcon, GlobeIcon, TerminalIcon } from "lucide-react";
import { memo, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@renderer/components/ui/trace";
import {
  PERMISSION_DECISIONS,
  PLAN_REVIEW_RESULTS,
  VERIFICATION_LABELS,
  VERIFICATION_STATUS_LABELS,
} from "@renderer/lib/constants";
import { formatDuration } from "@renderer/lib/duration";
import { t, useLocale } from "@renderer/lib/i18n";
import { replyInProgress, replySegments, stepCounts } from "@renderer/lib/reply-segments";
import { shellCommandFailure } from "@renderer/lib/tool-trace";
import type { ReplyEntry, ReplyRequestStatus, VerificationIndicator } from "@renderer/lib/types";
import { useAgentStore } from "@renderer/stores/agent";
import { showSavedBackgroundCommand, showVerificationRun } from "@renderer/stores/review";
import { ASK_QUESTION_TOOL_NAME, TURN_HOOK_TRACE_TOOL } from "@shared/constants";
import type {
  ConversationDisplayMode,
  PermissionRequest,
  QuestionRequest,
  SessionMeta,
  TerminalRecord,
  TranscriptLocation,
  UiMessage,
  WebSource,
} from "@shared/contract";
import { transcriptPartKey } from "@shared/transcript-search";

import { FileChangesCard } from "./file-changes-card";
import { MemorySuggestion } from "./memory-dialog";
import { MessageActions } from "./message-actions";
import { PlanCard } from "./plan-card";
import { Response } from "./response";
import { VerificationMark } from "./review-indicators";
import { StepGroup } from "./step-group";
import { ThinkingBlock } from "./thinking-block";
import { ToolTrace } from "./tool-trace";
import { WebSourceLinks } from "./web-source-links";
import { WorkingLine } from "./working-line";

export const AssistantReply = memo(function AssistantReply({
  messages: layout,
  sessionId,
  composerId,
  projectDirectory,
  workingDirectory,
  live,
  busy,
  hasActiveRun,
  hasLaterMessages,
  display,
  findLocation,
  verificationByTask,
  backgroundByRun,
  onRetrySubtask,
  pendingToolRequest,
  planReviewKey,
  planReviewResults,
}: {
  messages: UiMessage[];
  sessionId: string | null;
  composerId: string | null;
  projectDirectory: string | null;
  workingDirectory: string | null;
  live: boolean;
  busy: boolean;
  hasActiveRun: boolean;
  hasLaterMessages: boolean;
  display: ConversationDisplayMode;
  findLocation?: TranscriptLocation;
  verificationByTask: ReadonlyMap<string, VerificationIndicator>;
  backgroundByRun: ReadonlyMap<string, readonly TerminalRecord[]>;
  onRetrySubtask?(question: string): void;
  pendingToolRequest?: PermissionRequest | QuestionRequest;
  planReviewKey?: string;
  planReviewResults?: SessionMeta["planReviewResults"];
}): JSX.Element {
  const locale = useLocale();
  const tail = useAgentStore((state) =>
    live && state.sessionId === sessionId && state.streamingLayout ? state.messages.at(-1) : null,
  );
  const messages = tail && tail.id === layout.at(-1)?.id ? layout.with(-1, tail) : layout;
  const detailed = display === "detailed";
  const target = findLocation && transcriptPartKey(findLocation.messageId, findLocation.partIndex);
  const replyId = messages[0].id;
  const requestStatus = (
    message: UiMessage,
    part: UiMessage["parts"][number],
  ): ReplyRequestStatus | undefined => {
    if (part.type !== "tool") return undefined;
    if (part.callId === pendingToolRequest?.callId)
      return pendingToolRequest.type === "question_request"
        ? { waiting: true, label: "等待回答", detail: pendingToolRequest.question }
        : { waiting: true, label: "等待审批" };
    if (part.approval) return { label: PERMISSION_DECISIONS[part.approval.decision] };
    if (part.toolName === ASK_QUESTION_TOOL_NAME) {
      if (part.output === "用户已跳过问题。") return { label: "提问已跳过" };
      if (part.output === "提问已中断。") return { label: "提问已中断" };
      if (part.state === "success") return { label: "已回答", detail: part.output };
    }
    if (part.toolName === "propose_plan" && part.state === "success" && message.timing) {
      const runId = message.timing.runId;
      const key = runId + "/" + part.callId;
      if (planReviewKey === key || planReviewKey === runId)
        return { waiting: true, label: "等待确认计划" };
      const result = planReviewResults?.[key] ?? planReviewResults?.[runId];
      if (result) return { label: PLAN_REVIEW_RESULTS[result] };
    }
    return undefined;
  };
  const entries: ReplyEntry[] = messages.flatMap((message) =>
    message.parts.map((part, index) => ({
      key: message.id + "/" + (part.type === "tool" ? part.callId : index),
      location: transcriptPartKey(message.id, index),
      part,
      streaming: message.streaming === true && index === message.parts.length - 1,
      request: requestStatus(message, part),
    })),
  );
  const tools = entries.flatMap(({ part }) => (part.type === "tool" ? [part] : []));
  const changes = tools.flatMap(({ fileChange }) => (fileChange ? [fileChange] : []));
  const verifications = new Map<string, VerificationIndicator>();
  for (const { taskId } of messages) {
    const run = taskId && verificationByTask.get(taskId);
    if (run) verifications.set(run.runId, run);
  }
  const runIds = new Set(messages.flatMap(({ timing }) => (timing ? [timing.runId] : [])));
  const backgroundResults = [...runIds].flatMap((runId) => backgroundByRun.get(runId) ?? []);
  const turnHooks = entries.filter(
    ({ part }) => part.type === "tool" && part.toolName === TURN_HOOK_TRACE_TOOL,
  );
  const failedTurnHooks = turnHooks.filter(
    ({ part }) => part.type === "tool" && part.state === "error",
  ).length;
  const segments = replySegments(entries);
  const lastActivityIndex = segments.findLastIndex(({ kind }) => kind !== "plan");
  // 最后一组步骤之后的正文是这个回合的回答，复制和来源汇总都以它为准。
  const answer = segments
    .slice(
      segments.findLastIndex(
        ({ kind }) => kind === "steps" || kind === "request" || kind === "thinking",
      ) + 1,
    )
    .flatMap((segment) =>
      segment.kind === "text" && segment.entry.part.type === "text"
        ? [segment.entry.part.text]
        : [],
    );
  const finished = !live && tools.length > 0;
  const sources = new Map<string, WebSource>();
  if (finished && answer.length > 0) {
    for (const tool of tools)
      for (const source of tool.sources ?? [])
        if (!sources.has(source.url) || source.section) sources.set(source.url, source);
  }
  const end = messages.at(-1)?.timing;
  // A resumed run can finish the same reply after the user has been away.
  const start = end && messages.find(({ timing }) => timing?.runId === end.runId)?.timing;
  let summary = "";
  if (finished) {
    summary =
      start && end?.endedAt !== undefined
        ? t(tools.length === 1 ? "已处理 {0} · 1 步" : "已处理 {0} · {1} 步", locale, [
            formatDuration(Math.max(0, end.endedAt - start.startedAt), locale),
            tools.length,
          ])
        : t("已处理 {0} 步", locale, [tools.length]);
  }
  const step = ({ key, location, part, request }: ReplyEntry): JSX.Element | null =>
    part.type === "tool" ? (
      <div key={key} data-transcript-part={location}>
        <ToolTrace
          part={part}
          request={request}
          replyId={replyId}
          onRetrySubtask={onRetrySubtask}
          searchField={location === target ? findLocation?.field : undefined}
        />
      </div>
    ) : null;

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === "request") {
          return <Trace key={segment.entry.key}>{step(segment.entry)}</Trace>;
        }
        if (segment.kind === "plan") {
          const { key, location, part } = segment.entry;
          return part.type === "plan" ? (
            <PlanCard
              key={key}
              location={location}
              steps={part.steps}
              reveal={location === target}
            />
          ) : null;
        }
        if (segment.kind === "text") {
          const { key, location, part, streaming } = segment.entry;
          if (part.type !== "text") return null;
          return (
            <div key={key} data-transcript-part={location} className="min-w-0 text-sm leading-6">
              <Response content={part.text} workingDirectory={workingDirectory} />
              {streaming && (
                <span
                  aria-hidden="true"
                  className="ml-0.5 inline-block h-4 w-1.5 rounded-xs bg-success align-text-bottom motion-safe:animate-pulse"
                />
              )}
            </div>
          );
        }
        if (segment.kind === "thinking") {
          const { key, location, part } = segment.entry;
          const showContent = display !== "standard";
          const reveal = location === target;
          if (
            part.type !== "thinking" ||
            (!part.streaming && (!part.text.trim() || (!showContent && !reveal)))
          )
            return null;
          return (
            <Trace key={key} data-transcript-part={location}>
              <ThinkingBlock part={part} showContent={showContent} reveal={reveal} />
            </Trace>
          );
        }
        const parts = segment.entries.map(({ part }) => part);
        const calls = parts.flatMap((part) => (part.type === "tool" ? [part] : []));
        let failed = 0;
        let interrupted = 0;
        for (const part of calls) {
          const status = part.subtask?.status;
          const shellFailure = shellCommandFailure(part);
          if (
            status === "stopped" ||
            status === "interrupted" ||
            (shellFailure && "stopped" in shellFailure)
          )
            interrupted++;
          else if (part.state === "error") failed++;
        }
        const needsSubtaskReview = calls.some(
          ({ subtask }) =>
            subtask?.status === "error" ||
            subtask?.status === "timed_out" ||
            subtask?.status === "interrupted",
        );
        const steps = segment.entries.map(step);
        return (
          <Trace key={segment.entries[0].key} data-reply-activity>
            {/* 单个步骤一行就能说清，两个以上才值得收成一组。 */}
            {calls.length > 1 ? (
              <StepGroup
                counts={stepCounts(parts)}
                failed={failed}
                interrupted={interrupted}
                detailed={detailed}
                autoOpen={(live && index === lastActivityIndex) || needsSubtaskReview}
                reveal={segment.entries.some(({ location }) => location === target)}
              >
                {steps}
              </StepGroup>
            ) : (
              steps
            )}
          </Trace>
        );
      })}
      {turnHooks.length > 0 && (
        <Trace data-reply-turn-hooks>
          <StepGroup
            counts={stepCounts(turnHooks.map(({ part }) => part))}
            failed={failedTurnHooks}
            detailed={detailed}
            autoOpen={live || failedTurnHooks > 0}
            reveal={turnHooks.some(({ location }) => location === target)}
          >
            {turnHooks.map(step)}
          </StepGroup>
        </Trace>
      )}
      {sources.size > 0 && (
        <Trace data-reply-sources>
          <TraceCollapsible>
            <TraceCollapsibleTrigger>
              <TraceLine>
                <TraceIcon>
                  <GlobeIcon />
                </TraceIcon>
                <TraceTitle>{t("网页来源（{0}）", locale, [sources.size])}</TraceTitle>
              </TraceLine>
            </TraceCollapsibleTrigger>
            <TraceCollapsibleContent>
              <WebSourceLinks sources={[...sources.values()]} />
            </TraceCollapsibleContent>
          </TraceCollapsible>
        </Trace>
      )}
      {composerId && (verifications.size > 0 || backgroundResults.length > 0) && (
        <div className="flex min-w-0 flex-wrap gap-1">
          {[...verifications.values()].map(({ runId, kind, status }) => (
            <Button
              key={runId}
              size="xs"
              variant="outline"
              className="h-auto min-h-6 max-w-full py-1 whitespace-normal"
              data-reply-verification-run={runId}
              onClick={(event) => showVerificationRun(composerId, runId, event.currentTarget)}
            >
              <span aria-hidden="true">
                <VerificationMark status={status} />
              </span>
              {t("回合后{0}（{1}）", locale, [
                t(VERIFICATION_LABELS[kind], locale),
                t(VERIFICATION_STATUS_LABELS[status], locale),
              ])}
              <ArrowUpRightIcon aria-hidden="true" data-icon="inline-end" />
            </Button>
          ))}
          {backgroundResults.map((record) => (
            <Button
              key={record.id}
              size="xs"
              variant="outline"
              className="max-w-full min-w-0 justify-start overflow-hidden"
              data-reply-background-command={record.id}
              title={
                record.command
                  ? record.command + "\n" + record.workingDirectory
                  : record.workingDirectory
              }
              onClick={(event) => showSavedBackgroundCommand(record, event.currentTarget)}
            >
              <TerminalIcon aria-hidden="true" data-icon="inline-start" />
              <span className="truncate">
                {t(record.status === "success" ? "后台命令已完成" : "后台命令失败", locale)}
              </span>
              {record.exitCode !== undefined && (
                <span className="shrink-0">{t("退出码 {0}", locale, [record.exitCode])}</span>
              )}
              <ArrowUpRightIcon aria-hidden="true" data-icon="inline-end" />
            </Button>
          ))}
        </div>
      )}
      {!live && changes.length > 0 && (
        <FileChangesCard changes={changes} sessionId={sessionId} replyId={replyId} busy={busy} />
      )}
      {composerId &&
        tools.map(
          ({ callId, memory }) =>
            memory && (
              <MemorySuggestion
                key={callId}
                composerId={composerId}
                projectDirectory={projectDirectory}
                proposal={memory}
              />
            ),
        )}
      {summary && (
        <p data-reply-summary className="text-xs text-muted-foreground">
          {summary}
        </p>
      )}
      {!live && composerId && (
        <MessageActions
          composerId={composerId}
          messageId={messages.at(-1)!.id}
          kind="assistant"
          busy={hasActiveRun}
          hasLaterMessages={hasLaterMessages}
          text={answer.join("\n\n")}
        />
      )}
      {live && !replyInProgress(entries) && <WorkingLine startedAt={start?.startedAt} />}
    </>
  );
});
