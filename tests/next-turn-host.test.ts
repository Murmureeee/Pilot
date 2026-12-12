// @env node
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
import { SessionStore } from "../src/main/agent-host/session-store";
import { projectConfigInfo, trustProjectRevision } from "../src/main/project-config";
import type { Settings } from "../src/main/settings/types";
import type { ImageAttachment, PromptInput, UiAgentEvent } from "../src/shared/contract";
import { promptFromDraft } from "../src/shared/mentions";
import { PROJECT_CONFIG_FILE } from "../src/shared/project-config";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

interface QueueFixture extends AsyncDisposable {
  host: AgentHost;
  store: SessionStore;
  project: string;
  otherProject: string;
  events: UiAgentEvent[];
  mcp: McpManager;
  settings: Settings;
  holdNextRun(): () => void;
  reopen(): { host: AgentHost; store: SessionStore };
}

function queueFixture(firstReply?: ReturnType<typeof fauxAssistantMessage>): QueueFixture {
  const profile = mkdtempDisposableSync(join(tmpdir(), "pilot-next-turn-host-"));
  const root = realpathSync(profile.path);
  const project = join(root, "project");
  const otherProject = join(root, "second-project");
  mkdirSync(project);
  mkdirSync(otherProject);

  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  const reply = fauxAssistantMessage([fauxText("Finished.")]);
  faux.appendResponses([firstReply ?? reply, ...Array.from({ length: 10 }, () => reply)]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const resolveModel = vi.spyOn(models, "resolveModel").mockImplementation((config) => ({
    model: {
      ...faux.getModel()!,
      input: config.models?.[0]?.overrides?.supportsImages ? ["text", "image"] : ["text"],
    },
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  }));

  const mcp = new McpManager(() => settings, "0.0.0");
  const pendingPreparations: Promise<AgentTool[]>[] = [];
  const releases: (() => void)[] = [];
  const tools = vi.spyOn(mcp, "openToolSession").mockImplementation(() => {
    const preparation = pendingPreparations.shift() ?? Promise.resolve([]);
    return { tools: () => preparation, policyOf: () => undefined, close: async () => {} };
  });
  const events: UiAgentEvent[] = [];
  const hosts: AgentHost[] = [];
  const reopen = (): { host: AgentHost; store: SessionStore } => {
    const store = new SessionStore(join(root, "sessions"));
    const host = new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: (event) => events.push(event),
      store,
      skillsDir: join(root, "skills"),
      mcp,
    });
    hosts.push(host);
    return { host, store };
  };
  return {
    ...reopen(),
    project,
    otherProject,
    events,
    mcp,
    settings,
    holdNextRun: () => {
      const { promise, resolve } = Promise.withResolvers<AgentTool[]>();
      const release = (): void => resolve([]);
      pendingPreparations.push(promise);
      releases.push(release);
      return release;
    },
    reopen,
    async [Symbol.asyncDispose]() {
      for (const release of releases) release();
      try {
        await Promise.all(hosts.map((host) => host.stopForExit()));
      } finally {
        tools.mockRestore();
        resolveModel.mockRestore();
        profile.remove();
      }
    },
  };
}

function prompt(text: string): PromptInput {
  return { text, mentions: [] };
}

function userTurns(store: SessionStore, id: string): unknown[][] {
  const messages = store.load(id);
  return store.messageHistory(id).tasks.map(({ startIndex, endIndex }) =>
    messages
      .slice(startIndex, endIndex)
      .filter(({ role }) => role === "user")
      .map(({ content }) => content),
  );
}

async function expectFinished(
  host: AgentHost,
  store: SessionStore,
  id: string,
  turns: unknown[][],
): Promise<void> {
  await vi.waitFor(
    () => {
      expect(host.hasActiveRun()).toBe(false);
      expect(userTurns(store, id)).toEqual(turns);
    },
    { timeout: 5_000 },
  );
}

