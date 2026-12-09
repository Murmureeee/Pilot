// @env browser
// 命令面板条目模型与过滤（纯函数，NFR-6 测试覆盖）。
import type {
  ActiveRun,
  SessionMeta,
  SessionSearchHit,
  SessionSearchResults,
} from "@shared/contract";
import type { NotificationHistoryEntry } from "@shared/task-notifications";

import type { AgentUiState } from "../adapters/agent-events";
import type { PendingActionTarget, SettingsSection, WorkbenchCommand } from "./types";

export type PaletteTab =
  | "all"
  | "action"
  | "project"
  | "chat"
  | "pending"
  | "notifications"
  | "settings";

export interface PaletteEntry {
  kind: Exclude<PaletteTab, "all">;
  id: string;
  label: string;
  detail?: string;
  terms?: readonly string[];
  command?: WorkbenchCommand;
  section?: SettingsSection;
  settingTarget?: string;
  hit?: SessionSearchHit;
  findQuery?: string;
  pending?: PendingActionTarget;
  notification?: NotificationHistoryEntry;
}

export interface PaletteSearch {
  key: string;
  result?: SessionSearchResults;
  error?: string;
}

export const PALETTE_TABS: { value: PaletteTab; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "action", label: "操作" },
  { value: "project", label: "项目" },
  { value: "chat", label: "聊天" },
  { value: "pending", label: "待处理" },
  { value: "notifications", label: "通知历史" },
  { value: "settings", label: "设置" },
];

function pendingActionForSession(
  session: SessionMeta,
  run?: ActiveRun,
): PendingActionTarget | undefined {
  if (session.archived) return undefined;
  if (run?.status === "waiting_approval") {
    if (run.approvalKind === "question")
      return run.questionRequestId
        ? { kind: "question", sessionId: session.id, id: run.questionRequestId }
        : undefined;
    return {
      kind: run.approvalKind === "project_trust" ? "trust" : "approval",
      sessionId: session.id,
      id: run.runId,
    };
  }
  if (
    run ||
    session.lastRunResult === "interrupted" ||
    (session.lastRunResult === "failed" && !session.planMode?.revisionError)
  )
    return undefined;
  const proposal = session.planMode?.proposal;
  if (proposal) return { kind: "plan", sessionId: session.id, id: proposal.id };
}

export function listPendingActions(
  sessions: readonly SessionMeta[],
  activeRuns: readonly ActiveRun[],
): { session: SessionMeta; target: PendingActionTarget }[] {
  const runs = new Map(activeRuns.map((run) => [run.sessionId, run]));
  return sessions
    .flatMap((session) => {
      const target = pendingActionForSession(session, runs.get(session.id));
      return target ? [{ session, target }] : [];
    })
    .sort(
      (a, b) =>
        Number(a.target.kind === "plan") - Number(b.target.kind === "plan") ||
        b.session.updatedAt - a.session.updatedAt,
    );
}

export function pendingActionFocusSelector(
  state: Pick<
    AgentUiState,
    | "sessionId"
    | "sessions"
    | "activeRuns"
    | "status"
    | "pendingPermissions"
    | "pendingQuestion"
    | "pendingProjectTrust"
    | "failedRun"
    | "interruptedRun"
  >,
  target: PendingActionTarget,
): string | undefined {
  if (state.sessionId !== target.sessionId) return undefined;
  const session = state.sessions.find(({ id }) => id === target.sessionId);
  const run = state.activeRuns.find(({ sessionId }) => sessionId === target.sessionId);
  const current = session && pendingActionForSession(session, run);
  if (current?.id !== target.id || current.kind !== target.kind) return undefined;
  if (target.kind === "plan") {
    return state.status === "idle" && !state.failedRun && !state.interruptedRun
      ? "[data-plan-review]"
      : undefined;
  }
  if (state.status !== "waiting_approval") return undefined;
  if (target.kind === "question")
    return state.pendingQuestion?.requestId === target.id ? "[data-question-card]" : undefined;
  if (target.kind === "trust")
    return state.pendingProjectTrust ? "[data-project-trust-card]" : undefined;
  if (
    target.permissionRequestId &&
    state.pendingPermissions[0]?.requestId !== target.permissionRequestId
  )
    return undefined;
  return state.pendingPermissions.length ? "[data-permission-card]" : undefined;
}

export function filterEntries(
  entries: PaletteEntry[],
  query: string,
  tab: PaletteTab,
): PaletteEntry[] {
  const q = query.trim().normalize("NFKC").toLowerCase();
  return entries.filter((entry) => {
    if (tab !== "all" && entry.kind !== tab) return false;
    if (q.length === 0) return true;
    return [entry.label, ...(entry.terms ?? [])].some((text) =>
      text.normalize("NFKC").toLowerCase().includes(q),
    );
  });
}
