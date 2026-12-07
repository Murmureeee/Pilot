import { describe, expect, it } from "vitest";

import { initialAgentUiState } from "../src/renderer/src/adapters/agent-events";
import {
  filterEntries,
  listPendingActions,
  pendingActionFocusSelector,
  type PaletteEntry,
} from "../src/renderer/src/lib/palette";
import { relativeTime } from "../src/renderer/src/lib/relative-time";
import type { ActiveRun, PlanMode, SessionMeta } from "../src/shared/contract";

const ENTRIES: PaletteEntry[] = [
  { kind: "action", id: "new-chat", label: "新聊天", detail: "Ctrl+N" },
  { kind: "action", id: "open-settings", label: "打开设置" },
  { kind: "chat", id: "s1", label: "设置5分钟后关机", detail: "5 分钟前" },
  { kind: "chat", id: "s2", label: "配置开发环境", detail: "1 小时前" },
];

describe("filterEntries", () => {
  it("returns everything on empty query with tab=all", () => {
    expect(filterEntries(ENTRIES, "", "all")).toHaveLength(4);
  });

  it("filters by label substring (case-insensitive)", () => {
    expect(filterEntries(ENTRIES, "设置", "all").map((e) => e.id)).toEqual(["open-settings", "s1"]);
    expect(filterEntries(ENTRIES, "CTRL", "all")).toHaveLength(0); // 只匹配 label
  });

  it("tab=actions keeps only actions", () => {
    const result = filterEntries(ENTRIES, "", "action");
    expect(result.every((e) => e.kind === "action")).toBe(true);
    expect(result).toHaveLength(2);
  });

  it("tab=chats keeps only chats", () => {
    const result = filterEntries(ENTRIES, "", "chat");
    expect(result.every((e) => e.kind === "chat")).toBe(true);
    expect(result).toHaveLength(2);
  });

  it("combines query with tab filter", () => {
    const result = filterEntries(ENTRIES, "开发", "chat");
    expect(result.map((e) => e.id)).toEqual(["s2"]);
  });

  it("finds slash commands, project paths and settings keywords in their categories", () => {
    const entries: PaletteEntry[] = [
      { kind: "action", id: "clear", label: "New chat", terms: ["/clear"] },
      { kind: "project", id: "p1", label: "Pilot", terms: ["D:/clients/Pilot"] },
      { kind: "settings", id: "persona", label: "Personalization", terms: ["Prompt templates"] },
    ];
    expect(filterEntries(entries, "/CLEAR", "all").map(({ id }) => id)).toEqual(["clear"]);
    expect(filterEntries(entries, "clients", "project").map(({ id }) => id)).toEqual(["p1"]);
    expect(filterEntries(entries, "templates", "settings").map(({ id }) => id)).toEqual([
      "persona",
    ]);
    expect(filterEntries(entries, "/clear", "chat")).toEqual([]);
  });
});

