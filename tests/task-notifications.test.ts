// @env node
import { EventEmitter } from "node:events";
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { load } from "cheerio";
import type { BrowserWindow, NotificationConstructorOptions } from "electron";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { TaskNotifications } from "../src/main/task-notifications";
import type { TaskNotificationOptions } from "../src/main/task-notifications/types";
import type { Locale, RunRef, SessionMeta, UiAgentEvent } from "../src/shared/contract";
import type { BackgroundCommandResult } from "../src/shared/task-notifications";

const native = vi.hoisted(() => ({
  supported: true,
  items: [] as (EventEmitter & { options: NotificationConstructorOptions; close: () => void })[],
}));

vi.mock("electron", async () => {
  const { EventEmitter: NativeEvents } = await import("node:events");
  return {
    Notification: class extends NativeEvents {
      static isSupported(): boolean {
        return native.supported;
      }

      constructor(readonly options: NotificationConstructorOptions) {
        super();
      }

      show(): void {
        native.items.push(this);
      }

      close = vi.fn<() => void>();
    },
  };
});

beforeEach(() => {
  native.items.length = 0;
  native.supported = true;
});

const run = { sessionId: "a", runId: "run-a" };
const isWindows = process.platform === "win32";

const request = (
  requestId: string,
  ref = run,
): Extract<UiAgentEvent, { type: "permission_request" }> => ({
  type: "permission_request",
  run: ref,
  requestId,
  callId: requestId,
  toolName: "write_file",
  label: "Write file",
  inputSummary: "Full details are available in the approval card",
  danger: false,
});

const respond = (requestId: string): UiAgentEvent => ({
  type: "permission_resolved",
  run,
  requestId,
  callId: requestId,
  approval: { decision: "once" },
});

function idle(
  result?: "success" | "failed" | "stopped",
): Extract<UiAgentEvent, { type: "status" }> {
  return { type: "status", status: "idle", run, result };
}

function fixture(
  locale: Locale = "zh",
  others: SessionMeta[] = [],
  overrides: Partial<TaskNotificationOptions> = {},
) {
  const session: SessionMeta = {
    id: run.sessionId,
    title: "Working chat",
    updatedAt: 1,
    createdAt: 1,
  };
  const view: { visible: string | null } = { visible: run.sessionId };
  const window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: (): boolean => false,
    flashFrame: vi.fn<(flag: boolean) => void>(),
  });
  const openSession = vi.fn<TaskNotificationOptions["openSession"]>();
  const respondPermission =
    vi.fn<(run: RunRef, requestId: string, decision: "once" | "deny") => void>();
  const setUnread = vi.fn<(id: string, unread: boolean) => void>((_id, unread) => {
    session.unread = unread;
  });
  const controller = new TaskNotifications({
    enabled: true,
    getWindow: () => window as unknown as BrowserWindow,
    getLocale: () => locale,
    getVisibleSessionId: () => view.visible,
    getSession: (id) =>
      id === session.id ? session : (others.find((item) => item.id === id) ?? null),
    setUnread,
    openSession,
    respondPermission,
    reportError: vi.fn<TaskNotificationOptions["reportError"]>(),
    ...overrides,
  });
  controller.watchWindow(window as unknown as BrowserWindow);
  return { controller, view, openSession, respondPermission, session, setUnread, window };
}

function historyFile(): string {
  const directory = mkdtempDisposableSync(join(tmpdir(), "pilot-notification-history-"));
  onTestFinished(() => directory.remove());
  return join(directory.path, "notifications.json");
}

function sessionsChanged(sessions: SessionMeta[]): UiAgentEvent {
  return { type: "sessions", sessions, recentProjects: [] };
}

