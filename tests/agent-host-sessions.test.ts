// @env node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentTool } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { previewWorkspaceReference } from "../src/main/workspace/reference";
import { searchWorkspace } from "../src/main/workspace/search";
import type { ComposerDraft, UiAgentEvent } from "../src/shared/contract";
import { mcpToolSession } from "./agent-host-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

it("restores project drafts and their settings before creating a chat on the first send", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-session-settings-"));
  const root = realpathSync(profile.path);
  const sessions = join(root, "sessions");
  const next = join(root, "next");
  mkdirSync(next);
  const providers = [
    { id: "default", kind: "faux", name: "Default", modelId: "general" },
    { id: "alpha", kind: "faux", name: "Alpha", modelId: "model-a" },
    { id: "beta", kind: "faux", name: "Beta", modelId: "model-b" },
  ] as const;
  const settings: Settings = {
    providers: [...providers],
    activeProviderId: "default",
    approvalMode: "standard",
  };
  const permissionRequests: string[] = [];
  const createHost = (): AgentHost => {
    const host = new AgentHost({
      getSettings: () => settings,
      saveSettings: vi.fn<(value: Settings) => void>(),
      broadcast: (event) => {
        if (event.type === "permission_request") {
          permissionRequests.push(event.requestId);
          setTimeout(() => host.respondPermission(event.run, event.requestId, "deny"), 0);
        }
      },
      store: new SessionStore(sessions),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
    return host;
  };
  const host = createHost();
  const draftA: ComposerDraft = [
    "ALPHA\n",
    { type: "file", id: "readme.md", label: "readme.md", meta: { workingDirectory: root } },
  ];
  const draftB: ComposerDraft = [" BETA\n "];
  const modelA = { providerId: "alpha", modelId: "model-a" };
  const modelB = { providerId: "beta", modelId: "model-b" };
  const a = host.getSnapshot().composerId;
  host.saveSessionDraft(a, draftA);
  host.updateSessionSettings(a, { model: modelA, approvalMode: "read-only" });
  expect(await host.bindProject(a, root)).toMatchObject({
    composerId: a,
    composerDraft: draftA,
    draftWorkingDirectory: root,
    sessionId: null,
    sessions: [],
  });

  const b = host.openProject(next).composerId;
  expect(b).not.toBe(a);
  expect(() => host.saveSessionDraft(a, ["stale"])).toThrow("会话已切换");
  host.updateSessionSettings(b, { model: modelB, approvalMode: "full-access" });
  host.saveSessionDraft(b, draftB);
  expect(host.verificationScope(b, next)).toMatchObject({ sessionId: b, workingDirectory: next });
  expect(() => host.prompt("Stale project", b, root)).toThrow("工作目录已变更");
  expect(host.getSnapshot().sessions).toEqual([]);
  settings.activeProviderId = "default";

  for (const current of [host, createHost()]) {
    const alpha = current.openProject(root);
    expect(alpha).toMatchObject({
      composerId: a,
      composerDraft: draftA,
      draftWorkingDirectory: root,
      draftSettings: { model: modelA, approvalMode: "read-only" },
      sessions: [],
    });
    const beta = current.openProject(next);
    expect(beta).toMatchObject({
      composerId: b,
      composerDraft: draftB,
      draftWorkingDirectory: next,
      draftSettings: { model: modelB, approvalMode: "full-access" },
      sessions: [],
    });
    expect(beta.settings).toMatchObject({ activeProviderId: "default", approvalMode: "standard" });
  }

  const restarted = createHost();
  const resolve = vi.spyOn(models, "resolveModel");
  try {
    restarted.openProject(root);
    await restarted.prompt("A 演示", a);
    const file = join(root, "pilot-demo.txt");
    expect(existsSync(file)).toBe(false);
    expect(restarted.getSnapshot()).toMatchObject({
      sessionId: a,
      composerDraft: [],
      sessions: [{ id: a, approvalMode: "read-only", model: modelA }],
    });

    restarted.openProject(next);
    expect(restarted.getSnapshot().composerDraft).toEqual(draftB);
    await restarted.prompt("B 演示", b);
    expect(existsSync(join(next, "pilot-demo.txt"))).toBe(true);
    expect(restarted.getSnapshot().sessionId).toBe(b);
    expect(permissionRequests).toEqual([]);
    expect(resolve.mock.calls.map(([provider]) => [provider.id, provider.modelId])).toEqual([
      ["alpha", "model-a"],
      ["beta", "model-b"],
    ]);
  } finally {
    resolve.mockRestore();
  }
});

it("uses the global defaults for older chats and after clearing session settings", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-session-defaults-"));
  const sessions = join(profile.path, "sessions");
  const store = new SessionStore(sessions);
  const old = store.create();
  const primary = { id: "primary", kind: "faux", name: "Primary", modelId: "basic" } as const;
  const alternate = { id: "alternate", kind: "faux", name: "Alternate", modelId: "alt" } as const;
  const settings: Settings = {
    providers: [primary, alternate],
    activeProviderId: "primary",
    approvalMode: "read-only",
    workingDirectory: realpathSync(profile.path),
  };
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    store,
    skillsDir: join(profile.path, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const resolve = vi.spyOn(models, "resolveModel");
  try {
    expect((await host.loadSession(old.id)).composerDraft).toEqual([]);
    await host.prompt("Use the original default: 演示");
    const file = join(profile.path, "pilot-demo.txt");
    expect(existsSync(file)).toBe(false);
    host.updateSessionSettings(old.id, {
      model: { providerId: "primary", modelId: "basic" },
      approvalMode: "read-only",
    });
    settings.activeProviderId = "alternate";
    settings.approvalMode = "full-access";
    await host.prompt("Keep the explicitly selected provider: 演示");
    expect(existsSync(file)).toBe(false);
    host.updateSessionSettings(old.id, { model: null, approvalMode: null });
    await host.prompt("Use both defaults: 演示");
    expect(existsSync(file)).toBe(true);
    expect(resolve.mock.calls.map(([provider]) => provider.modelId)).toEqual(["basic", "alt"]);
    const saved = new SessionStore(sessions).getMeta(old.id);
    expect(saved?.model).toBeUndefined();
    expect(saved?.approvalMode).toBeUndefined();
  } finally {
    resolve.mockRestore();
  }
});

it("inherits model selection from the owning project and blocks missing explicit selections", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-project-models-"));
  const root = realpathSync.native(profile.path);
  const projectA = join(root, "project A");
  const projectB = join(root, "project B");
  const worktreeA = join(root, "worktree A");
  const worktreeB = join(root, "worktree B");
  mkdirSync(projectA);
  mkdirSync(projectB);
  const git = (directory: string, args: string[]): string =>
    execFileSync("git", args, { cwd: directory, windowsHide: true, encoding: "utf8" }).trim();
  const init = (project: string, worktree: string): string => {
    git(project, ["init", "-q", "--template=", "--initial-branch=main"]);
    git(project, [
      "-c",
      "user.name=Pilot Test",
      "-c",
      "user.email=pilot@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--allow-empty",
      "-qm",
      "Fixture",
    ]);
    git(project, ["worktree", "add", "-q", "-b", "task", worktree]);
    return git(project, ["rev-parse", "HEAD"]);
  };
  const sessions = join(root, "sessions");
  const store = new SessionStore(sessions);
  for (const [projectDirectory, directory] of [
    [projectA, worktreeA],
    [projectB, worktreeB],
  ]) {
    const baseCommit = init(projectDirectory, directory);
    store.saveWorktree({
      id: randomUUID(),
      projectDirectory,
      directory,
      baseCommit,
      baseBranch: "main",
      branch: "task",
    });
  }
  const primary = { id: "primary", kind: "faux", name: "Primary", modelId: "model-a" } as const;
  const alternate = {
    id: "alternate",
    kind: "faux",
    name: "Alternate",
    modelId: "model-b",
  } as const;
  const modelA = { providerId: primary.id, modelId: primary.modelId };
  const modelB = { providerId: alternate.id, modelId: alternate.modelId };
  let settings: Settings = { providers: [primary, alternate], activeProviderId: primary.id };
  const createHost = (sessionStore: SessionStore): AgentHost =>
    new AgentHost({
      store: sessionStore,
      getSettings: () => settings,
      saveSettings: (value) => {
        settings = value;
      },
      broadcast: () => {},
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  const host = createHost(store);
  const first = store.create(worktreeA, randomUUID(), { approvalMode: "read-only" });
  const second = store.create(worktreeB);
  host.loadSession(first.id);
  expect(() => host.setProjectModel(first.id, projectB, modelB)).toThrow("项目已切换");
  host.setProjectModel(first.id, projectA, modelB);
  expect(host.getSnapshot().settings.projectModels).toEqual({ [projectA]: modelB });
  const restarted = createHost(new SessionStore(sessions));
  const resolved = vi.spyOn(models, "resolveModel");
  try {
    restarted.loadSession(first.id);
    await restarted.prompt("Use inherited project model", first.id);
    restarted.updateSessionSettings(first.id, { model: modelA });
    await restarted.prompt("Use explicit session model", first.id);
    restarted.updateSessionSettings(first.id, { model: null });
    await restarted.prompt("Restore inherited project model", first.id);
    restarted.loadSession(second.id);
    await restarted.prompt("Use global model in project B", second.id);
    expect(resolved.mock.calls.map(([provider]) => provider.id)).toEqual([
      alternate.id,
      primary.id,
      alternate.id,
      primary.id,
    ]);
    restarted.loadSession(first.id);
    settings = { ...settings, providers: [primary] };
    expect(() => restarted.prompt("Do not switch providers", first.id)).toThrow("所选模型已不可用");
    expect(resolved).toHaveBeenCalledTimes(4);
    restarted.setProjectModel(first.id, projectA, null);
    expect(restarted.getSnapshot().sessions.find(({ id }) => id === first.id)?.approvalMode).toBe(
      "read-only",
    );
    await restarted.prompt("Restore global model", first.id);
    expect(resolved.mock.calls.at(-1)?.[0].id).toBe(primary.id);
  } finally {
    resolved.mockRestore();
  }
}, 20_000);

it("starts a fresh draft for the chosen project and preserves explicit standalone chats", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-new-chat-targets-"));
  const root = realpathSync(profile.path);
  const project = join(root, "project");
  const otherProject = join(root, "other-project");
  const fallback = join(root, "fallback");
  for (const directory of [project, otherProject, fallback]) mkdirSync(directory);
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    approvalMode: "full-access",
    workingDirectory: fallback,
  };
  const sessions = join(root, "sessions");
  const createHost = (): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: () => {},
      store: new SessionStore(sessions),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  const host = createHost();
  const projectDraft = host.openProject(project).composerId;
  host.saveSessionDraft(projectDraft, ["Keep this project draft"]);
  host.openProject(otherProject);

  const explicitProject = host.newSession({ directory: project });
  expect(explicitProject).toMatchObject({
    draftWorkingDirectory: project,
    composerDraft: [],
    sessions: [],
  });
  expect(explicitProject.composerId).not.toBe(projectDraft);
  expect(host.openProject(project).composerId).toBe(projectDraft);

  const standalone = host.newSession({ standalone: true });
  expect(standalone).toMatchObject({
    draftStandalone: true,
    draftWorkingDirectory: null,
    composerDraft: [],
    sessions: [],
  });
  host.saveSessionDraft(standalone.composerId, ["Keep this standalone draft"]);
  const restored = createHost();
  expect(restored.getSnapshot()).toMatchObject({
    composerId: standalone.composerId,
    composerDraft: ["Keep this standalone draft"],
    draftStandalone: true,
  });
  expect(restored.getWorkingDirectory()).toBe(fallback);
  await restored.prompt("Run the demo: 演示", standalone.composerId);
  expect(existsSync(join(fallback, "pilot-demo.txt"))).toBe(true);
  expect(restored.getSnapshot()).toMatchObject({
    sessions: [{ id: standalone.composerId, workingDirectory: fallback, standalone: true }],
  });
  expect(restored.getSnapshot().recentProjects).not.toContain(fallback);
  expect(restored.getProjectDirectory()).toBeUndefined();
  expect((await restored.searchSessions("Run the demo", null)).hits).toEqual([
    expect.objectContaining({ sessionId: standalone.composerId }),
  ]);
  expect((await restored.searchSessions("Run the demo", fallback)).hits).toEqual([]);

  const reopened = createHost();
  reopened.loadSession(standalone.composerId);
  expect(reopened.getProjectDirectory()).toBeUndefined();
  expect(reopened.getWorkingDirectory()).toBe(fallback);
  expect(reopened.newSession().draftStandalone).toBe(true);
  reopened.loadSession(standalone.composerId);
  expect((await reopened.archiveSession(standalone.composerId, true)).draftStandalone).toBe(true);
  expect(reopened.openProject(project).composerId).toBe(projectDraft);
});

