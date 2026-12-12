// @env node
import {
  appendFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished, vi, type Mock } from "vitest";

import { SessionStore } from "../src/main/agent-host/session-store";
import { StorageMaintenance } from "../src/main/storage-usage";
import type { StorageWindow } from "../src/main/storage-usage/types";

vi.mock("node:fs/promises", { spy: true });

function setup(): {
  sessions: string;
  logs: string;
  profile: string;
  owner: StorageWindow;
  storage: StorageMaintenance;
  getCacheSize: Mock<() => Promise<number>>;
  clearCache: Mock<() => Promise<void>>;
} {
  const temp = mkdtempDisposableSync(join(tmpdir(), "pilot-storage-"));
  onTestFinished(() => temp.remove());
  const sessions = join(temp.path, "sessions");
  const logs = join(temp.path, "logs");
  const getCacheSize = vi.fn<() => Promise<number>>().mockResolvedValue(4096);
  const clearCache = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const owner = { session: { getCacheSize, clearCache } };
  const storage = new StorageMaintenance(sessions, logs);
  return { sessions, logs, profile: temp.path, owner, storage, getCacheSize, clearCache };
}

it("counts only stored user images, transcripts and rotated Pilot logs without editing the profile", async () => {
  const { sessions, logs, profile, storage, owner, getCacheSize, clearCache } = setup();
  const store = new SessionStore(sessions);
  const { id } = store.create();
  const image = {
    type: "image",
    name: "old.png",
    mimeType: "image/png",
    data: "iVBORw0KGgo=",
  } as const;
  const message = { role: "user" as const, content: [image], timestamp: 1 };
  store.save(id, [message]);
  store.appendCheckpoint(id, [message], {
    type: "pilot_run_checkpoint",
    workingDirectory: null,
    runId: "ongoing",
    startIndex: 1,
    pending: [message],
    actions: [],
  });
  store.saveDraft(id, ["private draft"]);
  store.saveDraftImages(id, [image]);
  store.saveNextTurnQueue(id, { entries: [], received: [{ id: "queued", queuedAt: 1 }] });
  mkdirSync(logs);
  const live = join(logs, "pilot.log");
  const marker = join(logs, ".running");
  const backup = join(profile, "safety.pilot-backup");
  const staging = join(profile, ".pilot-restore");
  mkdirSync(staging);
  const old = join(sessions, "legacy.jsonl");
  writeFileSync(old, JSON.stringify(message));
  writeFileSync(live, "active");
  writeFileSync(join(logs, "pilot.log.1"), "old");
  writeFileSync(join(logs, "pilot.log.100"), "foreign");
  writeFileSync(marker, "run");
  writeFileSync(backup, "backup");
  writeFileSync(join(staging, "state.json"), "restore");
  const transcript = join(sessions, id + ".jsonl");
  const files = [
    live,
    marker,
    backup,
    join(staging, "state.json"),
    old,
    transcript,
    join(sessions, "index.json"),
    join(sessions, id + ".draft.json"),
    join(sessions, id + ".draft-images.json"),
    join(sessions, id + ".next-turns.json"),
  ];
  const original = files.map((path) => readFileSync(path));
  const report = await storage.preview(owner);
  expect(report).toEqual({
    transcriptBytes: readFileSync(old).length + readFileSync(transcript).length,
    imageBytes: image.data.length * 3,
    logBytes: 9,
    cacheBytes: 4096,
    skippedFiles: 0,
    token: expect.any(String),
  });
  expect(clearCache).not.toHaveBeenCalled();
  expect(JSON.stringify(report)).not.toContain(id);
  expect(JSON.stringify(report)).not.toContain(profile);
  getCacheSize.mockResolvedValueOnce(4096).mockResolvedValueOnce(0);
  await expect(storage.clear(owner, report.token!)).resolves.toBe(0);
  expect(clearCache).toHaveBeenCalledOnce();
  expect(files.map((path) => readFileSync(path))).toEqual(original);
  const reopened = new SessionStore(sessions);
  expect(reopened.loadDraft(id)).toEqual(["private draft"]);
  expect(reopened.loadDraftImages(id)).toEqual([image]);
  expect(reopened.checkpoint(id)?.pending).toEqual([message]);
});

it("counts archived and forked copies of a multi-chunk image without double-counting text", async () => {
  const { sessions, storage, owner } = setup();
  const store = new SessionStore(sessions);
  const { id } = store.create();
  const data = "iVBORw0KGgoA" + "AAAA".repeat(50_000);
  store.save(id, [
    {
      role: "user",
      timestamp: 1,
      content: [
        { type: "text", text: "图片".repeat(20_000) },
        { type: "image", mimeType: "image/png", data },
      ],
    },
  ]);
  const fork = store.fork(id)!;
  store.setArchived(id, true);
  const report = await storage.preview(owner);
  expect(report.skippedFiles).toBe(0);
  expect(report.imageBytes).toBe(data.length * 2);
  expect(report.transcriptBytes).toBeGreaterThan(report.imageBytes);
  const copies = [id, fork.id].map((name) => join(sessions, name + ".jsonl"));
  const original = copies.map((path) => readFileSync(path));
  await storage.clear(owner, report.token!);
  expect(copies.map((path) => readFileSync(path))).toEqual(original);
});

