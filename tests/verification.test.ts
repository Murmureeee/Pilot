// @env node
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  realpathSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { VerificationManager } from "../src/main/verification";
import { verificationRepairPrompt } from "../src/main/verification/commands";
import { VerificationHistory } from "../src/main/verification/history";
import { getCommandShell } from "../src/main/workspace/shell";
import type { RunRef, UiAgentEvent, VerificationResult } from "../src/shared/contract";

vi.mock("electron", () => ({ safeStorage: {} }));

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw cause;
  }
}

it("queues a completed turn's verification in its original chat and checks the saved command again", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-after-turn-"));
  const root = realpathSync(fixture.path);
  const a = join(root, "Project A");
  const b = join(root, "Project B");
  mkdirSync(a);
  mkdirSync(b);
  writeFileSync(join(a, "check.cjs"), "console.error('fixture problem'); process.exitCode = 7;");
  const directory = join(root, "sessions");
  const manager = new VerificationManager(join(directory, "verification"), () => {});
  const shell = getCommandShell();
  const settings: Settings = {
    providers: [{ id: "demo", kind: "faux", name: "Demo", modelId: "faux-default" }],
    activeProviderId: "demo",
  };
  const createHost = (): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: () => {},
      store: new SessionStore(directory),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
      onTurnCompleted: (sessionId, workingDirectory, task) => {
        manager.afterTurn(
          { sessionId, workingDirectory, task, kind: "test", shell, command: "node check.cjs" },
          () => true,
        );
      },
    });
  const host = createHost();
  const { composerId } = host.openProject(a);
  const request = {
    sessionId: composerId,
    workingDirectory: a,
    kind: "test",
    shell,
    command: 'node -e "setInterval(() => {}, 1000)"',
  } as const;
  try {
    const manual = manager.start(request);
    let enabled = true;
    manager.afterTurn({ ...request, command: "node check.cjs" }, () => enabled);
    const task = host.prompt("Complete the task in Project A", composerId);
    const owner = host.verificationScope(composerId).task;
    const other = host.openProject(b);
    await task;
    enabled = false;
    expect((await manager.state(composerId, a)).runs).toHaveLength(1);
    await manager.stop(manual);
    await vi.waitFor(
      async () => {
        const { runs } = await manager.state(composerId, a);
        expect(runs).toHaveLength(2);
        expect(runs[0]).toMatchObject({
          task: owner,
          trigger: "after-turn",
          workingDirectory: a,
          status: "failed",
        });
      },
      { timeout: 10_000 },
    );
    expect((await manager.state(other.composerId, b)).runs).toEqual([]);
    const failed = await manager.result((await manager.state(composerId, a)).runs[0]);
    expect(verificationRepairPrompt(failed, "en")).toContain(
      "Exit code 7\n\nOutput\nfixture problem",
    );
    const long = { ...failed, output: "discard-before-tail" + "x".repeat(12_000) + "problem" };
    expect(verificationRepairPrompt(long, "en")).toMatch(/Output tail\n[^\n]*problem$/);
    expect(verificationRepairPrompt(long, "en")).not.toContain("discard-before-tail");
    const firstMessages = host.loadSession(composerId).messages;
    expect(firstMessages.at(-1)).toMatchObject({ role: "assistant", taskId: failed.task.taskId });

    writeFileSync(join(a, "check.cjs"), "console.log('fixture fixed');");
    await host.prompt("Check the fixed fixture in Project A", composerId);
    await vi.waitFor(
      async () => {
        const [latest] = (await manager.state(composerId, a)).runs;
        expect(latest).toMatchObject({ trigger: "after-turn", status: "success" });
      },
      { timeout: 10_000 },
    );

    const restored = createHost().loadSession(composerId).messages;
    const restarted = new VerificationManager(join(directory, "verification"), () => {});
    const [passed, original, unrelated] = (await restarted.state(composerId, a)).runs;
    expect(
      restored.filter(({ taskId }) => taskId).map(({ role, taskId }) => [role, taskId]),
    ).toEqual([
      ["assistant", original.task.taskId],
      ["assistant", passed.task.taskId],
    ]);
    expect(original).toMatchObject({
      runId: failed.runId,
      task: failed.task,
      status: "failed",
      exitCode: 7,
    });
    expect(restored.some(({ taskId }) => taskId === unrelated.task.taskId)).toBe(false);
  } finally {
    await manager.stopAll();
  }
}, 20_000);

