// @env node
import { Notification, type BrowserWindow } from "electron";

import type { RunRef, UiAgentEvent } from "../../shared/contract";
import type {
  BackgroundCommandResult,
  NotificationHistoryEntry,
} from "../../shared/task-notifications";
import {
  APPROVAL_ACTIONS,
  APPROVAL_DECISIONS,
  APPROVAL_SUMMARY_LIMIT,
  REVIEW_APPROVAL_LABELS,
  TASK_NOTICE_TITLES,
  WINDOWS_APPROVAL_TITLES,
} from "./constants";
import { notificationTitle, TaskNotificationHistory } from "./history";
import type {
  ActiveNotice,
  ApprovalAction,
  NoticeKind,
  PendingApproval,
  TaskNotificationOptions,
} from "./types";
import { windowsToastOptions } from "./windows-toast";

function approvalAction(
  event: Extract<UiAgentEvent, { type: "permission_request" | "project_trust_request" }>,
): ApprovalAction | undefined {
  if (
    event.type !== "permission_request" ||
    event.danger ||
    event.mcp?.retryUnknown ||
    (event.position?.total ?? 1) > 1
  )
    return;
  const target = event.command ?? event.file?.path ?? event.web?.domain;
  // Parameter bodies and file contents belong in the approval card.
  const summary = target ? `${event.label} · ${target}` : event.label;
  if (!summary.trim() || summary.length > APPROVAL_SUMMARY_LIMIT || /[\r\n]/u.test(summary)) return;
  return { run: event.run, requestId: event.requestId, summary };
}

export class TaskNotifications {
  private enabled: boolean;
  private readonly taskHistory: TaskNotificationHistory;
  private readonly approvals = new Map<string, PendingApproval>();
  private readonly notices = new Map<string, ActiveNotice>();
  private flashing?: { window: BrowserWindow; sessionIds: Set<string> };

  constructor(private readonly options: TaskNotificationOptions) {
    this.enabled = options.enabled;
    this.taskHistory = new TaskNotificationHistory(options);
  }

  history(): NotificationHistoryEntry[] {
    return this.taskHistory.list();
  }

  revealHistory(id: string): void {
    const entry = this.taskHistory.revealableEntry(id);
    if (!entry) return;
    this.closeNotice(entry.sessionId);
    this.stopFlash();
    this.openSession(entry.sessionId, entry.command);
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (enabled) this.sync();
    else this.clearNotices();
  }

  watchWindow(window: BrowserWindow): void {
    window.on("focus", () => {
      this.stopFlash();
      this.sync();
    });
    window.on("blur", () => this.sync());
    window.on("minimize", () => this.sync());
    window.webContents.on("did-stop-loading", () => this.sync());
  }

  sync(): void {
    const visible = this.options.getVisibleSessionId();
    if (visible) {
      this.markUnread(visible, false);
      this.clearSessionFlash(visible);
    }
    for (const approval of this.approvals.values()) this.announceApproval(approval, visible);
  }

  handleEvent(event: UiAgentEvent): void {
    this.taskHistory.handleEvent(event);
    if (event.type === "snapshot") {
      this.sync();
      return;
    }
    if (event.type === "sessions") {
      for (const [id, notice] of this.notices) {
        const session = this.options.getSession(id);
        if (
          !session ||
          (notice.kind === "plan" && (!session.planMode?.proposal || session.archived))
        ) {
          this.closeNotice(id);
          this.clearSessionFlash(id);
        }
      }
      return;
    }
    if (!("run" in event)) return;
    const { runId, sessionId } = event.run;
    if (event.type === "run_started") {
      this.closeNotice(sessionId);
      this.clearSessionFlash(sessionId);
    }
    if (event.type === "permission_request" || event.type === "project_trust_request") {
      const approval = this.approvals.get(runId) ?? {
        sessionId,
        requests: new Set(),
        announced: false,
        action: approvalAction(event),
      };
      approval.requests.add(event.requestId);
      this.approvals.set(runId, approval);
      if (approval.requests.size > 1 && approval.action) {
        const action = approval.action;
        approval.action = undefined;
        if (this.notices.get(sessionId)?.action === action) this.show(sessionId, "approval");
      }
      this.announceApproval(approval, this.options.getVisibleSessionId());
    }
    if (event.type === "permission_resolved" || event.type === "project_trust_resolved") {
      const approval = this.approvals.get(runId);
      if (approval?.requests.delete(event.requestId) && approval.requests.size === 0)
        this.clearApproval(runId, sessionId);
    }
    if (event.type === "status" && event.status === "idle") {
      this.clearApproval(runId, sessionId);
      if (sessionId === this.options.getVisibleSessionId()) return;
      if (event.result === "success") this.markUnread(sessionId, true);
      if (this.enabled && (event.result === "success" || event.result === "failed")) {
        const proposal = this.options.getSession(sessionId)?.planMode?.proposal;
        this.show(sessionId, event.result === "success" && proposal ? "plan" : event.result);
      }
    }
  }