it("archives project and worktree chats together using their stored project identity", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-archive-project-"));
  const project = join(profile.path, "missing-project");
  const worktree = join(profile.path, "missing-worktree");
  const sessionDir = join(profile.path, "sessions");
  const store = new SessionStore(sessionDir);
  const settings: Settings = { providers: [], activeProviderId: "" };
  const broadcast = vi.fn<(event: UiAgentEvent) => void>();
  const draft = {
    id: randomUUID(),
    workingDirectory: project,
    draft: ["Keep the draft"],
    settings: {},
  };
  store.saveWorktree({
    id: randomUUID(),
    projectDirectory: project,
    directory: worktree,
    branch: "fix",
    baseBranch: "main",
    baseCommit: "1".repeat(40),
    removed: true,
  });
  const { id: projectChat } = store.create(project);
  const { id: worktreeChat } = store.create(worktree);
  const { id: standaloneChat } = store.create(project, undefined, undefined, { standalone: true });
  const { id: otherChat } = store.create(join(profile.path, "other-project"));
  store.setPinned(projectChat, true);
  store.save(projectChat, [{ role: "user", content: "Keep the transcript", timestamp: 1 }]);
  store.saveDraft(projectChat, ["Keep the chat draft"]);
  store.saveNewChatDraft(draft);
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: () => {},
    broadcast,
    store,
    skillsDir: join(profile.path, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  host.loadSession(worktreeChat);
  const snapshot = host.archiveProjectChats(project);
  expect(snapshot).toMatchObject({
    sessionId: null,
    composerId: draft.id,
    draftWorkingDirectory: project,
    composerDraft: draft.draft,
  });
  expect(broadcast).toHaveBeenLastCalledWith({ type: "snapshot", navigation: "reset", snapshot });
  expect(snapshot.recentProjects).toContain(project);

  const reopened = new SessionStore(sessionDir);
  expect(reopened.getMeta(projectChat)).toMatchObject({ archived: true, pinned: true });
  expect(reopened.getMeta(worktreeChat)?.archived).toBe(true);
  expect(reopened.getMeta(standaloneChat)?.archived).toBeUndefined();
  expect(reopened.getMeta(otherChat)?.archived).toBeUndefined();
  expect(reopened.load(projectChat)).toEqual([
    { role: "user", content: "Keep the transcript", timestamp: 1 },
  ]);
  expect(reopened.loadDraft(projectChat)).toEqual(["Keep the chat draft"]);

  host.loadSession(otherChat);
  expect(host.archiveProjectChats(project).sessionId).toBe(otherChat);
  await host.archiveSession(projectChat, false);
  expect(host.loadSession(projectChat).messages).toMatchObject([
    { role: "user", parts: [{ type: "text", text: "Keep the transcript" }] },
  ]);
});

