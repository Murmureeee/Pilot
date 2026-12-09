// @env browser
import { ArrowUpRightIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type JSX, type RefObject } from "react";

import { workerState } from "@renderer/components/ai/worker-sessions-dialog";
import { Alert, AlertDescription } from "@renderer/components/ui/alert";
import { Badge } from "@renderer/components/ui/badge";
import { Button } from "@renderer/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@renderer/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { useWorkerLinks } from "@renderer/hooks/use-worker-links";
import { showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { sidebarProjectDirectory } from "@renderer/lib/sidebar";
import { useAgentStore } from "@renderer/stores/agent";
import { ScheduledTaskControls } from "@renderer/views/settings/ScheduledTaskSettings";
import { LOCALE_DETAILS } from "@shared/constants";
import type { VerificationRun } from "@shared/contract";
import type { SessionGoalStatus } from "@shared/goals";
import type { ScheduledTask } from "@shared/scheduled-tasks";
import type { NotificationHistoryEntry } from "@shared/task-notifications";

import { taskRows } from "./task-rows";
import type { TaskOverviewRow, TaskState } from "./types";

const states = {
  all: "全部状态",
  pending: "待处理",
  running: "运行中",
  interrupted: "已中断",
  success: "成功",
  failed: "失败",
  stopped: "已停止",
} satisfies Record<TaskState | "all", string>;
const RESULT_LIMIT = 60;

function OverviewWorkers({
  directory,
  onOpen,
}: {
  directory?: string;
  onOpen(sessionId: string): void;
}): JSX.Element {
  const locale = useLocale();
  const { links, error, refresh } = useWorkerLinks(true);
  const sessions = useAgentStore((state) => state.sessions);
  const active = useAgentStore((state) => state.activeRuns);
  const visible = links.filter(
    (link) => directory === undefined || link.projectDirectory === directory,
  );
  return (
    <>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>
            {localizeError(error, locale)}
            <Button size="xs" variant="outline" onClick={refresh}>
              {t("重试", locale)}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {!visible.length && !error && (
        <output className="block py-6 text-center text-muted-foreground">
          {t("没有关联的工作会话", locale)}
        </output>
      )}
      <ul className="divide-y divide-border">
        {visible.map((link) => {
          const worker = sessions.find(({ id }) => id === link.workerSessionId);
          const parent = sessions.find(({ id }) => id === link.parentSessionId);
          const status = active.find(({ sessionId }) => sessionId === link.workerSessionId)?.status;
          return (
            <li key={link.id}>
              <Button
                variant="ghost"
                className="h-auto min-h-11 w-full justify-between px-2 py-2 text-left whitespace-normal"
                data-overview-worker={link.workerSessionId}
                disabled={!parent && !worker}
                onClick={() => onOpen(parent?.id ?? link.workerSessionId)}
              >
                <span className="grid min-w-0 gap-1">
                  <span className="truncate">
                    {link.workerTitle} · {link.parentTitle}
                  </span>
                  <span className="text-xs wrap-anywhere text-muted-foreground">
                    {link.workingDirectory}
                  </span>
                </span>
                <Badge variant="outline" className="max-w-40">
                  {t(workerState(link, worker, status), locale)}
                </Badge>
              </Button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

const goalLabels: Record<SessionGoalStatus, string> = {
  active: "进行中",
  paused: "已暂停",
  completed: "已确认完成",
};

function OverviewGoals({
  directory,
  onOpen,
}: {
  directory?: string;
  onOpen(sessionId: string, id: string): void;
}): JSX.Element {
  const locale = useLocale();
  const sessions = useAgentStore((state) => state.sessions);
  const goals = sessions
    .filter((session) => directory === undefined || sidebarProjectDirectory(session) === directory)
    .flatMap((session) => (session.goals ?? []).map((goal) => ({ session, goal })))
    .sort(
      (a, b) =>
        Number(a.goal.status === "completed") - Number(b.goal.status === "completed") ||
        b.goal.updatedAt - a.goal.updatedAt,
    );
  return goals.length ? (
    <ul className="divide-y divide-border">
      {goals.map(({ goal, session }) => (
        <li key={goal.id}>
          <Button
            variant="ghost"
            data-overview-goal={goal.id}
            data-goal-status={goal.status}
            className="h-auto min-h-11 w-full justify-between px-2 py-2 text-left whitespace-normal"
            onClick={() => onOpen(session.id, goal.id)}
          >
            <span className="grid min-w-0 gap-1">
              <span className="truncate">{session.title}</span>
              <span className="text-xs wrap-anywhere text-muted-foreground">
                {goal.workingDirectory ?? t("未关联项目", locale)}
              </span>
            </span>
            <Badge variant="outline">{t(goalLabels[goal.status], locale)}</Badge>
          </Button>
        </li>
      ))}
    </ul>
  ) : (
    <output className="block py-6 text-center text-muted-foreground">
      {t("没有匹配的目标", locale)}
    </output>
  );
}

function TaskActivity({
  directory,
  onSelect,
}: {
  directory?: string;
  onSelect(row: TaskOverviewRow, settings?: true): void;
}): JSX.Element {
  const locale = useLocale();
  const sessions = useAgentStore((state) => state.sessions);
  const active = useAgentStore((state) => state.activeRuns);
  const [status, setStatus] = useState<TaskState | "all">("all");
  const [notifications, setNotifications] = useState<NotificationHistoryEntry[]>([]);
  const [verifications, setVerifications] = useState<VerificationRun[]>([]);
  const [schedules, setSchedules] = useState<ScheduledTask[]>([]);
  const [error, setError] = useState("");
  const [loadedAttempt, setLoadedAttempt] = useState(-1);
  const [attempt, setAttempt] = useState(0);
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(LOCALE_DETAILS[locale].htmlLang, {
        dateStyle: "short",
        timeStyle: "short",
      }),
    [locale],
  );

  useEffect(() => {
    let current = true;
    let notificationRequest = 0;
    const failures = new Map<string, string>();
    function read<T>(
      source: string,
      request: Promise<T>,
      receive: (value: T) => void,
    ): Promise<void> {
      return request.then(
        (value) => {
          if (!current) return;
          failures.delete(source);
          receive(value);
          setError(failures.values().next().value ?? "");
        },
        (cause: unknown) => {
          if (!current) return;
          failures.set(source, cause instanceof Error ? cause.message : String(cause));
          setError(failures.values().next().value ?? "");
        },
      );
    }
    const refreshNotifications = (): Promise<void> => {
      const request = ++notificationRequest;
      return read("notifications", window.pi.taskNotificationHistory(), (items) => {
        if (request === notificationRequest) setNotifications(items);
      });
    };
    let scheduleReading = false;
    const refreshSchedules = async (): Promise<void> => {
      if (scheduleReading) return;
      scheduleReading = true;
      await read("schedules", window.pi.scheduledTasksList(), setSchedules);
      scheduleReading = false;
    };
    const updated = new Map<string, VerificationRun>();
    const unsubscribe = window.pi.onAgentEvent((event) => {
      if (event.type === "notification_history_changed") void refreshNotifications();
      if (event.type !== "verification_updated") return;
      const { output: _output, truncated: _truncated, ...run } = event.result;
      const key = run.sessionId + ":" + run.runId;
      if (updated.get(key)?.status === run.status) return;
      updated.set(key, run);
      setVerifications((items) => [
        run,
        ...items.filter((item) => item.runId !== run.runId || item.sessionId !== run.sessionId),
      ]);
    });
    void Promise.all([
      refreshNotifications(),
      read("verifications", window.pi.sessionRecentVerifications(), (items) =>
        setVerifications([
          ...updated.values(),
          ...items.filter((item) => !updated.has(item.sessionId + ":" + item.runId)),
        ]),
      ),
      refreshSchedules(),
    ]).then(() => {
      if (current) setLoadedAttempt(attempt);
    });
    const timer = window.setInterval(() => void refreshSchedules(), 2_000);
    return () => {
      current = false;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [attempt]);

  const rows = useMemo(
    () =>
      taskRows(sessions, active, notifications, verifications, schedules)
        .filter(
          (row) =>
            (directory === undefined || row.project === directory) &&
            (status === "all" || row.state === status),
        )
        .filter(
          (row, index) =>
            index < RESULT_LIMIT || row.state === "pending" || row.state === "running",
        ),
    [sessions, active, notifications, verifications, schedules, directory, status],
  );

  return (
    <>
      <Select value={status} onValueChange={(value) => setStatus(value as TaskState | "all")}>
        <SelectTrigger data-task-status-filter aria-label={t("任务状态", locale)} size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {Object.entries(states).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {t(label, locale)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {error && (
        <Alert variant="destructive" className="mt-3" role="alert">
          <AlertDescription>
            {t("任务记录读取失败。", locale)} {localizeError(error, locale)}
            <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
              {t("重试", locale)}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {!error && rows.length === 0 && (
        <output className="block py-6 text-center text-muted-foreground">
          {t(loadedAttempt !== attempt ? "正在读取任务记录…" : "没有匹配的任务", locale)}
        </output>
      )}
      <ul className="mt-2 divide-y divide-border" aria-label={t("任务记录", locale)}>
        {rows.map((row) => (
          <li
            key={row.id}
            data-task-row
            data-task-session={row.sessionId}
            data-task-run={row.runId}
            data-task-state={row.state}
            data-task-source={row.target.kind}
            data-task-directory={row.directory ?? ""}
            data-task-exit-code={row.exitCode}
            data-task-recovery={row.recovery?.reason}
          >
            <Button
              variant="ghost"
              className="h-auto min-h-11 w-full justify-between gap-2 px-2 py-2 text-left whitespace-normal"
              disabled={row.availability === "deleted"}
              onClick={() => onSelect(row)}
            >
              <span className="grid min-w-0 gap-0.5">
                <span className="truncate">{row.title}</span>
                <span className="text-xs break-all text-muted-foreground">
                  {row.directory ?? t("未关联项目", locale)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {[
                    row.detail && t(row.detail, locale),
                    row.exitCode !== undefined && t("退出码 {0}", locale, [row.exitCode]),
                    row.availability !== "active" &&
                      t(row.availability === "archived" ? "聊天已归档" : "聊天已删除", locale),
                    date.format(row.at),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <Badge variant={row.state === "failed" ? "destructive" : "outline"}>
                  {t(states[row.state], locale)}
                </Badge>
                <ArrowUpRightIcon aria-hidden="true" />
              </span>
            </Button>
            {row.recovery &&
              row.recovery.reason !== "unknown" &&
              row.availability !== "deleted" && (
                <div className="flex flex-wrap px-2 pb-2">
                  <Button
                    variant="outline"
                    size="xs"
                    data-task-recovery-settings
                    onClick={() => onSelect(row, true)}
                  >
                    {t(
                      row.recovery.kind === "model" ? "打开模型设置" : "打开 MCP 服务设置",
                      locale,
                    )}
                  </Button>
                </div>
              )}
          </li>
        ))}
      </ul>
    </>
  );
}

export function TaskOverview({
  open,
  onOpenChange,
  opener,
  project,
  onSelect,
  onOpenSession,
  onOpenGoal,
  onOpenWorkers,
  onOpenSettings,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  opener: RefObject<HTMLButtonElement | null>;
  project: string | null;
  onSelect(row: TaskOverviewRow, settings?: true): Promise<void>;
  onOpenSession(sessionId: string): Promise<void>;
  onOpenGoal(sessionId: string, id: string): Promise<void>;
  onOpenWorkers(sessionId: string): Promise<void>;
  onOpenSettings(): void;
}): JSX.Element {
  const locale = useLocale();
  const [scope, setScope] = useState("all");
  const [tab, setTab] = useState<"activity" | "schedule" | "goals" | "workers">("activity");
  const [historyRunId, setHistoryRunId] = useState<string>();
  const closeAction = useRef<() => void | Promise<void>>(undefined);
  const select = (row: TaskOverviewRow, settings?: true): void => {
    if (row.target.kind === "schedule") {
      setHistoryRunId(row.target.runId);
      setTab("schedule");
      return;
    }
    closeAction.current = () => onSelect(row, settings);
    onOpenChange(false);
  };
  const close = (): void => {
    setTab("activity");
    setHistoryRunId(undefined);
    const action = closeAction.current;
    closeAction.current = undefined;
    if (action)
      void Promise.resolve()
        .then(action)
        .catch((cause: unknown) => showFeedbackError("无法打开任务。", cause));
  };
  const directory = scope === "current" ? (project ?? undefined) : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        data-task-overview
        layout="scrollable"
        className="sm:max-w-2xl"
        closeLabel={t("关闭", locale)}
        finalFocus={opener}
        showOperationFeedback
      >
        <DialogHeader>
          <DialogTitle>{t("任务总览", locale)}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto p-0.5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Select
              value={project ? scope : "all"}
              onValueChange={(value) => setScope(value ?? "all")}
            >
              <SelectTrigger size="sm" data-task-scope aria-label={t("项目范围", locale)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">{t("全部项目", locale)}</SelectItem>
                  <SelectItem value="current" disabled={!project}>
                    {t("当前项目", locale)}
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={tab === "activity"}
              onClick={() => setTab("activity")}
            >
              {t("任务记录", locale)}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={tab === "schedule"}
              onClick={() => {
                setHistoryRunId(undefined);
                setTab("schedule");
              }}
            >
              {t("定时任务", locale)}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={tab === "goals"}
              onClick={() => setTab("goals")}
            >
              {t("目标", locale)}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={tab === "workers"}
              onClick={() => setTab("workers")}
            >
              {t("工作会话", locale)}
            </Button>
          </div>
          {open &&
            (tab === "activity" ? (
              <TaskActivity directory={directory} onSelect={select} />
            ) : tab === "goals" ? (
              <OverviewGoals
                directory={directory}
                onOpen={(sessionId, id) => {
                  closeAction.current = () => onOpenGoal(sessionId, id);
                  onOpenChange(false);
                }}
              />
            ) : tab === "workers" ? (
              <OverviewWorkers
                directory={directory}
                onOpen={(id) => {
                  closeAction.current = () => onOpenWorkers(id);
                  onOpenChange(false);
                }}
              />
            ) : (
              <ScheduledTaskControls
                directory={directory}
                historyRunId={historyRunId}
                onOpenSession={(sessionId) => {
                  closeAction.current = () => onOpenSession(sessionId);
                  onOpenChange(false);
                }}
                onOpenSettings={() => {
                  closeAction.current = onOpenSettings;
                  onOpenChange(false);
                }}
              />
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