describe("pending palette actions", () => {
  const planMode: PlanMode = {
    executionMode: "standard",
    proposal: { id: "saved-plan", markdown: "A plan", workingDirectory: "E:/plan" },
  };
  const approval: ActiveRun = {
    sessionId: "approval",
    runId: "approval-run",
    workingDirectory: "E:/approval",
    status: "waiting_approval",
  };
  const trust: ActiveRun = {
    sessionId: "trust",
    runId: "trust-run",
    workingDirectory: "E:/trust",
    status: "waiting_approval",
    approvalKind: "project_trust",
  };

  const chat = (id: string, updatedAt: number): SessionMeta => ({
    id,
    title: id,
    createdAt: 1,
    updatedAt,
  });

  it("lists urgent actions across projects before saved plans and skips unavailable plans", () => {
    const sessions: SessionMeta[] = [
      { ...chat("plan", 100), planMode },
      chat(approval.sessionId, 10),
      chat(trust.sessionId, 20),
      { ...chat("archived", 5), planMode, archived: true },
      { ...chat("interrupted", 4), planMode, lastRunResult: "interrupted" },
      { ...chat("failed", 3), planMode, lastRunResult: "failed" },
      { ...chat("planning", 2), planMode },
    ];
    expect(
      listPendingActions(sessions, [
        approval,
        trust,
        { ...approval, sessionId: "planning", status: "streaming" },
      ]).map(({ target }) => target),
    ).toEqual([
      { kind: "trust", sessionId: "trust", id: "trust-run" },
      { kind: "approval", sessionId: "approval", id: "approval-run" },
      { kind: "plan", sessionId: "plan", id: "saved-plan" },
    ]);
    expect(filterEntries([{ kind: "pending", id: "1", label: "待处理" }], "", "chat")).toEqual([]);
  });

  it("focuses the current waiting card and rejects stale runs or completed approvals", () => {
    const selected = {
      ...initialAgentUiState(),
      sessionId: "approval",
      sessions: [chat("approval", 1)],
      activeRuns: [approval],
      status: "waiting_approval" as const,
      pendingPermissions: [
        {
          type: "permission_request" as const,
          requestId: "permission",
          callId: "call",
          toolName: "bash",
          label: "Run command",
          inputSummary: "pnpm test",
          danger: false,
        },
      ],
    };
    const target = { kind: "approval", sessionId: "approval", id: "approval-run" } as const;
    expect(pendingActionFocusSelector(selected, target)).toBe("[data-permission-card]");
    expect(
      pendingActionFocusSelector({ ...selected, sessionId: "different" }, target),
    ).toBeUndefined();
    expect(
      pendingActionFocusSelector({ ...selected, pendingPermissions: [] }, target),
    ).toBeUndefined();
    expect(pendingActionFocusSelector(selected, { ...target, id: "stale" })).toBeUndefined();
  });

  it("opens the exact question listed for its chat", () => {
    const session = chat("question-chat", 1);
    const questionRun: ActiveRun = {
      ...approval,
      sessionId: session.id,
      approvalKind: "question",
      questionRequestId: "question-1",
    };
    const [{ target }] = listPendingActions([session], [questionRun]);
    expect(target).toEqual({ kind: "question", sessionId: session.id, id: "question-1" });
    const state = {
      ...initialAgentUiState(),
      status: "waiting_approval" as const,
      sessionId: session.id,
      sessions: [session],
      activeRuns: [questionRun],
      pendingQuestion: {
        type: "question_request" as const,
        requestId: "question-1",
        callId: "call",
        question: "Which file?",
        options: [],
      },
    };
    expect(pendingActionFocusSelector(state, target)).toBe("[data-question-card]");
    expect(
      pendingActionFocusSelector(
        { ...state, activeRuns: [{ ...questionRun, questionRequestId: "question-2" }] },
        target,
      ),
    ).toBeUndefined();
  });

  it("focuses a restored plan only at the version listed in the palette", () => {
    const session = { ...chat("plan", 1), planMode };
    const state = { ...initialAgentUiState(), sessionId: session.id, sessions: [session] };
    const target = { kind: "plan", sessionId: session.id, id: "saved-plan" } as const;
    expect(pendingActionFocusSelector(state, target)).toBe("[data-plan-review]");
    expect(pendingActionFocusSelector(state, { ...target, id: "older-plan" })).toBeUndefined();
  });

  it("keeps the original plan available after a revision fails", () => {
    const session: SessionMeta = {
      ...chat("plan", 1),
      lastRunResult: "failed",
      planMode: { ...planMode, revisionError: "No revision was proposed" },
    };
    const target = { kind: "plan", sessionId: session.id, id: "saved-plan" } as const;
    const state = { ...initialAgentUiState(), sessionId: session.id, sessions: [session] };
    expect(listPendingActions([session], [])).toEqual([{ session, target }]);
    expect(pendingActionFocusSelector(state, target)).toBe("[data-plan-review]");
  });
});

describe("relativeTime", () => {
  const now = Date.parse("2026-01-10T12:00:00Z");

  it("shows 刚刚 within a minute", () => {
    expect(relativeTime(now - 30_000, "zh", now)).toBe("刚刚");
  });

  it("shows minutes within an hour", () => {
    expect(relativeTime(now - 5 * 60_000, "zh", now)).toBe("5 分钟前");
  });

  it("shows hours within a day", () => {
    expect(relativeTime(now - 3 * 3_600_000, "zh", now)).toBe("3 小时前");
  });

  it("shows 昨天 within two days", () => {
    expect(relativeTime(now - 1.5 * 86_400_000, "zh", now)).toBe("昨天");
  });

  it("falls back to a date beyond two days", () => {
    expect(relativeTime(now - 10 * 86_400_000, "zh", now)).toMatch(/^\d{4}\/\d{1,2}\/\d{1,2}$/);
  });
});
