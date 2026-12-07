// @env browser
import { CalendarClockIcon, EllipsisIcon } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { ResourceRow } from "@renderer/components/ai/resource-row";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import { LOCALE_DETAILS } from "@shared/constants";
import type { ScheduledTask, ScheduledTaskRun } from "@shared/scheduled-tasks";

import { FREQUENCY_LABELS, RUN_LABELS, TRIGGER_LABELS } from "./scheduled-task-copy";
import { ScheduledTaskDialog } from "./ScheduledTaskDialog";
import type { ScheduledTaskControlsProps } from "./types";

function runTone(status: ScheduledTaskRun["status"]): string {
  if (status === "failed") return "text-destructive";
  if (status === "running" || status === "success") return "text-success";
  return "text-muted-foreground";
}

export function ScheduledTaskSettings(): JSX.Element {
  const loadSession = useAgentStore((state) => state.loadSession);
  const setView = useAgentStore((state) => state.setView);
  return (
    <ScheduledTaskList
      onOpenSession={(sessionId) => {
        setView("chat");
        void loadSession(sessionId, true, true);
      }}
    />
  );
}

export function ScheduledTaskControls(props: ScheduledTaskControlsProps): JSX.Element {
  return <ScheduledTaskList {...props} />;
}

function ScheduledTaskList({
  directory,
  historyRunId,
  onOpenSession,
  onOpenSettings,
}: Omit<ScheduledTaskControlsProps, "onOpenSettings"> & {
  onOpenSettings?: () => void;
}): JSX.Element {
  const locale = useLocale();
  const sessions = useAgentStore((state) => state.sessions);
  const [tasks, setTasks] = useState<ScheduledTask[] | null>(null);
  const [editor, setEditor] = useState<ScheduledTask | "new" | null>(null);
  const [removing, setRemoving] = useState<ScheduledTask | null>(null);
  const [error, setError] = useState<string>();
  const [removeError, setRemoveError] = useState<string>();
  const [pending, setPending] = useState(false);
  const focus = useRef<HTMLButtonElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const moreButtons = useRef(new Map<string, HTMLButtonElement>());
  const revision = useRef(0);
  const mutating = useRef(false);
  const focusedRun = useRef<string>(undefined);
  const dateFormat = new Intl.DateTimeFormat(LOCALE_DETAILS[locale].htmlLang, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  useEffect(() => {
    if (pending || editor || removing) return;
    let current = true;
    let refreshing = false;
    const refresh = async (): Promise<void> => {
      if (refreshing || mutating.current) return;
      refreshing = true;
      const request = ++revision.current;
      try {
        const result = await window.pi.scheduledTasksList();
        if (current && revision.current === request) {
          setTasks(result);
          setError(undefined);
        }
      } catch (cause) {
        if (current && revision.current === request)
          setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        refreshing = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1_500);
    return () => {
      current = false;
      window.clearInterval(timer);
    };
  }, [editor, pending, removing]);

  const perform = async (work: () => Promise<ScheduledTask[]>): Promise<boolean> => {
    if (mutating.current) return false;
    mutating.current = true;
    revision.current++;
    setPending(true);
    if (removing) setRemoveError(undefined);
    try {
      setTasks(await work());
      setError(undefined);
      return true;
    } catch (cause) {
      if (removing) setRemoveError(cause instanceof Error ? cause.message : String(cause));
      else showFeedbackError("操作失败，请重试。", cause);
      return false;
    } finally {
      mutating.current = false;
      setPending(false);
    }
  };

  const togglePause = (task: ScheduledTask): void => {
    const { id, runs: _runs, nextAt: _nextAt, ...input } = task;
    void perform(() => window.pi.scheduledTasksSave({ ...input, paused: !task.paused }, id));
  };

  const visibleTasks =
    directory === undefined ? tasks : tasks?.filter((task) => task.directory === directory);

  return (
    <section className="grid min-w-0 gap-4" aria-label={t("定时任务", locale)}>
      <div className="flex">
        {onOpenSettings ? (
          <Button size="sm" variant="outline" onClick={onOpenSettings}>
            {t("打开设置", locale)}
          </Button>
        ) : (
          <Button
            ref={create}
            disabled={pending || tasks === null}
            onClick={(event) => {
              focus.current = event.currentTarget;
              setEditor("new");
            }}
          >
            {t("创建任务…", locale)}
          </Button>
        )}
      </div>
      {error != null && (
        <p role="alert" className="text-sm text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
      {tasks === null && error == null && (
        <output className="text-sm text-muted-foreground">{t("正在读取定时任务…", locale)}</output>
      )}
      {visibleTasks?.length === 0 && error == null && (
        <ListEmpty
          title={t("还没有定时任务", locale)}
          description={t("定时任务及其执行记录会显示在这里。", locale)}
        />
      )}
      {Boolean(visibleTasks?.length) && (
        <ul className="settings-list">
          {visibleTasks?.map((task) => {
            const running = task.runs.some(({ status }) => status === "running");
            const latest = task.runs[0];
            const status = running ? "running" : latest?.status;
            const targetHistory = task.runs.some(({ id }) => id === historyRunId);
            const nextTime = task.paused
              ? t("已暂停", locale)
              : task.nextAt === null
                ? t("暂无下次执行时间", locale)
                : t("下次执行 {0}", locale, [dateFormat.format(task.nextAt)]);
            return (
              <ResourceRow
                key={task.id}
                data-scheduled-task={task.id}
                icon={<CalendarClockIcon />}
                name={<h2>{task.title}</h2>}
                description={
                  <div className="grid min-w-0 gap-0.5">
                    <bdi className="wrap-anywhere">{task.directory}</bdi>
                    <span>
                      {t(FREQUENCY_LABELS[task.frequency], locale)} · {nextTime}
                    </span>
                  </div>
                }
                status={
                  status && <span className={runTone(status)}>{t(RUN_LABELS[status], locale)}</span>
                }
                actions={
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending || running}
                      onClick={() => void perform(() => window.pi.scheduledTasksRun(task.id))}
                    >
                      {t("立即运行", locale)}
                    </Button>
                    {onOpenSettings ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => togglePause(task)}
                      >
                        {t(task.paused ? "恢复调度" : "暂停", locale)}
                      </Button>
                    ) : (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <IconButton
                            ref={(button) => {
                              if (button) moreButtons.current.set(task.id, button);
                              else moreButtons.current.delete(task.id);
                            }}
                            disabled={pending}
                            label={t("{0} 的操作", locale, [task.title])}
                          >
                            <EllipsisIcon aria-hidden="true" />
                          </IconButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuGroup>
                            <DropdownMenuItem
                              onClick={() => {
                                focus.current = moreButtons.current.get(task.id) ?? null;
                                setEditor(task);
                              }}
                            >
                              {t("编辑…", locale)}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => togglePause(task)}>
                              {t(task.paused ? "恢复调度" : "暂停", locale)}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              disabled={running}
                              onClick={() => {
                                focus.current = moreButtons.current.get(task.id) ?? null;
                                setRemoveError(undefined);
                                setRemoving(task);
                              }}
                            >
                              {t("删除…", locale)}
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </>
                }
              >
                {latest?.status === "failed" && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {latest.error && (
                      <p className="text-xs wrap-anywhere text-destructive">
                        {localizeError(latest.error, locale)}
                      </p>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pending || running}
                      onClick={() =>
                        void perform(() => window.pi.scheduledTasksRun(task.id, latest.id))
                      }
                    >
                      {t("重跑", locale)}
                    </Button>
                  </div>
                )}
                {task.runs.length > 0 && (
                  <details className="mt-2 text-sm" open={targetHistory ? true : undefined}>
                    <summary className="w-fit cursor-pointer rounded-sm ring-ring focus-visible:ring-2">
                      {t("执行记录", locale)}
                    </summary>
                    <ol className="mt-2 max-h-64 space-y-2 overflow-y-auto pr-1">
                      {task.runs.map((run) => (
                        <li
                          key={run.id}
                          data-scheduled-run={run.id}
                          tabIndex={run.id === historyRunId ? -1 : undefined}
                          ref={(row) => {
                            if (!row || run.id !== historyRunId || focusedRun.current === run.id)
                              return;
                            focusedRun.current = run.id;
                            requestAnimationFrame(() => {
                              if (row.isConnected) row.focus();
                            });
                          }}
                          className="flex flex-wrap items-center justify-between gap-1 border-t border-border/65 pt-2"
                        >
                          <div className="min-w-0 flex-1 basis-48">
                            <p className={runTone(run.status)}>
                              {t(RUN_LABELS[run.status], locale)}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {dateFormat.format(run.at)} · {t(TRIGGER_LABELS[run.trigger], locale)}
                            </p>
                            {run.error && (
                              <p className="text-xs wrap-anywhere text-destructive">
                                {localizeError(run.error, locale)}
                              </p>
                            )}
                          </div>
                          {run.sessionId &&
                            (sessions.some(({ id }) => id === run.sessionId) ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => run.sessionId && onOpenSession(run.sessionId)}
                              >
                                {t("打开会话", locale)}
                              </Button>
                            ) : onOpenSettings && run.status !== "running" ? (
                              <span className="text-xs text-muted-foreground">
                                {t("聊天已删除", locale)}
                              </span>
                            ) : null)}
                          {(run.status === "failed" ||
                            run.status === "interrupted" ||
                            run.status === "missed") && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={pending || running}
                              onClick={() =>
                                void perform(() => window.pi.scheduledTasksRun(task.id, run.id))
                              }
                            >
                              {t("重跑", locale)}
                            </Button>
                          )}
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </ResourceRow>
            );
          })}
        </ul>
      )}
      {editor && (
        <ScheduledTaskDialog
          task={editor === "new" ? undefined : editor}
          returnFocus={focus}
          onSave={async (input, id) => {
            setTasks(await window.pi.scheduledTasksSave(input, id));
            showFeedback("已保存");
          }}
          onClose={() => setEditor(null)}
        />
      )}
      {removing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !pending) setRemoving(null);
          }}
        >
          <DialogContent finalFocus={focus} closeLabel={t("关闭", locale)}>
            <DialogHeader className="pr-8">
              <DialogTitle>{t("删除定时任务？", locale)}</DialogTitle>
              <DialogDescription>
                {t("将删除「{0}」的调度和执行记录。已生成的会话仍可在侧栏打开。", locale, [
                  removing.title,
                ])}
              </DialogDescription>
            </DialogHeader>
            {removeError != null && (
              <p role="alert" className="text-sm text-destructive">
                {localizeError(removeError, locale)}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={() => setRemoving(null)}>
                {t("取消", locale)}
              </Button>
              <Button
                variant="destructive"
                disabled={pending}
                onClick={() =>
                  void perform(() => window.pi.scheduledTasksDelete(removing.id)).then((ok) => {
                    if (ok) {
                      focus.current = create.current;
                      setRemoving(null);
                      showFeedback("已删除定时任务。");
                    }
                  })
                }
              >
                {t("删除", locale)}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
