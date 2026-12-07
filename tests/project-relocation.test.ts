// @env node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import { SessionStore } from "../src/main/agent-host/session-store";
import { workerLink, workerWorktreeState } from "../src/main/agent-host/worker-links";
import { ProjectRelocation } from "../src/main/project-relocation";
import type { Settings } from "../src/main/settings/types";
import type { ManagedWorktree } from "../src/shared/contract";

vi.mock("electron", () => ({ safeStorage: {} }));

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    windowsHide: true,
    encoding: "utf8",
    stdio: "pipe",
  }).trimEnd();
}

function initGit(directory: string, title: string): string {
  mkdirSync(directory);
  git(directory, "init", "-q", "--template=", "--initial-branch=main");
  git(directory, "config", "user.name", "Pilot Test");
  git(directory, "config", "user.email", "pilot@example.invalid");
  git(directory, "config", "commit.gpgsign", "false");
  writeFileSync(join(directory, "tracked.txt"), title + "\n");
  git(directory, "add", "tracked.txt");
  git(directory, "commit", "-qm", title);
  return git(directory, "rev-parse", "HEAD");
}

it("relocates a renamed project, retains unresolved worktrees, and remembers the result on reopen", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-relocate-"));
  const root = realpathSync.native(profile.path);
  const source = join(root, "旧 项目");
  const destination = join(root, "新 项目");
  const directory = join(root, "Linked worktree");
  const baseCommit = initGit(source, "Original repository");
  git(source, "worktree", "add", "-qb", "linked", directory);
  const storage = join(root, "sessions");
  const store = new SessionStore(storage);
  const linked: ManagedWorktree = {
    id: randomUUID(),
    projectDirectory: source,
    directory,
    branch: "linked",
    baseBranch: "main",
    baseCommit,
  };
  const missing = {
    ...linked,
    id: randomUUID(),
    directory: join(root, "missing-worktree"),
    branch: "missing",
  };
  store.saveWorktree(linked);
  store.saveWorktree(missing);
  const chat = store.create(source);
  const worktreeChat = store.create(linked.directory);
  const missingChat = store.create(missing.directory);
  const linkedWorker = workerLink(chat, worktreeChat, linked, "Check the linked checkout.");
  const missingWorker = workerLink(chat, missingChat, missing, "Check the missing checkout.");
  store.associateWorker(linkedWorker);
  store.associateWorker(missingWorker);
  const draftId = randomUUID();
  store.saveNewChatDraft({
    id: draftId,
    workingDirectory: source,
    draft: ["Keep this draft"],
    settings: {},
  });
  const planner = new ProjectRelocation(store, () => false);
  expect(planner.canRelocate(source)).toBe(false);

  renameSync(source, destination);
  git(destination, "worktree", "repair", directory);
  expect(planner.canRelocate(source)).toBe(true);
  const preview = await planner.preview(source, destination);
  expect(preview).toMatchObject({ source, destination, sessionCount: 1, draftCount: 1 });
  expect(preview.blocked).toBeUndefined();
  expect(preview.worktrees).toEqual(
    expect.arrayContaining([
      { id: linked.id, directory, status: "verified" },
      { id: missing.id, directory: missing.directory, status: "unverified" },
    ]),
  );
  await expect(planner.confirm(preview.id)).resolves.toEqual({ source, destination });

  const reopened = new SessionStore(storage);
  expect(reopened.getMeta(chat.id)?.workingDirectory).toBe(destination);
  expect(reopened.newChatDraft(destination)).toMatchObject({
    id: draftId,
    draft: ["Keep this draft"],
  });
  expect(reopened.getMeta(worktreeChat.id)?.workingDirectory).toBe(directory);
  expect(reopened.worktreeAt(directory)?.projectDirectory).toBe(destination);
  expect(reopened.getMeta(missingChat.id)?.workingDirectory).toBe(missing.directory);
  expect(reopened.worktreeAt(missing.directory)?.projectDirectory).toBe(source);
  const workerLinks = reopened.workerLinks();
  expect(workerLinks).toEqual([{ ...linkedWorker, projectDirectory: destination }, missingWorker]);
  await expect(workerWorktreeState(reopened, workerLinks[0]!)).resolves.toBe("available");
  await expect(workerWorktreeState(reopened, workerLinks[1]!)).resolves.toBe("unavailable");
  expect(reopened.hasProject(source)).toBe(true);
  await expect(planner.confirm(preview.id)).rejects.toThrow("请重新预览");
});

