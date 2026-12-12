import { EventEmitter } from "node:events";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { IpcMainInvokeEvent, WebContents } from "electron";
import { beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { SessionStore } from "../src/main/agent-host/session-store";
import { registerIpc } from "../src/main/ipc";
import { handle, registerRenderer, sendToRenderers } from "../src/main/ipc/transport";
import type { InvokeHandler, IpcContext } from "../src/main/ipc/types";
import { AGENT_EVENT_CHANNEL, IPC, type Snapshot, type UiAgentEvent } from "../src/shared/contract";
import type { IpcChannel, InvokeArgs, InvokeResults } from "../src/shared/ipc/types";

const { ipcHandle, chooseProject } = vi.hoisted(() => ({
  chooseProject: vi.fn<() => Promise<{ canceled: boolean; filePaths: string[] }>>(),
  ipcHandle:
    vi.fn<
      (channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown) => void
    >(),
}));

vi.mock("electron", () => ({
  ipcMain: { handle: ipcHandle },
  app: { getPath: () => tmpdir() },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: chooseProject },
  nativeTheme: {},
  safeStorage: {},
  shell: {},
}));

function createHost(
  store: SessionStore,
  skillsDir: string,
  broadcast: (event: UiAgentEvent) => void,
): AgentHost {
  return new AgentHost({
    store,
    broadcast,
    getSettings: () => ({ providers: [], activeProviderId: "", approvalMode: "standard" }),
    saveSettings: () => {},
    skillsDir,
    mcp: {} as IpcContext["mcp"],
  });
}

function rendererClient(): Disposable & {
  invoke<C extends IpcChannel>(channel: C, ...args: InvokeArgs[C]): unknown;
} {
  const sender = Object.assign(new EventEmitter(), { mainFrame: {} });
  registerRenderer(sender as unknown as WebContents);
  const event = { sender, senderFrame: sender.mainFrame } as unknown as IpcMainInvokeEvent;
  return {
    invoke(channel, ...args) {
      const route = ipcHandle.mock.calls.find(([name]) => name === channel)![1];
      return route(event, ...args);
    },
    [Symbol.dispose]() {
      sender.emit("destroyed");
    },
  };
}

