// @env node
import { describe, expect, it, vi } from "vitest";

import "../src/preload";
import type { PiApi } from "../src/shared/api";
import {
  AGENT_EVENT_CHANNEL,
  IPC,
  TERMINAL_EVENT_CHANNEL,
  UPDATE_STATUS_CHANNEL,
} from "../src/shared/contract";

const { bridges, invoke, events, getPathForFile } = await vi.hoisted(async () => {
  const { EventEmitter } = await import("node:events");
  return {
    bridges: [] as [string, PiApi][],
    invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<string>>(
      async () => "acknowledged",
    ),
    events: new EventEmitter(),
    getPathForFile: vi.fn<PiApi["getPathForFile"]>(() => "local-path"),
  };
});

vi.mock("@shared/contract", () => import("../src/shared/contract"));
vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (key: string, api: PiApi) => bridges.push([key, api]) },
  ipcRenderer: Object.assign(events, { invoke }),
  webUtils: { getPathForFile },
}));

const aliases: Partial<Record<keyof PiApi, keyof typeof IPC>> = {
  getAppInfo: "appInfo",
  getNextTurnQueue: "agentNextTurnQueue",
  previewSessionImport: "sessionImportPreview",
  applySessionImport: "sessionImportApply",
  cancelSessionImport: "sessionImportCancel",
  pickSessionImportProject: "sessionImportPickProject",
  getPlanAcceptance: "sessionPlanAcceptance",
  getPlanAcceptanceDiff: "sessionPlanAcceptanceDiff",
};

function channelFor(method: keyof PiApi): string {
  const alias = aliases[method];
  if (alias) return IPC[alias];
  if (Object.hasOwn(IPC, method)) return IPC[method as keyof typeof IPC];
  const suffix = method[0].toUpperCase() + method.slice(1);
  const matches = ["app", "agent", "session", "settings", "tool"]
    .map((domain) => domain + suffix)
    .filter((key): key is keyof typeof IPC => Object.hasOwn(IPC, key));
  if (matches.length !== 1) throw new Error(`No unique IPC mapping for ${method}`);
  return IPC[matches[0]];
}

describe("preload bridge", () => {
  const api = bridges[0][1];

  it("exposes only pi and forwards every invoke method to its own channel with ordered arguments", async () => {
    expect(bridges).toEqual([["pi", api]]);
    const routed: string[] = [];
    for (const method of Object.keys(api) as (keyof PiApi)[]) {
      if (["onAgentEvent", "onUpdateStatus", "onTerminalEvent", "getPathForFile"].includes(method))
        continue;
      const channel = channelFor(method);
      const args = Array.from({ length: api[method].length }, (_, index) => ({ index }));
      invoke.mockClear();
      const response = Reflect.apply(api[method], undefined, args);
      expect(invoke).toHaveBeenCalledExactlyOnceWith(channel, ...args);
      await expect(response).resolves.toBe("acknowledged");
      routed.push(channel);
    }
    expect(routed.sort()).toEqual(Object.values(IPC).sort());
  });

  it("sends explicit null scheduler IDs while leaving other optional fields untouched", async () => {
    invoke.mockClear();
    await api.scheduledTasksRun("task");
    await api.sessionLoad("session");
    expect(invoke.mock.calls).toEqual([
      [IPC.scheduledTasksRun, "task", null],
      [IPC.sessionLoad, "session", undefined],
    ]);
  });

  it("resolves dropped files locally without sending file objects to main", () => {
    invoke.mockClear();
    const file = {} as Parameters<PiApi["getPathForFile"]>[0];
    expect(api.getPathForFile(file)).toBe("local-path");
    expect(getPathForFile).toHaveBeenCalledExactlyOnceWith(file);
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    ["onAgentEvent", AGENT_EVENT_CHANNEL],
    ["onUpdateStatus", UPDATE_STATUS_CHANNEL],
    ["onTerminalEvent", TERMINAL_EVENT_CHANNEL],
  ] as const)("%s filters the native event and unsubscribes independently", (method, channel) => {
    const first = vi.fn<(payload: unknown) => void>();
    const second = vi.fn<(payload: unknown) => void>();
    const unsubscribe = api[method](first);
    const stopSecond = api[method](second);
    const payload = { channel };
    events.emit(channel, { sender: "native" }, payload);
    expect(first).toHaveBeenCalledExactlyOnceWith(payload);
    unsubscribe();
    events.emit(channel, {}, payload);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
    stopSecond();
    events.emit(channel, {}, payload);
    expect(second).toHaveBeenCalledTimes(2);
  });
});