function emulatePlatform(platform: NodeJS.Platform): void {
  vi.stubGlobal("process", Object.create(process, { platform: { value: platform } }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
}

it("records approvals and terminal outcomes once, even when desktop alerts are disabled", () => {
  const file = historyFile();
  const onHistoryChanged = vi.fn<() => void>();
  const { controller, openSession, respondPermission, view } = fixture("en", [], {
    enabled: false,
    historyFile: file,
    onHistoryChanged,
  });
  const permission = {
    ...request("preview"),
    command: "private command",
    inputSummary: "private parameters",
  };
  controller.handleEvent(permission);
  const first = controller.history()[0];
  expect(first).toMatchObject({
    ...run,
    title: "Working chat",
    kind: "approval",
    status: "pending",
    availability: "active",
  });
  controller.handleEvent(permission);
  expect(onHistoryChanged).toHaveBeenCalledTimes(1);
  view.visible = null;
  controller.revealHistory(first.id);
  expect(openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId);
  expect(respondPermission).not.toHaveBeenCalled();
  controller.handleEvent(respond("preview"));
  controller.handleEvent(permission);
  controller.handleEvent(idle("success"));
  controller.handleEvent(idle("success"));
  expect(controller.history()).toHaveLength(2);
  expect(controller.history().find(({ id }) => id === first.id)).toMatchObject({
    status: "resolved",
    createdAt: first.createdAt,
  });
  expect(controller.history().find(({ kind }) => kind === "success")).toMatchObject({
    status: "finished",
  });
  expect(onHistoryChanged).toHaveBeenCalledTimes(3);
  expect(native.items).toHaveLength(0);
  const saved = readFileSync(file, "utf8");
  expect(saved).not.toMatch(/private command|private parameters|preview/);
  const restarted = fixture("en", [], { historyFile: file }).controller;
  expect(restarted.history()).toEqual(controller.history());
});

it("keeps distinct background command results with their original paths across restart", () => {
  const file = historyFile();
  const { controller, view, openSession, session } = fixture("en", [], { historyFile: file });
  session.workingDirectory = "E:/project/default";
  const workingDirectory = "E:/project/worktree";
  controller.handleEvent({
    type: "run_started",
    run: { ...run, status: "streaming", workingDirectory },
  });
  const command: BackgroundCommandResult = {
    terminalId: "c32c4911-d150-4bc1-89b0-169eafb90c89",
    workingDirectory,
    result: "failed",
    exitCode: 7,
  };
  const second: BackgroundCommandResult = {
    ...command,
    terminalId: "b492b4aa-76e1-4ef3-90cd-22a31954229e",
    result: "success",
    exitCode: 0,
  };
  view.visible = null;
  controller.handleEvent(request("still-waiting"));
  controller.handleBackgroundCommand(run, command);
  controller.handleBackgroundCommand(run, command);
  expect(native.items).toHaveLength(1);
  expect(native.items[0].options.title).toBe("Waiting for approval");
  expect(native.items[0].close).not.toHaveBeenCalled();
  controller.handleEvent(respond("still-waiting"));
  controller.handleBackgroundCommand(run, second);
  controller.handleBackgroundCommand(run, second);
  expect(native.items).toHaveLength(2);
  expect(native.items[1].options.title).toBe("Background command completed");
  native.items[1].emit("click");
  expect(openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId, second);
  controller.handleEvent(idle("success"));

  const entries = controller.history();
  const failed = entries.find((entry) => entry.command?.terminalId === command.terminalId)!;
  expect(entries.filter(({ kind }) => kind === "background-command")).toHaveLength(2);
  expect(failed).toMatchObject({
    ...run,
    kind: "background-command",
    status: "finished",
    workingDirectory,
    command,
  });
  expect(entries.find(({ kind }) => kind === "success")?.workingDirectory).toBe(workingDirectory);
  expect(entries.find(({ kind }) => kind === "approval")?.workingDirectory).toBe(workingDirectory);

  session.workingDirectory = "E:/different-project";
  session.archived = true;
  const getSession = (id: string): SessionMeta | null => (id === run.sessionId ? session : null);
  const restarted = fixture("en", [], { historyFile: file, getSession });
  expect(restarted.controller.history().find(({ id }) => id === failed.id)).toMatchObject({
    availability: "archived",
    workingDirectory,
    command,
  });
  restarted.controller.revealHistory(failed.id);
  expect(restarted.openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId, command);
  restarted.controller.handleBackgroundCommand(run, command);
  expect(
    restarted.controller.history().filter(({ kind }) => kind === "background-command"),
  ).toHaveLength(2);
});

it("retains scoped recovery reasons and the actual run directory across restart", () => {
  const file = historyFile();
  const { controller, session } = fixture("en", [], { historyFile: file });
  const workingDirectory = "/project/worktree-a";
  session.workingDirectory = "/project";
  controller.handleEvent({
    type: "run_started",
    run: { ...run, status: "streaming", workingDirectory },
  });
  const recovery = {
    kind: "mcp",
    reason: "unknown",
    scope: "project",
    serverId: "project:fixture",
    recoveryId: "a".repeat(64),
  } as const;
  const event = { type: "task_mcp_failure", run, recovery } as const;
  controller.handleEvent(event);
  controller.handleEvent(event);
  controller.handleEvent({
    ...idle("failed"),
    failedRun: {
      ...run,
      workingDirectory,
      failure: { kind: "credentials", detail: "private request header" },
    },
    modelProviderId: "provider-b",
  });

  expect(readFileSync(file, "utf8")).not.toContain("private request header");
  session.workingDirectory = "/project/worktree-b";
  const archived = { ...session, archived: true };
  const restarted = fixture("en", [], {
    historyFile: file,
    getSession: (id) => (id === run.sessionId ? archived : null),
  });
  const entries = restarted.controller.history();
  expect(entries).toHaveLength(2);
  expect(entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ ...run, workingDirectory, availability: "archived", recovery }),
      expect.objectContaining({
        ...run,
        workingDirectory,
        recovery: { kind: "model", reason: "credentials", providerId: "provider-b" },
      }),
    ]),
  );
  expect(restarted.respondPermission).not.toHaveBeenCalled();
});

