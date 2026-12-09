// @env browser
import type { ActiveRun, SessionMeta, VerificationRun } from "@shared/contract";
import type { ScheduledTask } from "@shared/scheduled-tasks";
import type { NotificationHistoryEntry } from "@shared/task-notifications";

import {
  MCP_FAILURE_LABELS,
  MODEL_FAILURE_LABELS,
  SESSION_STATUS_LABELS,
  VERIFICATION_LABELS,
} from "../../lib/constants";
import { listPendingActions } from "../../lib/palette";
import { sidebarProjectDirectory } from "../../lib/sidebar";
import type { TaskOverviewRow, TaskState } from "./types";

export function taskRows(
  sessions: readonly SessionMeta[],
  runs: readonly ActiveRun[],
  notifications: readonly NotificationHistoryEntry[],
  verifications: readonly VerificationRun[],
  schedules: readonly ScheduledTask[],
): TaskOverviewRow[] {
  const bySession = new Map(sessions.map((session) => [session.id, session]));
  const active = new Map(runs.map((run) => [run.sessionId, run]));
  const pending = new Map(
    listPendingActions(sessions, runs).map(({ session, target }) => [session.id, target]),
  );
  const scheduledSessions = new Set(
    schedules.flatMap((task) =>
      task.runs.flatMap(({ sessionId }) => (sessionId ? [sessionId] : [])),
    ),
  );
  const rows = new Map<string, TaskOverviewRow>();
  const revealedRuns = new Set<string>();
  const add = (row: TaskOverviewRow): void => {
    if (!rows.has(row.id)) rows.set(row.id, row);
  };
  const agentId = (sessionId: string, runId?: string): string =>
    JSON.stringify(["agent", sessionId, runId]);

  for (const session of sessions) {
    if (scheduledSessions.has(session.id)) continue;
    const run = active.get(session.id);
    const request = pending.get(session.id);
    const state = request ? "pending" : run ? "running" : session.lastRunResult;
    if (!state) continue;
    const runId =
      run?.runId ?? (request?.kind === "plan" ? request.id : session.lastTask?.agentRunId);
    const project = sidebarProjectDirectory(session);
    const directory = run
      ? run.workingDirectory
      : request?.kind === "plan"
        ? (session.planMode?.proposal?.workingDirectory ?? null)
        : (session.workingDirectory ?? null);
    add({
      id: agentId(session.id, runId),
      sessionId: session.id,
      runId,
      title: session.title,
      detail:
        request?.kind === "trust"
          ? "等待确认项目信任"
          : request
            ? SESSION_STATUS_LABELS[request.kind]
            : undefined,
      directory,
      project,
      state,
      at: session.updatedAt,
      availability: session.archived ? "archived" : "active",
      target: { kind: "agent", pending: request },
    });
  }

  for (const item of notifications.toSorted((a, b) => b.updatedAt - a.updatedAt)) {
    if (item.status !== "finished" && item.status !== "interrupted") continue;
    if (scheduledSessions.has(item.sessionId) && !item.command) continue;
    const state =
      item.command?.result ??
      (item.status === "interrupted"
        ? "interrupted"
        : item.kind === "success" || item.kind === "failed"
          ? item.kind
          : undefined);
    if (!state) continue;
    const session = bySession.get(item.sessionId);
    const directory =
      item.workingDirectory === undefined
        ? (session?.workingDirectory ?? null)
        : item.workingDirectory;
    const id =
      item.command || item.recovery?.kind === "mcp" ? item.id : agentId(item.sessionId, item.runId);
    const previous = rows.get(id);
    if (revealedRuns.has(id) || (previous && previous.state !== state)) continue;
    revealedRuns.add(id);
    const recovery = item.recovery;
    const detail =
      recovery?.kind === "model"
        ? MODEL_FAILURE_LABELS[recovery.reason]
        : recovery?.kind === "mcp"
          ? recovery.reason === "unknown"
            ? "上次 MCP 调用的结果未知。确认后才能重试。"
            : MCP_FAILURE_LABELS[recovery.reason]
          : item.command
            ? "后台命令"
            : undefined;
    rows.set(id, {
      id,
      sessionId: item.sessionId,
      runId: item.runId,
      title: session?.title ?? item.title,
      detail,
      exitCode: item.command?.exitCode,
      ...(item.recovery && { recovery: item.recovery }),
      directory:
        item.workingDirectory === undefined ? (previous?.directory ?? directory) : directory,
      project: session ? sidebarProjectDirectory(session) : directory,
      state,
      at: previous?.at ?? item.updatedAt,
      availability: item.availability,
      target: { kind: "notification", id: item.id },
    });
  }

  for (const run of verifications) {
    const session = bySession.get(run.sessionId);
    if (!session) continue;
    add({
      id: JSON.stringify(["verification", run.sessionId, run.runId]),
      sessionId: run.sessionId,
      runId: run.runId,
      title: session.title,
      detail: VERIFICATION_LABELS[run.kind],
      exitCode: run.exitCode ?? undefined,
      directory: run.workingDirectory,
      project: sidebarProjectDirectory(session),
      state: run.status === "stopping" ? "running" : run.status,
      at: run.startedAt,
      availability: session.archived ? "archived" : "active",
      target: { kind: "verification", runId: run.runId },
    });
  }

  for (const task of schedules) {
    for (const run of task.runs) {
      const session = run.sessionId ? bySession.get(run.sessionId) : undefined;
      add({
        id: JSON.stringify(["schedule", task.id, run.id]),
        sessionId: run.sessionId,
        runId: run.id,
        title: task.title,
        detail: run.status === "missed" ? "已错过" : "定时任务",
        directory: task.directory,
        project: task.directory,
        state: run.status === "missed" ? "interrupted" : run.status,
        at: run.at,
        availability: session?.archived ? "archived" : "active",
        target: { kind: "schedule", runId: run.id },
      });
    }
  }

  return [...rows.values()].sort((a, b) => priority(a.state) - priority(b.state) || b.at - a.at);
}

function priority(state: TaskState): number {
  return state === "pending" ? 0 : state === "running" ? 1 : 2;
}