it("streams and saves successful, failed and stopped runs under the original chat and task", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-verification-"));
  const root = realpathSync(fixture.path);
  const a = join(root, "Project A");
  const b = join(root, "Project B");
  mkdirSync(a);
  mkdirSync(b);
  writeFileSync(
    join(a, "package.json"),
    JSON.stringify({
      private: true,
      scripts: {
        test: "node check.cjs test",
        "check:types": "node check.cjs types",
        build: "node check.cjs build",
      },
    }),
  );
  writeFileSync(join(a, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  writeFileSync(
    join(a, "check.cjs"),
    [
      "console.log('CWD=' + process.cwd());",
      "const mode = process.argv[2];",
      "console.log(mode + '-started');",
      "if (mode === 'test') setTimeout(() => console.log('test-passed'), 450);",
      "if (mode === 'types') { console.error('type-error'); process.exitCode = 7; }",
      "if (mode === 'build') {",
      "  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });",
      "  console.log('CHILD=' + child.pid);",
      "  setInterval(() => {}, 1000);",
      "}",
    ].join("\n"),
  );
  const directory = join(root, "sessions");
  const history = join(directory, "verification");
  const settings: Settings = {
    providers: [{ id: "demo", kind: "faux", name: "Demo", modelId: "faux-default" }],
    activeProviderId: "demo",
  };
  const events: UiAgentEvent[] = [];
  const createHost = (): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: vi.fn<(settings: Settings) => void>(),
      broadcast: (event) => events.push(event),
      store: new SessionStore(directory),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  const host = createHost();
  const checks: VerificationResult[] = [];
  const manager = new VerificationManager(history, (run) => checks.push(run));
  const shell = getCommandShell();
  const first = host.openProject(a);
  const { composerId } = first;
  const terminal = async (
    ref: RunRef,
    status: VerificationResult["status"],
  ): Promise<VerificationResult> => {
    await vi.waitFor(async () => expect((await manager.result(ref)).status).toBe(status), {
      timeout: 10_000,
    });
    return manager.result(ref);
  };

  try {
    const agent = host.prompt("Review the project first", composerId);
    const owner = host.verificationScope(composerId, a);
    const taskRun = events.find((event) => event.type === "run_started")?.run;
    expect(owner).toMatchObject({
      sessionId: composerId,
      workingDirectory: a,
      task: {
        taskId: taskRun?.runId,
        agentRunId: taskRun?.runId,
        title: "Review the project first",
      },
    });
    expect((await manager.state(owner.sessionId, a)).commands).toEqual({
      test: "pnpm run test",
      typecheck: "pnpm run check:types",
      build: "pnpm run build",
    });
    const start = (kind: VerificationResult["kind"], command: string): VerificationResult =>
      manager.start({
        sessionId: composerId,
        workingDirectory: a,
        shell,
        kind,
        command,
        task: owner.task,
      });
    const success = start("test", "node check.cjs test");
    await vi.waitFor(
      () => {
        expect(
          checks.some(
            (item) =>
              item.runId === success.runId &&
              item.status === "running" &&
              item.output.includes("test-started"),
          ),
        ).toBe(true);
      },
      { timeout: 10_000 },
    );
    await agent;
    const passed = await terminal(success, "success");
    expect(passed).toMatchObject({ exitCode: 0, task: owner.task, workingDirectory: a });
    expect(passed.output).toContain("test-passed");
    expect(passed.durationMs).toBeGreaterThan(0);
    expect(host.verificationScope(composerId).task).toEqual(owner.task);

    const failure = start("typecheck", "node check.cjs types");
    const failed = await terminal(failure, "failed");
    expect(failed).toMatchObject({ exitCode: 7, task: owner.task });
    expect(failed.output).toContain("type-error");

    const build = start("build", "node check.cjs build");
    await vi.waitFor(
      async () => expect((await manager.result(build)).output).toMatch(/CHILD=\d+/),
      {
        timeout: 10_000,
      },
    );
    const pid = Number(/CHILD=(\d+)/.exec((await manager.result(build)).output)?.[1]);
    expect(pid).toBeGreaterThan(0);
    const another = host.openProject(b);
    const other = host.verificationScope(another.composerId, b);
    expect((await manager.state(other.sessionId, b)).runs).toEqual([]);
    expect(() => host.verificationScope(composerId)).toThrow("会话已切换");
    expect(() => host.verificationScope(another.composerId, a)).toThrow("工作目录已变更");
    host.loadSession(composerId);
    const stopped = await manager.stop(build);
    expect(stopped).toMatchObject({ status: "stopped", task: owner.task });
    expect(stopped.output).toContain("build-started");
    await vi.waitFor(() => expect(process.platform === "win32" && processExists(pid)).toBe(false), {
      timeout: 5000,
    });

    const exiting = start("build", "node check.cjs build");
    await vi.waitFor(
      async () => expect((await manager.result(exiting)).output).toMatch(/CHILD=\d+/),
      {
        timeout: 10_000,
      },
    );
    const exitChild = Number(/CHILD=(\d+)/.exec((await manager.result(exiting)).output)?.[1]);
    expect(manager.hasActiveRuns()).toBe(true);
    await manager.stopAll();
    expect(manager.hasActiveRuns()).toBe(false);
    expect(await manager.result(exiting)).toMatchObject({
      status: "interrupted",
      task: owner.task,
    });
    await vi.waitFor(
      () => expect(process.platform === "win32" && processExists(exitChild)).toBe(false),
      {
        timeout: 5000,
      },
    );

    const restartedHost = createHost();
    const restartedManager = new VerificationManager(
      history,
      vi.fn<(run: VerificationResult) => void>(),
    );
    try {
      restartedHost.loadSession(composerId);
      expect(restartedHost.verificationScope(composerId).task).toEqual(owner.task);
      const { runs } = await restartedManager.state(composerId, a);
      expect(runs.map(({ status }) => status)).toEqual([
        "interrupted",
        "stopped",
        "failed",
        "success",
      ]);
      expect(await restartedManager.result(build)).toEqual(stopped);
      const retry = restartedManager.rerun(runs[3]);
      expect(retry).toMatchObject({
        rerunOf: success.runId,
        task: owner.task,
        workingDirectory: a,
        command: success.command,
        shell,
      });
      expect(retry.runId).not.toBe(success.runId);
      await vi.waitFor(
        async () => expect((await restartedManager.result(retry)).status).toBe("success"),
        { timeout: 10_000 },
      );
      expect((await restartedManager.result(retry)).output).toContain(
        "CWD=" + realpathSync.native(a),
      );
    } finally {
      await restartedManager.stopAll();
    }
  } finally {
    await manager.stopAll();
  }
}, 30_000);

it("keeps verification summaries separate from saved logs across a restart", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-verification-history-"));
  const history = new VerificationHistory(fixture.path);
  const sessionId = randomUUID();
  const older: VerificationResult = {
    sessionId,
    runId: randomUUID(),
    task: { taskId: randomUUID() },
    workingDirectory: fixture.path,
    kind: "test",
    shell: getCommandShell(),
    command: "node --version",
    status: "success",
    startedAt: 1,
    durationMs: 3,
    exitCode: 0,
    output: "hello".repeat(5_000),
    truncated: true,
    revision: 2,
  };
  const newer: VerificationResult = {
    ...older,
    runId: randomUUID(),
    status: "running",
    startedAt: 2,
    exitCode: null,
    output: "running log",
  };
  history.save(newer);
  history.save(older);

  const restarted = new VerificationHistory(fixture.path);
  expect(await restarted.get(newer)).toEqual({ ...newer, status: "interrupted", revision: 3 });
  const summaries = await restarted.list(sessionId);
  expect(summaries.map(({ runId, status }) => [runId, status])).toEqual([
    [newer.runId, "interrupted"],
    [older.runId, "success"],
  ]);
  for (const run of summaries) {
    expect(run).not.toHaveProperty("output");
    expect(run).not.toHaveProperty("truncated");
  }
  expect(await restarted.get(older)).toEqual(older);

  const unsaved: VerificationResult = {
    ...newer,
    status: "failed",
    output: "unsaved log",
    saveError: "Cannot save the verification result",
  };
  restarted.remember(unsaved);
  expect(await restarted.get(newer)).toEqual(unsaved);
  expect((await restarted.list(sessionId))[0]).not.toHaveProperty("output");
});