it("opens an uncertain MCP call in the app without a desktop retry action", () => {
  const { controller, openSession, respondPermission, view } = fixture("en");
  view.visible = null;
  controller.handleEvent({
    ...request("retry"),
    mcp: { server: "Fixture", tool: "record", retryUnknown: true },
  });
  const [notice] = native.items;
  expect(notice.options.actions).toEqual([{ type: "button", text: "Review request" }]);
  notice.emit("action", { actionIndex: 0 });
  notice.emit("click");
  expect(openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId);
  expect(respondPermission).not.toHaveBeenCalled();
});

it("recovers unfinished requests, retains a saved plan through editing, and remembers handling", () => {
  const file = historyFile();
  const session: SessionMeta = {
    id: run.sessionId,
    title: "Saved planning",
    createdAt: 0,
    updatedAt: 0,
  };
  const getSession = (id: string): SessionMeta | null => (id === session.id ? session : null);
  const { controller } = fixture("en", [], { historyFile: file, getSession });
  controller.handleEvent(request("unanswered"));
  controller.handleEvent({
    type: "question_request",
    run,
    requestId: "question",
    callId: "question",
    question: "private question",
    options: [],
  });
  session.planMode = {
    executionMode: "standard",
    proposal: { id: run.runId, markdown: "private plan", workingDirectory: null },
  };
  controller.handleEvent({ ...idle("success"), run: { ...run, runId: "planning-run" } });
  session.planMode.proposal!.id = "edited-proposal";

  const restarted = fixture("en", [], { historyFile: file, getSession }).controller;
  expect(restarted.history().map(({ kind, status }) => [kind, status])).toEqual(
    expect.arrayContaining([
      ["approval", "interrupted"],
      ["question", "interrupted"],
      ["plan", "pending"],
    ]),
  );
  session.planMode = undefined;
  restarted.handleEvent(sessionsChanged([session]));
  restarted.handleEvent({ ...idle("success"), run: { ...run, runId: "planning-run" } });
  expect(restarted.history()).toHaveLength(3);
  expect(restarted.history().find(({ kind }) => kind === "plan")).toMatchObject({
    status: "resolved",
  });
  expect(readFileSync(file, "utf8")).not.toMatch(/private (plan|question)/);
});

it("keeps archived history actionable and makes a deleted chat unavailable", () => {
  const file = historyFile();
  let session: SessionMeta | null = {
    id: run.sessionId,
    title: "Old name",
    createdAt: 0,
    updatedAt: 0,
  };
  const getSession = (id: string): SessionMeta | null => (id === run.sessionId ? session : null);
  const { controller, openSession } = fixture("en", [], { historyFile: file, getSession });
  controller.handleEvent(idle("failed"));
  const { id } = controller.history()[0];
  session = { ...session, archived: true, title: "Renamed archived chat" };
  controller.handleEvent(sessionsChanged([session]));
  expect(controller.history()[0]).toMatchObject({
    id,
    kind: "failed",
    status: "finished",
    availability: "archived",
    title: "Renamed archived chat",
  });
  controller.revealHistory(id);
  expect(openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId);
  session = null;
  controller.handleEvent(sessionsChanged([]));
  const restarted = fixture("en", [], { historyFile: file, getSession });
  expect(restarted.controller.history()[0]).toMatchObject({
    id,
    availability: "deleted",
    title: "Renamed archived chat",
  });
  restarted.controller.revealHistory(id);
  expect(restarted.openSession).not.toHaveBeenCalled();
});

