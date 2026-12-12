// @env node
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished, vi } from "vitest";

import { SessionStore } from "../src/main/agent-host/session-store";
import { messageText } from "../src/main/agent-host/transcript-messages";
import { SESSION_PENDING_IMPORT_FILE } from "../src/main/constants";
import { SessionImportManager } from "../src/main/session-import";

vi.mock("node:fs", { spy: true });

function setup(): {
  directory: string;
  sessions: string;
  manager: SessionImportManager;
  store: SessionStore;
} {
  const temp = fs.mkdtempDisposableSync(join(tmpdir(), "pilot-session-import-"));
  onTestFinished(() => temp.remove());
  const directory = fs.realpathSync.native(temp.path);
  const sessions = join(directory, "sessions");
  const store = new SessionStore(sessions);
  return { directory, sessions, store, manager: new SessionImportManager(store) };
}

const timestamp = "2025-01-15T04:05:06.000Z";

function writeCodex(path: string, id: string | null, title: string): void {
  const rows = [
    { type: "session_meta", payload: { id, cwd: "/old/workspace", timestamp, title } },
    {
      type: "event_msg",
      timestamp,
      payload: { type: "user_message", message: "Original imported question" },
    },
    {
      type: "event_msg",
      timestamp,
      payload: { type: "agent_message", message: "Readable imported answer" },
    },
  ];
  fs.writeFileSync(path, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
}

it("keeps both source provenance and selected project after reopening, and deduplicates copies", async () => {
  const { directory, sessions, manager } = setup();
  const project = join(directory, "project");
  fs.mkdirSync(project);
  const codex = join(directory, "codex.jsonl");
  const copy = join(directory, "codex-copy.jsonl");
  const claude = join(directory, "claude.jsonl");
  writeCodex(codex, "a-stable-external-id", "Codex fixture");
  fs.copyFileSync(codex, copy);
  fs.writeFileSync(
    claude,
    JSON.stringify({
      type: "user",
      sessionId: "a-stable-external-id",
      cwd: "/different/workspace",
      timestamp,
      message: { role: "user", content: "Claude fixture question" },
    }),
  );
  const preview = await manager.preview([codex, claude, copy]);
  const [first, second, third] = preview.entries;
  expect(first).toMatchObject({
    source: "codex",
    title: "Codex fixture",
    messageCount: 2,
    workingDirectory: "/old/workspace",
    status: "ready",
  });
  expect(second).toMatchObject({ source: "claude-code", status: "ready" });
  const [codexResult, claudeResult, copyResult] = await manager.commit(
    preview.id,
    [{ id: first.id }, { id: second.id, project: null }, { id: third.id }],
    project,
  );
  expect([codexResult.status, claudeResult.status, copyResult.status]).toEqual([
    "imported",
    "imported",
    "duplicate",
  ]);
  expect(copyResult.sessionId).toBe(codexResult.sessionId);

  const reopened = new SessionStore(sessions);
  const codexId = codexResult.sessionId!;
  expect(reopened.getMeta(codexId)).toMatchObject({
    title: "Codex fixture",
    workingDirectory: project,
    createdAt: Date.parse(timestamp),
    importedFrom: {
      source: "codex",
      originalId: "a-stable-external-id",
      workingDirectory: "/old/workspace",
    },
  });
  expect(reopened.getMeta(claudeResult.sessionId!)).toMatchObject({
    standalone: true,
    importedFrom: { source: "claude-code" },
  });
  expect(
    reopened
      .load(codexId)
      .map((message) => [message.role, messageText(message), message.timestamp]),
  ).toEqual([
    ["user", "Original imported question", Date.parse(timestamp)],
    ["assistant", "Readable imported answer", Date.parse(timestamp)],
  ]);
  expect((await reopened.searchTranscripts("Readable imported answer")).hits).toMatchObject([
    { sessionId: codexId },
  ]);
  expect(reopened.exportMarkdown(codexId, "en").markdown).toContain("Readable imported answer");
  const retry = new SessionImportManager(reopened);
  const repicked = await retry.preview([copy]);
  expect(repicked.entries[0].status).toBe("imported");
  expect(await retry.commit(repicked.id, [{ id: repicked.entries[0].id }])).toMatchObject([
    { status: "duplicate", sessionId: codexId },
  ]);

  fs.unlinkSync(join(sessions, "index.json"));
  const reconstructed = new SessionImportManager(new SessionStore(sessions));
  expect((await reconstructed.preview([copy])).entries[0].status).toBe("imported");
});

it("keeps independent results when a source changes or a destination disappears and retries failures", async () => {
  const { directory, manager, store } = setup();
  const files = ["changed", "destination", "valid"].map((name) => join(directory, name + ".jsonl"));
  for (const [index, path] of files.entries())
    writeCodex(path, `external-${index}`, `Session ${index}`);
  const preview = await manager.preview(files);
  fs.appendFileSync(files[0], "\n");
  const [changed, destination, valid] = preview.entries;
  expect(
    await manager.commit(preview.id, [
      { id: changed.id },
      { id: destination.id, project: join(directory, "missing") },
      { id: valid.id },
    ]),
  ).toMatchObject([
    { status: "failed", reason: "changed" },
    { status: "failed", reason: "project" },
    { status: "imported" },
  ]);
  expect(
    await manager.commit(preview.id, [{ id: destination.id }, { id: valid.id }]),
  ).toMatchObject([{ status: "imported" }, { status: "duplicate" }]);
  expect(store.list()).toHaveLength(2);
});

it("rolls back the failed index write and recovers an interrupted import at startup", async () => {
  const { directory, sessions, manager, store } = setup();
  const sources = ["first", "second"].map((name) => join(directory, name + ".jsonl"));
  writeCodex(sources[0], "first", "First");
  writeCodex(sources[1], "second", "Second");
  const preview = await manager.preview(sources);
  const actual = await vi.importActual<typeof fs>("node:fs");
  let fail = true;
  const rename = vi.mocked(fs.renameSync).mockImplementation((source, destination) => {
    if (destination === join(sessions, "index.json") && fail) {
      fail = false;
      throw new Error("The session index is locked");
    }
    actual.renameSync(source, destination);
  });
  try {
    const selections = preview.entries.map(({ id }) => ({ id }));
    expect(await manager.commit(preview.id, selections)).toMatchObject([
      { status: "failed", reason: "write" },
      { status: "imported" },
    ]);
    const [saved] = store.list();
    const transcript = join(sessions, saved.id + ".jsonl");
    expect(fs.readdirSync(sessions).sort()).toEqual([saved.id + ".jsonl", "index.json"].sort());

    const interruptedId = randomUUID();
    fs.copyFileSync(transcript, join(sessions, interruptedId + ".jsonl"));
    const journal = join(sessions, SESSION_PENDING_IMPORT_FILE);
    fs.writeFileSync(journal, JSON.stringify(interruptedId));
    const restarted = new SessionStore(sessions);
    expect(restarted.list().map(({ id }) => id)).toEqual([saved.id]);
    expect(fs.existsSync(journal)).toBe(false);
    expect(fs.existsSync(join(sessions, interruptedId + ".jsonl"))).toBe(false);
    fs.writeFileSync(journal, JSON.stringify(saved.id));
    expect(new SessionStore(sessions).load(saved.id)).toHaveLength(2);
    expect(fs.existsSync(journal)).toBe(false);
    expect(await manager.commit(preview.id, selections)).toMatchObject([
      { status: "imported" },
      { status: "duplicate" },
    ]);
  } finally {
    rename.mockRestore();
  }
});

it("deduplicates without an external ID and ignores directory links outside the selected tree", async () => {
  const { directory, sessions, manager } = setup();
  const root = join(directory, "selected");
  const nested = join(root, "nested");
  const outside = join(directory, "outside");
  fs.mkdirSync(nested, { recursive: true });
  fs.mkdirSync(outside);
  const first = join(nested, "chat.jsonl");
  const copy = join(outside, "chat.jsonl");
  writeCodex(first, null, "Stable fallback");
  fs.copyFileSync(first, copy);
  fs.symlinkSync(outside, join(root, "link"), "junction");
  const preview = await manager.preview([root], true);
  expect(preview.entries.map(({ path }) => path)).toEqual([first]);
  expect(await manager.commit(preview.id, [{ id: preview.entries[0].id }])).toMatchObject([
    { status: "imported" },
  ]);
  const restarted = new SessionImportManager(new SessionStore(sessions));
  const repicked = await restarted.preview([copy]);
  expect(repicked.entries[0].status).toBe("imported");
  fs.renameSync(nested, join(root, "previous"));
  fs.symlinkSync(outside, nested, "junction");
  expect(await manager.commit(preview.id, [{ id: preview.entries[0].id }])).toMatchObject([
    { status: "failed", reason: "unavailable" },
  ]);
});