it("keeps steering in its current turn while queued turns start in order in their own chat", async () => {
  await using fixture = queueFixture();
  const { host, store, project, otherProject, events } = fixture;
  const release = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const other = store.create(otherProject).id;
  const first = host.prompt("Original", id);
  await host.prompt("Steer now", id);
  const firstQueued = randomUUID();
  const secondQueued = randomUUID();
  host.queueNextTurn(id, firstQueued, prompt("Next one"), project);
  host.queueNextTurn(id, secondQueued, prompt("Next two"), project);
  host.saveSessionDraft(id, ["A later edit"]);
  expect(host.getSnapshot().steerCount).toBe(1);
  expect(host.nextTurnQueue(id).entries.map((entry) => entry.id)).toEqual([
    firstQueued,
    secondQueued,
  ]);

  host.loadSession(other);
  expect(host.nextTurnQueue(other).entries).toEqual([]);
  expect(() => host.queueNextTurn(id, randomUUID(), prompt("Stale action"), project)).toThrow(
    "会话已切换，请重试。",
  );
  release();
  await first;
  await expectFinished(host, store, id, [["Original", "Steer now"], ["Next one"], ["Next two"]]);

  expect(host.selectedSessionId()).toBe(other);
  expect(store.load(other)).toEqual([]);
  expect(host.nextTurnQueue(id).entries).toEqual([]);
  expect(store.loadDraft(id)).toEqual(["A later edit"]);
  expect(events.filter(({ type }) => type === "run_started")).toMatchObject(
    Array.from({ length: 3 }, () => ({ run: { sessionId: id, workingDirectory: project } })),
  );
});

it("persists reordered entries and steers a non-head item exactly once without touching the draft", async () => {
  await using fixture = queueFixture();
  const { host, store, project } = fixture;
  const release = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const original = host.prompt("Original", id);
  const [run] = host.getSnapshot().activeRuns;
  const first = randomUUID();
  const second = randomUUID();
  const third = randomUUID();
  host.queueNextTurn(id, first, prompt("First"), project);
  host.queueNextTurn(id, second, prompt("Second"), project);
  host.queueNextTurn(id, third, prompt("Third"), project);
  host.moveNextTurn(id, third, first, "before");
  host.moveNextTurn(id, first, second, "after");
  expect(store.nextTurnQueue(id).entries.map((entry) => entry.id)).toEqual([third, second, first]);
  host.saveSessionDraft(id, ["Keep this"]);
  expect(() => host.steerNextTurn({ ...run, runId: randomUUID() }, second)).toThrow(/收尾/);
  host.steerNextTurn(run, second);
  expect(() => host.steerNextTurn(run, second)).toThrow(/已处理/);
  expect(() => host.moveNextTurn(id, first, second, "before")).toThrow(/已处理/);
  expect(store.nextTurnQueue(id).entries.map((entry) => entry.id)).toEqual([third, first]);
  expect(store.loadDraft(id)).toEqual(["Keep this"]);
  release();
  await original;
  await expectFinished(host, store, id, [["Original", "Second"], ["Third"], ["First"]]);
});

it("removes a withdrawal before launch and recognizes the accepted submission after launch", async () => {
  await using fixture = queueFixture();
  const { host, store, project } = fixture;
  const releaseFirst = fixture.holdNextRun();
  const releaseSecond = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Original", id);
  const withdrawn = randomUUID();
  const accepted = randomUUID();
  host.queueNextTurn(id, withdrawn, prompt("Withdraw this"), project);
  const receipt = host.queueNextTurn(id, accepted, prompt("Keep this"), project);
  expect(host.queueNextTurn(id, accepted, prompt("Duplicated text"), project)).toEqual(receipt);
  expect(host.withdrawNextTurn(id, withdrawn)).toBe(true);
  releaseFirst();
  await first;
  await vi.waitFor(
    () => {
      expect(store.checkpoint(id)?.pending).toContainEqual(
        expect.objectContaining({ content: "Keep this" }),
      );
    },
    { timeout: 5_000 },
  );
  expect(host.withdrawNextTurn(id, accepted)).toBe(false);
  expect(host.queueNextTurn(id, accepted, prompt("Try again"), project)).toEqual(receipt);
  releaseSecond();
  await expectFinished(host, store, id, [["Original"], ["Keep this"]]);
  expect(host.nextTurnQueue(id).entries).toEqual([]);
});