it.each(["rename", "write"] as const)(
  "recovers a finished run and output after a controlled %s failure",
  async (failure) => {
    using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-verification-save-"));
    const project = realpathSync(fixture.path);
    const directory = join(project, "verification");
    writeFileSync(
      join(project, "check.cjs"),
      [
        "const { existsSync } = require('node:fs');",
        "const timer = setInterval(() => {",
        "  if (!existsSync('continue')) return;",
        "  clearInterval(timer);",
        "  console.log('recoverable output');",
        "  process.exitCode = 7;",
        "}, 20);",
      ].join("\n"),
    );
    const manager = new VerificationManager(directory, () => {});
    const started = manager.start({
      sessionId: randomUUID(),
      shell: getCommandShell(),
      workingDirectory: project,
      command: "node check.cjs",
      kind: "test",
    });
    const record = join(directory, started.sessionId, started.runId + ".json");
    const obstruction = failure === "rename" ? record : record + ".tmp";
    if (failure === "rename") renameSync(record, record + ".initial");
    mkdirSync(obstruction);
    try {
      writeFileSync(join(project, "continue"), "");
      await vi.waitFor(async () => {
        expect(await manager.result(started)).toMatchObject({
          sessionId: started.sessionId,
          runId: started.runId,
          status: "failed",
          exitCode: 7,
          output: "recoverable output\n",
          saveError: "无法保存此验证结果。",
        });
      });
    } finally {
      rmdirSync(obstruction);
      if (failure === "rename") renameSync(record + ".initial", record);
      await manager.stopAll();
    }

    const reopened = new VerificationManager(directory, () => {});
    const summary = (await reopened.state(started.sessionId, project)).runs;
    expect(summary).toHaveLength(1);
    expect(summary[0]).toMatchObject({
      runId: started.runId,
      status: "failed",
      outputIssue: "save-failed",
    });
    expect(await reopened.result(started)).toMatchObject({
      sessionId: started.sessionId,
      runId: started.runId,
      workingDirectory: project,
      status: "failed",
      exitCode: 7,
      outputIssue: "save-failed",
      output: "recoverable output\n",
    });
  },
);