it("keeps an incomplete format header distinct from a legacy final record", async () => {
  const { sessions, storage, owner } = setup();
  mkdirSync(sessions);
  writeFileSync(join(sessions, "partial.jsonl"), '{"type":"pilot_transcript","formatVersion":1}');
  writeFileSync(join(sessions, "old.jsonl"), '{"role":"user","content":"legacy"}');
  await expect(storage.preview(owner)).resolves.toMatchObject({ skippedFiles: 1 });
});

it("does not mix the initial size with images appended before opening a file", async () => {
  const { sessions, storage, owner } = setup();
  mkdirSync(sessions);
  const path = join(sessions, "growing.jsonl");
  writeFileSync(path, '{"role":"user","content":"first"}\n');
  const original = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const data = "iVBORw0KGgoA" + "AAAA".repeat(32);
  vi.mocked(open).mockImplementationOnce((file, flags, mode) => {
    appendFileSync(
      path,
      JSON.stringify({ role: "user", content: [{ type: "image", mimeType: "image/png", data }] }),
    );
    return original.open(file, flags, mode);
  });
  await expect(storage.preview(owner)).resolves.toMatchObject({ skippedFiles: 1, imageBytes: 0 });
  await expect(storage.preview(owner)).resolves.toMatchObject({
    skippedFiles: 0,
    imageBytes: data.length,
  });
});

it("skips linked directories, linked files, malformed and newer records without exposing contents", async () => {
  const { sessions, profile, logs, storage, owner } = setup();
  const external = join(profile, "project");
  mkdirSync(external);
  mkdirSync(sessions);
  const source = join(external, "pilot.log");
  writeFileSync(source, "private");
  symlinkSync(external, logs, "junction");
  linkSync(source, join(sessions, "unexpected.jsonl"));
  symlinkSync(external, join(sessions, "directory.jsonl"), "junction");
  writeFileSync(join(sessions, "broken.jsonl"), "{");
  writeFileSync(join(sessions, "future.jsonl"), '{"type":"pilot_transcript","formatVersion":99}\n');
  writeFileSync(join(sessions, "legacy.jsonl"), '{"role":"user","content":"hello"}\n');
  const report = await storage.preview(owner);
  expect(report.skippedFiles).toBe(5);
  expect(report.imageBytes).toBe(0);
  expect(report.logBytes).toBe(0);
  expect(report.transcriptBytes).toBeGreaterThan(0);
  await storage.clear(owner, report.token!);
  expect(readFileSync(source, "utf8")).toBe("private");
});

it("does not create missing directories or issue cleanup tokens for an empty or inaccessible cache", async () => {
  const { sessions, logs, owner, storage, getCacheSize, clearCache } = setup();
  getCacheSize.mockResolvedValueOnce(0).mockRejectedValueOnce(new Error("denied"));
  const empty = await storage.preview(owner);
  expect(empty).toEqual({
    transcriptBytes: 0,
    imageBytes: 0,
    logBytes: 0,
    cacheBytes: 0,
    skippedFiles: 0,
  });
  expect(existsSync(sessions)).toBe(false);
  expect(existsSync(logs)).toBe(false);
  const unavailable = await storage.preview(owner);
  expect(unavailable.cacheBytes).toBeNull();
  expect(unavailable.token).toBeUndefined();
  expect(clearCache).not.toHaveBeenCalled();
});

it("checks the preview owner, freshness, size and single use before clearing", async () => {
  const { storage, owner, getCacheSize, clearCache } = setup();
  const first = await storage.preview(owner);
  await expect(storage.clear({ ...owner }, first.token!)).rejects.toThrow("重新统计");
  const next = await storage.preview(owner);
  await expect(storage.clear(owner, first.token!)).rejects.toThrow("重新统计");
  getCacheSize.mockResolvedValueOnce(4097);
  await expect(storage.clear(owner, next.token!)).rejects.toThrow("重新统计");
  await expect(storage.clear(owner, next.token!)).rejects.toThrow("重新统计");
  expect(clearCache).not.toHaveBeenCalled();
  const last = await storage.preview(owner);
  const pending = storage.clear(owner, last.token!);
  await expect(storage.clear(owner, last.token!)).rejects.toThrow("重新统计");
  await pending;
  expect(clearCache).toHaveBeenCalledOnce();
});

it("rejects an expired preview and allows retry after a cache failure without disclosing the path", async () => {
  const { storage, owner, clearCache } = setup();
  const report = await storage.preview(owner);
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3600000);
  try {
    await expect(storage.clear(owner, report.token!)).rejects.toThrow("重新统计");
  } finally {
    now.mockRestore();
  }
  clearCache.mockRejectedValueOnce(new Error("private path"));
  const retry = await storage.preview(owner);
  await expect(storage.clear(owner, retry.token!)).rejects.toThrow(/^无法清除 HTTP 缓存/);
  clearCache.mockImplementationOnce(() => {
    throw new Error("private native error");
  });
  await expect(storage.clear(owner, (await storage.preview(owner)).token!)).rejects.toThrow(
    /^无法清除 HTTP 缓存/,
  );
  await storage.clear(owner, (await storage.preview(owner)).token!);
  expect(clearCache).toHaveBeenCalledTimes(3);
});
