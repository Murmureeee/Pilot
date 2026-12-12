// @env node
import { randomUUID } from "node:crypto";
import { mkdtempDisposableSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { SessionStore } from "../src/main/agent-host/session-store";

function measure(samples: number[], operation: () => void): void {
  const start = performance.now();
  operation();
  samples.push(performance.now() - start);
}

it("measures metadata lookup, index replacement, checkpoint append and settlement against restart", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-session-io-"));
  const large = process.env.PILOT_SESSION_IO === "1";
  const iterations = large ? 11 : 1;
  const sessions = Array.from({ length: large ? 1000 : 20 }, (_, index) => ({
    id: randomUUID(),
    title: "History " + index,
    createdAt: index,
    updatedAt: index,
    lastRunResult: "success",
  }));
  const indexPath = join(scratch.path, "index.json");
  writeFileSync(indexPath, JSON.stringify({ sessions }));
  const { id } = sessions.at(-1)!;
  const store = new SessionStore(scratch.path);
  const messages = Array.from({ length: large ? 5000 : 12 }, (_, timestamp) => ({
    role: "user" as const,
    timestamp,
    content: "x".repeat(large ? 1024 : 32),
  }));
  store.save(id, messages);
  const path = join(scratch.path, id + ".jsonl");
  const bytes = statSync(path).size;
  const samples: Record<string, number[]> = {
    lookup: [],
    metadata: [],
    read: [],
    append: [],
    settle: [],
  };
  let appendedBytes = 0;
  for (let turn = 0; turn < iterations; turn++) {
    let found = 0;
    measure(samples.lookup, () => {
      for (let pass = 0; pass < 10; pass++)
        for (const session of sessions) if (store.getMeta(session.id)) found++;
    });
    expect(found).toBe(sessions.length * 10);
  }
  for (let turn = 0; turn < iterations; turn++) {
    measure(samples.metadata, () => {
      store.rename(id, "Changed " + turn);
    });
  }
  for (let turn = 0; turn < iterations; turn++) {
    measure(samples.read, () => {
      store.read(id);
    });
    const next = { role: "user" as const, content: "Follow-up", timestamp: messages.length };
    const before = statSync(path).size;
    measure(samples.append, () =>
      store.appendCheckpoint(id, [next], {
        type: "pilot_run_checkpoint",
        runId: randomUUID(),
        workingDirectory: scratch.path,
        startIndex: messages.length,
        pending: [],
        actions: [],
      }),
    );
    appendedBytes = statSync(path).size - before;
    expect(appendedBytes).toBeGreaterThan(0);
    expect(new SessionStore(scratch.path).load(id).at(-1)).toEqual(next);
    messages.push(next);
    measure(samples.settle, () => {
      store.save(id, messages);
    });
  }
  const reopened = new SessionStore(scratch.path);
  expect(reopened.getMeta(id)?.title).toBe("Changed " + (iterations - 1));
  expect(reopened.load(id)).toHaveLength(messages.length);
  expect(reopened.checkpoint(id)).toBeUndefined();
  if (large) {
    const durations = Object.fromEntries(
      Object.entries(samples).map(([key, series]) => {
        const sorted = series.toSorted((a, b) => a - b);
        const at = (p: number): number => Number(sorted[Math.ceil(p * iterations) - 1].toFixed(3));
        return [key, { count: iterations, medianMs: at(0.5), p95Ms: at(0.95) }];
      }),
    );
    console.log(
      "IO_PERFORMANCE_RESULT " +
        JSON.stringify({
          platform: process.platform,
          arch: process.arch,
          bytes,
          appendedBytes,
          indexBytes: statSync(indexPath).size,
          durations,
        }),
    );
  }
}, 30000);
