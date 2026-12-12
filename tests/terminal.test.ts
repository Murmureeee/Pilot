// @env node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, realpathSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { TerminalManager } from "../src/main/terminal";
import {
  TERMINAL_BACKLOG_LIMIT,
  TERMINAL_FLUSH_MS,
  TERMINAL_JOB_READ_LIMIT,
} from "../src/main/terminal/constants";
import { BackgroundCommandHistory } from "../src/main/terminal/history";
import { launchBackgroundCommand, launchInteractiveShell } from "../src/main/terminal/process";
import type { TerminalExit, TerminalProcess } from "../src/main/terminal/types";
import type { RunRef, TerminalEvent } from "../src/shared/contract";
import type { BackgroundCommandResult } from "../src/shared/task-notifications";

vi.mock("electron", () => ({ safeStorage: {} }));

vi.mock("../src/main/terminal/process", () => ({
  launchInteractiveShell: vi.fn<typeof launchInteractiveShell>(),
  launchBackgroundCommand: vi.fn<typeof launchBackgroundCommand>(),
}));

const run = { runId: "run", sessionId: "chat" };
const directory = "E:/project";
const size = { columns: 80, rows: 24 };

function createProcess() {
  const exit = Promise.withResolvers<TerminalExit>();
  const process = {
    done: exit.promise,
    stop: vi.fn<() => void>(() => exit.resolve({ exitCode: 1 })),
    write: vi.fn<TerminalProcess["write"] & ((input: string) => void)>(),
    resize: vi.fn<TerminalProcess["resize"] & ((value: typeof size) => void)>(),
  };
  return { exit, process };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

it("retains a bounded output snapshot with non-overlapping stream offsets", async () => {
  vi.useFakeTimers();
  const events: TerminalEvent[] = [];
  const activity = vi.fn<() => void>();
  const manager = new TerminalManager((event) => events.push(event), activity);
  const { process, exit } = createProcess();
  let append: ((data: string) => void) | undefined;
  vi.mocked(launchInteractiveShell).mockImplementation((_shell, _cwd, _size, output) => {
    append = output;
    return process;
  });
  const record = manager.open(run.sessionId, directory, "bash", size);
  expect(manager.open(run.sessionId, directory, "bash", size)).toBe(record);
  expect(manager.hasActiveProcesses()).toBe(true);
  manager.write(run.sessionId, record.id, "\x03");
  manager.resize(run.sessionId, record.id, { columns: 130, rows: 32 });
  expect(process.write).toHaveBeenCalledWith("\x03");
  expect(process.resize).toHaveBeenCalledWith({ columns: 130, rows: 32 });

  append?.("first");
  expect(manager.output(run.sessionId, record.id)).toEqual({ offset: 0, data: "first" });
  await vi.advanceTimersByTimeAsync(TERMINAL_FLUSH_MS);
  expect(events.at(-1)).toEqual({
    type: "output",
    composerId: run.sessionId,
    id: record.id,
    output: { offset: 0, data: "first" },
  });

  const tail = "x".repeat(TERMINAL_BACKLOG_LIMIT);
  append?.("skipped" + tail);
  exit.resolve({ exitCode: 0 });
  await exit.promise;
  expect(events.at(-2)).toMatchObject({ output: { offset: 12, data: tail } });
  expect(manager.output(run.sessionId, record.id)).toEqual({ offset: 12, data: tail });
  expect(manager.list(run.sessionId)[0].status).toBe("success");
  expect(manager.hasActiveProcesses()).toBe(false);
  expect(activity).toHaveBeenCalledTimes(2);
});

it("limits background reads and stops to the owning run and preserves interactive shells at settlement", async () => {
  const settled = vi.fn<(run: RunRef, command: BackgroundCommandResult) => void>();
  const manager = new TerminalManager(
    () => {},
    () => {},
    settled,
  );
  const shell = createProcess().process;
  const command = createProcess().process;
  vi.mocked(launchInteractiveShell).mockReturnValue(shell);
  vi.mocked(launchBackgroundCommand).mockImplementation((_shell, _cwd, _command, append) => {
    queueMicrotask(() => append("\x1b[32mready\x1b[0m"));
    return command;
  });
  const interactive = manager.open(run.sessionId, directory, "powershell", size);
  const job = await manager.startBackground(run, directory, "powershell", "job");
  const otherRun = { ...run, runId: "other-run" };
  expect(manager.readBackground(run, job.id).output).toBe("ready");
  expect(() => manager.readBackground(otherRun, job.id)).toThrow(/different task/);
  expect(() => manager.stopBackground(otherRun, job.id)).toThrow(/different task/);
  expect(() => manager.readBackground(run, interactive.id)).toThrow(/different task/);
  expect(() => manager.output("other-chat", job.id)).toThrow("该终端已不可用");
  expect(() => manager.write(run.sessionId, job.id, "stdin")).toThrow("后台命令没有交互输入");

  await manager.stopRun(run);
  expect(command.stop).toHaveBeenCalledOnce();
  expect(manager.readBackground(run, job.id)).toMatchObject({
    output: "ready",
    record: { status: "stopped" },
  });
  expect(shell.stop).not.toHaveBeenCalled();
  await manager.removeComposer(run.sessionId);
  expect(shell.stop).toHaveBeenCalledOnce();
  expect(settled).not.toHaveBeenCalled();
  expect(manager.hasActiveProcesses()).toBe(false);
  expect(manager.list(run.sessionId)).toEqual([]);
});

it.each([
  [0, "success"],
  [7, "failed"],
] as const)(
  "reports a background command exit of %s to its original run after flushing output",
  async (exitCode, result) => {
    const events: TerminalEvent[] = [];
    const settled = vi.fn<(run: RunRef, command: BackgroundCommandResult) => void>();
    const manager = new TerminalManager(
      (event) => events.push(event),
      () => {},
      settled,
    );
    const { process, exit } = createProcess();
    vi.mocked(launchBackgroundCommand).mockImplementation((_shell, _cwd, _command, append) => {
      queueMicrotask(() => append("command output"));
      return process;
    });
    const { id } = await manager.startBackground(run, directory, "powershell", "command");
    exit.resolve({ exitCode });
    await exit.promise;

    expect(events.at(-2)).toMatchObject({ type: "output", id, output: { data: "command output" } });
    expect(events.at(-1)).toMatchObject({
      type: "updated",
      record: { id, status: result, exitCode },
    });
    expect(settled).toHaveBeenCalledExactlyOnceWith(run, {
      terminalId: id,
      workingDirectory: directory,
      result,
      exitCode,
    });
    expect(manager.output(run.sessionId, id).data).toBe("command output");
  },
);

it("retains a process after a failed stop so the user can retry", async () => {
  const manager = new TerminalManager(
    () => {},
    () => {},
  );
  const { process } = createProcess();
  process.stop.mockImplementationOnce(() => {
    throw new Error("stop failed");
  });
  vi.mocked(launchInteractiveShell).mockReturnValue(process);
  const record = manager.open(run.sessionId, directory, "bash", size);

  await expect(manager.stop(run.sessionId, record.id)).rejects.toThrow("stop failed");
  expect(manager.list(run.sessionId)[0]).toMatchObject({
    status: "running",
    error: expect.any(String),
  });
  await manager.stop(run.sessionId, record.id);
  expect(manager.list(run.sessionId)[0]).toMatchObject({ status: "stopped", error: undefined });
});

it("restores bounded command output only for its original session and directory", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-background-command-"));
  const sessionId = "c32c4911-d150-4bc1-89b0-169eafb90c89";
  const runId = randomUUID();
  const otherSession = "b492b4aa-76e1-4ef3-90cd-22a31954229e";
  const reportError = vi.fn<() => void>();
  const history = () =>
    new BackgroundCommandHistory(join(temp.path, "background-commands"), reportError);
  const notified = vi.fn<(ref: RunRef, command: BackgroundCommandResult) => void>();
  const first = new TerminalManager(
    () => {},
    () => {},
    notified,
    history(),
  );
  const { exit, process } = createProcess();
  const ending = "last line\n";
  const tail = "x".repeat(TERMINAL_JOB_READ_LIMIT - ending.length) + ending;
  vi.mocked(launchBackgroundCommand).mockImplementation((_shell, _cwd, _command, append) => {
    queueMicrotask(() => append("discard first line\n\x1b[32m" + tail + "\x1b[0m"));
    return process;
  });
  const { id } = await first.startBackground({ runId, sessionId }, directory, "powershell", "job");
  exit.resolve({ exitCode: 7 });
  await exit.promise;
  const command = notified.mock.calls[0][1];
  const reopened = new TerminalManager(
    () => {},
    () => {},
    undefined,
    history(),
  );

  expect(reopened.list(sessionId)).toMatchObject([{ id, runId, command: "job", saved: true }]);
  expect(reopened.list(otherSession)).toEqual([]);
  expect(reopened.savedBackground(sessionId, id)).toMatchObject({
    data: tail,
    record: { runId, id },
  });
  expect(() => reopened.savedBackground(otherSession, id)).toThrow("找不到可用于继续");
  expect(reopened.revealBackground(otherSession, command)).toBe(false);
  expect(reopened.revealBackground(sessionId, { ...command, workingDirectory: "E:/other" })).toBe(
    false,
  );
  expect(reopened.revealBackground(sessionId, command)).toBe(true);
  expect(reopened.list(sessionId)).toHaveLength(1);
  expect(reopened.list(sessionId)).toMatchObject([
    { id, workingDirectory: directory, status: "failed", exitCode: 7 },
  ]);
  expect(reopened.output(sessionId, id)).toEqual({ offset: 0, data: tail });
  expect(reopened.revealBackground(sessionId, command)).toBe(true);
  expect(reopened.hasActiveProcesses()).toBe(false);
  await reopened.removeComposer(sessionId);
  expect(reopened.revealBackground(sessionId, command)).toBe(true);
  await reopened.removeComposer(sessionId, true);
  expect(reopened.revealBackground(sessionId, command)).toBe(false);
  expect(() => reopened.savedBackground(sessionId, id)).toThrow("找不到可用于继续");
  expect(reportError).not.toHaveBeenCalled();
});

