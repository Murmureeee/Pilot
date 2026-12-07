// @env node
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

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
  const { id } = await first.startBackground({ ...run, sessionId }, directory, "powershell", "job");
  exit.resolve({ exitCode: 7 });
  await exit.promise;
  const command = notified.mock.calls[0][1];
  const reopened = new TerminalManager(
    () => {},
    () => {},
    undefined,
    history(),
  );

  expect(reopened.list(sessionId)).toEqual([]);
  expect(reopened.revealBackground(otherSession, command)).toBe(false);
  expect(reopened.revealBackground(sessionId, { ...command, workingDirectory: "E:/other" })).toBe(
    false,
  );
  expect(reopened.revealBackground(sessionId, command)).toBe(true);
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
  expect(reportError).not.toHaveBeenCalled();
});
