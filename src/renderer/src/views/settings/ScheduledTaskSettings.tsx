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

function runTone(status: ScheduledTaskRun["status"]): string {
  if (status === "failed") return "text-destructive";
  if (status === "running" || status === "success") return "text-success";
  return "text-muted-foreground";
}

export function ScheduledTaskSettings(): JSX.Element {
  const locale = useLocale();
  const loadSession = useAgentStore((state) => state.loadSession);
  const setView = useAgentStore((state) => state.setView);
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
  const dateFormat = new Intl.DateTimeFormat(LOCALE_DETAILS[locale].htmlLang, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  useEffect(() => {
    if (pending || editor || removing) return;
    let current = true;
    const refresh = async (): Promise<void> => {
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
      setPending(false);
    }
  };

  return (
    <section className="grid min-w-0 gap-4" aria-label={t("定时任务", locale)}>
      <div className="flex">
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
      </div>
      {error != null && (
        <p role="alert" className="text-sm text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
      {tasks === null && error == null && (
        <output className="text-sm text-muted-foreground">{t("正在读取定时任务…", locale)}</output>
      )}
      {tasks?.length === 0 && (
        <ListEmpty
          title={t("还没有定时任务", locale)}
          description={t("定时任务及其执行记录会显示在这里。", locale)}
        />
      )}
      {Boolean(tasks?.length) && (
        <ul className="settings-list">
          {tasks?.map((task) => {
            const running = task.runs.some(({ status }) => status === "running");
            const latest = task.runs[0];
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
                  latest && (
                    <span className={runTone(latest.status)}>
                      {t(RUN_LABELS[latest.status], locale)}
                    </span>
                  )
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
                          <DropdownMenuItem
                            onClick={() => {
                              const { id, runs: _runs, nextAt: _nextAt, ...input } = task;
                              void perform(() =>
                                window.pi.scheduledTasksSave(
                                  { ...input, paused: !task.paused },
                                  id,
                                ),
                              );
                            }}
                          >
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
                  <details className="mt-2 text-sm">
                    <summary className="w-fit cursor-pointer rounded-sm ring-ring focus-visible:ring-2">
                      {t("执行记录", locale)}
                    </summary>
                    <ol className="mt-2 max-h-64 space-y-2 overflow-y-auto pr-1">
                      {task.runs.map((run) => (
                        <li
                          key={run.id}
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
                          {run.sessionId && sessions.some(({ id }) => id === run.sessionId) && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                if (run.sessionId) {
                                  setView("chat");
                                  void loadSession(run.sessionId, true, true);
                                }
                              }}
                            >
                              {t("打开会话", locale)}
                            </Button>
                          )}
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