describe("main IPC routes", () => {
  beforeEach(() => ipcHandle.mockClear());

  it("registers every invoke channel exactly once", () => {
    registerIpc({} as IpcContext);
    expect(ipcHandle.mock.calls.map(([channel]) => channel).sort()).toEqual(
      Object.values(IPC).sort(),
    );
  });

  it("rejects mismatched request tuples and responses at compile time", () => {
    expectTypeOf<InvokeArgs[typeof IPC.sessionLoad]>().toEqualTypeOf<[string, boolean?]>();
    expectTypeOf<Extract<[string, number], InvokeArgs[typeof IPC.sessionLoad]>>().toBeNever();
    expectTypeOf<Extract<Snapshot, InvokeResults[typeof IPC.sessionLoad]>>().toBeNever();
    expectTypeOf<
      Extract<() => Promise<Snapshot>, InvokeHandler<typeof IPC.sessionNew>>
    >().toBeNever();
    expectTypeOf<Extract<() => number, InvokeHandler<typeof IPC.ping>>>().toBeNever();
    expectTypeOf<InvokeResults[typeof IPC.agentGetSnapshot]>().toEqualTypeOf<Snapshot>();
  });

  it("serves only snapshot-owned image digests without navigating or broadcasting", async () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-ipc-thumbnail-"));
    const store = new SessionStore(join(profile.path, "sessions"));
    const { id } = store.create(profile.path);
    const other = store.create(profile.path);
    const image = { type: "image", mimeType: "image/gif", data: "R0lGODlh" } as const;
    store.save(id, [
      { role: "user", content: [image], timestamp: 1 },
      { role: "user", content: "later", timestamp: 2 },
    ]);
    const broadcast = vi.fn<(event: UiAgentEvent) => void>();
    const host = createHost(store, profile.path, broadcast);
    registerIpc({ host } as IpcContext);
    using client = rendererClient();
    client.invoke(IPC.sessionLoad, id);
    const part = host.getSnapshot().messages[0].parts.at(-1);
    if (!part || !("digest" in part)) throw new Error("Missing image reference");
    broadcast.mockClear();
    expect(await client.invoke(IPC.sessionReadThumbnail, id, part.digest)).toEqual({
      data: image.data,
      original: true,
    });
    expect(await client.invoke(IPC.sessionReadImage, id, part.digest)).toBe(image.data);
    expect(await client.invoke(IPC.sessionReadThumbnail, other.id, part.digest)).toBeNull();
    expect(await client.invoke(IPC.sessionReadThumbnail, id, "0".repeat(64))).toBeNull();
    expect(host.selectedSessionId()).toBe(id);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("keeps reads silent and publishes changes only through ordered snapshot and list events", async () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-ipc-selections-"));
    const store = new SessionStore(join(profile.path, "sessions"));
    const { id } = store.create(profile.path);
    store.save(id, [{ role: "user", content: "History", timestamp: 1 }]);
    const broadcast = vi.fn<(event: UiAgentEvent) => void>();
    const host = createHost(store, profile.path, broadcast);
    const rendererReady = vi.fn<() => boolean>(() => true);
    registerIpc({
      host,
      background: { rendererReady },
      verification: { remove: async () => {} },
    } as unknown as IpcContext);
    using client = rendererClient();
    expect(client.invoke(IPC.agentGetSnapshot)).toEqual(host.getSnapshot());
    expect(broadcast).not.toHaveBeenCalled();
    expect(rendererReady).not.toHaveBeenCalled();
    expect(client.invoke(IPC.agentSyncSnapshot)).toBeUndefined();
    expect(broadcast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "snapshot", navigation: "reveal" }),
    );
    expect(rendererReady).toHaveBeenCalledOnce();

    broadcast.mockClear();
    expect(client.invoke(IPC.sessionNew, { standalone: true })).toEqual({
      composerId: host.getSnapshot().composerId,
    });
    expect(broadcast).toHaveBeenCalledOnce();
    broadcast.mockClear();
    chooseProject.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await client.invoke(IPC.sessionSelectProject, "en")).toBeNull();
    expect(broadcast).not.toHaveBeenCalled();
    chooseProject.mockResolvedValueOnce({ canceled: false, filePaths: [profile.path] });
    expect(await client.invoke(IPC.sessionSelectProject, "en")).toEqual({
      composerId: host.getSnapshot().composerId,
    });
    expect(await client.invoke(IPC.sessionUseRecentProject, profile.path)).toEqual({
      composerId: host.getSnapshot().composerId,
    });
    expect(broadcast.mock.calls.map(([event]) => event.type)).toEqual(["snapshot", "snapshot"]);

    broadcast.mockClear();
    expect(client.invoke(IPC.sessionRename, id, "Renamed")).toBeUndefined();
    expect(client.invoke(IPC.sessionPin, id, true)).toBeUndefined();
    expect(client.invoke(IPC.sessionUnread, id, true)).toBeUndefined();
    expect(client.invoke(IPC.sessionFork, id)).toBeUndefined();
    expect(broadcast.mock.calls.map(([event]) => event.type)).toEqual([
      "sessions",
      "sessions",
      "sessions",
      "sessions",
    ]);
    expect(store.list()).toHaveLength(2);
    expect(store.getMeta(id)).toMatchObject({ pinned: true, unread: true, title: "Renamed" });

    client.invoke(IPC.sessionLoad, id);
    broadcast.mockClear();
    expect(client.invoke(IPC.sessionBranchMessage, id, "s-0", "fork")).toBeUndefined();
    const branch = host.selectedSessionId()!;
    expect(branch).not.toBe(id);
    expect(await client.invoke(IPC.sessionDelete, branch)).toBeUndefined();
    expect(store.getMeta(branch)).toBeFalsy();
    expect(broadcast.mock.calls.map(([event]) => event.type)).toEqual(["snapshot", "snapshot"]);
    client.invoke(IPC.sessionLoad, id);
    broadcast.mockClear();
    expect(await client.invoke(IPC.sessionArchive, id, true)).toBeUndefined();
    expect(await client.invoke(IPC.sessionArchive, id, false)).toBeUndefined();
    expect(client.invoke(IPC.sessionArchiveProject, profile.path)).toBeUndefined();
    expect(broadcast.mock.calls.map(([event]) => event.type)).toEqual([
      "snapshot",
      "sessions",
      "sessions",
    ]);
  });

  it("waits for worktree and rollback operations without echoing history or hiding failures", async () => {
    const id = "48687a06-2cb0-43a1-a627-9752f1621f1b";
    const request = { branch: "codex/task", baseBranch: "main", baseCommit: "a".repeat(40) };
    const worktree = { ...request, id, projectDirectory: "a", directory: "b" };
    const state = { sessionId: null, worktree, messages: ["history"], sessions: [id] };
    const result = vi.fn<() => Promise<typeof state>>(async () => state);
    registerIpc({
      host: { createWorktree: result, openWorktree: result, applyMessageRollback: result },
      verification: { hasActiveRuns: () => false },
      exit: { checkWorkAllowed: () => {} },
    } as unknown as IpcContext);
    using client = rendererClient();
    expect(await client.invoke(IPC.sessionCreateGitWorktree, id, request)).toEqual({
      sessionId: null,
      worktree,
    });
    expect(await client.invoke(IPC.sessionOpenGitWorktree, id, id)).toBeUndefined();
    expect(await client.invoke(IPC.sessionApplyMessageRollback, id, id)).toBeUndefined();
    expect(result).toHaveBeenCalledTimes(3);
    result.mockRejectedValueOnce(new Error("stale"));
    await expect(client.invoke(IPC.sessionApplyMessageRollback, id, id)).rejects.toThrow("stale");
  });

  it("bounds reply payloads on a 1,200-message session", async () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-ipc-bytes-"));
    const store = new SessionStore(profile.path);
    const { id } = store.create();
    store.save(
      id,
      Array.from({ length: 1200 }, (_, index) => ({
        role: "user" as const,
        content: "History",
        timestamp: index + 1,
      })),
    );
    const host = createHost(store, profile.path, () => {});
    registerIpc({ host, background: { rendererReady: () => false } } as unknown as IpcContext);
    using client = rendererClient();
    const bytes = (reply: unknown): number =>
      reply === undefined ? 0 : Buffer.byteLength(JSON.stringify(reply));
    const replies = {
      load: bytes(client.invoke(IPC.sessionLoad, id)),
      sync: bytes(client.invoke(IPC.agentSyncSnapshot)),
      pin: bytes(client.invoke(IPC.sessionPin, id, true)),
      archive: bytes(await client.invoke(IPC.sessionArchive, id, true)),
      newChat: bytes(client.invoke(IPC.sessionNew, { standalone: true })),
    };
    if (process.env.PILOT_IPC_REPORT) console.log("IPC_REPLY_JSON_BYTES", replies);
    expect(replies).toEqual({
      load: bytes({ sessionId: id }),
      sync: 0,
      pin: 0,
      archive: 0,
      newChat: bytes({ composerId: host.getSnapshot().composerId }),
    });
  });

  it("reads a cold transcript once and acknowledges selection without returning its snapshot", () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-load-"));
    const seed = new SessionStore(profile.path);
    const { id } = seed.create();
    seed.save(id, [{ role: "user", content: "History", timestamp: 1 }]);
    const store = new SessionStore(profile.path);
    const read = vi.spyOn(store, "read");
    const broadcast = vi.fn<(event: UiAgentEvent) => void>();
    const host = createHost(store, profile.path, broadcast);
    registerIpc({ host } as IpcContext);
    using client = rendererClient();
    expect(client.invoke(IPC.sessionLoad, id)).toEqual({ sessionId: id });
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