it("rejects an unrelated Git repository and reports target ownership conflicts", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-relocate-"));
  const root = realpathSync.native(profile.path);
  const source = join(root, "Old repository");
  const destination = join(root, "Moved repository");
  const unrelated = join(root, "Unrelated repository");
  const commit = initGit(source, "Original repository");
  initGit(unrelated, "Unrelated repository");
  const store = new SessionStore(join(root, "sessions"));
  const chat = store.create(source);
  store.startCheckpoint(chat.id, [], {
    type: "pilot_run_checkpoint",
    runId: randomUUID(),
    startIndex: 0,
    pending: [],
    actions: [],
    gitBaseline: { root: source, head: commit, format: "sha1", entries: [] },
    workingDirectory: source,
  });
  renameSync(source, destination);

  const planner = new ProjectRelocation(store, () => false);
  const repoMismatch = await planner.preview(source, unrelated);
  expect(repoMismatch.blocked).toBe("repository");
  await expect(planner.confirm(repoMismatch.id)).rejects.toThrow("Git 仓库与旧项目记录不匹配");
  expect(store.getMeta(chat.id)?.workingDirectory).toBe(source);

  store.create(destination);
  store.saveNewChatDraft({
    id: randomUUID(),
    workingDirectory: destination,
    draft: ["Other draft"],
    settings: {},
  });
  const conflict = await planner.preview(source, destination);
  expect(conflict).toMatchObject({
    blocked: "target-conflict",
    conflictSessionCount: 1,
    conflictDraftCount: 1,
  });
  await expect(planner.confirm(conflict.id)).rejects.toThrow("目标目录已有 Pilot 会话");
  expect(store.getMeta(chat.id)?.workingDirectory).toBe(source);
});

it("rechecks active work, records, and the real destination identity after preview", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-relocate-"));
  const root = realpathSync.native(profile.path);
  const source = join(root, "Missing project");
  const destination = join(root, "Selected project");
  mkdirSync(destination);
  const store = new SessionStore(join(root, "sessions"));
  const chat = store.create(source);
  let busy = false;
  const planner = new ProjectRelocation(
    store,
    (directories) => busy && directories.includes(destination),
  );
  const first = await planner.preview(source, destination);
  busy = true;
  await expect(planner.confirm(first.id)).rejects.toThrow("请先结束相关项目");
  busy = false;

  const second = await planner.preview(source, destination);
  store.create(source);
  await expect(planner.confirm(second.id)).rejects.toThrow("请重新预览");

  const third = await planner.preview(source, destination);
  renameSync(destination, join(root, "Previous selection"));
  mkdirSync(destination);
  await expect(planner.confirm(third.id)).rejects.toThrow("请重新预览");

  const cancelled = await planner.preview(source, destination);
  planner.cancel(cancelled.id);
  await expect(planner.confirm(cancelled.id)).rejects.toThrow("请重新预览");
  expect(store.getMeta(chat.id)?.workingDirectory).toBe(source);
  expect(store.relocationRecords(source, destination).sessions).toHaveLength(2);
});

it("keeps an old checkpoint readable and starts a new turn only in the fork's relocated directory", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-relocate-checkpoint-"));
  const root = realpathSync.native(profile.path);
  const source = join(root, "Original project");
  const destination = join(root, "Moved project");
  mkdirSync(source);
  const storage = join(root, "sessions");
  const store = new SessionStore(storage);
  const { id } = store.create(source);
  const runId = randomUUID();
  const original = {
    role: "user",
    content: "History from the original path",
    timestamp: 100,
  } as const;
  store.startCheckpoint(id, [], {
    type: "pilot_run_checkpoint",
    runId,
    startIndex: 0,
    workingDirectory: source,
    pending: [original],
    actions: [],
    gitBaseline: null,
  });
  const settings: Settings = {
    providers: [{ id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" }],
    activeProviderId: "faux",
  };
  const makeHost = (sessions: SessionStore): AgentHost =>
    new AgentHost({
      store: sessions,
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: () => {},
      mcp: new McpManager(() => settings, "0.0.0"),
      skillsDir: join(root, "skills"),
    });
  const host = makeHost(store);
  host.loadSession(id);
  renameSync(source, destination);
  const preview = await host.previewProjectRelocation(source, destination);
  await expect(host.applyProjectRelocation(preview.id)).resolves.toEqual({ source, destination });
  expect(host.getWorkingDirectory()).toBe(destination);

  const reloaded = new SessionStore(storage);
  const restarted = makeHost(reloaded);
  const reopened = restarted.loadSession(id);
  expect(restarted.getWorkingDirectory()).toBe(destination);
  expect(reopened.interruptedRun).toMatchObject({ sessionId: id, runId });
  expect(reloaded.checkpoint(id)).toMatchObject({ workingDirectory: source, pending: [original] });
  expect(reopened.messages).toMatchObject([
    { role: "user", parts: [{ type: "text", text: original.content }] },
  ]);
  expect(() => restarted.resume({ sessionId: id, runId })).toThrow("属于项目的原目录");
  expect(() => restarted.prompt("Start in the moved project", id, destination)).toThrow(
    "属于项目的原目录",
  );
  expect(reloaded.checkpoint(id)?.runId).toBe(runId);

  const fork = restarted.branchMessage(id, reopened.messages[0].id, "fork");
  const forkedId = fork.sessionId!;
  expect(forkedId).not.toBe(id);
  expect(fork.messages).toMatchObject(reopened.messages);
  expect(restarted.getWorkingDirectory()).toBe(destination);
  expect(reloaded.checkpoint(forkedId)).toBeUndefined();
  await restarted.prompt("Continue from the copied history", forkedId, destination);
  expect(reloaded.getMeta(forkedId)).toMatchObject({
    workingDirectory: destination,
    lastRunResult: "success",
  });
  expect(
    reloaded
      .load(forkedId)
      .filter(({ role }) => role === "user")
      .map(({ content }) => content),
  ).toEqual([original.content, "Continue from the copied history"]);
  expect(reloaded.checkpoint(id)?.runId).toBe(runId);
});
