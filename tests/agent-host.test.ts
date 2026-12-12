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
import { dirname, join } from "node:path";

import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { actionFingerprint } from "../src/main/agent-host/recovery";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import * as gitChanges from "../src/main/workspace/git-changes";
import type { GitSnapshot } from "../src/main/workspace/types";
import type { UiAgentEvent } from "../src/shared/contract";
import { mcpToolSession } from "./agent-host-fixture";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

it("publishes the result for a background failure and clears it after a successful retry", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-sidebar-results-"));
  const root = realpathSync(profile.path);
  const sessionPath = join(root, "sessions");
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage([], { stopReason: "error", errorMessage: "401 Unauthorized" }),
    fauxAssistantMessage([fauxText("Retried successfully.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  using resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
  const broadcast = vi.fn<(event: UiAgentEvent) => void>();
  const createHost = (): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast,
      store: new SessionStore(sessionPath),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });

  const host = createHost();
  host.openProject(root);
  const running = host.prompt("Run that fails");
  const ref = host.getSnapshot().activeRuns[0]!;
  host.newSession();
  await running;

  const background = host.getSnapshot();
  expect(background.sessionId).toBeNull();
  expect(background.failedRun).toBeNull();
  expect(background.sessions).toMatchObject([{ id: ref.sessionId, lastRunResult: "failed" }]);
  expect(
    broadcast.mock.calls.some(
      ([event]) =>
        event.type === "sessions" &&
        event.sessions.some(
          (session) => session.id === ref.sessionId && session.lastRunResult === "failed",
        ),
    ),
  ).toBe(true);

  const restarted = createHost();
  expect(restarted.getSnapshot().sessions).toMatchObject([
    { id: ref.sessionId, lastRunResult: "failed" },
  ]);
  expect(restarted.loadSession(ref.sessionId).failedRun).toMatchObject({ runId: ref.runId });
  restarted.removeRecentProject(root);
  expect(restarted.getSnapshot()).toMatchObject({ sessionId: ref.sessionId, recentProjects: [] });
  expect(restarted.projectFolder(root)).toBe(root);
  expect(() => restarted.projectFolder(dirname(root))).toThrow("找不到该项目");
  await restarted.resume(ref);
  expect(restarted.getSnapshot()).toMatchObject({
    failedRun: null,
    sessions: [{ id: ref.sessionId, lastRunResult: "success" }],
  });
  expect(createHost().getSnapshot().sessions).toMatchObject([{ lastRunResult: "success" }]);
  expect(resolve).toHaveBeenCalled();
});

it("keeps queued file references in the working directory of the active run", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pi-agent-references-"));
  mkdirSync(join(profile.path, "original"));
  mkdirSync(join(profile.path, "next"));
  const original = realpathSync(join(profile.path, "original"));
  const next = realpathSync(join(profile.path, "next"));
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    workingDirectory: original,
  };
  const mcp = new McpManager(() => settings, "0.0.0");
  const preparation = Promise.withResolvers<AgentTool[]>();
  vi.spyOn(mcp, "openToolSession").mockReturnValueOnce(mcpToolSession(preparation.promise));
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    store: new SessionStore(join(profile.path, "sessions")),
    skillsDir: join(profile.path, "skills"),
    mcp,
  });

  const running = host.prompt("First reply");
  try {
    expect(() => host.checkWorkingDirectory(original)).not.toThrow();
    settings.workingDirectory = next;
    expect(() => host.checkWorkingDirectory(original)).not.toThrow();
    expect(() => host.checkWorkingDirectory(next)).toThrow("工作目录已变更");
  } finally {
    preparation.resolve([]);
    await running;
  }
  expect(host.getWorkingDirectory()).toBe(original);
  expect((await host.newSession()).draftWorkingDirectory).toBe(original);
});

