import { describe, expect, expectTypeOf, it } from "vitest";

import {
  applyAgentEvent,
  initialAgentUiState,
  type AgentUiState,
} from "../src/renderer/src/adapters/agent-events";
import type {
  AgentRunEvent,
  SessionMeta,
  TerminalEvent,
  UiAgentEvent,
  UiMessage,
} from "../src/shared/contract";

const run = { runId: "running-1", sessionId: "a" };
const timing = { runId: run.runId, startedAt: 1000 };

function initialRunUiState(): AgentUiState {
  return applyAgentEvent(
    { ...initialAgentUiState(), sessionId: run.sessionId },
    { type: "run_started", run: { ...run, status: "streaming", workingDirectory: "E:/a" } },
  );
}

function applyRunEvent(state: AgentUiState, event: AgentRunEvent): AgentUiState {
  return applyAgentEvent(state, { ...event, run });
}

describe("agent-events adapter", () => {
  it("applies sidebar mutations from the sessions event without resetting the active run", () => {
    const current = initialRunUiState();
    const sessions = [
      { id: run.sessionId, title: "Renamed", createdAt: 1, updatedAt: 2, pinned: true },
    ];
    const updated = applyAgentEvent(current, {
      type: "sessions",
      sessions,
      recentProjects: ["E:/a"],
    });
    expect(updated).toEqual({ ...current, sessions, recentProjects: ["E:/a"] });
    expect(updated.messages).toBe(current.messages);
    expect(updated.activeRuns).toBe(current.activeRuns);
    expect(updated.usage).toBe(current.usage);
  });

  it("keeps task recovery telemetry out of chat messages and usage", () => {
    const current = initialRunUiState();
    expect(
      applyRunEvent(current, {
        type: "task_mcp_failure",
        recovery: {
          kind: "mcp",
          reason: "transport",
          serverId: "fixture",
          scope: "project",
        },
      }),
    ).toBe(current);
  });

  it("tracks question waits without showing a background chat's question", () => {
    const status = {
      type: "status",
      status: "waiting_approval",
      approvalKind: "question",
      questionRequestId: "q1",
    } as const;
    const request = {
      type: "question_request",
      requestId: "q1",
      callId: "c1",
      question: "Which file?",
      options: [
        { id: "1", label: "README.md", recommended: true, description: "Project introduction" },
      ],
      followUps: [{ question: "What should change?", options: [] }],
    } satisfies AgentRunEvent;
    const initial = initialRunUiState();
    const background = applyRunEvent({ ...initial, sessionId: "other" }, status);
    expect(background.activeRuns[0]).toMatchObject({ questionRequestId: "q1" });
    expect(applyRunEvent(background, request).pendingQuestion).toBeNull();

    const waiting = applyRunEvent(applyRunEvent(initial, status), request);
    expect(waiting.pendingQuestion).toEqual(request);
    expect(applyRunEvent(waiting, { type: "question_resolved", requestId: "stale" })).toBe(waiting);
    expect(
      applyRunEvent(waiting, { type: "question_resolved", requestId: "q1" }).pendingQuestion,
    ).toBeNull();
    const stopping = applyRunEvent(waiting, { type: "status", status: "stopping" });
    expect(stopping.pendingQuestion).toBeNull();
    expect(stopping.activeRuns[0]).not.toHaveProperty("questionRequestId");
  });

  it("applies project trust requests only to their run and ignores stale resolutions", () => {
    const initial = initialRunUiState();
    const request = {
      type: "project_trust_request",
      requestId: "request",
      taskId: "original-task",
      trust: "untrusted",
      directory: "E:/a",
      files: [".mcp.json"],
      mcpServers: [],
      toolRules: [],
      verification: {},
      issues: [],
    } as const satisfies AgentRunEvent;
    const waiting = applyRunEvent(initial, request);
    expect(waiting.pendingProjectTrust).toEqual(request);
    expect(waiting.messages).toBe(initial.messages);
    expect(waiting.usage).toBe(initial.usage);
    expect(applyRunEvent(waiting, { type: "project_trust_resolved", requestId: "stale" })).toBe(
      waiting,
    );
    expect(applyAgentEvent(initial, { ...request, run: { ...run, runId: "other" } })).toBe(initial);
    expect(
      applyRunEvent(waiting, { type: "project_trust_resolved", requestId: "request" })
        .pendingProjectTrust,
    ).toBeNull();
    expect(
      applyRunEvent(waiting, { type: "status", status: "stopping" }).pendingProjectTrust,
    ).toBeNull();
  });

  it("tracks a background run's project trust separately from the selected chat", () => {
    const background = { ...initialRunUiState(), sessionId: "another" };
    const request = {
      type: "status",
      status: "waiting_approval",
      approvalKind: "project_trust",
    } as const;
    const waiting = applyRunEvent(background, request);
    expect(waiting.activeRuns[0]).toMatchObject({
      status: "waiting_approval",
      approvalKind: "project_trust",
    });
    expect(waiting.status).toBe(background.status);
    expect(waiting.pendingProjectTrust).toBeNull();
    expect(waiting.pendingPermissions).toEqual([]);
    expect(
      applyRunEvent(waiting, { type: "status", status: "streaming" }).activeRuns[0],
    ).not.toHaveProperty("approvalKind");
    expect(
      applyRunEvent(waiting, { type: "status", status: "waiting_approval" }).activeRuns[0],
    ).not.toHaveProperty("approvalKind");
  });

  it("replaces progress for the matching subtask and keeps background runs and usage separate", () => {
    const start = applyRunEvent(initialRunUiState(), {
      type: "assistant_start",
      id: "s-1",
      timing,
    });
    const tools = ["first", "second"].reduce(
      (state, callId) =>
        applyRunEvent(state, {
          type: "tool_start",
          id: "s-1",
          callId,
          toolName: "run_subtask",
          label: "子任务",
        }),
      start,
    );
    const progress = {
      type: "subtask_progress",
      callId: "second",
      trace: {
        question: "Find files",
        status: "running",
        steps: [],
        workingDirectory: "E:/a",
        evidence: [{ path: "notes.txt", startLine: 2, endLine: 4 }],
        usage: tools.usage,
      },
    } satisfies AgentRunEvent;
    const started = applyRunEvent(tools, progress);
    expect(applyAgentEvent(started, { ...progress, run: { ...run, runId: "old" } })).toBe(started);
    const background = { ...started, sessionId: "other" };
    expect(applyRunEvent(background, progress)).toBe(background);
    const settled = applyRunEvent(started, {
      ...progress,
      trace: { ...progress.trace, status: "success", usage: { ...tools.usage, input: 55 } },
    });
    expect(settled.messages[0].parts[0]).toBe(tools.messages[0].parts[0]);
    expect(settled.messages[0].parts[1]).toMatchObject({
      subtask: {
        status: "success",
        evidence: [{ path: "notes.txt", startLine: 2, endLine: 4 }],
        usage: { input: 55 },
      },
    });
    expect(settled.usage).toBe(tools.usage);
  });
  it("keeps terminal output and lifecycle outside the transcript and usage event stream", () => {
    expectTypeOf<Extract<TerminalEvent, UiAgentEvent>>().toBeNever();
  });
  it("attaches a reviewable memory to its tool step without changing usage", () => {
    let state = applyRunEvent(initialRunUiState(), { type: "assistant_start", id: "a", timing });
    state = applyRunEvent(state, {
      type: "tool_call",
      callId: "memory",
      toolName: "propose_memory",
      label: "建议记忆",
    });
    const memory = { text: "Use pnpm.", scope: "project" } as const;
    const result = applyRunEvent(state, {
      type: "tool_end",
      callId: "memory",
      state: "success",
      memory,
    });
    expect(result.messages[0].parts[0]).toMatchObject({ type: "tool", callId: "memory", memory });
    expect(state.messages[0].parts[0]).not.toHaveProperty("memory");
    expect(result.usage).toBe(state.usage);
  });
  it("retains image-only user messages in the visible transcript", () => {
    const message: UiMessage = {
      id: "image",
      role: "user",
      parts: [{ type: "image", name: "fixture.png", mimeType: "image/png", data: "iVBORw0KGgo=" }],
    };
    expect(applyRunEvent(initialRunUiState(), { type: "user_message", message }).messages).toEqual([
      message,
    ]);
  });

  it("retains the original line span of a deleted-file comment in the user message", () => {
    const message: UiMessage = {
      id: "comment",
      role: "user",
      parts: [
        {
          type: "mention",
          kind: "file",
          id: "deleted.txt",
          label: "deleted.txt:2–4",
          workingDirectory: "E:/a",
          diff: { area: "staged", before: { first: 2, last: 4 } },
        },
      ],
    };
    const state = applyRunEvent(initialRunUiState(), { type: "user_message", message });
    expect(state.messages).toEqual([message]);
    expect(state.usage).toEqual(initialRunUiState().usage);
  });

  it("resets only the streaming reply on retry and clears the state when the task fails", () => {
    const started = applyRunEvent(initialRunUiState(), {
      type: "assistant_start",
      id: "reply",
      timing,
    });
    const partial = applyRunEvent(started, {
      type: "assistant_delta",
      id: "reply",
      delta: "Partial",
    });
    const retry = { attempt: 1, maxAttempts: 3, retryAt: 12_345 };
    const event = { type: "model_retry", retry, resetReplyId: "reply" } as const;
    const other = { ...partial, sessionId: "another" };
    expect(applyRunEvent(other, event)).toMatchObject({
      activeRuns: [{ retry }],
      messages: other.messages,
    });
    const waiting = applyRunEvent(partial, event);
    expect(waiting.activeRuns[0]?.retry).toEqual(retry);
    expect(waiting.messages).toEqual([
      { id: "reply", role: "assistant", parts: [], streaming: true, timing },
    ]);
    expect(applyAgentEvent(waiting, { ...event, run: { ...run, runId: "stale" } })).toBe(waiting);
    const failedRun = {
      ...run,
      workingDirectory: "E:/a",
      failure: { kind: "server", detail: "503" },
    } as const;
    const terminal = { type: "status", status: "idle", result: "failed", failedRun } as const;
    const ended = applyRunEvent(waiting, terminal);
    expect(ended).toMatchObject({ activeRuns: [], interruptedRun: null, failedRun });
    const next = { ...run, runId: "next", workingDirectory: "E:/a", status: "streaming" } as const;
    expect(applyAgentEvent(ended, { type: "run_started", run: next }).failedRun).toBeNull();
    expect(applyRunEvent(other, terminal)).toMatchObject({
      activeRuns: [],
      failedRun: null,
      messages: other.messages,
    });
  });

  it("leaves the current run and steering count unchanged when a next-turn queue changes", () => {
    const state = initialRunUiState();
    expect(applyAgentEvent(state, { type: "next_turn_queue", sessionId: run.sessionId })).toBe(
      state,
    );
  });

  it("keeps notification history invalidation separate from run state", () => {
    const state = initialRunUiState();
    expect(applyAgentEvent(state, { type: "notification_history_changed" })).toBe(state);
  });

  it("keeps a terminal reveal separate from agent run state", () => {
    const state = initialRunUiState();
    expect(
      applyAgentEvent(state, {
        type: "terminal_reveal",
        request: { composerId: run.sessionId, workingDirectory: "E:/a", terminalId: "terminal-a" },
      }),
    ).toBe(state);
  });

  it("keeps verification output separate from agent messages and usage", () => {
    const state = initialRunUiState();
    expect(
      applyAgentEvent(state, {
        type: "verification_updated",
        result: {
          ...run,
          runId: "check-1",
          task: { taskId: "task-1", agentRunId: run.runId },
          trigger: "after-turn",
          kind: "test",
          command: "pnpm test --run",
          shell: "powershell",
          workingDirectory: "E:/a",
          status: "success",
          output: "passed",
          startedAt: 1,
          durationMs: 24,
          exitCode: 0,
          revision: 1,
        },
      }),
    ).toBe(state);
  });
  it("activates a newly created project session before its first message arrives", () => {
    const session = {
      id: "project-chat",
      title: "New chat",
      workingDirectory: "E:/projects/Pilot",
      createdAt: 1,
      updatedAt: 1,
    };
    const state = applyAgentEvent(initialAgentUiState(), {
      type: "sessions",
      sessions: [session],
      recentProjects: [session.workingDirectory],
      activeSessionId: session.id,
    });
    expect(state).toMatchObject({
      sessionId: session.id,
      sessions: [session],
      recentProjects: [session.workingDirectory],
      messages: [],
    });
  });

  it("preserves typed references in a user message event", () => {
    const message: UiMessage = {
      id: "s-0",
      role: "user",
      parts: [
        { type: "text", text: "Read " },
        { type: "mention", kind: "file", id: "src/index.ts", label: "index.ts" },
        { type: "text", text: "." },
      ],
    };
    const state = applyRunEvent(initialRunUiState(), { type: "user_message", message });
    expect(state.messages).toEqual([message]);
  });

  it("accumulates streaming deltas into the matching assistant message", () => {
    let state = initialRunUiState();
    const id = "s-1";
    state = applyRunEvent(state, {
      type: "user_message",
      message: { id: "s-0", role: "user", parts: [{ type: "text", text: "hi" }] },
    });
    state = applyRunEvent(state, { type: "assistant_start", id, timing });
    state = applyRunEvent(state, { type: "assistant_delta", id, delta: "pon" });
    state = applyRunEvent(state, { type: "assistant_delta", id, delta: "g" });
    const streaming = state;
    const finishedTiming = { ...timing, endedAt: 2200 };
    state = applyRunEvent(state, { type: "assistant_end", id, timing: finishedTiming });

    expect(state.messages).toHaveLength(2);
    const assistant = state.messages[1] as UiMessage;
    expect(assistant.parts).toEqual([{ type: "text", text: "pong" }]);
    expect(streaming.messages[1]).toMatchObject({ streaming: true, timing });
    expect(assistant).toMatchObject({ streaming: false, timing: finishedTiming });
  });

  it("completes thinking on its own event while the assistant is still streaming", () => {
    let state = initialRunUiState();
    const id = "s-1";
    state = applyRunEvent(state, { type: "assistant_start", id, timing });
    state = applyRunEvent(state, { type: "thinking_start", id, blockIndex: 0 });
    state = applyRunEvent(state, { type: "thinking_delta", id, blockIndex: 0, delta: "let me " });
    const active = state;
    state = applyRunEvent(state, { type: "thinking_delta", id, blockIndex: 0, delta: "think" });
    state = applyRunEvent(state, {
      type: "thinking_end",
      id,
      blockIndex: 0,
      text: "let me think",
      durationMs: 3000,
    });
    state = applyRunEvent(state, { type: "assistant_delta", id, delta: "answer" });

    const assistant = state.messages[0] as UiMessage;
    expect(active.messages[0].parts[0]).toMatchObject({ streaming: true, text: "let me " });
    expect(assistant.streaming).toBe(true);
    expect(assistant.parts).toEqual([
      { type: "thinking", blockIndex: 0, text: "let me think", streaming: false, durationMs: 3000 },
      { type: "text", text: "answer" },
    ]);
  });

  it("creates and updates tool parts through the tool lifecycle", () => {
    let state = initialRunUiState();
    state = applyRunEvent(state, { type: "assistant_start", id: "a", timing });
    state = applyRunEvent(state, {
      type: "tool_start",
      callId: "c1",
      toolName: "write_file",
      label: "写入文件",
      inputSummary: '{"path":"a.txt"}',
    });
    state = applyRunEvent(state, { type: "tool_update", callId: "c1", output: "partial" });
    state = applyRunEvent(state, {
      type: "tool_end",
      callId: "c1",
      state: "success",
      output: "done",
    });

    const part = state.messages[0].parts[0];
    expect(part).toMatchObject({
      type: "tool",
      callId: "c1",
      state: "success",
      output: "done",
    });
  });

  it("marks tool parts as error with error output", () => {
    let state = initialRunUiState();
    state = applyRunEvent(state, { type: "assistant_start", id: "a", timing });
    state = applyRunEvent(state, {
      type: "tool_start",
      callId: "c2",
      toolName: "bash",
      label: "执行命令",
      inputSummary: '{"command":"oops"}',
    });
    state = applyRunEvent(state, {
      type: "tool_end",
      callId: "c2",
      state: "error",
      error: "boom",
    });

    const part = state.messages[0].parts[0];
    expect(part).toMatchObject({ type: "tool", state: "error", error: "boom" });
  });

  it("attaches web sources to the matching tool step without changing usage", () => {
    let state = initialRunUiState();
    state = applyRunEvent(state, { type: "assistant_start", id: "a", timing });
    state = applyRunEvent(state, {
      type: "tool_start",
      callId: "web-1",
      toolName: "web_fetch",
      label: "读取网页",
    });
    const sources = [
      { title: "Guide", url: "https://example.com/guide" },
      { title: "Guide", section: "Installation", url: "https://example.com/guide#installation" },
    ];
    const next = applyRunEvent(state, {
      type: "tool_end",
      callId: "web-1",
      state: "success",
      output: "document",
      sources,
    });
    expect(next.messages[0].parts[0]).toMatchObject({ callId: "web-1", sources });
    expect(next.usage).toBe(state.usage);
  });

  it("keeps dispatch order and immutable snapshots when tools finish out of order", () => {
    let state = applyRunEvent(initialRunUiState(), { type: "assistant_start", id: "a", timing });
    const first = {
      id: "a",
      callId: "first",
      toolName: "bash",
      label: "执行命令",
      inputSummary: '{"command":"pwd"}',
    };
    const second = { id: "a", callId: "second", toolName: "edit_file", label: "编辑文件" };
    state = applyRunEvent(state, { type: "tool_call", ...first });
    state = applyRunEvent(state, { type: "tool_call", ...second });
    const queued = state;
    state = applyRunEvent(state, { type: "tool_start", ...second });
    state = applyRunEvent(state, {
      type: "tool_end",
      callId: "second",
      state: "success",
      output: "written",
      durationMs: 12,
    });
    const completed = state;
    const change = {
      id: "test-change",
      path: "src/main.ts",
      kind: "modified" as const,
      stats: { added: 2, removed: 1 },
    };
    state = applyRunEvent(state, { type: "file_change", callId: "second", change });
    state = applyRunEvent(state, { type: "tool_start", ...first });
    state = applyRunEvent(state, {
      type: "tool_end",
      callId: "first",
      state: "error",
      error: "command failed",
    });
    expect(state.messages[0].parts).toMatchObject([
      { callId: "first", state: "error", error: "command failed" },
      { callId: "second", state: "success", fileChange: change, durationMs: 12 },
    ]);
    expect(queued.messages[0].parts[1]).toMatchObject({ state: "pending" });
    expect(completed.messages[0].parts[1]).not.toHaveProperty("fileChange");
  });

  it("replaces the plan for the current turn without touching earlier turns", () => {
    let state = applyRunEvent(initialRunUiState(), { type: "assistant_start", id: "a", timing });
    const firstPlan = [{ title: "First task", status: "completed" as const }];
    state = applyRunEvent(state, { type: "plan", steps: firstPlan });
    state = applyRunEvent(state, {
      type: "user_message",
      message: { id: "u", role: "user", parts: [{ type: "text", text: "second task" }] },
    });
    state = applyRunEvent(state, { type: "assistant_start", id: "b", timing });
    state = applyRunEvent(state, {
      type: "plan",
      steps: [{ title: "Second task", status: "in_progress" }],
    });
    const previous = state;
    state = applyRunEvent(state, { type: "assistant_start", id: "c", timing });
    const completed = [{ title: "Second task", status: "completed" as const }];
    state = applyRunEvent(state, { type: "plan", steps: completed });

    expect(state.messages[0].parts).toEqual([{ type: "plan", steps: firstPlan }]);
    expect(state.messages[2].parts).toEqual([{ type: "plan", steps: completed }]);
    expect(state.messages[3].parts).toEqual([]);
    expect(previous.messages[2].parts[0]).toMatchObject({ steps: [{ status: "in_progress" }] });
  });

  it("adopts the latest usage totals (主进程累计后发总量，reducer 只替换) and queue counts", () => {
    let state = initialRunUiState();
    state = applyRunEvent(state, {
      type: "usage",
      tokens: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1 },
      costTotal: 0.01,
      contextTokens: 17,
      contextWindow: 128_000,
    });
    state = applyRunEvent(state, {
      type: "usage",
      tokens: { input: 30, output: 13, cacheRead: 6, cacheWrite: 2 },
      costTotal: 0.03,
      contextTokens: 49,
      contextWindow: 64_000,
    });
    state = applyRunEvent(state, { type: "queue", steerCount: 2 });
    expect(state.usage).toEqual({
      input: 30,
      output: 13,
      cacheRead: 6,
      cacheWrite: 2,
      costTotal: 0.03,
    });
    // 上下文占用同样是"最近一轮快照"语义：只替换、不累加
    expect(state.contextTokens).toBe(49);
    expect(state.contextWindow).toBe(64_000);
    expect(state.steerCount).toBe(2);
  });

  it("retains historical image references when a run replaces its visible messages", () => {
    const state = initialRunUiState();
    const messages: UiMessage[] = [
      {
        id: "s-0",
        role: "user",
        parts: [
          {
            type: "image",
            name: "old.png",
            mimeType: "image/png",
            sessionId: state.sessionId!,
            digest: "a".repeat(64),
          },
        ],
      },
    ];
    expect(applyRunEvent(state, { type: "messages", messages }).messages).toEqual(messages);
  });

  it("places compression markers between transcript messages without changing their IDs", () => {
    const messages: UiMessage[] = [
      { id: "first", role: "user", parts: [] },
      { id: "second", role: "assistant", parts: [] },
    ];
    const compaction = { id: "summary", position: 1, summary: "Saved", trimmedTools: 1 };
    let state = applyRunEvent(initialRunUiState(), { type: "messages", messages });
    state = applyRunEvent(state, { type: "context_compacting", compacting: true });
    expect(state.activeRuns[0]?.compacting).toBe(true);
    const event = { type: "context_compacted", compaction, contextTokens: 1200 } as const;
    const other = { ...state, sessionId: "other" };
    expect(applyRunEvent(other, event)).toBe(other);
    state = applyRunEvent(applyRunEvent(state, event), event);
    expect(state.contextTokens).toBe(1200);
    expect(state.messages.map(({ id }) => id)).toEqual(["first", "compaction-summary", "second"]);
    expect(state.messages[1].parts).toEqual([{ type: "compaction", compaction }]);
  });

  it("refreshes the sessions list wholesale (自动标题/重命名/删除后)", () => {
    let state = initialAgentUiState();
    const sessions = [
      {
        id: "a",
        title: "重命名后的标题",
        createdAt: 1,
        updatedAt: 2,
        titleCustom: true,
        model: { providerId: "local", modelId: "chat" },
        approvalMode: "read-only",
        lastRunResult: "failed",
      },
    ] satisfies SessionMeta[];
    state.recentProjects = ["E:/projects/previous"];
    state = applyAgentEvent(state, {
      type: "sessions",
      sessions,
      recentProjects: ["E:/projects/Pilot"],
      activeSessionId: "a",
    });
    expect(state.sessions).toEqual(sessions);
    expect(state.recentProjects).toEqual(["E:/projects/Pilot"]);
    expect(state.sessionId).toBe("a");
  });

  it("removes a recent project without dropping its sessions or changing selection", () => {
    const project = "E:/projects/Pilot";
    const session = {
      id: "a",
      title: "Existing project chat",
      createdAt: 1,
      updatedAt: 2,
      workingDirectory: project,
    };
    const previous = {
      ...initialAgentUiState(),
      sessionId: session.id,
      sessions: [session],
      recentProjects: [project],
    };
    const next = applyAgentEvent(previous, {
      type: "sessions",
      sessions: [session],
      recentProjects: [],
    });
    expect(next.recentProjects).toEqual([]);
    expect(next.sessions).toEqual([session]);
    expect(next.sessionId).toBe(session.id);
  });

  it("keeps a completed background plan with its originating chat without changing selection", () => {
    const other = { ...initialAgentUiState(), sessionId: "other" };
    const started = applyAgentEvent(other, {
      type: "run_started",
      run: { ...run, status: "streaming", workingDirectory: null, planning: true },
    });
    expect(started.activeRuns[0]?.planning).toBe(true);
    expect(started.status).toBe("idle");
    const sessions = [
      {
        id: run.sessionId,
        title: "Plan",
        createdAt: 1,
        updatedAt: 2,
        approvalMode: "read-only",
        planMode: {
          executionMode: "standard",
          proposal: { id: run.runId, markdown: "Review files", workingDirectory: null },
        },
      },
    ] satisfies SessionMeta[];
    const updated = applyAgentEvent(started, { type: "sessions", sessions, recentProjects: [] });
    const settled = applyRunEvent(updated, { type: "status", status: "idle", result: "success" });
    expect(settled).toMatchObject({ sessionId: "other", activeRuns: [], sessions });
    expect(settled.pendingPermissions).toEqual([]);
  });

  it("queues permission requests in arrival order and clears them when approval ends", () => {
    const first = {
      type: "permission_request" as const,
      requestId: "r1",
      callId: "first",
      toolName: "bash",
      label: "执行命令",
      inputSummary: "{}",
      danger: true,
      commandDanger: "git-clean" as const,
    };
    const second: Extract<AgentRunEvent, { type: "permission_request" }> = {
      ...first,
      requestId: "r2",
      callId: "second",
      danger: false,
      commandDanger: undefined,
      command: "pnpm test",
      workingDirectory: "E:/projects/Pilot",
      rule: { toolName: "bash", commandPrefix: { shell: "powershell", args: ["pnpm", "test"] } },
    };
    let state = applyRunEvent(initialRunUiState(), {
      type: "status",
      status: "waiting_approval",
    });
    state = applyRunEvent(state, first);
    state = applyRunEvent(state, second);
    expect(state.pendingPermissions).toEqual([first, second]);
    state = applyRunEvent(state, { type: "assistant_start", id: "s-1", timing });
    state = applyRunEvent(state, {
      type: "tool_call",
      callId: first.callId,
      toolName: first.toolName,
      label: first.label,
    });
    state = applyRunEvent(state, {
      type: "permission_resolved",
      requestId: first.requestId,
      callId: first.callId,
      approval: { decision: "deny" },
    });
    expect(state.pendingPermissions).toEqual([second]);
    expect(state.messages[0].parts[0]).toMatchObject({
      callId: first.callId,
      state: "pending",
      approval: { decision: "deny" },
    });
    expect(state.status).toBe("waiting_approval");
    for (const status of ["streaming", "stopping", "idle"] as const) {
      expect(applyRunEvent(state, { type: "status", status }).pendingPermissions).toEqual([]);
    }
  });

  it("updates the background run notice while ignoring its messages, queue, errors, and stale completion", () => {
    const b = { runId: "running-b", sessionId: "b" };
    const state = {
      ...applyAgentEvent(
        { ...initialRunUiState(), sessionId: b.sessionId },
        {
          type: "run_started",
          run: { ...b, status: "streaming", workingDirectory: "E:/b" },
        },
      ),
      messages: [
        { id: "s-0", role: "assistant", parts: [{ type: "text", text: "B" }] },
      ] satisfies UiMessage[],
    };
    const started = applyAgentEvent(state, {
      type: "run_started",
      run: { ...run, status: "streaming", workingDirectory: "E:/a" },
    });
    const waiting = applyRunEvent(started, { type: "status", status: "waiting_approval" });
    expect(waiting.status).toBe("streaming");
    expect(waiting.activeRuns).toMatchObject([
      { ...b, status: "streaming" },
      { ...run, status: "waiting_approval" },
    ]);
    const usage = {
      type: "usage",
      tokens: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 },
      costTotal: 0.03,
      contextTokens: 30,
      contextWindow: 1000,
    } as const;
    const withUsage = applyAgentEvent(waiting, { ...usage, run: b });
    expect(withUsage.usage).toEqual({ ...usage.tokens, costTotal: usage.costTotal });
    const background: AgentRunEvent[] = [
      { type: "assistant_delta", id: "s-0", delta: "A only" },
      { type: "queue", steerCount: 1 },
      { type: "error", message: "A failed" },
      { ...usage, tokens: { ...usage.tokens, input: 99 } },
      {
        type: "permission_request",
        requestId: "a1",
        callId: "a1",
        toolName: "bash",
        label: "Bash",
        inputSummary: "{}",
        danger: false,
      },
    ];
    for (const event of background) expect(applyRunEvent(withUsage, event)).toBe(withUsage);
    expect(
      applyAgentEvent(waiting, {
        type: "status",
        status: "idle",
        run: { ...run, runId: "older-run" },
      }),
    ).toBe(waiting);
    expect(applyRunEvent(withUsage, { type: "status", status: "idle" })).toMatchObject({
      sessionId: "b",
      messages: state.messages,
      status: "streaming",
      usage: withUsage.usage,
      activeRuns: [{ ...b, status: "streaming" }],
    });
  });

  it("transitions status and keeps errors independent", () => {
    let state = initialRunUiState();
    state = applyRunEvent(state, { type: "status", status: "waiting_approval" });
    state = applyRunEvent(state, { type: "error", message: "boom" });
    expect(state.status).toBe("waiting_approval");
    expect(state.error).toBe("boom");
  });

  it("keeps the interrupted checkpoint on its chat and clears it when the task resumes", () => {
    const checkpoint = { ...run, workingDirectory: "E:/a" };
    const ended = { type: "status", status: "idle", interruptedRun: checkpoint } as const;
    const state = initialRunUiState();
    expect(applyRunEvent({ ...state, sessionId: "b" }, ended).interruptedRun).toBeNull();
    const interrupted = applyRunEvent(state, ended);
    expect(interrupted.interruptedRun).toEqual(checkpoint);
    const next = { ...checkpoint, runId: "resume", status: "streaming" } as const;
    expect(
      applyAgentEvent(interrupted, { type: "run_started", run: next }).interruptedRun,
    ).toBeNull();
  });
});
