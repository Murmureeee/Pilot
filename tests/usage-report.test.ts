import { mkdtempDisposableSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";

import { SessionStore } from "../src/main/agent-host/session-store";
import type { SavedCompaction, TimedAssistantMessage } from "../src/main/agent-host/types";
import { readUsageReport } from "../src/main/agent-host/usage-report";

describe("saved usage statistics", () => {
  it("reads small transcripts in bounded groups, isolates large files and preserves creation order", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-batch-"));
    const store = new SessionStore(temporary.path);
    const ids: string[] = [];
    const message = fauxAssistantMessage("shared");
    message.usage = { ...message.usage, input: 7 };
    const large = fauxAssistantMessage("x".repeat(512 * 1024));
    large.usage = { ...large.usage, input: 11 };
    using clock = vi.spyOn(Date, "now");
    for (let index = 0; index < 12; index++) {
      clock.mockReturnValue(index + 1);
      const { id } = store.create(join(temporary.path, "project-" + index));
      ids.push(id);
      store.save(id, [index === 6 ? large : message]);
    }
    const read = store.readTranscript.bind(store);
    const active = new Set<string>();
    let peak = 0;
    let overlappingLarge = false;
    const completed: string[] = [];
    const wait = Promise.withResolvers<void>();
    const instrument = vi.spyOn(store, "readTranscript").mockImplementation(async (id) => {
      active.add(id);
      peak = Math.max(peak, active.size);
      if (active.has(ids[6]) && active.size > 1) overlappingLarge = true;
      await setImmediate();
      const result = await read(id);
      if (id === ids[0] && peak > 1) await wait.promise;
      completed.push(id);
      if (id === ids[1]) wait.resolve();
      active.delete(id);
      return result;
    });
    const [report, overlapping] = await Promise.all([
      readUsageReport(store),
      readUsageReport(store),
    ]);
    expect(overlapping).toEqual(report);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
    expect(overlappingLarge).toBe(false);
    expect(completed.indexOf(ids[0])).toBeGreaterThan(completed.indexOf(ids[1]));
    expect(report.total.input).toBe(18);
    expect(report.projects.map(({ label }) => label)).toEqual(["project-0", "project-6"]);
    expect(await readUsageReport(store)).toEqual(report);
    expect(instrument).toHaveBeenCalledTimes(ids.length);
  });

  it("skips sessions deleted during a read without counting an unreadable transcript", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-delete-"));
    const store = new SessionStore(temporary.path);
    const message = fauxAssistantMessage("remaining");
    message.usage = { ...message.usage, input: 8 };
    const removed = store.create();
    const kept = store.create();
    store.save(removed.id, [message]);
    store.save(kept.id, [message]);
    const read = store.readTranscript.bind(store);
    vi.spyOn(store, "readTranscript").mockImplementation(async (id) => {
      if (id === removed.id) store.remove(id);
      return read(id);
    });
    expect(await readUsageReport(store)).toMatchObject({
      unreadableSessions: 0,
      total: { input: 8 },
    });
  });

  it("reports a transcript that disappears during a read if its session is still listed", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-missing-"));
    const store = new SessionStore(temporary.path);
    const { id } = store.create();
    store.save(id, [fauxAssistantMessage("lost")]);
    const read = store.readTranscript.bind(store);
    vi.spyOn(store, "readTranscript").mockImplementationOnce(async (target) => {
      unlinkSync(join(temporary.path, target + ".jsonl"));
      return read(target);
    });
    expect(await readUsageReport(store)).toMatchObject({
      unreadableSessions: 1,
      total: { input: 0 },
    });
  });

  it("rechecks a replaced transcript before reserving usage keys or caching the result", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-replace-"));
    const store = new SessionStore(temporary.path);
    const { id } = store.create();
    const message = fauxAssistantMessage("before");
    message.usage = { ...message.usage, input: 9 };
    store.save(id, [message]);
    const read = store.readTranscript.bind(store);
    const instrument = vi.spyOn(store, "readTranscript").mockImplementationOnce(async (target) => {
      const saved = await read(target);
      message.usage.input = 13;
      store.save(target, [message]);
      return saved;
    });
    expect((await readUsageReport(store)).total.input).toBe(13);
    expect((await readUsageReport(store)).total.input).toBe(13);
    expect(instrument).toHaveBeenCalledTimes(2);
  });

  it("discards a second concurrent rewrite and refreshes it on the next scan", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-moving-"));
    const store = new SessionStore(temporary.path);
    const { id } = store.create();
    const message = fauxAssistantMessage("moving");
    message.usage = { ...message.usage, input: 1 };
    store.save(id, [message]);
    const read = store.readTranscript.bind(store);
    const replace = async (target: string): Promise<Awaited<ReturnType<typeof read>>> => {
      const saved = await read(target);
      message.usage.input *= 10;
      store.save(target, [message]);
      return saved;
    };
    const instrument = vi
      .spyOn(store, "readTranscript")
      .mockImplementationOnce(replace)
      .mockImplementationOnce(replace);
    expect(await readUsageReport(store)).toMatchObject({
      unreadableSessions: 1,
      total: { input: 0 },
    });
    expect(instrument).toHaveBeenCalledTimes(2);
    expect(await readUsageReport(store)).toMatchObject({
      unreadableSessions: 0,
      total: { input: 100 },
    });
    expect(instrument).toHaveBeenCalledTimes(3);
  });

  it("refreshes legacy project attribution when the directory moves without rewriting history", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-location-"));
    const store = new SessionStore(temporary.path);
    const source = join(temporary.path, "first");
    const destination = join(temporary.path, "second");
    const { id } = store.create(source);
    const message = fauxAssistantMessage("legacy");
    message.usage = { ...message.usage, input: 5 };
    store.save(id, [message]);
    const read = vi.spyOn(store, "readTranscript");
    expect((await readUsageReport(store)).projects[0].key).toBe(source);
    store.relocateProject(source, destination, []);
    expect((await readUsageReport(store)).projects[0].key).toBe(destination);
    expect((await readUsageReport(store)).projects[0].key).toBe(destination);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reuses unchanged transcripts, invalidates rewrites and skips deleted sessions", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-cache-"));
    const store = new SessionStore(temporary.path);
    const first = store.create();
    const second = store.create();
    const message = fauxAssistantMessage("Cached");
    message.usage.input = 6;
    store.save(first.id, [message]);
    store.save(second.id, [message]);
    const read = vi.spyOn(store, "readTranscript");
    expect((await readUsageReport(store)).total.input).toBe(6);
    expect((await readUsageReport(store)).total.input).toBe(6);
    expect(read).toHaveBeenCalledTimes(2);
    message.usage.input = 9;
    store.save(second.id, [message]);
    expect((await readUsageReport(store)).total.input).toBe(15);
    expect(read).toHaveBeenCalledTimes(3);
    store.remove(first.id);
    expect((await readUsageReport(store)).total.input).toBe(9);
    writeFileSync(
      join(temporary.path, second.id + ".jsonl"),
      '{"type":"pilot_transcript","formatVersion":500}\n',
    );
    expect(await readUsageReport(store)).toMatchObject({
      unreadableSessions: 1,
      total: { input: 0 },
    });
  });

  it("counts copied transcripts once and keeps recorded dates, projects and models", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-"));
    const store = new SessionStore(temporary.path);
    const original = join(temporary.path, "project");
    const subtask = "subtask-call";
    const legacySubtask = "legacy-subtask-call";
    const modelUsage = {
      input: 10,
      output: 2,
      cacheRead: 3,
      cacheWrite: 1,
      totalTokens: 16,
      cost: { input: 0.1, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.1 },
    };
    const first: TimedAssistantMessage = {
      ...fauxAssistantMessage([
        fauxToolCall("run_subtask", { question: "Read" }, { id: subtask }),
        fauxToolCall("run_subtask", { question: "Prior research" }, { id: legacySubtask }),
      ]),
      model: "main-model",
      provider: "first-provider",
      usage: modelUsage,
      timestamp: new Date(2026, 8, 17, 23, 40).getTime(),
      pilotUsageProject: original,
    };
    const second: TimedAssistantMessage = {
      ...fauxAssistantMessage([fauxText("Result")]),
      model: "other-model",
      provider: "second-provider",
      usage: modelUsage,
      timestamp: new Date(2026, 8, 18, 10).getTime(),
      pilotUsageProject: null,
      pilotUsageId: "second",
    };
    const result: ToolResultMessage = {
      role: "toolResult",
      toolCallId: subtask,
      toolName: "run_subtask",
      content: [],
      isError: false,
      timestamp: first.timestamp,
      details: {
        pilotSubtask: {
          question: "Read",
          status: "success",
          steps: [],
          usageModel: { provider: "child-provider", model: "main-model" },
          usage: { input: 3, output: 0, cacheRead: 0, cacheWrite: 0, costTotal: 0.04 },
        },
      },
    };
    const legacy: ToolResultMessage = {
      ...result,
      toolCallId: legacySubtask,
      details: {
        pilotSubtask: {
          question: "Prior research",
          status: "interrupted",
          steps: [],
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, costTotal: 0.01 },
        },
      },
    };
    const compaction: SavedCompaction = {
      id: "summary",
      type: "pilot_context_compaction",
      position: 1,
      timestamp: second.timestamp,
      cutoff: 1,
      trimBefore: 1,
      trimmedTools: 0,
      toolOutputLimit: 80,
      summary: "Summary",
      usage: { input: 2, output: 1, cacheRead: 0, cacheWrite: 0, costTotal: 0.025 },
      usageProject: original,
      usageModel: { provider: "second-provider", model: "summary-model" },
    };
    const { id } = store.create(join(temporary.path, "new-location"));
    store.save(id, [first, result, legacy, second], undefined, undefined, undefined, [compaction]);
    store.fork(id);

    const report = await readUsageReport(new SessionStore(temporary.path));
    expect(report.total).toMatchObject({ input: 26, output: 6, cacheRead: 6, cacheWrite: 2 });
    expect(report.total.costTotal).toBeCloseTo(0.275);
    expect(report.days.map(({ key, usage }) => [key, usage.input])).toEqual([
      ["2026-09-18", 12],
      ["2026-09-17", 14],
    ]);
    expect(report.projects.map(({ label, usage }) => [label, usage.input])).toEqual([
      [null, 10],
      ["project", 16],
    ]);
    expect(
      report.models.map(({ label, description, usage }) => [label, description, usage.input]),
    ).toEqual([
      ["main-model", "first-provider", 11],
      ["main-model", "child-provider", 3],
      ["other-model", "second-provider", 10],
      ["summary-model", "second-provider", 2],
    ]);
  });

  it("leaves unsupported transcripts in place and identifies skipped sessions", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-"));
    const store = new SessionStore(temporary.path);
    const { id } = store.create();
    const path = join(temporary.path, id + ".jsonl");
    writeFileSync(path, '{"type":"pilot_transcript","formatVersion":500}\n');
    const report = await readUsageReport(store);
    expect(report).toMatchObject({ unreadableSessions: 1, days: [] });
  });

  it("keeps usage from readable transcripts when a saved message has malformed content", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-usage-"));
    const store = new SessionStore(temporary.path);
    const message: TimedAssistantMessage = {
      ...fauxAssistantMessage([fauxText("Fixture")]),
      model: "fixture-model",
      provider: "fixture-provider",
      pilotUsageId: "fixture-reply",
      usage: {
        input: 7,
        output: 2,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 9,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    using now = vi.spyOn(Date, "now").mockReturnValue(1);
    const damaged = store.create();
    now.mockReturnValue(2);
    const valid = store.create();
    store.save(valid.id, [message]);
    const damagedRecords = [
      { ...message, model: "damaged-model" },
      { ...message, pilotUsageId: "before-corruption", model: "damaged-model" },
      { ...message, content: [null] },
    ];
    writeFileSync(
      join(temporary.path, damaged.id + ".jsonl"),
      damagedRecords.map((entry) => JSON.stringify(entry) + "\n").join(""),
    );

    const report = await readUsageReport(store);
    expect(report.unreadableSessions).toBe(1);
    expect(report.total).toMatchObject({ input: 7, output: 2 });
    expect(report.models.map(({ label }) => label)).toEqual(["fixture-model"]);
  });
});