it("keeps the original run and draft separate when switching to an overlapping folder", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-project-switch-"));
  const original = realpathSync(profile.path);
  const next = join(original, "next");
  mkdirSync(next);
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const requested = Promise.withResolvers<Extract<UiAgentEvent, { type: "permission_request" }>>();
  const store = new SessionStore(join(original, "sessions"));
  const broadcast = vi.fn<(event: UiAgentEvent) => void>((event) => {
    if (event.type === "permission_request") requested.resolve(event);
  });
  const mcp = new McpManager(() => settings, "0.0.0");
  const tools = vi.spyOn(mcp, "openToolSession");
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast,
    store,
    skillsDir: join(original, "skills"),
    mcp,
  });
  const a = host.openProject(original).composerId;
  host.saveSessionDraft(a, ["Original 演示"]);
  const b = host.openProject(next).composerId;
  host.updateSessionSettings(b, { approvalMode: "full-access" });
  host.saveSessionDraft(b, ["B draft"]);
  host.openProject(original);

  const running = host.prompt("Original 演示", a);
  const ref = host.getSnapshot().activeRuns[0]!;
  const invalid = { sessionId: a, runId: b };
  try {
    await vi.waitFor(() =>
      expect(tools).toHaveBeenCalledWith(
        original,
        [],
        a,
        expect.objectContaining({
          has: expect.any(Function),
          mark: expect.any(Function),
          clear: expect.any(Function),
        }),
        expect.any(Function),
      ),
    );
    expect(host.openProject(next)).toMatchObject({
      status: "idle",
      sessionId: null,
      composerId: b,
      composerDraft: ["B draft"],
      messages: [],
      pendingPermissions: [],
      activeRuns: [ref],
    });
    expect(host.getWorkingDirectory()).toBe(next);
    settings.approvalMode = "read-only";
    const request = await requested.promise;
    expect(host.prompt("Blocked send", b)).toMatchObject({
      kind: "workspace",
      run: { sessionId: a, runId: ref.runId },
    });
    expect(store.loadDraft(b)).toEqual(["B draft"]);
    expect(host.getSnapshot().pendingPermissions).toEqual([]);
    host.respondPermission(ref, request.requestId, "once");
    host.abort(ref);

    const restored = host.loadSession(a);
    expect(restored.status).toBe("waiting_approval");
    expect(restored.pendingPermissions).toMatchObject([{ requestId: request.requestId }]);
    expect(restored.messages[0].parts).toEqual([{ type: "text", text: "Original 演示" }]);
    host.respondPermission(invalid, request.requestId, "deny");
    host.abort(invalid);
    expect(host.getSnapshot().pendingPermissions).toHaveLength(1);
    host.respondPermission(ref, request.requestId, "once");
    expect(host.getSnapshot()).toMatchObject({ status: "streaming", pendingPermissions: [] });

    host.openProject(next);
    await running;
    expect(host.getSnapshot()).toMatchObject({
      sessionId: null,
      composerId: b,
      activeRuns: [],
      messages: [],
      composerDraft: ["B draft"],
    });
    expect(existsSync(join(original, "pilot-demo.txt"))).toBe(true);
    expect(existsSync(join(next, "pilot-demo.txt"))).toBe(false);
    expect(store.load(b)).toEqual([]);
    expect(store.load(a)).toContainEqual(
      expect.objectContaining({ role: "toolResult", isError: false }),
    );
    const scoped = broadcast.mock.calls.map(([event]) => event).filter((event) => "run" in event);
    expect(scoped.length).toBeGreaterThan(0);
    for (const { run } of scoped) expect(run).toMatchObject({ sessionId: a, runId: ref.runId });
  } finally {
    host.loadSession(a);
    host.abort(ref);
    await running;
  }
});

