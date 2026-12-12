// @env browser
import { cn } from "cn";
import { ClipboardCheckIcon } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@renderer/components/ui/trace";
import { VERIFICATION_LABELS, VERIFICATION_STATUS_LABELS } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { showVerificationRun } from "@renderer/stores/review";
import type { ConfirmedPlan, FileDiff, PlanAcceptanceEvidence } from "@shared/contract";

import { DiffLines } from "./file-diff-preview";
import { ReadingRegion } from "./reading-region";

const TASK_LABELS: Record<PlanAcceptanceEvidence["taskStatus"], string> = {
  running: "运行中…",
  success: "已完成",
  failed: "任务失败",
  stopped: "已停止",
  interrupted: "已中断",
};

function criterionStatus(
  verification: ConfirmedPlan["criteria"][number]["verification"],
  task: PlanAcceptanceEvidence["taskStatus"] | undefined,
  evidence: PlanAcceptanceEvidence["rows"][number] | undefined,
): string {
  if (evidence?.verification) {
    const { status } = evidence.verification;
    return status === "success" ? "已通过" : VERIFICATION_STATUS_LABELS[status];
  }
  if (!verification) return "待核对";
  if (task === "failed" || task === "stopped" || task === "interrupted") return TASK_LABELS[task];
  return "待验证";
}

export function PlanAcceptanceDiff({
  sessionId,
  taskId,
  goalId,
  index,
  path,
  onClose,
  trigger,
}: {
  sessionId: string;
  taskId: string;
  goalId?: string;
  index: number;
  path: string;
  onClose(): void;
  trigger: HTMLButtonElement;
}): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState(true);
  const [diff, setDiff] = useState<FileDiff | null>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const content = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    const request = goalId
      ? window.pi.sessionGoalDiff(sessionId, goalId, taskId, index)
      : window.pi.getPlanAcceptanceDiff(sessionId, taskId, index);
    void request.then(
      (result) => {
        if (active) setDiff(result);
      },
      (cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry must re-read the same saved diff.
  }, [sessionId, taskId, goalId, index, retry]);

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        layout="scrollable"
        className="grid-rows-[auto_minmax(0,1fr)_auto] gap-3 sm:max-w-2xl"
        showCloseButton={false}
        initialFocus={content}
        finalFocus={() => trigger}
      >
        <DialogHeader>
          <DialogTitle>{t("保存的差异", locale)}</DialogTitle>
          <DialogDescription className="font-mono wrap-anywhere">{path}</DialogDescription>
        </DialogHeader>
        <ReadingRegion
          ref={content}
          aria-label={t("逐行差异", locale)}
          className="min-h-0 min-w-0 overflow-auto rounded-md border"
        >
          {error ? (
            <p role="alert" className="p-2 text-sm wrap-anywhere text-destructive">
              {localizeError(error, locale)}
            </p>
          ) : diff ? (
            <DiffLines diff={diff} path={path} />
          ) : (
            <output className="block p-2 text-sm text-muted-foreground">
              {t(diff === null ? "此文件没有可用的差异预览。" : "正在读取保存的差异…", locale)}
            </output>
          )}
        </ReadingRegion>
        <DialogFooter>
          {error && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setError(undefined);
                setRetry((value) => value + 1);
              }}
            >
              {t("重试", locale)}
            </Button>
          )}
          <DialogClose render={<Button size="sm" variant="outline" />}>
            {t("关闭", locale)}
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlanAcceptance({ plan }: { plan: ConfirmedPlan }): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [evidence, setEvidence] = useState<PlanAcceptanceEvidence>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [selectedDiff, setSelectedDiff] = useState<{
    index: number;
    path: string;
    trigger: HTMLButtonElement;
  }>();

  useEffect(() => {
    if (!open) return;
    let newest = 0;
    const statuses = new Map<string, string>();
    const refresh = (): void => {
      const request = ++newest;
      void window.pi.getPlanAcceptance(plan.sessionId, plan.taskId).then(
        (result) => {
          if (request !== newest) return;
          setEvidence(result);
          setError(undefined);
        },
        (cause: unknown) => {
          if (request === newest) setError(cause instanceof Error ? cause.message : String(cause));
        },
      );
    };
    const unsubscribe = window.pi.onAgentEvent((event) => {
      if (
        (event.type === "run_started" || (event.type === "status" && event.status === "idle")) &&
        event.run.sessionId === plan.sessionId
      )
        refresh();
      if (event.type !== "verification_updated") return;
      const { sessionId, task, runId, status } = event.result;
      if (
        sessionId !== plan.sessionId ||
        task.taskId !== plan.taskId ||
        statuses.get(runId) === status
      )
        return;
      statuses.set(runId, status);
      refresh();
    });
    refresh();
    return () => {
      newest++;
      unsubscribe();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry refreshes evidence for the current task even when the dialog remains open.
  }, [open, plan.sessionId, plan.taskId, retry]);

  return (
    <Trace data-plan-acceptance={plan.taskId}>
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <ClipboardCheckIcon />
            </TraceIcon>
            <TraceTitle>{t("计划验收", locale)}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="grid gap-2">
          {evidence && (
            <output className="block text-xs" data-plan-task-status={evidence.taskStatus}>
              {t("任务状态", locale)} · {t(TASK_LABELS[evidence.taskStatus], locale)}
            </output>
          )}
          {error ? (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-xs wrap-anywhere text-destructive">
                {localizeError(error, locale)}
              </p>
              <Button size="xs" variant="outline" onClick={() => setRetry((value) => value + 1)}>
                {t("重试", locale)}
              </Button>
            </div>
          ) : (
            !evidence && <output className="block text-xs">{t("正在读取验收证据…", locale)}</output>
          )}
          <ol className="grid min-w-0 divide-y rounded-md border px-2">
            {plan.criteria.map(({ title, verification, path }, index) => {
              const item = evidence?.rows[index];
              const check = item?.verification;
              const status = check?.status;
              return (
                <li key={index} data-plan-criterion className="grid min-w-0 gap-1 py-2">
                  <p className="text-sm wrap-anywhere text-foreground">{title}</p>
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span
                      className={cn(
                        status === "success" && "text-success",
                        status === "failed" && "text-destructive",
                      )}
                    >
                      {t(criterionStatus(verification, evidence?.taskStatus, item), locale)}
                    </span>
                    {verification && <span>{t(VERIFICATION_LABELS[verification], locale)}</span>}
                    {path && <code className="min-w-0 wrap-anywhere">{path}</code>}
                    {path && evidence && !item?.hasDiff && (
                      <span>{t("没有保存的差异", locale)}</span>
                    )}
                  </div>
                  {(check || (path && item?.hasDiff)) && (
                    <div className="flex flex-wrap gap-1">
                      {check && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={(event) =>
                            showVerificationRun(plan.sessionId, check.runId, event.currentTarget)
                          }
                        >
                          {t("查看验证", locale)}
                        </Button>
                      )}
                      {path && item?.hasDiff && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={(event) =>
                            setSelectedDiff({ index, path, trigger: event.currentTarget })
                          }
                        >
                          {t("查看保存的差异", locale)}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </TraceCollapsibleContent>
      </TraceCollapsible>
      {selectedDiff && (
        <PlanAcceptanceDiff
          sessionId={plan.sessionId}
          taskId={plan.taskId}
          {...selectedDiff}
          onClose={() => setSelectedDiff(undefined)}
        />
      )}
    </Trace>
  );
}