it("retries committed history cleanup after a restart and preserves unrelated files", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-delete-results-"));
  const directory = join(fixture.path, "verification");
  const history = new VerificationHistory(directory);
  const open = (): SessionStore => new SessionStore(fixture.path, (id) => history.remove(id));
  const store = open();
  const { id } = store.create();
  const path = join(directory, id);
  const locked = join(path, randomUUID() + ".json.tmp");
  const record = join(path, randomUUID() + ".json.recovery");
  mkdirSync(locked, { recursive: true });
  writeFileSync(join(path, "unknown"), "keep");
  writeFileSync(record, "stale");
  store.remove(id);
  expect(store.getMeta(id)).toBeNull();
  expect(store.pendingDelete(id)).toBe(true);
  rmdirSync(locked);
  const reopened = open();
  expect(reopened.pendingDelete(id)).toBe(false);
  expect(reopened.getMeta(id)).toBeNull();
  expect(existsSync(record)).toBe(false);
  expect(existsSync(join(path, "unknown"))).toBe(true);
  expect(await history.recent()).toEqual([]);
});

it("distinguishes a damaged primary record from a missing verification and keeps readable output", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-verification-read-"));
  const project = realpathSync(fixture.path);
  const history = new VerificationHistory(project);
  const sessionId = randomUUID();
  const run: VerificationResult = {
    sessionId,
    runId: randomUUID(),
    task: { taskId: randomUUID() },
    workingDirectory: project,
    kind: "test",
    shell: getCommandShell(),
    command: "node --version",
    status: "success",
    startedAt: 1,
    durationMs: 3,
    exitCode: 0,
    output: "readable output",
    revision: 2,
  };
  history.save(run);
  const primary = join(project, sessionId, run.runId + ".json");
  writeFileSync(primary + ".tmp", JSON.stringify(run));
  writeFileSync(primary, "{invalid JSON");
  const reopened = new VerificationManager(project, () => {});
  expect((await reopened.state(sessionId, project)).runs).toMatchObject([
    { runId: run.runId, status: "success", outputIssue: "read-failed" },
  ]);
  expect(await reopened.result(run)).toMatchObject({
    output: run.output,
    outputIssue: "read-failed",
  });
  writeFileSync(primary + ".tmp", JSON.stringify({ ...run, runId: randomUUID() }));
  await expect(new VerificationManager(project, () => {}).result(run)).rejects.toThrow(
    "无法读取此验证结果。",
  );
  await expect(reopened.result({ sessionId, runId: randomUUID() })).rejects.toThrow(
    "找不到这次验证。",
  );
});