it("holds an explicitly stopped queue until continued, then waits for the competing workspace run", async () => {
  await using fixture = queueFixture();
  const { host, store, project } = fixture;
  const releaseFirst = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Original", id);
  const queued = randomUUID();
  host.queueNextTurn(id, queued, prompt("Run after continue"), project);
  host.abort(host.getSnapshot().activeRuns[0]!);
  releaseFirst();
  await first;
  expect(host.nextTurnQueue(id)).toMatchObject({
    entries: [{ id: queued }],
    pause: { kind: "stopped" },
  });
  expect(store.getMeta(id)?.lastRunResult).toBe("stopped");

  const releaseOther = fixture.holdNextRun();
  const other = store.create(project).id;
  host.loadSession(other);
  const competing = host.prompt("Use the same project", other);
  host.loadSession(id);
  host.continueNextTurns(id);
  expect(host.getSnapshot().activeRuns).toMatchObject([{ sessionId: other }]);
  expect(host.nextTurnQueue(id).entries).toHaveLength(1);
  releaseOther();
  await competing;
  await expectFinished(host, store, id, [["Original"], ["Run after continue"]]);
});

it("keeps queued messages paused while a failed turn is retried", async () => {
  await using fixture = queueFixture(
    fauxAssistantMessage([], { stopReason: "error", errorMessage: "401 Unauthorized" }),
  );
  const { host, store, project } = fixture;
  const release = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Needs a retry", id);
  const queued = randomUUID();
  host.queueNextTurn(id, queued, prompt("After retry"), project);
  release();
  await first;
  expect(host.nextTurnQueue(id)).toMatchObject({
    entries: [{ id: queued }],
    pause: { kind: "failed" },
  });
  const failed = host.getSnapshot().failedRun!;
  expect(failed).toBeTruthy();
  await host.resume(failed);
  expect(host.nextTurnQueue(id)).toMatchObject({
    entries: [{ id: queued }],
    pause: { kind: "failed" },
  });
  expect(host.hasActiveRun()).toBe(false);
  host.continueNextTurns(id);
  await expectFinished(host, store, id, [["Needs a retry"], ["After retry"]]);
});

it("restores the paused queue separately from the interrupted turn after restart", async () => {
  await using fixture = queueFixture();
  const { host, project } = fixture;
  const release = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Before restart", id);
  const queued = randomUUID();
  const receipt = host.queueNextTurn(id, queued, prompt("Queued before restart"), project);
  const exiting = host.stopForExit();
  release();
  await first;
  await exiting;

  const { host: restarted, store } = fixture.reopen();
  const opened = restarted.loadSession(id);
  expect(opened.interruptedRun).toBeTruthy();
  expect(restarted.nextTurnQueue(id)).toMatchObject({
    entries: [{ id: queued }],
    pause: { kind: "restart" },
  });
  await restarted.resume(opened.interruptedRun!);
  expect(restarted.hasActiveRun()).toBe(false);
  expect(restarted.queueNextTurn(id, queued, prompt("Duplicate after restart"), project)).toEqual(
    receipt,
  );
  expect(restarted.nextTurnQueue(id).entries).toHaveLength(1);
  restarted.continueNextTurns(id);
  await expectFinished(restarted, store, id, [["Before restart"], ["Queued before restart"]]);
});

it("pauses when a queued file reference disappears and launches after it is restored", async () => {
  await using fixture = queueFixture();
  const { host, store, project } = fixture;
  const path = join(project, "reference.txt");
  const moved = join(project, "moved.txt");
  writeFileSync(path, "reference");
  const release = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Original", id);
  const queued = randomUUID();
  const input = promptFromDraft([
    "Read ",
    {
      type: "file",
      id: "reference.txt",
      label: "reference.txt",
      meta: { workingDirectory: project },
    },
  ]);
  host.queueNextTurn(id, queued, input, project);
  renameSync(path, moved);
  release();
  await first;
  await vi.waitFor(
    () => {
      expect(host.nextTurnQueue(id)).toMatchObject({
        entries: [{ id: queued, input }],
        pause: { kind: "blocked", detail: expect.any(String) },
      });
    },
    { timeout: 5_000 },
  );
  expect(userTurns(store, id)).toEqual([["Original"]]);
  renameSync(moved, path);
  host.continueNextTurns(id);
  await expectFinished(host, store, id, [["Original"], [input.text]]);
});