it("shows a legacy background result without assigning a run that was never recorded", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-legacy-background-"));
  const composerId = randomUUID();
  const id = randomUUID();
  const owner = join(temp.path, composerId);
  mkdirSync(owner);
  writeFileSync(
    join(owner, id + ".json"),
    JSON.stringify({
      formatVersion: 1,
      composerId,
      id,
      workingDirectory: directory,
      shell: "bash",
      status: "success",
      exitCode: 0,
      output: "legacy stdout",
    }),
  );
  const manager = new TerminalManager(
    () => {},
    () => {},
    undefined,
    new BackgroundCommandHistory(temp.path, () => {}),
  );
  expect(manager.list(composerId)).toMatchObject([{ id, saved: true, exitCode: 0 }]);
  expect(manager.output(composerId, id).data).toBe("legacy stdout");
  expect(() => manager.savedBackground(composerId, id)).toThrow("找不到可用于继续");
});

it("continues a saved result only from the original available worktree and keeps the draft", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-background-continuation-"));
  const root = realpathSync.native(temp.path);
  const project = join(root, "project");
  mkdirSync(project);
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: project, stdio: "pipe", windowsHide: true });
  };
  git("init", "-q", "--template=", "--initial-branch=main");
  git(
    "-c",
    "user.name=Pilot Test",
    "-c",
    "user.email=pilot@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--allow-empty",
    "-qm",
    "Root",
  );
  const firstTree = join(root, "first worktree");
  const secondTree = join(root, "second worktree");
  git("worktree", "add", "-q", "-b", "first", firstTree);
  git("worktree", "add", "-q", "-b", "second", secondTree);
  const firstDirectory = realpathSync.native(firstTree);
  const secondDirectory = realpathSync.native(secondTree);
  const sessions = join(root, "sessions");
  const history = new BackgroundCommandHistory(join(sessions, "background-commands"), () => {});
  const store = new SessionStore(sessions, (id) => history.remove(id));
  const first = store.create(firstDirectory);
  const second = store.create(secondDirectory);
  const createResult = (composerId: string, workingDirectory: string, marker: string): string => {
    const id = randomUUID();
    history.save(
      {
        id,
        composerId,
        workingDirectory,
        shell: "bash",
        command: "fixture command " + marker,
        status: "failed",
        exitCode: 7,
        source: "agent",
      },
      "saved output " + marker,
      randomUUID(),
    );
    return id;
  };
  const firstId = createResult(first.id, firstDirectory, "first");
  const secondId = createResult(second.id, secondDirectory, "second");
  const terminal = new TerminalManager(
    () => {},
    () => {},
    undefined,
    history,
  );
  const settings: Settings = {
    providers: [{ id: "demo", kind: "faux", name: "Demo", modelId: "faux-default" }],
    activeProviderId: "demo",
  };
  const host = new AgentHost({
    store,
    getSettings: () => settings,
    saveSettings: () => {},
    broadcast: () => {},
    skillsDir: join(root, "skills"),
    terminal,
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  host.loadSession(first.id);
  expect(() => host.continueBackgroundCommand(first.id, secondId, "en")).toThrow(
    "找不到可用于继续",
  );
  host.saveSessionDraft(first.id, ["Keep this draft"]);
  host.continueBackgroundCommand(first.id, firstId, "en");
  expect(() => host.continueBackgroundCommand(first.id, firstId, "en")).toThrow("等待当前工作区");
  await vi.waitFor(() => expect(host.hasActiveRun()).toBe(false), { timeout: 8000 });
  const resumed = host.getSnapshot();
  expect(resumed.composerDraft).toEqual(["Keep this draft"]);
  const text = store.read(first.id).messages.find(({ role }) => role === "user")?.content;
  expect(text).toContain(JSON.stringify(firstDirectory));
  expect(text).toContain('"exitCode": 7');
  expect(text).toContain("saved output first");
  expect(text).not.toContain("saved output second");

  await host.archiveSession(first.id, true);
  host.revealSession(first.id);
  expect(terminal.output(first.id, firstId).data).toBe("saved output first");
  expect(() => host.continueBackgroundCommand(first.id, firstId, "en")).toThrow("未归档的会话");
  const blocked = join(sessions, "index.json.tmp");
  mkdirSync(blocked);
  await expect(host.deleteSession(first.id)).rejects.toThrow(/index\.json\.tmp/);
  expect(terminal.output(first.id, firstId).data).toBe("saved output first");
  expect(new SessionStore(sessions).getMeta(first.id)).toBeTruthy();
  rmdirSync(blocked);
  await host.deleteSession(first.id);
  expect(terminal.list(first.id)).toEqual([]);
  expect(() => terminal.output(first.id, firstId)).toThrow("终端已不可用");
  host.loadSession(second.id);
  git("worktree", "remove", secondTree);
  expect(terminal.output(second.id, secondId).data).toBe("saved output second");
  expect(() => host.continueBackgroundCommand(second.id, secondId, "en")).toThrow(
    "无法使用该工作目录",
  );
}, 15000);