it("preserves notification history written by a newer app version", () => {
  const file = historyFile();
  const data = JSON.stringify({ formatVersion: 99, entries: ["Future history"] });
  writeFileSync(file, data);
  const reportError = vi.fn<TaskNotificationOptions["reportError"]>();
  const { controller } = fixture("en", [], { historyFile: file, reportError });
  controller.handleEvent(idle("success"));
  expect(reportError).toHaveBeenCalledExactlyOnceWith("history");
  expect(readFileSync(file, "utf8")).toBe(data);
});

it("separates a handled trust request from a question interrupted during cleanup", () => {
  const { controller } = fixture();
  controller.handleEvent({
    type: "project_trust_request",
    run,
    requestId: "trust",
    trust: "untrusted",
    directory: "/configured-project",
    files: [".pilot/config.json"],
    mcpServers: [],
    toolRules: [],
    verification: {},
    issues: [],
  });
  controller.handleEvent({
    type: "question_request",
    run,
    requestId: "question",
    callId: "question",
    question: "Question text",
    options: [],
  });
  controller.handleEvent({ type: "project_trust_resolved", run, requestId: "trust" });
  controller.handleEvent({
    type: "question_resolved",
    run,
    requestId: "question",
    interrupted: true,
  });
  controller.handleEvent(idle("stopped"));
  expect(controller.history().map(({ kind, status }) => [kind, status])).toEqual(
    expect.arrayContaining([
      ["project-trust", "resolved"],
      ["question", "interrupted"],
    ]),
  );
});

it("alerts once for a pending approval when the user leaves its chat", () => {
  const { controller, view, openSession, window } = fixture();
  controller.handleEvent({ ...request("one"), position: { index: 1, total: 2 } });
  expect(native.items).toHaveLength(0);
  view.visible = null;
  window.emit("blur");
  controller.handleEvent({ ...request("two"), position: { index: 2, total: 2 } });
  expect(native.items).toHaveLength(1);
  const notice = native.items[0];
  expect(notice.options).toMatchObject({ title: "等待审批", body: "Working chat" });
  controller.handleEvent(respond("one"));
  expect(notice.close).not.toHaveBeenCalled();
  expect(window.flashFrame.mock.calls).toEqual(isWindows ? [[true]] : []);
  notice.emit("close", { reason: "timedOut" });
  notice.emit("click");
  expect(openSession).toHaveBeenCalledExactlyOnceWith("a");
  expect(window.flashFrame.mock.calls).toEqual(isWindows ? [[true], [false]] : []);
  controller.handleEvent(respond("two"));
  expect(native.items).toHaveLength(1);
});

it("only announces terminal results outside the chat and reads a completion on return", () => {
  const { controller, view, setUnread, window } = fixture("en");
  controller.handleEvent(idle("success"));
  expect(setUnread).not.toHaveBeenCalled();
  expect(native.items).toHaveLength(0);
  view.visible = "other-chat";
  controller.handleEvent(idle());
  controller.handleEvent(idle("stopped"));
  expect(native.items).toHaveLength(0);
  controller.handleEvent(idle("success"));
  expect(native.items[0].options.title).toBe("Task completed");
  expect(setUnread).toHaveBeenCalledExactlyOnceWith("a", true);
  view.visible = "a";
  window.emit("focus");
  expect(setUnread).toHaveBeenLastCalledWith("a", false);
  view.visible = null;
  controller.handleEvent(idle("failed"));
  expect(native.items[1].options.title).toBe("Task failed");
  expect(native.items[0].close).toHaveBeenCalledOnce();
  expect(setUnread).toHaveBeenCalledTimes(2);
});

it("keeps both background approval notices until their own run resolves", () => {
  const second = { id: "b", title: "Second chat", updatedAt: 1, createdAt: 1 };
  const otherRun = { sessionId: second.id, runId: "run-b" };
  const { controller, view, openSession, window } = fixture("en", [second]);
  view.visible = null;
  controller.handleEvent(request("a1"));
  controller.handleEvent({ ...request("b1", otherRun), position: { index: 1, total: 2 } });
  controller.handleEvent({ ...request("b2", otherRun), position: { index: 2, total: 2 } });
  expect(native.items).toHaveLength(2);
  expect(native.items[0].options.body).toContain("Working chat");
  expect(native.items[1].options.body).toBe("Second chat");
  controller.handleEvent(respond("a1"));
  expect(native.items[0].close).toHaveBeenCalledOnce();
  expect(native.items[1].close).not.toHaveBeenCalled();
  expect(window.flashFrame.mock.calls).toEqual(isWindows ? [[true]] : []);
  native.items[1].emit("click");
  expect(openSession).toHaveBeenCalledExactlyOnceWith(second.id);
  expect(window.flashFrame.mock.calls).toEqual(isWindows ? [[true], [false]] : []);
});

