// @env node
import { describe, expect, it } from "vitest";

import { applyAgentEvent, initialAgentUiState } from "../src/renderer/src/adapters/agent-events";
import { batchStreamEvents } from "../src/renderer/src/adapters/stream-events";
import { fileChangeOverview } from "../src/renderer/src/lib/file-changes";
import type { UiAgentEvent, UiMessage } from "../src/shared/contract";

const run = { sessionId: "chat", runId: "run" };
const text = { type: "assistant_delta", id: "reply", run, delta: "a" } as const;
const thought = { ...text, type: "thinking_delta", blockIndex: 0 } as const;

function harness(): { events: UiAgentEvent[]; receive(event: UiAgentEvent): void; tick(): void } {
  const events: UiAgentEvent[] = [];
  const frames = new Map<number, () => void>();
  let sequence = 0;
  return {
    events,
    receive: batchStreamEvents((event) => events.push(event), {
      requestAnimationFrame(callback) {
        frames.set(++sequence, callback);
        return sequence;
      },
      cancelAnimationFrame(id) {
        frames.delete(id);
      },
    }),
    tick: () => {
      for (const callback of frames.values()) callback();
    },
  };
}

describe("stream delivery", () => {
  it("coalesces adjacent deltas without mutating IPC events or delaying other events", () => {
    const { events, receive, tick } = harness();
    receive(text);
    receive({ ...text, delta: "b" });
    expect(events).toEqual([]);
    tick();
    expect(text.delta).toBe("a");
    const status = { type: "status", run, status: "idle" } as const;
    receive(thought);
    receive({ ...thought, delta: "b" });
    receive(status);
    expect(events).toEqual([{ ...text, delta: "ab" }, { ...thought, delta: "ab" }, status]);
    tick();
    expect(events).toHaveLength(3);
  });

  it("does not combine messages, runs, sessions or thinking blocks", () => {
    const { events, receive, tick } = harness();
    const input = [
      text,
      { ...text, id: "other" },
      { ...text, id: "other", run: { ...run, sessionId: "other" } },
      text,
      { ...text, run: { ...run, runId: "other" } },
      thought,
      { ...thought, blockIndex: 1 },
    ];
    input.forEach(receive);
    tick();
    expect(events).toEqual(input);
  });

  it("keeps a long history stable through a burst and preserves ordered usage snapshots", () => {
    const history = Array.from({ length: 2_000 }, (_, index): UiMessage => ({
      id: String(index),
      role: index % 2 === 0 ? "user" : "assistant",
      parts: [],
    }));
    const active = applyAgentEvent(
      { ...initialAgentUiState(), sessionId: run.sessionId, messages: history },
      {
        type: "run_started",
        run: { ...run, status: "streaming", workingDirectory: null },
      },
    );
    const started = applyAgentEvent(active, {
      type: "assistant_start",
      run,
      id: text.id,
      timing: { runId: run.runId, startedAt: 1 },
    });
    const usage: UiAgentEvent = {
      type: "usage",
      run,
      tokens: { input: 10, output: 12, cacheRead: 0, cacheWrite: 0 },
      costTotal: 0.2,
      contextTokens: 22,
      contextWindow: 100,
    };
    const { events, receive, tick } = harness();
    receive(thought);
    receive(thought);
    for (let index = 0; index < 1_000; index++) receive(text);
    receive(usage);
    receive(usage);
    tick();
    expect(events.map(({ type }) => type)).toEqual([
      "thinking_delta",
      "assistant_delta",
      "usage",
      "usage",
    ]);
    const result = events.reduce(applyAgentEvent, started);
    expect(result.streamingLayout).toBe(started.messages);
    expect(result.messages[0]).toBe(history[0]);
    expect(result.messages.at(-1)?.parts).toMatchObject([
      { type: "thinking", text: "aa" },
      { type: "text", text: "a".repeat(1_000) },
    ]);
    expect(result.usage).toEqual({ ...usage.tokens, costTotal: usage.costTotal });
  });

  it("keeps history stable during streaming, then invalidates on a structural update", () => {
    const current = applyAgentEvent(
      { ...initialAgentUiState(), sessionId: run.sessionId },
      {
        type: "run_started",
        run: { ...run, status: "streaming", workingDirectory: null },
      },
    );
    const started = applyAgentEvent(current, {
      type: "assistant_start",
      run,
      id: text.id,
      timing: { runId: run.runId, startedAt: 1 },
    });
    const streamed = applyAgentEvent(applyAgentEvent(started, text), text);
    expect(streamed.streamingLayout).toBe(started.messages);
    expect(streamed.messages.at(-1)?.parts).toEqual([{ type: "text", text: "aa" }]);
    const retry = applyAgentEvent(streamed, {
      type: "model_retry",
      run,
      retry: null,
      resetReplyId: text.id,
    });
    expect(retry.streamingLayout).toBeUndefined();
    expect(retry.messages.at(-1)?.parts).toEqual([]);
    const settled = applyAgentEvent(streamed, { type: "status", run, status: "idle" });
    expect(settled.streamingLayout).toBeUndefined();
    expect(settled.messages).toBe(streamed.messages);
  });

  it("only changes the shell selection when the review target or unique path count changes", () => {
    const select = fileChangeOverview(undefined);
    const reply = (id: string, path: string): UiMessage => ({
      id,
      role: "assistant",
      parts: [
        {
          type: "tool",
          toolName: "edit_file",
          callId: id,
          label: "Edit",
          state: "success",
          fileChange: { id, path, kind: "modified" },
        },
      ],
    });
    const first = reply("first", "a.ts");
    const summary = select([first]);
    expect(summary).toEqual({ latestReply: "first", count: 1 });
    expect(select([first, reply("again", "a.ts")])).toBe(summary);
    const second = reply("second", "b.ts");
    expect(select([first, second])).toEqual({ latestReply: "first", count: 2 });
    const next: UiMessage[] = [
      first,
      second,
      { id: "next", role: "user", parts: [] },
      reply("last", "c.ts"),
    ];
    expect(select(next)).toEqual({ latestReply: "last", count: 1 });
    expect(fileChangeOverview("first")(next)).toEqual({ latestReply: "last", count: 2 });
  });
});
