// @env browser
import type { PendingActionTarget } from "@renderer/lib/types";
import type { SessionRunResult } from "@shared/contract";
import type { NotificationHistoryEntry, TaskRecovery } from "@shared/task-notifications";

export type TaskState = "pending" | "running" | SessionRunResult;

export interface TaskOverviewRow {
  id: string;
  sessionId?: string;
  runId?: string;
  directory: string | null;
  project: string | null;
  title: string;
  detail?: string;
  exitCode?: number;
  state: TaskState;
  at: number;
  recovery?: TaskRecovery;
  availability: NotificationHistoryEntry["availability"];
  target:
    | { kind: "agent"; pending?: PendingActionTarget }
    | { kind: "verification"; runId: string }
    | { kind: "notification"; id: string }
    | { kind: "schedule"; runId: string };
}