it("keeps every project chat unarchived when a project chat is still running", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-archive-active-project-"));
  const project = realpathSync(profile.path);
  const store = new SessionStore(join(project, "sessions"));
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const mcp = new McpManager(() => settings, "0.0.0");
  const preparation = Promise.withResolvers<AgentTool[]>();
  vi.spyOn(mcp, "openToolSession").mockReturnValueOnce(mcpToolSession(preparation.promise));
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: () => {},
    broadcast: () => {},
    store,
    skillsDir: join(project, "skills"),
    mcp,
  });
  const idle = store.create(project);
  const { composerId } = host.openProject(project);
  const running = host.prompt("First reply", composerId);
  try {
    expect(host.getSnapshot().activeRuns).toMatchObject([{ sessionId: composerId }]);
    expect(() => host.archiveProjectChats(project)).toThrow("项目中有聊天正在运行");
    expect(store.getMeta(composerId)?.archived).toBeUndefined();
    expect(store.getMeta(idle.id)?.archived).toBeUndefined();
  } finally {
    preparation.resolve([]);
    await running;
  }
  expect(host.archiveProjectChats(project).sessions.map(({ archived }) => archived)).toEqual([
    true,
    true,
  ]);
});

it("uses each project's files and tools after switching and reopening sessions", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-project-sessions-"));
  const root = realpathSync(profile.path);
  const alpha = join(root, "Project Alpha");
  const beta = join(root, "项目 Beta");
  mkdirSync(alpha);
  mkdirSync(beta);
  writeFileSync(join(alpha, "alpha.md"), "Alpha reference");
  writeFileSync(join(beta, "beta.md"), "Beta reference");
  writeFileSync(join(alpha, "pilot-demo.txt"), "Alpha original");
  writeFileSync(join(beta, "pilot-demo.txt"), "Beta original");

  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    workingDirectory: root,
    approvalMode: "full-access",
  };
  const createHost = (): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: vi.fn<(value: Settings) => void>(),
      broadcast: vi.fn<(event: UiAgentEvent) => void>(),
      store: new SessionStore(join(root, "sessions")),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  const host = createHost();
  const opened = await host.openProject(alpha);
  expect(opened).toMatchObject({ sessionId: null, draftWorkingDirectory: alpha });
  await host.prompt("Alpha 演示");
  const alphaId = host.getSnapshot().sessionId!;
  expect(readFileSync(join(alpha, "pilot-demo.txt"), "utf8")).toContain("faux");
  expect(readFileSync(join(beta, "pilot-demo.txt"), "utf8")).toBe("Beta original");

  await host.openProject(beta);
  await host.prompt("Beta 演示");
  const betaId = host.getSnapshot().sessionId!;
  expect(readFileSync(join(beta, "pilot-demo.txt"), "utf8")).toContain("faux");
  await host.loadSession(alphaId);
  expect((await searchWorkspace(host.getWorkingDirectory(), ".md")).entries).toEqual([
    { path: "alpha.md", kind: "file" },
  ]);
  expect(() => host.checkWorkingDirectory(beta)).toThrow("工作目录已变更");
  expect(() =>
    previewWorkspaceReference(host.getWorkingDirectory(), {
      path: "beta.md",
      workingDirectory: beta,
    }),
  ).toThrow("工作目录已变更");

  const restarted = createHost();
  for (const [id, directory, path, text] of [
    [alphaId, alpha, "alpha.md", "Alpha reference"],
    [betaId, beta, "beta.md", "Beta reference"],
  ]) {
    const snapshot = await restarted.loadSession(id);
    expect(snapshot.sessions.find((session) => session.id === id)?.workingDirectory).toBe(
      directory,
    );
    expect(previewWorkspaceReference(restarted.getWorkingDirectory(), { path })).toMatchObject({
      text,
    });
  }
}, 10000);