it.each([
  { actionIndex: 0, decision: "once" },
  { actionIndex: 1, decision: "deny" },
] as const)(
  "answers the specific pending permission with $decision from the desktop notice",
  ({ actionIndex, decision }) => {
    const { controller, view, openSession, respondPermission } = fixture("en");
    view.visible = null;
    controller.handleEvent(request("one"));
    const notice = native.items[0];
    expect(notice.options.actions).toMatchObject([{ type: "button" }, { type: "button" }]);
    expect(notice.options.body).toContain("Working chat");
    expect(notice.options.body).toContain("Write file");
    expect(notice.options.body).not.toContain(request("one").inputSummary);
    notice.emit("action", { actionIndex: 2 });
    expect(respondPermission).not.toHaveBeenCalled();
    notice.emit("close", { reason: "timedOut" });
    notice.emit("action", { actionIndex });
    notice.emit("action", { actionIndex: 1 - actionIndex });
    expect(respondPermission).toHaveBeenCalledExactlyOnceWith(run, "one", decision);
    expect(notice.close).toHaveBeenCalledOnce();
    expect(openSession).not.toHaveBeenCalled();
  },
);

it("opens the request in the app without answering when the desktop notice body is clicked", () => {
  const { controller, view, openSession, respondPermission } = fixture("en");
  view.visible = null;
  controller.handleEvent(request("one"));
  const notice = native.items[0];
  notice.emit("click");
  notice.emit("action", { actionIndex: 0 });
  expect(openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId);
  expect(respondPermission).not.toHaveBeenCalled();
});