it("retains a queued image when the selected model becomes text-only before launch", async () => {
  await using fixture = queueFixture();
  const { host, store, project, settings } = fixture;
  const [provider] = settings.providers;
  const imageModel = {
    id: provider.modelId,
    name: "Image model",
    overrides: { supportsImages: true },
  };
  provider.models = [imageModel];
  const release = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Original", id);
  const queued = randomUUID();
  const image: ImageAttachment = {
    type: "image",
    name: "fixture.png",
    mimeType: "image/png",
    data: "iVBORw0KGgo=",
  };
  const input = { ...prompt("Inspect the image"), images: [image] };
  host.queueNextTurn(id, queued, input, project);
  provider.models = [{ ...imageModel, overrides: { supportsImages: false } }];
  release();
  await first;
  expect(host.nextTurnQueue(id)).toMatchObject({
    entries: [{ id: queued, input }],
    pause: { kind: "blocked", detail: expect.stringContaining("仅支持文本") },
  });
  expect(userTurns(store, id)).toEqual([["Original"]]);

  provider.models = [imageModel];
  host.continueNextTurns(id);
  const { name, ...imageContent } = image;
  await expectFinished(host, store, id, [
    ["Original"],
    [[{ type: "text", text: input.text }, imageContent]],
  ]);
  expect(host.nextTurnQueue(id).entries).toEqual([]);
  expect(store.load(id)).toContainEqual(expect.objectContaining({ pilotImageNames: [name] }));
});

it("keeps the queue paused until the pending plan is handled and the user continues", async () => {
  await using fixture = queueFixture(
    fauxAssistantMessage([fauxToolCall("propose_plan", { markdown: "Check the workspace." })]),
  );
  const { host, store, project } = fixture;
  const { composerId: id } = host.openProject(project);
  host.setPlanMode(id, true);
  const first = host.prompt("Make a plan", id);
  const queued = randomUUID();
  host.queueNextTurn(id, queued, prompt("After the plan"), project);
  await first;
  const proposal = store.getMeta(id)?.planMode?.proposal;
  expect(proposal).toMatchObject({ markdown: "Check the workspace." });
  expect(host.nextTurnQueue(id)).toMatchObject({
    entries: [{ id: queued }],
    pause: { kind: "blocked", detail: expect.stringContaining("确认或放弃此计划") },
  });
  host.reviewPlan(id, proposal!.id, { type: "discard" });
  expect(host.nextTurnQueue(id).entries).toHaveLength(1);
  expect(host.hasActiveRun()).toBe(false);
  host.continueNextTurns(id);
  await expectFinished(host, store, id, [["Make a plan"], ["After the plan"]]);
});

it("requires review of a changed project revision before starting a queued turn", async () => {
  await using fixture = queueFixture();
  const { host, store, project, settings, mcp } = fixture;
  const release = fixture.holdNextRun();
  const config = join(project, PROJECT_CONFIG_FILE);
  mkdirSync(join(project, ".pilot"));
  const writeRules = (path: string): void => {
    writeFileSync(
      config,
      JSON.stringify({ permissions: { allow: [{ tool: "write_file", path }] } }),
    );
  };
  writeRules("original");
  const original = projectConfigInfo(settings, project);
  settings.projectTrust = trustProjectRevision(settings, project, original.revision).projectTrust;
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Original", id);
  await vi.waitFor(() => expect(mcp.openToolSession).toHaveBeenCalledOnce(), { timeout: 5_000 });
  const queued = randomUUID();
  host.queueNextTurn(id, queued, prompt("Use the reviewed project setup"), project);
  writeRules("revised");
  release();
  await first;
  expect(host.nextTurnQueue(id)).toMatchObject({
    entries: [{ id: queued }],
    pause: { kind: "blocked", action: "project-trust" },
  });
  expect(host.getSnapshot().pendingProjectTrust).toBeNull();
  const revised = projectConfigInfo(settings, project);
  expect(revised.trust).toBe("changed");
  settings.projectTrust = trustProjectRevision(settings, project, revised.revision).projectTrust;
  host.continueNextTurns(id);
  await expectFinished(host, store, id, [["Original"], ["Use the reviewed project setup"]]);
});