it("reopens a recent project after restart and links an old chat without changing its transcript", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-legacy-session-"));
  const root = realpathSync(profile.path);
  const sessions = join(root, "sessions");
  const directory = join(root, "recent project");
  mkdirSync(directory);
  const store = new SessionStore(sessions);
  const { id } = store.create();
  const transcript = join(sessions, id + ".jsonl");
  store.save(id, [{ role: "user", content: "Earlier conversation", timestamp: 1 }]);
  const original = readFileSync(transcript, "utf8");
  const settings: Settings = { providers: [], activeProviderId: "", workingDirectory: root };
  const createHost = (): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: vi.fn<(value: Settings) => void>(),
      broadcast: vi.fn<(event: UiAgentEvent) => void>(),
      store: new SessionStore(sessions),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  await createHost().openProject(directory);
  const host = createHost();
  expect(host.getSnapshot()).toMatchObject({
    draftWorkingDirectory: null,
    recentProjects: [directory],
    sessions: [{ id }],
  });
  expect(() => host.useRecentProject(root)).toThrow("找不到该最近项目");
  expect((await host.useRecentProject(directory)).draftWorkingDirectory).toBe(directory);
  const before = await host.loadSession(id);
  expect(before.sessions.find((session) => session.id === id)?.workingDirectory).toBeUndefined();
  expect(host.getWorkingDirectory()).toBe(root);
  expect(host.copySession(id)).toContain("Earlier conversation");
  const after = await host.useRecentProject(directory, id);
  expect(after.messages).toEqual(before.messages);
  expect(after.sessionId).toBe(id);
  expect(new SessionStore(sessions).getMeta(id)?.workingDirectory).toBe(directory);
  expect(readFileSync(transcript, "utf8")).toBe(original);
  await expect(host.bindProject(id, sessions)).rejects.toThrow("该会话已关联项目");
  host.forkSession(id);
  expect(host.getSnapshot().sessions.find((session) => session.id !== id)?.workingDirectory).toBe(
    directory,
  );
});