it("runs distinct workspaces together and preserves both checkpoints when exiting", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-parallel-"));
  const root = realpathSync(profile.path);
  const projectA = join(root, "A");
  const dirA = join(projectA, "first");
  const aliasA = join(projectA, "second");
  const dirB = join(root, "B");
  const dirC = join(root, "C");
  for (const directory of [dirA, aliasA, dirB, dirC]) mkdirSync(directory, { recursive: true });
  execFileSync("git", ["init", "-q", "--template="], { cwd: projectA });
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const sessions = join(root, "sessions");
  const store = new SessionStore(sessions);
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: (value) => Object.assign(settings, value),
    broadcast: () => {},
    store,
    skillsDir: join(root, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const idA = host.openProject(dirA).composerId;
  const first = host.prompt("A 演示", idA);
  const [a] = host.getSnapshot().activeRuns;
  const sameWorkspace = host.openProject(aliasA);
  const idB = host.openProject(dirB).composerId;
  const second = host.prompt("B 演示", idB);
  const [, b] = host.getSnapshot().activeRuns;
  const idC = host.openProject(dirC).composerId;
  let third: ReturnType<AgentHost["prompt"]> | undefined;
  try {
    expect(first).toBeInstanceOf(Promise);
    expect(second).toBeInstanceOf(Promise);
    expect(sameWorkspace.workspaceRunIds).toEqual([a.runId]);
    expect([a, b].map(({ sessionId, workingDirectory }) => [sessionId, workingDirectory])).toEqual([
      [idA, dirA],
      [idB, dirB],
    ]);
    host.saveSessionDraft(idC, ["C 演示"]);
    expect(host.prompt("C 演示", idC)).toEqual({ kind: "capacity" });
    expect(host.getSnapshot()).toMatchObject({
      sessionId: null,
      composerDraft: ["C 演示"],
      workspaceRunIds: [],
    });
    expect(store.getMeta(idC)).toBeNull();
    await vi.waitFor(() =>
      expect(host.getSnapshot().activeRuns.map(({ status }) => status)).toEqual([
        "waiting_approval",
        "waiting_approval",
      ]),
    );
    const [requestB] = host.loadSession(idB).pendingPermissions;
    const [requestA] = host.loadSession(idA).pendingPermissions;
    host.respondPermission(a, requestB.requestId, "once");
    host.abort(b);
    expect(host.getSnapshot().pendingPermissions).toEqual([requestA]);
    host.respondPermission(a, requestA.requestId, "session");
    host.loadSession(idB);
    await first;
    expect(host.getSnapshot()).toMatchObject({
      activeRuns: [{ sessionId: idB, status: "waiting_approval" }],
      pendingPermissions: [requestB],
    });
    expect(existsSync(join(dirA, "pilot-demo.txt"))).toBe(true);
    expect(existsSync(join(dirB, "pilot-demo.txt"))).toBe(false);
    expect(host.openProject(dirC).composerId).toBe(idC);
    third = host.prompt("C 演示", idC);
    expect(third).toBeInstanceOf(Promise);
    await vi.waitFor(() => expect(host.getSnapshot().pendingPermissions).toHaveLength(1));
    host.saveSessionDraft(idC, ["C next draft"]);
    await host.stopForExit();
    expect(host.hasActiveRun()).toBe(false);
    expect(host.getSnapshot().activeRuns).toEqual([]);
    const reopened = new SessionStore(sessions);
    expect(reopened.checkpoint(idA)).toBeUndefined();
    expect(reopened.checkpoint(idB)).toMatchObject({ runId: b.runId, workingDirectory: dirB });
    expect(reopened.checkpoint(idC)).toMatchObject({ workingDirectory: dirC });
    expect(reopened.loadDraft(idC)).toEqual(["C next draft"]);
    expect(existsSync(join(dirC, "pilot-demo.txt"))).toBe(false);
  } finally {
    await host.stopForExit();
    await Promise.all([first, second, third]);
  }
});