it("keeps the draft and allows the same submission to retry after a failed queue write", async () => {
  await using fixture = queueFixture();
  const { host, store, project } = fixture;
  const release = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Original", id);
  const submission = randomUUID();
  host.saveSessionDraft(id, ["Draft to send"]);
  using write = vi.spyOn(store, "saveNextTurnQueue").mockImplementationOnce(() => {
    throw new Error("Queue write failed");
  });
  expect(() => host.queueNextTurn(id, submission, prompt("Draft to send"), project)).toThrow(
    "Queue write failed",
  );
  expect(write).toHaveBeenCalledOnce();
  expect(store.loadDraft(id)).toEqual(["Draft to send"]);
  expect(host.nextTurnQueue(id)).toMatchObject({ entries: [], received: [] });
  host.queueNextTurn(id, submission, prompt("Draft to send"), project);
  expect(store.loadDraft(id)).toEqual([]);
  host.saveSessionDraft(id, ["New draft"]);
  host.queueNextTurn(id, submission, prompt("Draft to send"), project);
  expect(store.loadDraft(id)).toEqual(["New draft"]);
  release();
  await first;
  await expectFinished(host, store, id, [["Original"], ["Draft to send"]]);
});

it("recovers only unaccepted entries when a persisted run starts before the queue can be updated", async () => {
  await using fixture = queueFixture();
  const { host, store, project } = fixture;
  const releaseFirst = fixture.holdNextRun();
  const releaseSecond = fixture.holdNextRun();
  const { composerId: id } = host.openProject(project);
  const first = host.prompt("Original", id);
  const accepted = randomUUID();
  const remaining = randomUUID();
  const receipt = host.queueNextTurn(id, accepted, prompt("Accepted in checkpoint"), project);
  host.queueNextTurn(id, remaining, prompt("Still queued"), project);
  using write = vi.spyOn(store, "saveNextTurnQueue").mockImplementation(() => {
    throw new Error("Queue write failed after acceptance");
  });
  using warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  releaseFirst();
  await first;
  await vi.waitFor(() => expect(store.acceptedNextTurnIds(id).has(accepted)).toBe(true), {
    timeout: 5_000,
  });
  expect(write).toHaveBeenCalled();
  expect(warn).toHaveBeenCalled();
  expect(store.nextTurnQueue(id).entries.map((entry) => entry.id)).toEqual([accepted, remaining]);
  const exiting = host.stopForExit();
  releaseSecond();
  await exiting;

  const { host: restarted, store: loaded } = fixture.reopen();
  const { interruptedRun } = restarted.loadSession(id);
  expect(interruptedRun).toBeTruthy();
  expect(restarted.nextTurnQueue(id)).toMatchObject({
    entries: [{ id: remaining }],
    pause: { kind: "restart" },
  });
  expect(loaded.nextTurnQueue(id).entries.map((entry) => entry.id)).toEqual([remaining]);
  expect(restarted.withdrawNextTurn(id, accepted)).toBe(false);
  expect(restarted.queueNextTurn(id, accepted, prompt("Retry accepted entry"), project)).toEqual(
    receipt,
  );
  await restarted.resume(interruptedRun!);
  restarted.continueNextTurns(id);
  await expectFinished(restarted, loaded, id, [
    ["Original"],
    ["Accepted in checkpoint"],
    ["Still queued"],
  ]);
});