it.each([false, true])(
  "reads history once per selection with tasks, compaction and interrupted=%s",
  (interrupted) => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-cold-selection-"));
    const root = realpathSync(profile.path);
    const seed = new SessionStore(root);
    const { id } = seed.create(root);
    seed.writeTranscript(
      id,
      [
        { role: "user", content: "First request", timestamp: 1 },
        fauxAssistantMessage("Done", { timestamp: 2 }),
      ],
      interrupted
        ? {
            type: "pilot_run_checkpoint",
            runId: "next",
            workingDirectory: root,
            startIndex: 2,
            actions: [],
            pending: [{ role: "user", content: "Next request", timestamp: 4 }],
          }
        : undefined,
      null,
      [
        {
          type: "pilot_context_compaction",
          id: "saved",
          position: 2,
          summary: "First task",
          timestamp: 3,
          cutoff: 2,
          trimBefore: 2,
          trimmedTools: 0,
          toolOutputLimit: 80,
        },
      ],
      {
        tasks: [
          {
            type: "pilot_message_task",
            task: { taskId: "first", agentRunId: "prior" },
            result: "success",
            startIndex: 0,
            endIndex: 2,
            workingDirectory: root,
            workspace: { kind: "folder" },
          },
        ],
      },
    );
    const store = new SessionStore(root);
    const settings: Settings = { providers: [], activeProviderId: "", approvalMode: "standard" };
    const host = new AgentHost({
      store,
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: () => {},
      skillsDir: root,
      mcp: new McpManager(() => settings, "0.0.0"),
    });
    using read = vi.spyOn(store, "read");
    const snapshot = host.loadSession(id);
    expect(read).toHaveBeenCalledExactlyOnceWith(id);
    expect(snapshot.messages).toMatchObject([
      { role: "user" },
      { role: "assistant", taskId: "first" },
      { role: "system", id: "compaction-saved" },
      ...(interrupted ? [{ role: "user", parts: [{ type: "text", text: "Next request" }] }] : []),
    ]);
    expect(snapshot.interruptedRun).toEqual(
      interrupted ? { runId: "next", sessionId: id, workingDirectory: root } : null,
    );
  },
);