it("admits a scheduled run by its target workspace while a foreground run stays selected", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-scheduled-parallel-"));
  const root = realpathSync(profile.path);
  const first = join(root, "first");
  const nested = join(first, "nested");
  const second = join(root, "second");
  const third = join(root, "third");
  for (const directory of [nested, second, third]) mkdirSync(directory, { recursive: true });

  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const faux = fauxProvider({});
  faux.appendResponses([
    fauxAssistantMessage([fauxToolCall("write_file", { path: "fixture.txt", content: "Fixture" })]),
    fauxAssistantMessage([fauxText("Scheduled result")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  using resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });

  const store = new SessionStore(join(root, "sessions"));
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: () => {},
    broadcast: () => {},
    store,
    skillsDir: join(root, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const foregroundId = host.openProject(first).composerId;
  const foreground = host.prompt("Write a fixture", foregroundId);
  try {
    await vi.waitFor(() => expect(host.getSnapshot().status).toBe("waiting_approval"));

    const overlappingId = randomUUID();
    await expect(
      host.runScheduledTask(overlappingId, {
        title: "Overlapping task",
        directory: nested,
        prompt: "Inspect files",
      }),
    ).rejects.toThrow("当前工作区");
    expect(store.getMeta(overlappingId)).toBeNull();

    const scheduledId = randomUUID();
    const capacityId = randomUUID();
    const scheduled = host.runScheduledTask(scheduledId, {
      title: "Independent task",
      directory: second,
      prompt: "Inspect files",
    });
    const atCapacity = host.runScheduledTask(capacityId, {
      title: "Extra task",
      directory: third,
      prompt: "Inspect files",
    });
    await Promise.all([
      expect(scheduled).resolves.toBe("success"),
      expect(atCapacity).rejects.toThrow("并行任务已达上限"),
    ]);
    expect(store.getMeta(scheduledId)).toMatchObject({
      workingDirectory: second,
      approvalMode: "read-only",
      lastRunResult: "success",
    });
    expect(store.getMeta(capacityId)).toBeNull();
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(host.getSnapshot()).toMatchObject({
      sessionId: foregroundId,
      status: "waiting_approval",
    });
  } finally {
    await host.stopForExit();
    await foreground;
  }
});

it("holds the run lock while stopping and ignores stop and queue actions from an earlier run", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-run-stop-"));
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const mcp = new McpManager(() => settings, "0.0.0");
  const firstPreparation = Promise.withResolvers<AgentTool[]>();
  const secondPreparation = Promise.withResolvers<AgentTool[]>();
  vi.spyOn(mcp, "openToolSession")
    .mockReturnValueOnce(mcpToolSession(firstPreparation.promise))
    .mockReturnValueOnce(mcpToolSession(secondPreparation.promise));
  const store = new SessionStore(join(profile.path, "sessions"));
  const b = store.create().id;
  store.saveDraft(b, ["Second chat"]);
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    store,
    skillsDir: join(profile.path, "skills"),
    mcp,
  });

  const a = host.newSession().composerId;
  host.saveSessionDraft(a, ["First"]);
  const first = host.prompt("First", a);
  const previous = host.getSnapshot().activeRuns[0]!;
  try {
    const interrupted = new SessionStore(join(profile.path, "sessions"));
    expect(interrupted.checkpoint(a)).toMatchObject({
      runId: previous.runId,
      workingDirectory: previous.workingDirectory,
    });
    expect(interrupted.load(a)).toContainEqual(
      expect.objectContaining({ role: "user", content: "First" }),
    );
    expect(interrupted.loadDraft(a)).toEqual([]);
    host.abort(previous);
    host.loadSession(b);
    expect(host.prompt("Second chat", b)).toEqual({
      kind: "workspace",
      run: { sessionId: a, runId: previous.runId },
    });
    expect(host.getSnapshot().composerDraft).toEqual(["Second chat"]);
  } finally {
    firstPreparation.resolve([]);
    await first;
  }

  host.loadSession(a);
  expect(host.getSnapshot().interruptedRun).toBeNull();
  const second = host.prompt("A new run", a);
  const active = host.getSnapshot().activeRuns[0]!;
  try {
    expect(active.runId).not.toBe(previous.runId);
    await host.prompt("Queued in A", a);
    expect(new SessionStore(join(profile.path, "sessions")).load(a).at(-1)).toMatchObject({
      content: "Queued in A",
    });
    host.loadSession(b);
    host.clearQueue(active);
    host.loadSession(a);
    host.clearQueue(previous);
    host.abort(previous);
    expect(host.getSnapshot()).toMatchObject({ status: "streaming", steerCount: 1 });
    host.clearQueue(active);
    expect(host.getSnapshot().steerCount).toBe(0);
    expect(new SessionStore(join(profile.path, "sessions")).load(a).at(-1)).toMatchObject({
      content: "A new run",
    });
  } finally {
    host.abort(active);
    secondPreparation.resolve([]);
    await second;
  }
});

