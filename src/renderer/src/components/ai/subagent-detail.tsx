// @env browser
import { cn } from "cn";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  ListTreeIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type Ref } from "react";
import { useStore, type StoreApi } from "zustand";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { IconButton } from "@renderer/components/ui/icon-button";
import { SUBTASK_STATUS_LABELS } from "@renderer/lib/constants";
import { formatDuration, formatElapsed } from "@renderer/lib/duration";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { SubagentReading } from "@renderer/lib/types";
import type { SubtaskTrace, UiPart } from "@shared/contract";

import { ReviewObjectHeader } from "./review-object-header";
import { SubtaskEvidence, SubtaskModel, SubtaskSteps } from "./tool-trace";

type DetailTool = Pick<Extract<UiPart, { type: "tool" }>, "callId" | "error" | "output"> & {
  trace: SubtaskTrace;
};

export function SubagentStatus({ status }: { status: SubtaskTrace["status"] }): JSX.Element {
  const locale = useLocale();
  return (
    <span
      data-subagent-status={status}
      className={cn(
        "flex w-fit items-center gap-1 text-xs text-muted-foreground",
        (status === "running" || status === "success") && "text-success",
        (status === "error" || status === "timed_out") && "text-destructive",
      )}
    >
      {status === "running" && (
        <LoaderCircleIcon className="size-3 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
      )}
      {t(SUBTASK_STATUS_LABELS[status], locale)}
    </span>
  );
}

function SubagentDuration({
  trace,
  active,
}: {
  trace: SubtaskTrace;
  active: boolean;
}): JSX.Element | null {
  const locale = useLocale();
  const running = trace.status === "running";
  const { startedAt, endedAt } = trace;
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!active || !running || startedAt === undefined) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [active, running, startedAt]);

  const duration =
    startedAt === undefined
      ? undefined
      : endedAt !== undefined
        ? formatDuration(Math.max(0, endedAt - startedAt), locale)
        : running
          ? formatElapsed(now - startedAt, locale)
          : undefined;
  if (!duration && !trace.steps.length) return null;
  return (
    <span data-subagent-elapsed={duration || undefined}>
      {duration ? t("子任务耗时 {0}", locale, [duration]) : t("子任务步骤", locale)}
    </span>
  );
}

function SubagentActivity({
  trace,
  active,
  reading,
}: {
  trace: SubtaskTrace;
  active: boolean;
  reading: StoreApi<SubagentReading>;
}): JSX.Element | null {
  const stepsOpen = useStore(reading, (state) => state.stepsOpen ?? false);
  const [visited, setVisited] = useState(stepsOpen);
  if (!trace.steps.length) {
    if (
      trace.startedAt === undefined ||
      (trace.endedAt === undefined && trace.status !== "running")
    )
      return null;
    return (
      <p data-subagent-duration className="text-xs text-muted-foreground">
        <SubagentDuration trace={trace} active={active} />
      </p>
    );
  }
  return (
    <Collapsible
      open={stepsOpen}
      onOpenChange={(next) => {
        reading.setState({ stepsOpen: next });
        if (next) setVisited(true);
      }}
    >
      <CollapsibleTrigger asChild>
        <Button data-subagent-duration variant="ghost" size="sm" className="group gap-2">
          <SubagentDuration trace={trace} active={active} />
          <ChevronRightIcon
            data-icon="inline-end"
            className="group-data-[state=open]:rotate-90"
            aria-hidden="true"
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent keepMounted={visited} className="mt-2 min-w-0 rounded-md border p-2">
        <SubtaskSteps steps={trace.steps} />
      </CollapsibleContent>
    </Collapsible>
  );
}

export function SubagentDetail({
  tool,
  backRef,
  onBack,
  reading,
  active,
  onRetrySubtask,
}: {
  tool: DetailTool;
  backRef: Ref<HTMLButtonElement>;
  onBack(): void;
  reading: StoreApi<SubagentReading>;
  active: boolean;
  onRetrySubtask?(question: string): void;
}): JSX.Element {
  const locale = useLocale();
  const body = useRef<HTMLDivElement>(null);
  const { trace } = tool;
  const failed = trace.status === "error" || trace.status === "timed_out";
  const retryable = failed || trace.status === "interrupted";
  const output = tool.output?.trim() && tool.output !== "(无输出)" ? tool.output : undefined;
  const conclusion = trace.conclusion || (trace.status === "success" ? output : undefined);
  const failure = failed ? tool.error || (!conclusion ? output : undefined) : undefined;
  const report =
    conclusion || (trace.status !== "running" && !failed ? tool.error || output : undefined);

  useLayoutEffect(() => {
    if (active && body.current) body.current.scrollTop = reading.getState().scrollTop;
  }, [active, reading]);

  function copyConclusion(): void {
    if (!conclusion) return;
    void navigator.clipboard.writeText(conclusion).then(
      () => showFeedback("已复制"),
      (error: unknown) => showFeedbackError("无法复制结论。", error),
    );
  }

  return (
    <section
      data-subagent-detail={tool.callId}
      aria-label={trace.question}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <ReviewObjectHeader className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <IconButton
          ref={backRef}
          data-subagents-back
          label={t("返回子任务列表", locale)}
          onClick={onBack}
        >
          <ArrowLeftIcon aria-hidden="true" />
        </IconButton>
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <ListTreeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h2
            title={trace.question}
            dir="auto"
            className="line-clamp-2 min-w-0 text-sm font-medium wrap-anywhere"
          >
            {trace.question}
          </h2>
        </div>
        {trace.usageModel && (
          <div
            data-subagent-model
            className="min-w-0 basis-full ps-9 @lg:max-w-2/5 @lg:basis-auto @lg:ps-0 @lg:text-end"
          >
            <SubtaskModel model={trace.usageModel} />
          </div>
        )}
      </ReviewObjectHeader>
      <div
        ref={body}
        data-subagent-detail-scroll
        className="grid min-h-0 min-w-0 flex-1 scrollbar-thin content-start gap-3 overflow-y-auto overscroll-contain p-3"
        onScroll={(event) => {
          if (active) reading.setState({ scrollTop: event.currentTarget.scrollTop });
        }}
      >
        <div className="grid min-w-0 gap-1.5">
          <SubagentActivity trace={trace} active={active} reading={reading} />
          <SubagentStatus status={trace.status} />
        </div>
        {failure && (
          <div className="grid gap-1">
            <h3 className="text-xs text-muted-foreground">{t("错误详情", locale)}</h3>
            <p
              data-subagent-report={!report || undefined}
              className="text-sm wrap-anywhere whitespace-pre-wrap text-destructive"
            >
              {localizeError(failure, locale)}
            </p>
          </div>
        )}
        {report && trace.status !== "running" && (
          <div className="grid min-w-0 gap-1">
            <h3 className="text-xs text-muted-foreground">{t("调研结论", locale)}</h3>
            <p data-subagent-report className="text-sm wrap-anywhere whitespace-pre-wrap">
              {conclusion ? report : localizeError(report, locale)}
            </p>
          </div>
        )}
        <SubtaskEvidence trace={trace} />
        {(conclusion || (retryable && onRetrySubtask)) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {conclusion && (
              <Button data-subagent-copy variant="outline" size="sm" onClick={copyConclusion}>
                <CopyIcon data-icon="inline-start" aria-hidden="true" />
                {t("复制结论", locale)}
              </Button>
            )}
            {retryable && onRetrySubtask && (
              <Button
                data-retry-subtask
                variant="outline"
                size="sm"
                onClick={() => onRetrySubtask(trace.question)}
              >
                {t("将调研问题加入草稿", locale)}
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
