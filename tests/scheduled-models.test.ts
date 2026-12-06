// @env node
import { randomUUID } from "node:crypto";
import { mkdtempDisposableSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createAssistantMessageEventStream,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  getCurrentTools,
} from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

it("uses explicit scheduled model settings, follows current defaults for legacy tasks, and preserves read-only execution on recovery", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-scheduled-models-"));
  const directory = realpathSync(profile.path);
  const sessions = join(directory, "sessions");
  const mcp = vi.fn<() => never>(() => {
    throw new Error("A scheduled run opened an MCP tool session");
  });
  const original = { providerId: "secondary", modelId: "saved-model" };
  const settings: Settings = {
    providers: [
      { id: "general", kind: "faux", name: "General", modelId: "default-model" },
      {
        id: "secondary",
        kind: "faux",
        name: "Secondary",
        modelId: "another-model",
        models: [
          { id: "another-model", name: "Other" },
          { id: "saved-model", name: "Saved" },
        ],
      },
    ],
    activeProviderId: "general",
    approvalMode: "full-access",
    thinkingLevels: ["low", "medium"],
    thinkingLevel: "medium",
  };
  const requests: { model: string; effort?: string; tools: string[] }[] = [];
  using resolve = vi.spyOn(models, "resolveModel").mockImplementation((provider) => ({
    model: {
      ...fauxProvider().getModel()!,
      id: provider.modelId,
      reasoning: true,
      thinkingLevelMap: { low: "low", medium: "medium", high: "high" },
    },
    streamFn: (model, context, options) => {
      const generated = fixtureTitle(context);
      if (generated) return generated;
      requests.push({
        model: model.id,
        effort: options?.reasoning,
        tools: getCurrentTools(context.messages)
          .map(({ name }) => name)
          .sort(),
      });
      const stream = createAssistantMessageEventStream();
      stream.end(fauxAssistantMessage([fauxText("Read-only report.")]));
      return stream;
    },
  }));
  const createHost = (store: SessionStore): AgentHost => {
    const manager = new McpManager(() => settings, "0.0.0");
    vi.spyOn(manager, "openToolSession").mockImplementation(mcp);
    return new AgentHost({
      store,
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: () => {},
      skillsDir: join(directory, "skills"),
      mcp: manager,
    });
  };
  const store = new SessionStore(sessions);
  const host = createHost(store);
  const task = { title: "Check the project", prompt: "Read project files", directory };
  const explicitId = randomUUID();
  await expect(
    host.runScheduledTask(explicitId, { ...task, model: original, thinkingLevel: "high" }),
  ).resolves.toBe("success");
  expect(resolve.mock.calls[0]?.[0]).toMatchObject({
    id: original.providerId,
    modelId: original.modelId,
  });
  expect(store.getMeta(explicitId)).toMatchObject({
    scheduled: true,
    approvalMode: "read-only",
    model: original,
    scheduledThinkingLevel: "high",
  });
  const legacyId = randomUUID();
  await expect(host.runScheduledTask(legacyId, task)).resolves.toBe("success");
  expect(resolve.mock.calls[1]?.[0]).toMatchObject({ id: "general", modelId: "default-model" });

  const recoveredId = randomUUID();
  const runId = randomUUID();
  store.create(
    directory,
    recoveredId,
    {
      approvalMode: "read-only",
      model: original,
      scheduledThinkingLevel: "high",
    },
    { title: task.title },
  );
  store.startCheckpoint(recoveredId, [], {
    type: "pilot_run_checkpoint",
    runId,
    workingDirectory: directory,
    startIndex: 0,
    pending: [{ role: "user", content: task.prompt, timestamp: 1 }],
    actions: [],
  });
  const reopened = new SessionStore(sessions);
  const restarted = createHost(reopened);
  restarted.loadSession(recoveredId);
  expect(reopened.getMeta(recoveredId)?.scheduledThinkingLevel).toBe("high");
  expect(() => restarted.updateSessionSettings(recoveredId, { model: null })).toThrow(
    "再更改会话模型",
  );
  await restarted.resume({ sessionId: recoveredId, runId });
  expect(reopened.getMeta(recoveredId)?.lastRunResult).toBe("success");
  expect(resolve.mock.calls[2]?.[0]).toMatchObject({
    id: original.providerId,
    modelId: original.modelId,
  });
  expect(requests).toEqual([
    { model: original.modelId, effort: "high", tools: ["glob", "grep", "read_file"] },
    { model: "default-model", effort: "medium", tools: ["glob", "grep", "read_file"] },
    { model: original.modelId, effort: "high", tools: ["glob", "grep", "read_file"] },
  ]);
  expect(mcp).not.toHaveBeenCalled();
});

it("fails a scheduled run with a removed model or capability and creates no empty session", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-scheduled-unavailable-"));
  const directory = realpathSync(profile.path);
  const settings: Settings = {
    providers: [{ id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" }],
    activeProviderId: "faux",
  };
  const streamFn = vi.fn<ReturnType<typeof models.resolveModel>["streamFn"]>();
  const model = { ...fauxProvider().getModel()!, reasoning: false };
  using resolve = vi.spyOn(models, "resolveModel").mockReturnValue({ model, streamFn });
  const store = new SessionStore(join(directory, "sessions"));
  const host = new AgentHost({
    store,
    getSettings: () => settings,
    saveSettings: () => {},
    broadcast: () => {},
    skillsDir: join(directory, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const task = { title: "Check the project", prompt: "Read project files", directory };
  const missingProvider = randomUUID();
  await expect(
    host.runScheduledTask(missingProvider, {
      ...task,
      model: { providerId: "removed", modelId: "faux-default" },
    }),
  ).rejects.toThrow("模型已不可用");
  const missingModel = randomUUID();
  await expect(
    host.runScheduledTask(missingModel, {
      ...task,
      model: { providerId: "faux", modelId: "removed" },
    }),
  ).rejects.toThrow("模型已不可用");
  expect(resolve).not.toHaveBeenCalled();
  const missingLevel = randomUUID();
  await expect(
    host.runScheduledTask(missingLevel, { ...task, thinkingLevel: "high" }),
  ).rejects.toThrow("思考档位已不可用");
  expect(streamFn).not.toHaveBeenCalled();
  expect(store.list()).toEqual([]);
});