it("preserves a resumable checkpoint and draft when quitting during approval", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-quit-agent-"));
  const directory = realpathSync(profile.path);
  const sessions = join(directory, "sessions");
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    store: new SessionStore(sessions),
    skillsDir: join(directory, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const id = host.openProject(directory).composerId;
  const prompt = "退出期间的演示";
  const running = host.prompt(prompt, id);
  const ref = host.getSnapshot().activeRuns[0]!;
  try {
    await vi.waitFor(() => expect(host.getSnapshot().pendingPermissions).toHaveLength(1));
    host.saveSessionDraft(id, ["下次继续时的草稿"]);
    await host.stopForExit();
    expect(host.getSnapshot()).toMatchObject({
      activeRuns: [],
      pendingPermissions: [],
      interruptedRun: { runId: ref.runId, sessionId: id, workingDirectory: directory },
      composerDraft: ["下次继续时的草稿"],
    });
    const reopened = new SessionStore(sessions);
    expect(reopened.checkpoint(id)).toMatchObject({
      runId: ref.runId,
      workingDirectory: directory,
    });
    expect(reopened.load(id).filter((message) => message.role === "user")).toEqual([
      expect.objectContaining({ content: prompt }),
    ]);
    expect(reopened.loadDraft(id)).toEqual(["下次继续时的草稿"]);
    expect(existsSync(join(directory, "pilot-demo.txt"))).toBe(false);
  } finally {
    host.abort(ref);
    await running;
  }
});

it("waits for run cleanup when exit starts from the run_started notification", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-exit-on-start-"));
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const baseline = Promise.withResolvers<GitSnapshot>();
  using capture = vi.spyOn(gitChanges, "captureGitSnapshot").mockReturnValueOnce(baseline.promise);
  const store = new SessionStore(join(profile.path, "sessions"));
  let exit: Promise<void> | undefined;
  let exited = false;
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: (event) => {
      if (event.type === "run_started") {
        exit = host.stopForExit().then(() => {
          exited = true;
        });
      }
    },
    store,
    skillsDir: join(profile.path, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const running = host.prompt("Save this task for later");
  try {
    expect(capture).toHaveBeenCalledOnce();
    expect(exit).toBeInstanceOf(Promise);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(exited).toBe(false);
    expect(host.getSnapshot().status).toBe("stopping");

    baseline.resolve(null);
    await exit;
    expect(host.getSnapshot()).toMatchObject({
      activeRuns: [],
      interruptedRun: { sessionId: host.getSnapshot().sessionId },
    });
  } finally {
    baseline.resolve(null);
    await running;
  }
});

it("resumes with a new run ID and blocks replay of an action recorded in the checkpoint", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-resume-action-"));
  const directory = realpathSync(profile.path);
  const store = new SessionStore(join(directory, "sessions"));
  const session = store.create(directory);
  const runId = randomUUID();
  const task = { taskId: runId, agentRunId: runId, title: "Original task" };
  const args = { path: "result.txt", content: "original tool output" };
  const action = actionFingerprint("write_file", args, directory)!;
  const path = join(directory, args.path);
  writeFileSync(path, "user changes after interruption");
  store.save(session.id, [{ role: "user", content: task.title, timestamp: 1 }], {
    type: "pilot_run_checkpoint",
    runId,
    workingDirectory: directory,
    startIndex: 0,
    pending: [],
    actions: [action],
    gitBaseline: null,
    task,
  });
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage([fauxToolCall("write_file", args)], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxText("Checked the saved action.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  using resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    approvalMode: "full-access",
  };
  const events: UiAgentEvent[] = [];
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: (event) => {
      events.push(event);
    },
    store,
    skillsDir: join(directory, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const ref = { sessionId: session.id, runId };
  expect(host.loadSession(session.id).interruptedRun).toMatchObject(ref);
  await host.resume(ref);

  expect(resolveModel).toHaveBeenCalledOnce();
  expect(readFileSync(path, "utf8")).toBe("user changes after interruption");
  const started = events.find((event) => event.type === "run_started");
  expect(started?.run).toMatchObject({ sessionId: session.id, workingDirectory: directory });
  expect(started?.run.runId).not.toBe(runId);
  expect(
    events.some((event) => event.type === "tool_start" || event.type === "permission_request"),
  ).toBe(false);
  expect(events.find((event) => event.type === "tool_end")).toMatchObject({
    state: "error",
    output: expect.stringContaining("already started before the interruption"),
  });
  expect(store.getMeta(session.id)?.lastTask).toMatchObject({
    ...task,
    agentRunId: started?.run.runId,
  });
  expect(store.checkpoint(session.id)).toBeUndefined();
  expect(host.getSnapshot().activeRuns).toEqual([]);
});
