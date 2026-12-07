// @env browser
import { useEffect, useRef, useState, type JSX } from "react";

import { Badge } from "@renderer/components/ui/badge";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { Textarea } from "@renderer/components/ui/textarea";
import { VERIFICATION_LABELS, VERIFICATION_STATUS_LABELS } from "@renderer/lib/constants";
import { showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { showVerificationRun } from "@renderer/stores/review";
import type { GoalRoundEvidence, SessionGoal, SessionGoalEvidence } from "@shared/goals";

import { PlanAcceptanceDiff } from "./plan-acceptance";
import { Response } from "./response";

const labels = {
  active: "进行中",
  paused: "已暂停",
  completed: "已确认完成",
} as const;

export function GoalDialog({
  goal,
  busy,
  opener,
  onClose,
}: {
  goal: SessionGoal;
  busy: boolean;
  opener: HTMLElement | null;
  onClose(): void;
}): JSX.Element {
  const locale = useLocale();
  const { id, sessionId, status } = goal;
  const [open, setOpen] = useState(true);
  const [result, setResult] = useState<{ evidence: SessionGoalEvidence; requestKey: string }>();
  const [fetchError, setFetchError] = useState<string>();
  const [operationError, setOperationError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${goal.updatedAt}:${attempt}`;
  const waiting = useRef(false);
  const [pending, setPending] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [completion, setCompletion] = useState(false);
  const [review, setReview] = useState<{ index: number; note: string }>();
  const [diff, setDiff] = useState<{
    taskId: string;
    index: number;
    path: string;
    trigger: HTMLButtonElement;
  }>();
  const afterClose = useRef<() => void>(undefined);
  const completed = status === "completed";

  useEffect(() => {
    let request = 0;
    const statuses = new Map<string, string>();
    const refresh = (generation: number): void => {
      void window.pi.sessionGoalEvidence(sessionId, id).then(
        (evidence) => {
          if (generation !== request) return;
          setResult({ evidence, requestKey });
          setFetchError(undefined);
        },
        (cause: unknown) => {
          if (generation === request)
            setFetchError(cause instanceof Error ? cause.message : String(cause));
        },
      );
    };
    refresh(++request);
    const unsub = window.pi.onAgentEvent((event) => {
      if (
        (event.type === "run_started" || (event.type === "status" && event.status === "idle")) &&
        event.run.sessionId === sessionId
      )
        refresh(++request);
      if (event.type !== "verification_updated" || event.result.sessionId !== sessionId) return;
      const { runId, status: state } = event.result;
      if (statuses.get(runId) === state) return;
      statuses.set(runId, state);
      refresh(++request);
    });
    return () => {
      request++;
      unsub();
    };
  }, [sessionId, id, requestKey]);

  const run = async (action: () => Promise<void>, done?: () => void): Promise<void> => {
    if (waiting.current) return;
    waiting.current = true;
    setPending(true);
    setOperationError(undefined);
    try {
      await action();
      done?.();
    } catch (cause) {
      setOperationError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      waiting.current = false;
      setPending(false);
    }
  };
  const selectVerification = (runId: string): void => {
    const target = opener ?? document.querySelector<HTMLElement>("main");
    if (target) afterClose.current = () => showVerificationRun(sessionId, runId, target);
    setOpen(false);
  };
  const rounds = result?.evidence.rounds ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!pending || completed) setOpen(value);
      }}
      onOpenChangeComplete={(value) => {
        if (value) return;
        onClose();
        afterClose.current?.();
      }}
    >
      <DialogContent
        data-goal-detail={id}
        data-goal-status={status}
        layout="scrollable"
        className="gap-3 sm:max-w-2xl"
        closeLabel={t("关闭", locale)}
        finalFocus={() => (opener?.isConnected ? opener : undefined)}
      >
        <DialogHeader>
          <DialogTitle>{t("目标与验收", locale)}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{t(labels[status], locale)}</Badge>
            <span className="wrap-anywhere">
              {goal.workingDirectory ?? t("未关联项目", locale)}
            </span>
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 gap-4 overflow-y-auto p-0.5">
          <Response content={goal.markdown} workingDirectory={goal.workingDirectory} />
          {result?.requestKey !== requestKey && !fetchError && (
            <output className="text-muted-foreground">{t("正在读取验收证据…", locale)}</output>
          )}
          {fetchError && (
            <div className="flex flex-wrap gap-2" role="alert">
              <p className="text-destructive">{localizeError(fetchError, locale)}</p>
              <Button size="xs" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
                {t("重试", locale)}
              </Button>
            </div>
          )}
          <section aria-label={t("验收条件", locale)} className="divide-y rounded-md border px-3">
            {goal.criteria.map(({ title, path }, index) => {
              const manual = goal.reviews.find((item) => item.criterionIndex === index);
              const checks = rounds.filter(
                (round) => round.rows[index]?.verification || round.rows[index]?.hasDiff,
              );
              const latestVerification = checks.find((round) => round.rows[index]?.verification)
                ?.rows[index]?.verification;
              const label = manual
                ? "已人工核对"
                : latestVerification
                  ? VERIFICATION_STATUS_LABELS[latestVerification.status]
                  : "待核对";
              return (
                <div key={index} data-goal-criterion={index} className="grid gap-2 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 wrap-anywhere">{title}</p>
                    <Badge variant="outline">{t(label, locale)}</Badge>
                  </div>
                  {manual?.note && <p className="text-xs wrap-anywhere">{manual.note}</p>}
                  {checks.map((round) => {
                    const item = round.rows[index];
                    return (
                      <div
                        key={round.task.taskId}
                        data-goal-evidence-round={round.task.taskId}
                        className="flex flex-wrap items-center gap-2 text-xs"
                      >
                        <span>{round.task.title ?? round.task.taskId}</span>
                        {item.verification && (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => selectVerification(item.verification!.runId)}
                          >
                            {t(VERIFICATION_LABELS[item.verification.kind], locale)} ·{" "}
                            {t(VERIFICATION_STATUS_LABELS[item.verification.status], locale)}
                          </Button>
                        )}
                        {path && item.hasDiff && (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={(event) =>
                              setDiff({
                                taskId: round.task.taskId,
                                index,
                                path,
                                trigger: event.currentTarget,
                              })
                            }
                          >
                            {t("查看保存的差异", locale)}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                  {!completed &&
                    (review?.index === index ? (
                      <div className="grid gap-1.5">
                        <Textarea
                          autoFocus
                          value={review.note}
                          maxLength={2000}
                          aria-label={t("人工核对备注", locale)}
                          onChange={(event) => setReview({ index, note: event.target.value })}
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            size="xs"
                            disabled={pending}
                            onClick={() =>
                              void run(
                                () =>
                                  window.pi.sessionReviewGoalCriterion(
                                    sessionId,
                                    id,
                                    index,
                                    review.note,
                                  ),
                                () => setReview(undefined),
                              )
                            }
                          >
                            {t("保存", locale)}
                          </Button>
                          <Button size="xs" variant="outline" onClick={() => setReview(undefined)}>
                            {t("取消", locale)}
                          </Button>
                          {manual && (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={pending}
                              onClick={() =>
                                void run(
                                  () =>
                                    window.pi.sessionReviewGoalCriterion(
                                      sessionId,
                                      id,
                                      index,
                                      null,
                                    ),
                                  () => setReview(undefined),
                                )
                              }
                            >
                              {t("清除人工核对", locale)}
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <Button
                        className="w-fit"
                        size="xs"
                        variant="ghost"
                        onClick={() => setReview({ index, note: manual?.note ?? "" })}
                      >
                        {t("人工核对", locale)}
                      </Button>
                    ))}
                </div>
              );
            })}
          </section>
          {rounds.length > 0 && <GoalRounds rounds={rounds} />}
          {!completed && status === "active" && !completion && (
            <label className="grid gap-1">
              {t("下轮补充说明", locale)}
              <Textarea
                value={instruction}
                maxLength={8000}
                onChange={(event) => setInstruction(event.target.value)}
              />
            </label>
          )}
          {operationError && (
            <p role="alert" className="text-destructive">
              {localizeError(operationError, locale)}
            </p>
          )}
          {completion && <p role="alert">{t("确认结束此目标并保留全部验收记录？", locale)}</p>}
        </div>
        {!completed && (
          <DialogFooter>
            {completion ? (
              <>
                <Button variant="outline" disabled={pending} onClick={() => setCompletion(false)}>
                  {t("取消", locale)}
                </Button>
                <Button
                  data-goal-confirm-complete
                  disabled={busy || pending}
                  onClick={() =>
                    void run(
                      () => window.pi.sessionSetGoalStatus(sessionId, id, "completed"),
                      () => setCompletion(false),
                    )
                  }
                >
                  {t("确认完成", locale)}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  disabled={busy || pending}
                  onClick={() => setCompletion(true)}
                >
                  {t("结束目标", locale)}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || pending}
                  onClick={() =>
                    void run(() =>
                      window.pi.sessionSetGoalStatus(
                        sessionId,
                        id,
                        status === "paused" ? "active" : "paused",
                      ),
                    )
                  }
                >
                  {t(status === "paused" ? "恢复目标" : "暂停目标", locale)}
                </Button>
                {status === "active" && (
                  <Button
                    data-goal-continue
                    disabled={busy || pending}
                    onClick={() =>
                      void run(
                        () =>
                          window.pi.sessionContinueGoal(
                            sessionId,
                            id,
                            instruction.trim() || undefined,
                          ),
                        () => setOpen(false),
                      )
                    }
                  >
                    {t("继续目标", locale)}
                  </Button>
                )}
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
      {diff && (
        <PlanAcceptanceDiff
          goalId={id}
          sessionId={sessionId}
          {...diff}
          onClose={() => setDiff(undefined)}
        />
      )}
    </Dialog>
  );
}

function GoalRounds({ rounds }: { rounds: GoalRoundEvidence[] }): JSX.Element {
  const locale = useLocale();
  return (
    <section aria-label={t("执行回合", locale)} className="grid gap-1.5">
      <h3 className="font-medium">{t("执行回合", locale)}</h3>
      {rounds.map(({ task, status, commit }) => (
        <div
          key={task.taskId}
          data-goal-round={task.taskId}
          data-goal-round-status={status}
          className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-xs"
        >
          <Badge variant={status === "failed" ? "destructive" : "outline"}>
            {t(VERIFICATION_STATUS_LABELS[status], locale)}
          </Badge>
          <span>{task.title ?? task.taskId}</span>
          {commit &&
            (commit.url ? (
              <a href={commit.url} target="_blank" rel="noreferrer" className="font-mono underline">
                {commit.hash.slice(0, 12)}
              </a>
            ) : (
              <Button
                size="xs"
                variant="outline"
                title={commit.hash}
                onClick={() =>
                  void navigator.clipboard
                    .writeText(commit.hash)
                    .catch((cause: unknown) => showFeedbackError("无法复制提交号。", cause))
                }
              >
                {commit.hash.slice(0, 12)}
              </Button>
            ))}
        </div>
      ))}
    </section>
  );
}