  handleBackgroundCommand(run: RunRef, command: BackgroundCommandResult): void {
    if (!this.taskHistory.recordBackgroundCommand(run, command)) return;
    const { runId, sessionId } = run;
    if (
      !this.enabled ||
      sessionId === this.options.getVisibleSessionId() ||
      this.approvals.has(runId)
    )
      return;
    this.show(sessionId, `background-command-${command.result}`, undefined, command);
  }

  dispose(): void {
    this.enabled = false;
    this.approvals.clear();
    this.clearNotices();
  }

  private announceApproval(approval: PendingApproval, visible: string | null): void {
    if (!this.enabled || approval.announced || approval.sessionId === visible) return;
    approval.announced = true;
    this.show(approval.sessionId, "approval", approval.action);
  }

  private markUnread(id: string, unread: boolean): void {
    const session = this.options.getSession(id);
    if (!session || Boolean(session.unread) === unread) return;
    try {
      this.options.setUnread(id, unread);
    } catch {
      this.options.reportError("unread");
    }
  }

  private show(
    id: string,
    kind: NoticeKind,
    action?: ApprovalAction,
    command?: BackgroundCommandResult,
  ): void {
    const session = this.options.getSession(id);
    if (!session) return;
    this.closeNotice(id);
    const window = this.options.getWindow();
    if (process.platform === "win32" && window && !window.isDestroyed()) {
      if (this.flashing?.window !== window) {
        this.stopFlash();
        window.flashFrame(true);
        this.flashing = { window, sessionIds: new Set() };
      }
      this.flashing.sessionIds.add(id);
    }
    try {
      if (!Notification.isSupported()) return;
      const locale = this.options.getLocale();
      const title = TASK_NOTICE_TITLES[locale][kind];
      const sessionTitle = notificationTitle(session);
      const body = action ? `${sessionTitle}\n${action.summary}` : sessionTitle;
      const actions = action
        ? APPROVAL_ACTIONS[locale]
        : kind === "approval"
          ? [{ type: "button" as const, text: REVIEW_APPROVAL_LABELS[locale] }]
          : undefined;
      const notification = new Notification({
        title,
        body,
        actions,
        ...(process.platform === "win32" &&
          windowsToastOptions(
            kind === "approval" ? WINDOWS_APPROVAL_TITLES[locale] : title,
            body,
            actions,
          )),
      });
      const notice: ActiveNotice = { kind, notification, action };
      this.notices.set(id, notice);
      const forget = (): void => {
        if (this.notices.get(id) === notice) this.notices.delete(id);
      };
      notification.on("close", (details) => {
        // Windows keeps timed-out banners clickable in Notification Center.
        if (details.reason !== "timedOut") forget();
      });
      notification.once("failed", () => {
        forget();
        this.options.reportError("show");
      });
      const reveal = (): void => {
        if (this.notices.get(id) !== notice) return;
        this.closeNotice(id);
        this.stopFlash();
        this.openSession(id, command);
      };
      if (kind === "approval") {
        notification.on("action", ({ actionIndex }) => {
          if (!action) {
            if (actionIndex === 0) reveal();
            return;
          }
          const decision = APPROVAL_DECISIONS[actionIndex];
          if (
            !decision ||
            this.notices.get(id) !== notice ||
            this.approvals.get(action.run.runId)?.action !== action
          )
            return;
          this.closeNotice(id);
          this.clearSessionFlash(id);
          try {
            this.options.respondPermission(action.run, action.requestId, decision);
          } catch {
            this.options.reportError("respond");
            this.openSession(id);
          }
        });
      }
      notification.once("click", reveal);
      notification.show();
    } catch {
      this.notices.delete(id);
      this.options.reportError("show");
    }
  }

  private openSession(id: string, command?: BackgroundCommandResult): void {
    try {
      if (command) this.options.openSession(id, command);
      else this.options.openSession(id);
    } catch {
      this.options.reportError("open");
    }
  }

  private clearApproval(runId: string, id: string): void {
    if (!this.approvals.delete(runId)) return;
    if (this.notices.get(id)?.kind === "approval") this.closeNotice(id);
    this.clearSessionFlash(id);
  }

  private clearSessionFlash(id: string): void {
    if (this.flashing?.sessionIds.delete(id) && !this.flashing.sessionIds.size) this.stopFlash();
  }

  private stopFlash(): void {
    const flashing = this.flashing;
    this.flashing = undefined;
    if (flashing && !flashing.window.isDestroyed()) flashing.window.flashFrame(false);
  }

  private closeNotice(id: string): void {
    const notice = this.notices.get(id);
    this.notices.delete(id);
    notice?.notification.close();
  }

  private clearNotices(): void {
    for (const id of this.notices.keys()) this.closeNotice(id);
    this.stopFlash();
  }
}
