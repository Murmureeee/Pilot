// @env browser
import {
  FilePenLineIcon,
  FileTextIcon,
  GlobeIcon,
  LayersIcon,
  LoaderCircleIcon,
  ListTreeIcon,
  MessageCircleQuestionIcon,
  PlugIcon,
  SearchIcon,
  TerminalIcon,
} from "lucide-react";
import { useMemo, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@renderer/components/ui/code-block";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@renderer/components/ui/trace";
import { PERMISSION_ATTENTION_TEXT, PERMISSION_DECISIONS } from "@renderer/lib/constants";
import { formatDuration } from "@renderer/lib/duration";
import { displayProviderName, localizeError, t, useLocale } from "@renderer/lib/i18n";
import { describeToolScope } from "@renderer/lib/tool-rules";
import { parseToolFailure, shellCommandFailure, stackDisplayPath } from "@renderer/lib/tool-trace";
import type { ReplyRequestStatus, ToolFailure } from "@renderer/lib/types";
import { selectCurrentRun, selectWorkingDirectory, useAgentStore } from "@renderer/stores/agent";
import { showFileChanges } from "@renderer/stores/review";
import {
  ASK_QUESTION_TOOL_NAME,
  HOOK_TRACE_TOOL,
  RUN_SUBTASK_TOOL_NAME,
  TURN_HOOK_TRACE_TOOL,
} from "@shared/constants";
import type { FileChangeSummary, SubtaskTrace, TranscriptLocation, UiPart } from "@shared/contract";
import { toolInput } from "@shared/tool-input";
import { WEB_FETCH_TOOL, WEB_SEARCH_TOOL, isWebTool } from "@shared/web";

import { DiffStats } from "./diff-stats";
import { WebSourceLinks } from "./web-source-links";
import { InlineWorkspaceReference } from "./workspace-reference";

const TOOL_ICONS = {
  bash: TerminalIcon,
  [HOOK_TRACE_TOOL]: TerminalIcon,
  [TURN_HOOK_TRACE_TOOL]: TerminalIcon,
  read_file: FileTextIcon,
  write_file: FilePenLineIcon,
  edit_file: FilePenLineIcon,
  glob: SearchIcon,
  grep: SearchIcon,
  [ASK_QUESTION_TOOL_NAME]: MessageCircleQuestionIcon,
  [WEB_FETCH_TOOL]: GlobeIcon,
  [WEB_SEARCH_TOOL]: SearchIcon,
  [RUN_SUBTASK_TOOL_NAME]: ListTreeIcon,
} satisfies Record<string, typeof TerminalIcon>;

function ToolOutput({ text }: { text: string }): JSX.Element {
  return (
    <CodeBlock size="sm" className="ring-0">
      <CodeBlockContent wrap className="max-h-60 overscroll-contain">
        {text}
      </CodeBlockContent>
    </CodeBlock>
  );
}

function ToolDetails({
  title,
  text,
  reveal = false,
  field,
}: {
  title: string;
  text: string;
  reveal?: boolean;
  field?: TranscriptLocation["field"];
}): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <TraceCollapsible open={reveal || open} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>
        <TraceLine>
          <TraceTitle>{title}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent data-transcript-field={field}>
        <ToolOutput text={text} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function FailureDetails({
  failure,
  output,
  revealOutput = false,
  translateFirstLine = false,
}: {
  failure: ToolFailure;
  output: string;
  revealOutput?: boolean;
  translateFirstLine?: boolean;
}): JSX.Element {
  const locale = useLocale();
  const workspace = useAgentStore(selectWorkingDirectory) ?? undefined;
  const project = failure.frames.filter((frame) => !frame.framework);
  const framework = failure.frames.filter((frame) => frame.framework);
  const [frameworkOpen, setFrameworkOpen] = useState(false);
  const message = failure.frames.length ? failure.summary : failure.message;
  const [first, ...rest] = message.split("\n");
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="max-h-56 overflow-auto overscroll-contain font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-destructive">
        {translateFirstLine ? [t(first, locale), ...rest].join("\n") : t(message, locale)}
      </p>
      {project.length > 0 && (
        <ol className="grid max-h-48 min-w-0 gap-1 overflow-auto overscroll-contain px-px text-[13px]">
          {project.map(({ text, name, reference }, index) => {
            const location = reference
              ? stackDisplayPath(reference.path, workspace) + ":" + reference.line
              : "";
            return (
              <li key={index} className="min-w-0 wrap-anywhere">
                {reference ? (
                  <InlineWorkspaceReference {...reference} workingDirectory={workspace}>
                    {name ? t("{0} 位于 {1}", locale, [name, location]) : location}
                  </InlineWorkspaceReference>
                ) : (
                  text
                )}
              </li>
            );
          })}
        </ol>
      )}
      {framework.length > 0 && (
        <TraceCollapsible open={revealOutput || frameworkOpen} onOpenChange={setFrameworkOpen}>
          <TraceCollapsibleTrigger>
            <TraceLine>
              <TraceIcon>
                <LayersIcon />
              </TraceIcon>
              <TraceTitle>{t("{0} 个框架堆栈帧", locale, [framework.length])}</TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent>
            <ToolOutput text={framework.map((frame) => frame.text).join("\n")} />
          </TraceCollapsibleContent>
        </TraceCollapsible>
      )}
      {failure.frames.length > 0 && failure.message !== failure.summary && (
        <ToolDetails
          title={t("完整输出", locale)}
          text={output}
          reveal={revealOutput}
          field="output"
        />
      )}
    </div>
  );
}

