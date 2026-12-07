// @env node
import type { BrowserWindow, Notification } from "electron";

import type { Locale, PermissionDecision, RunRef, SessionMeta } from "../../shared/contract";
import type { BackgroundCommandResult } from "../../shared/task-notifications";

export type NoticeKind =
  | "approval"
  | "plan"
  | "success"
  | "failed"
  | "background-command-success"
  | "background-command-failed";

export type NotificationPermissionDecision = Extract<PermissionDecision, "once" | "deny">;

export interface ApprovalAction {
  run: RunRef;
  requestId: string;
  summary: string;
}

export interface PendingApproval {
  sessionId: string;
  requests: Set<string>;
  announced: boolean;
  action?: ApprovalAction;
}

export interface ActiveNotice {
  kind: NoticeKind;
  notification: Notification;
  action?: ApprovalAction;
}

export interface TaskNotificationOptions {
  enabled: boolean;
  historyFile?: string;
  getWindow(): BrowserWindow | undefined;
  getLocale(): Locale;
  getVisibleSessionId(): string | null;
  getSession(id: string): SessionMeta | null;
  setUnread(id: string, unread: boolean): void;
  openSession(id: string, command?: BackgroundCommandResult): void;
  respondPermission(run: RunRef, requestId: string, decision: NotificationPermissionDecision): void;
  onHistoryChanged?(): void;
  reportError(action: "show" | "open" | "unread" | "respond" | "history"): void;
}