it("routes Windows toast body and approval buttons through the same per-notice tag", () => {
  emulatePlatform("win32");
  const { controller, view, session } = fixture("en");
  session.title = 'Inspect <files> & "changes"';
  view.visible = null;
  controller.handleEvent({ ...request("one"), label: "Write <fixture> & 'notes'" });
  const [{ options }] = native.items;
  expect(options.id).toMatch(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
  expect(options.toastXml).toBeTruthy();
  const xml = load(options.toastXml!, { xmlMode: true }, false);
  expect(xml("toast").attr("launch")).toBe(`type=click&tag=${options.id}`);
  expect(
    xml("visual text")
      .map((_index, node) => xml(node).text())
      .get(),
  ).toEqual(["Approval: expand for actions", `${session.title}\nWrite <fixture> & 'notes'`]);
  expect(xml("files, fixture")).toHaveLength(0);
  expect(
    xml("actions action")
      .map((_index, node) => ({
        label: xml(node).attr("content"),
        arguments: xml(node).attr("arguments"),
        activationType: xml(node).attr("activationType"),
      }))
      .get(),
  ).toEqual([
    {
      label: "Allow once",
      arguments: `type=action&action=0&tag=${options.id}`,
      activationType: "foreground",
    },
    {
      label: "Deny",
      arguments: `type=action&action=1&tag=${options.id}`,
      activationType: "foreground",
    },
  ]);

  controller.handleEvent(request("two"));
  const replacement = native.items[1].options;
  expect(replacement.id).not.toBe(options.id);
  const next = load(replacement.toastXml!, { xmlMode: true }, false);
  expect(next("toast").attr("launch")).toBe(`type=click&tag=${replacement.id}`);
  expect(next("actions action")).toHaveLength(1);
  expect(next("actions action").attr("content")).toBe("Review request");
  expect(next("actions action").attr("arguments")).toBe(
    `type=action&action=0&tag=${replacement.id}`,
  );
});

it.each(["darwin", "linux"] as const)(
  "leaves native toast construction unchanged on %s",
  (platform) => {
    emulatePlatform(platform);
    const { controller, view } = fixture("en");
    view.visible = null;
    controller.handleEvent(request("one"));
    const [{ options }] = native.items;
    expect(options.toastXml).toBeUndefined();
    expect(options).toMatchObject({
      title: "Waiting for approval",
      body: "Working chat\nWrite file",
      actions: [
        { type: "button", text: "Allow once" },
        { type: "button", text: "Deny" },
      ],
    });
  },
);

it.each([
  { ...request("danger"), danger: true },
  { ...request("batch"), position: { index: 1, total: 2 } },
  { ...request("multiline"), command: "printf one\nprintf two" },
  { ...request("long"), command: "printf " + "a".repeat(500) },
  {
    type: "project_trust_request",
    run,
    requestId: "trust",
    trust: "untrusted",
    directory: "/project",
    files: [".pilot/config.json"],
    mcpServers: [],
    toolRules: [],
    verification: {},
    issues: [],
  },
] satisfies UiAgentEvent[])(
  "keeps $requestId in the app when the notice can't show a complete single approval",
  (event) => {
    const { controller, view, openSession, respondPermission } = fixture("en");
    view.visible = null;
    controller.handleEvent(event);
    const notice = native.items[0];
    expect(notice.options.actions).toEqual([{ type: "button", text: "Review request" }]);
    notice.emit("action", { actionIndex: 1 });
    expect(openSession).not.toHaveBeenCalled();
    notice.emit("action", { actionIndex: 0 });
    expect(openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId);
    notice.emit("click");
    expect(respondPermission).not.toHaveBeenCalled();
    expect(openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId);
  },
);

it("replaces quick actions with review only when a second approval arrives", () => {
  const { controller, view, openSession, respondPermission } = fixture();
  view.visible = null;
  controller.handleEvent(request("one"));
  const original = native.items[0];
  expect(original.options.actions).toHaveLength(2);
  controller.handleEvent(request("two"));
  expect(original.close).toHaveBeenCalledOnce();
  const replacement = native.items[1];
  expect(replacement.options.actions).toHaveLength(1);
  original.emit("action", { actionIndex: 0 });
  replacement.emit("action", { actionIndex: 0 });
  expect(respondPermission).not.toHaveBeenCalled();
  replacement.emit("click");
  expect(openSession).toHaveBeenCalledExactlyOnceWith(run.sessionId);
});

it("ignores a desktop action after the matching permission has resolved", () => {
  const { controller, view, respondPermission } = fixture();
  view.visible = null;
  controller.handleEvent(request("one"));
  const original = native.items[0];
  controller.handleEvent(respond("one"));
  controller.handleEvent(request("two"));
  original.emit("action", { actionIndex: 0 });
  expect(respondPermission).not.toHaveBeenCalled();
  native.items[1].emit("action", { actionIndex: 1 });
  expect(respondPermission).toHaveBeenCalledExactlyOnceWith(run, "two", "deny");
});

it("announces pending plans and dismisses their notice after the plan is discarded", () => {
  const { controller, view, session, window } = fixture("en");
  view.visible = "other-chat";
  session.planMode = {
    executionMode: "standard",
    proposal: { id: run.runId, workingDirectory: null, markdown: "Inspect the project." },
  };
  controller.handleEvent(idle("success"));
  expect(native.items[0].options).toMatchObject({
    title: "Plan awaiting confirmation",
    body: session.title,
  });
  session.planMode = undefined;
  controller.handleEvent({ type: "sessions", sessions: [session], recentProjects: [] });
  expect(native.items[0].close).toHaveBeenCalledOnce();
  expect(window.flashFrame.mock.calls).toEqual(isWindows ? [[true], [false]] : []);
});

it("keeps unread state active with desktop notifications disabled", () => {
  const { controller, view, setUnread, window } = fixture();
  view.visible = null;
  controller.handleEvent(request("one"));
  controller.setEnabled(false);
  expect(native.items[0].close).toHaveBeenCalledOnce();
  expect(window.flashFrame.mock.calls).toEqual(isWindows ? [[true], [false]] : []);
  const previousFlashes = window.flashFrame.mock.calls.length;
  controller.handleEvent(idle("success"));
  expect(native.items).toHaveLength(1);
  expect(window.flashFrame).toHaveBeenCalledTimes(previousFlashes);
  expect(setUnread).toHaveBeenCalledExactlyOnceWith("a", true);
});

it("still asks the Windows taskbar for attention when native notifications are unavailable", () => {
  const { controller, view, window } = fixture();
  native.supported = false;
  view.visible = null;
  controller.handleEvent(request("one"));
  controller.handleEvent(respond("one"));
  expect(native.items).toHaveLength(0);
  expect(window.flashFrame.mock.calls).toEqual(isWindows ? [[true], [false]] : []);
});
