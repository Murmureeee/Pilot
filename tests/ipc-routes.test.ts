import { EventEmitter } from "node:events";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { IpcMainInvokeEvent, WebContents } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { SessionStore } from "../src/main/agent-host/session-store";
import { registerIpc } from "../src/main/ipc";
import { handle, registerRenderer, sendToRenderers } from "../src/main/ipc/transport";
import type { IpcContext } from "../src/main/ipc/types";
import { AGENT_EVENT_CHANNEL, IPC, type UiAgentEvent } from "../src/shared/contract";

const { ipcHandle } = vi.hoisted(() => ({
  ipcHandle:
    vi.fn<
      (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => void
    >(),
}));

vi.mock("electron", () => ({
  ipcMain: { handle: ipcHandle },
  app: {},
  BrowserWindow: {},
  dialog: {},
  nativeTheme: {},
  safeStorage: {},
  shell: {},
}));

describe("main IPC routes", () => {
  beforeEach(() => ipcHandle.mockClear());

  it("registers every invoke channel exactly once", () => {
    registerIpc({} as IpcContext);
    expect(ipcHandle.mock.calls.map(([channel]) => channel).sort()).toEqual(
      Object.values(IPC).sort(),
    );
  });

  it("reads a cold transcript once and acknowledges selection without returning its snapshot", () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-load-"));
    const seed = new SessionStore(profile.path);
    const { id } = seed.create();
    seed.save(id, [{ role: "user", content: "History", timestamp: 1 }]);
    const store = new SessionStore(profile.path);
    const read = vi.spyOn(store, "read");
    const broadcast = vi.fn<(event: UiAgentEvent) => void>();
    const host = new AgentHost({
      store,
      broadcast,
      getSettings: () => ({ providers: [], activeProviderId: "", approvalMode: "standard" }),
      saveSettings: () => {},
      skillsDir: profile.path,
      mcp: {} as IpcContext["mcp"],
    });
    registerIpc({ host } as IpcContext);
    const load = ipcHandle.mock.calls.find(([channel]) => channel === IPC.sessionLoad)![1];
    const sender = Object.assign(new EventEmitter(), { mainFrame: {} });
    registerRenderer(sender as unknown as WebContents);
    try {
      const result = load(
        { sender, senderFrame: sender.mainFrame } as unknown as IpcMainInvokeEvent,
        id,
      );
      expect(result).toEqual({ sessionId: id });
      expect(read).toHaveBeenCalledExactlyOnceWith(id);
      expect(broadcast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          type: "snapshot",
          navigation: "record",
          snapshot: expect.objectContaining({
            sessionId: id,
            messages: [expect.objectContaining({ role: "user" })],
          }),
        }),
      );
    } finally {
      sender.emit("destroyed");
    }
  });

  it("checks the registered top-level frame before validating or invoking a handler", () => {
    const frame = {};
    const renderer = Object.assign(new EventEmitter(), {
      mainFrame: frame,
      isDestroyed: vi.fn<() => boolean>(() => false),
      isCrashed: vi.fn<() => boolean>(() => false),
      send: vi.fn<(channel: string, payload: unknown) => void>(),
    });
    const sender = renderer as unknown as WebContents;
    const response = { payload: "handled", receivedAt: 1 };
    const listener = vi.fn<() => typeof response>(() => response);
    const invokeFrom = (contents: object, senderFrame: object | null, args: object): unknown =>
      ipcHandle.mock.calls[0][1]({ sender: contents, senderFrame } as IpcMainInvokeEvent, args);
    const event: UiAgentEvent = { type: "sessions", sessions: [], recentProjects: [] };

    registerRenderer(sender);
    try {
      handle(IPC.ping, listener);
      expect(() => invokeFrom({ mainFrame: frame }, frame, { payload: "ping" })).toThrow(
        /Invalid IPC sender/,
      );
      expect(() => invokeFrom(sender, {}, { payload: "ping" })).toThrow(/Invalid IPC sender/);
      expect(() => invokeFrom(sender, null, { payload: "ping" })).toThrow(/Invalid IPC sender/);
      expect(() => invokeFrom(sender, frame, { payload: 1 })).toThrow(/Invalid IPC arguments/);
      expect(listener).not.toHaveBeenCalled();
      expect(invokeFrom(sender, frame, { payload: "ping" })).toBe(response);
      sendToRenderers(AGENT_EVENT_CHANNEL, event);
      expect(renderer.send).toHaveBeenCalledExactlyOnceWith(AGENT_EVENT_CHANNEL, event);
      renderer.isCrashed.mockReturnValue(true);
      sendToRenderers(AGENT_EVENT_CHANNEL, event);
      expect(renderer.send).toHaveBeenCalledTimes(1);
      renderer.isCrashed.mockReturnValue(false);
      sendToRenderers(AGENT_EVENT_CHANNEL, event);
      expect(renderer.send).toHaveBeenCalledTimes(2);
    } finally {
      renderer.emit("destroyed");
    }
    sendToRenderers(AGENT_EVENT_CHANNEL, event);
    expect(renderer.send).toHaveBeenCalledTimes(2);
    expect(() => invokeFrom(sender, frame, { payload: "ping" })).toThrow(/Invalid IPC sender/);
  });
});