export function SubtaskModel({
  model,
}: {
  model: NonNullable<SubtaskTrace["usageModel"]>;
}): JSX.Element {
  const locale = useLocale();
  const provider = useAgentStore((state) =>
    state.settings?.providers.find(({ id }) => id === model.provider),
  );
  const providerName = provider ? displayProviderName(provider, locale) : model.provider;
  return (
    <p data-subtask-model className="text-xs wrap-anywhere text-muted-foreground">
      {t("使用 {0}（{1}）", locale, [model.model, providerName || model.provider])}
    </p>
  );
}

export function SubtaskEvidence({ trace }: { trace: SubtaskTrace }): JSX.Element | null {
  const locale = useLocale();
  if (!trace.workingDirectory || !trace.evidence?.length) return null;
  return (
    <div data-subtask-evidence className="grid min-w-0 gap-1">
      <p className="text-xs text-muted-foreground">{t("文件证据", locale)}</p>
      <ul className="grid min-w-0 gap-1 text-[13px]">
        {trace.evidence.map(({ path, startLine, endLine }) => (
          <li key={path + ":" + startLine + "-" + endLine} className="min-w-0 wrap-anywhere">
            <InlineWorkspaceReference
              path={path}
              kind="file"
              line={startLine}
              workingDirectory={trace.workingDirectory}
            >
              {path}:{startLine}
              {endLine > startLine && "–" + endLine}
            </InlineWorkspaceReference>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SubtaskSteps({ steps }: { steps: SubtaskTrace["steps"] }): JSX.Element | null {
  const locale = useLocale();
  if (!steps.length) return null;
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Name the shared trace as a read-only group of subtask steps.
    <Trace role="group" aria-label={t("子任务步骤", locale)}>
      {steps.map(({ id, ...step }, index) => (
        <ToolTrace
          key={id + ":" + index}
          part={{
            ...step,
            type: "tool",
            callId: id,
            error: step.state === "error" ? step.output : undefined,
          }}
        />
      ))}
    </Trace>
  );
}

function SubtaskDetails({
  trace,
  callId,
  onRetrySubtask,
}: {
  trace: SubtaskTrace;
  callId?: string;
  onRetrySubtask?(question: string): void;
}): JSX.Element {
  const locale = useLocale();
  const run = useAgentStore((state) =>
    callId && trace.status === "running" ? selectCurrentRun(state) : undefined,
  );
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState("");
  const { input, output, cacheRead, cacheWrite } = trace.usage;
  const tokens = input + output + cacheRead + cacheWrite;
  const retryable = ["error", "interrupted", "timed_out"].includes(trace.status);
  const stop = async (): Promise<void> => {
    if (!run || !callId || stopping) return;
    setStopping(true);
    setStopError("");
    try {
      if (!(await window.pi.stopSubtask({ sessionId: run.sessionId, runId: run.runId }, callId)))
        setStopping(false);
    } catch (error) {
      setStopping(false);
      setStopError(localizeError(String(error), locale));
    }
  };
  return (
    <div data-subtask-trace className="grid min-w-0 gap-2">
      {trace.usageModel && <SubtaskModel model={trace.usageModel} />}
      {run && (
        <Button
          data-stop-subtask
          variant="outline"
          size="sm"
          className="w-fit"
          disabled={stopping || run.status === "stopping"}
          onClick={() => void stop()}
        >
          {t(stopping ? "正在停止子任务…" : "停止子任务", locale)}
        </Button>
      )}
      {run && stopError && (
        <p role="alert" className="text-xs text-destructive">
          {stopError}
        </p>
      )}
      <SubtaskEvidence trace={trace} />
      <SubtaskSteps steps={trace.steps} />
      {tokens > 0 && (
        <p data-subtask-usage className="text-xs text-muted-foreground">
          {t("子任务用量 {0} token", locale, [tokens])}
        </p>
      )}
      {trace.startedAt !== undefined && trace.endedAt !== undefined && (
        <p className="text-xs text-muted-foreground">
          {t("子任务耗时 {0}", locale, [
            formatDuration(Math.max(0, trace.endedAt - trace.startedAt), locale),
          ])}
        </p>
      )}
      {retryable && onRetrySubtask && (
        <Button
          data-retry-subtask
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => onRetrySubtask(trace.question)}
        >
          {t("将调研问题加入草稿", locale)}
        </Button>
      )}
    </div>
  );
}

function ChangeLink({
  change,
  replyId,
}: {
  change: FileChangeSummary;
  replyId: string;
}): JSX.Element {
  const locale = useLocale();
  return (
    <button
      type="button"
      data-step-change={change.id}
      title={t("查看更改", locale)}
      aria-label={t("查看 {0} 的更改", locale, [change.path])}
      onClick={(event) => {
        const { sessionId } = useAgentStore.getState();
        if (!sessionId) return;
        showFileChanges(
          { sessionId, replyId, changeId: change.id, changePath: change.path },
          event.currentTarget,
        );
      }}
      className="shrink-0 rounded-sm text-xs text-muted-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {change.reverted ? (
        t("已撤销", locale)
      ) : change.stats ? (
        <DiffStats stats={change.stats} />
      ) : (
        t("查看更改", locale)
      )}
    </button>
  );
}

export function ToolTrace({
  part,
  request,
  searchField,
  replyId,
  onRetrySubtask,
}: {
  part: Extract<UiPart, { type: "tool" }>;
  request?: ReplyRequestStatus;
  searchField?: TranscriptLocation["field"];
  replyId?: string;
  onRetrySubtask?(question: string): void;
}): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState<boolean | null>(null);
  const input = useMemo(() => toolInput(part.inputSummary), [part.inputSummary]);
  const question = part.toolName === ASK_QUESTION_TOOL_NAME;
  const rawResult = part.subtask?.conclusion ?? part.output;
  const resultText =
    question && (rawResult === "用户已跳过问题。" || rawResult === "提问已中断。")
      ? t(rawResult, locale)
      : rawResult;
  const output = resultText?.trim() && resultText !== "(无输出)" ? resultText : undefined;
  const failureText =
    part.state === "error"
      ? [part.error, part.error !== output && output].filter(Boolean).join("\n").trim() ||
        t("工具执行失败", locale)
      : "";
  const failure = useMemo(
    () => (failureText ? parseToolFailure(failureText) : undefined),
    [failureText],
  );
  const shell = part.toolName === "bash";
  const shellFailure = shellCommandFailure(part);
  const exitCode = shellFailure && "exitCode" in shellFailure ? shellFailure.exitCode : undefined;
  const hook = part.toolName === HOOK_TRACE_TOOL || part.toolName === TURN_HOOK_TRACE_TOOL;
  const subtask = part.toolName === RUN_SUBTASK_TOOL_NAME;
  const action = [t(part.label, locale), part.subtask?.question ?? input.preview]
    .filter(Boolean)
    .join(" ");
  const target = shell && input.preview ? input.preview : action;
  const stopped = part.subtask?.status === "stopped" || (shellFailure && "stopped" in shellFailure);
  const interrupted = part.subtask?.status === "interrupted";
  const timedOut = part.subtask?.status === "timed_out";
  const title = request?.waiting
    ? target
    : stopped || interrupted
      ? t(stopped ? "已停止 {0}" : "已中断 {0}", locale, [target])
      : timedOut
        ? t("超时 {0}", locale, [target])
        : failure
          ? t("失败 {0}", locale, [
              subtask || hook || exitCode !== undefined ? target : t(failure.summary, locale),
            ])
          : part.state === "pending"
            ? t("等待执行 {0}", locale, [target])
            : part.state === "running"
              ? t("正在执行 {0}", locale, [target])
              : shell && input.preview
                ? t("运行了 {0}", locale, [input.preview])
                : action;
  const ToolIcon = Object.hasOwn(TOOL_ICONS, part.toolName)
    ? TOOL_ICONS[part.toolName as keyof typeof TOOL_ICONS]
    : PlugIcon;
  const line = (
    <TraceLine
      status={
        request?.waiting || stopped || interrupted || part.state === "success"
          ? undefined
          : part.state
      }
      data-tool-state={part.state}
      data-subtask-status={part.subtask?.status}
    >
      <TraceIcon>
        {part.state === "running" ? (
          <LoaderCircleIcon className="motion-safe:animate-spin" />
        ) : (
          <ToolIcon />
        )}
      </TraceIcon>
      {request && (
        <TraceDescription
          className={request.waiting ? PERMISSION_ATTENTION_TEXT : "text-muted-foreground"}
          data-reply-request
        >
          {t(request.label, locale)}
        </TraceDescription>
      )}
      <TraceTitle
        title={request?.detail ?? title}
        data-transcript-field={request?.detail && !request.waiting ? "output" : "input"}
      >
        {request?.detail ?? title}
      </TraceTitle>
      {exitCode !== undefined && (
        <TraceDescription>{t("退出码 {0}", locale, [exitCode])}</TraceDescription>
      )}
      {/* 不到一秒的步骤不标耗时，一排零点几秒只是噪音。 */}
      {part.durationMs !== undefined &&
        (hook || (part.state === "success" && part.durationMs >= 1000)) && (
          <TraceDescription>{formatDuration(part.durationMs, locale)}</TraceDescription>
        )}
    </TraceLine>
  );

  // 增删行数是独立的按钮：步骤行本身用来展开参数和审批结果，不能再嵌一层可点击元素。
  const change = replyId && part.fileChange && (
    <ChangeLink change={part.fileChange} replyId={replyId} />
  );
  const withChange = (node: JSX.Element): JSX.Element =>
    change ? (
      <div className="flex min-w-0 items-center gap-2">
        {node}
        {change}
      </div>
    ) : (
      node
    );

  const { approval, sources } = part;
  if (!output && !failure && !input.details && !approval && !sources && !part.subtask)
    return withChange(line);

  const showArguments =
    input.details && (failure || input.details !== input.preview || input.details.includes("\n"));
  // Shell output can be long, including while running or after a failure.
  const autoOpen = Boolean(
    (!shell && failure) || timedOut || interrupted || part.subtask?.status === "running",
  );
  return (
    <TraceCollapsible open={Boolean(searchField) || (open ?? autoOpen)} onOpenChange={setOpen}>
      {withChange(<TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>)}
      <TraceCollapsibleContent className="mt-1.5">
        <div className="flex min-w-0 flex-col gap-2">
          {approval && (
            <div
              className="grid gap-0.5 text-xs wrap-anywhere"
              data-tool-approval={approval.decision}
            >
              <p>
                {t("审批结果 {0}", locale, [t(PERMISSION_DECISIONS[approval.decision], locale)])}
              </p>
              {approval.rule && (
                <p className="text-muted-foreground">{describeToolScope(approval.rule, locale)}</p>
              )}
            </div>
          )}
          {sources && <WebSourceLinks sources={sources} tool />}
          {failure ? (
            <div data-transcript-field="output">
              <FailureDetails
                failure={failure}
                output={failureText}
                revealOutput={searchField === "output"}
                translateFirstLine={isWebTool(part.toolName) || subtask || hook}
              />
            </div>
          ) : (
            (output || input.details) && (
              <div data-transcript-field={output ? "output" : "input"}>
                <ToolOutput text={output ?? input.details} />
              </div>
            )
          )}
          {hook && failure && (
            <p className="text-xs text-muted-foreground">
              {t("在常规设置中修正该项目的钩子，再重试。", locale)}
            </p>
          )}
          {part.subtask && (
            <SubtaskDetails
              trace={part.subtask}
              callId={part.callId}
              onRetrySubtask={onRetrySubtask}
            />
          )}
          {!part.subtask && (failure || output) && showArguments && (
            <ToolDetails
              title={t(shell || hook ? "命令" : "参数", locale)}
              text={input.details}
              reveal={searchField === "input"}
              field="input"
            />
          )}
        </div>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
