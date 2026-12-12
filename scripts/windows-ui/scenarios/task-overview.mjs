// @env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
  button,
  openTaskOverview,
  resize,
  send,
  sendTool,
  terminalOutput,
  terminalRecords,
  terminalStatus,
  waitForAcceptanceVerification,
  waitForTaskOverviewData,
  wide,
} from "./helpers.mjs";

const taskOverviewApprovalReply = "The task overview approval fixture finished.";
const taskOverviewCommandOutput = "pilot-task-overview-command-output";

async function chooseTaskOverviewFilter(page, overview, selector, name) {
  await overview.locator(selector).press("Enter");
  await page.getByRole("option", { name, exact: true }).click();
}

function taskOverviewRow(overview, sessionId, runId, state) {
  return overview.locator('[data-task-row][data-task-session="' + sessionId +
    '"][data-task-run="' + runId + '"][data-task-state="' + state + '"]');
}

export function seedVerificationRecovery(profile, project, worktreeDirectories) {
  const git = (...args) => execFileSync("git", args, {
    cwd: project, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const baseCommit = git("rev-parse", "HEAD");
  const sessionDirectory = join(profile, "sessions");
  const startedAt = Date.now() - 5_000;
  const worktrees = worktreeDirectories.map((directory, index) => {
    const branch = `codex/verification-recovery-${index}`;
    git("worktree", "add", "-qb", branch, directory, baseCommit);
    return { id: randomUUID(), directory, branch, projectDirectory: project, baseBranch: "main", baseCommit };
  });
  const sessions = worktrees.map(({ directory }, index) => ({
    id: randomUUID(),
    title: `Review verification in worktree ${index + 1}`,
    titleCustom: true,
    workingDirectory: directory,
    createdAt: startedAt,
    updatedAt: startedAt,
  }));
  mkdirSync(sessionDirectory, { recursive: true });
  writeFileSync(join(sessionDirectory, "index.json"), JSON.stringify({
    formatVersion: 1, sessions, recentProjects: [project], worktrees,
  }));
  return sessions.map((session, index) => {
    const { id: sessionId, workingDirectory, title } = session;
    const directory = join(sessionDirectory, "verification", sessionId);
    mkdirSync(directory, { recursive: true });
    const transcript = [
      { type: "pilot_transcript", formatVersion: 1 },
      { role: "user", content: title, timestamp: startedAt },
    ];
    writeFileSync(join(sessionDirectory, sessionId + ".jsonl"),
      transcript.map((row) => JSON.stringify(row)).join("\n") + "\n");
    const runId = randomUUID();
    const primary = join(directory, runId + ".json");
    const marker = `Saved output from worktree ${index + 1}`;
    const initial = {
      sessionId, runId, kind: "test", workingDirectory, command: "node --version",
      shell: process.platform === "win32" ? "powershell" : "bash",
      task: { taskId: runId, title }, startedAt, status: "running", output: "",
      durationMs: 0, exitCode: null, revision: 0,
    };
    const saved = { ...initial, output: workingDirectory + "\n" + marker + "\n", durationMs: 115, revision: 1 };
    if (index === 1) {
      writeFileSync(primary, JSON.stringify(saved));
      return { primary, saved, marker };
    }
    // An atomic replacement failure leaves the initial primary and the completed temporary record.
    const completed = { ...saved, status: "success", exitCode: 0 };
    writeFileSync(primary, JSON.stringify(initial));
    writeFileSync(primary + ".tmp", JSON.stringify(completed));
    return { primary, saved: completed, marker };
  });
}

export async function verifyVerificationRecovery(page, window, [completed, interrupted]) {
  await page.evaluate(() => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
  });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const openVerification = async ({ saved, marker }, state) => {
    const overview = await openTaskOverview(page);
    const row = taskOverviewRow(overview, saved.sessionId, saved.runId, state);
    await row.waitFor();
    assert.equal(await row.count(), 1);
    await row.getByRole("button").press("Enter");
    await overview.waitFor({ state: "hidden" });
    const detail = page.locator(`[data-verification-detail="${saved.runId}"]`);
    await detail.locator(`[data-verification-status="${state}"]`).waitFor();
    assert.equal(await detail.locator("[data-verification-cwd]").innerText(), saved.workingDirectory);
    assert.equal(await detail.locator("[data-verification-exit-code]").innerText(), String(saved.exitCode ?? "—"));
    assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, saved.sessionId);
    const disclosure = button(detail, "Output");
    if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.press("Enter");
    const output = detail.locator("[data-verification-output]");
    await output.getByText(marker, { exact: false }).waitFor();
    return { detail, output, disclosure };
  };
  const recovered = await openVerification(completed, "success");
  await recovered.detail.locator('[data-verification-output-issue="save-failed"]').waitFor();
  assert.ok(!(await recovered.output.innerText()).includes(interrupted.marker));
  const partial = await openVerification(interrupted, "interrupted");
  await partial.detail.locator("[data-verification-interrupted]").waitFor();
  assert.ok(!(await partial.output.innerText()).includes(completed.marker));

  writeFileSync(completed.primary, "{\n");
  const unreadable = await openVerification(completed, "success");
  const readIssue = unreadable.detail.locator('[data-verification-output-issue="read-failed"]');
  await readIssue.filter({ hasText: "INVALID_RECORD" }).waitFor();
  writeFileSync(completed.primary, JSON.stringify(completed.saved));
  await button(unreadable.detail, "Retry reading verification output").press("Enter");
  await readIssue.waitFor({ state: "hidden" });
  await unreadable.disclosure.and(page.locator(":focus")).waitFor();
  if (await unreadable.disclosure.getAttribute("aria-expanded") === "false")
    await unreadable.disclosure.press("Enter");
  await unreadable.output.getByText(completed.marker, { exact: false }).waitFor();
}

export async function verifyTaskOverview(page, model, approvalProject, verificationProject) {
  const verificationCommand = "node task-overview-check.cjs";
  writeFileSync(join(verificationProject, "task-overview-check.cjs"),
    "console.log(process.cwd()); process.exitCode = 7;\n");
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "task-overview-fixture", kind: "openai-compatible", name: "Task overview fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "task-overview-fixture",
      approvalMode: "standard",
      commandShell: "powershell",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const newProjectChat = async (directory) => {
    await page.evaluate((folder) => window.pi.sessionOpenDroppedProject(folder), directory);
    await waitForTaskOverviewData(async () => {
      const current = await snapshot();
      return current.sessionId === null && current.draftWorkingDirectory === directory;
    }, "the project draft");
  };

  await newProjectChat(verificationProject);
  await send(page, "Prepare a session for the task overview verification.");
  const verificationReply = "The verification project is ready.";
  const ready = await model.nextCompletion();
  ready.write({ content: verificationReply });
  ready.finish();
  await page.getByText(verificationReply, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const verificationSession = (await snapshot()).sessionId;
  assert.ok(verificationSession);
  const verificationRun = await page.evaluate(({ id, directory, command }) =>
    window.pi.sessionStartVerification(id, { kind: "test", workingDirectory: directory, command }),
  { id: verificationSession, directory: verificationProject, command: verificationCommand });
  assert.equal(verificationRun.workingDirectory, verificationProject);
  await waitForAcceptanceVerification(page, verificationSession, verificationRun.runId, "failed");

  const command = "node task-overview-background.cjs; exit $LASTEXITCODE";
  writeFileSync(join(verificationProject, "task-overview-background.cjs"),
    `console.log(${JSON.stringify(taskOverviewCommandOutput)}); console.log(process.cwd()); process.exitCode = 7;\n`);
  await send(page, "Run the task overview background command fixture.");
  const commandCompletion = await model.nextCompletion();
  const commandRun = (await snapshot()).activeRuns.find(({ sessionId }) => sessionId === verificationSession);
  assert.ok(commandRun);
  sendTool(commandCompletion, "task-overview-background", "bash", { command, background: true });
  const card = page.locator("[data-permission-card]");
  await card.getByText(command, { exact: true }).waitFor();
  await button(card, "Allow once").press("Enter");
  const commandReply = await model.nextCompletion();
  const commandScope = { sessionId: verificationSession, runId: commandRun.runId };
  const commandNotices = await waitForTaskOverviewData(async () => {
    const matches = await page.evaluate(async ({ sessionId, runId }) =>
      (await window.pi.taskNotificationHistory()).filter(
        (entry) => entry.sessionId === sessionId && entry.runId === runId && entry.kind === "background-command",
      ), commandScope);
    return matches.length ? matches : undefined;
  }, "the background command notification");
  assert.equal(commandNotices.length, 1);
  const [commandNotice] = commandNotices;
  assert.ok(commandNotice.command?.terminalId);
  assert.equal(commandNotice.command.result, "failed");
  assert.equal(commandNotice.command.exitCode, 7);
  assert.equal(commandNotice.command.workingDirectory, verificationProject);
  const commandToolResult = commandReply.input.messages.at(-1);
  assert.equal(commandToolResult?.role, "tool");
  assert.match(commandToolResult.content, new RegExp(commandNotice.command.terminalId));
  const commandAgentReply = "The agent finished while preserving the background command result.";
  commandReply.write({ content: commandAgentReply });
  commandReply.finish();
  await page.getByText(commandAgentReply, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  await waitForTaskOverviewData(async () => {
    const current = await snapshot();
    const session = current.sessions.find(({ id }) => id === verificationSession);
    return session?.lastTask?.agentRunId === commandRun.runId && session.lastRunResult === "success";
  }, "the successful Agent run for the background command");

  await newProjectChat(approvalProject);
  await send(page, "Request a task overview approval in this project.");
  const approvalCompletion = await model.nextCompletion();
  const approvalSnapshot = await snapshot();
  const approvalSession = approvalSnapshot.sessionId;
  const live = approvalSnapshot.activeRuns.find(({ sessionId }) => sessionId === approvalSession);
  assert.ok(live);
  assert.equal(live.workingDirectory, approvalProject);
  const approvalRunId = live.runId;
  let overview = await openTaskOverview(page);
  const running = taskOverviewRow(overview, approvalSession, approvalRunId, "running");
  await running.waitFor();
  assert.equal(await running.getAttribute("data-task-directory"), approvalProject);
  await page.keyboard.press("Escape");
  await overview.waitFor({ state: "hidden" });

  const approvalFile = "task-overview-approval.txt";
  sendTool(approvalCompletion, "task-overview-write", "write_file", { path: approvalFile, content: "Approval fixture\n" });
  await card.getByText(join(approvalProject, approvalFile), { exact: true }).waitFor();
  await page.evaluate((id) => window.pi.sessionLoad(id), verificationSession);
  await card.waitFor({ state: "hidden" });
  await page.reload();
  await page.getByText(verificationReply, { exact: true }).waitFor();

  overview = await openTaskOverview(page);
  const pending = taskOverviewRow(overview, approvalSession, approvalRunId, "pending");
  const failed = taskOverviewRow(overview, verificationSession, verificationRun.runId, "failed");
  const commandFailed = taskOverviewRow(overview, verificationSession, commandRun.runId, "failed")
    .and(overview.locator('[data-task-source="notification"]'));
  await pending.waitFor();
  await failed.waitFor();
  await commandFailed.waitFor();
  assert.equal(await pending.count(), 1);
  assert.equal(await commandFailed.count(), 1);
  assert.equal(await pending.getAttribute("data-task-directory"), approvalProject);
  assert.equal(await failed.getAttribute("data-task-directory"), verificationProject);
  assert.equal(await failed.getAttribute("data-task-source"), "verification");
  assert.equal(await commandFailed.getAttribute("data-task-directory"), verificationProject);
  assert.equal(await commandFailed.getAttribute("data-task-exit-code"), "7");
  await chooseTaskOverviewFilter(page, overview, "[data-task-scope]", "Current project");
  await pending.waitFor({ state: "hidden" });
  await failed.waitFor();
  await commandFailed.waitFor();
  await chooseTaskOverviewFilter(page, overview, "[data-task-scope]", "All projects");
  await pending.waitFor();
  await chooseTaskOverviewFilter(page, overview, "[data-task-status-filter]", "Failed");
  await pending.waitFor({ state: "hidden" });
  await failed.waitFor();
  await chooseTaskOverviewFilter(page, overview, "[data-task-status-filter]", "All statuses");
  await pending.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await card.and(page.locator(":focus")).waitFor();
  assert.equal((await snapshot()).sessionId, approvalSession);
  assert.equal((await snapshot()).pendingPermissions[0]?.callId, "task-overview-write");
  await button(card, "Deny").press("Enter");
  const finished = await model.nextCompletion();
  finished.write({ content: taskOverviewApprovalReply });
  finished.finish();
  await page.getByText(taskOverviewApprovalReply, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  assert.equal(existsSync(join(approvalProject, approvalFile)), false);

  overview = await openTaskOverview(page);
  await failed.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  const detail = page.locator('[data-verification-detail="' + verificationRun.runId + '"]');
  await detail.locator('[data-verification-status="failed"]').waitFor();
  assert.equal(await detail.locator("[data-verification-exit-code]").innerText(), "7");
  assert.equal((await snapshot()).sessionId, verificationSession);
  const result = await page.evaluate(([id, runId]) => window.pi.sessionVerificationRun(id, runId),
    [verificationSession, verificationRun.runId]);
  assert.equal(result.workingDirectory, verificationProject);
  assert.ok(result.output.split(/\r?\n/).includes(verificationProject));
  return {
    approvalSession, approvalRunId, verificationSession, verificationRunId: verificationRun.runId, verificationProject,
    commandRunId: commandRun.runId, commandNotificationId: commandNotice.id, terminalId: commandNotice.command.terminalId,
  };
}

export async function verifyRestoredTaskOverview(page, fixture) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const overview = await openTaskOverview(page);
  const completed = taskOverviewRow(overview, fixture.approvalSession, fixture.approvalRunId, "success");
  const failed = taskOverviewRow(overview, fixture.verificationSession, fixture.verificationRunId, "failed");
  await completed.waitFor();
  await failed.waitFor();
  assert.equal(await completed.count(), 1);
  assert.equal(await failed.count(), 1);
  await failed.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  const detail = page.locator('[data-verification-detail="' + fixture.verificationRunId + '"]');
  await detail.locator('[data-verification-status="failed"]').waitFor();
  assert.equal(await detail.locator("[data-verification-exit-code]").innerText(), "7");
  const output = detail.locator("[data-verification-output]");
  await output.filter({ hasText: fixture.verificationProject }).waitFor();
  assert.ok((await output.innerText()).split(/\r?\n/).includes(fixture.verificationProject));
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, fixture.verificationSession);

  await openTaskOverview(page);
  const commandFailed = taskOverviewRow(overview, fixture.verificationSession, fixture.commandRunId, "failed")
    .and(overview.locator('[data-task-source="notification"]'));
  await commandFailed.waitFor();
  assert.equal(await commandFailed.count(), 1);
  assert.equal(await commandFailed.getAttribute("data-task-directory"), fixture.verificationProject);
  assert.equal(await commandFailed.getAttribute("data-task-exit-code"), "7");
  const restoredNotices = await page.evaluate(async (terminalId) =>
    (await window.pi.taskNotificationHistory()).filter((entry) => entry.command?.terminalId === terminalId),
  fixture.terminalId);
  assert.deepEqual(restoredNotices.map(({ id }) => id), [fixture.commandNotificationId]);
  await commandFailed.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await terminalStatus(page, "failed").waitFor();
  await page.locator("[data-terminal-screen]").getByRole("listitem")
    .filter({ hasText: new RegExp("^" + taskOverviewCommandOutput + "$") }).waitFor();
  const terminal = (await terminalRecords(page, fixture.verificationSession)).find(({ id }) => id === fixture.terminalId);
  assert.ok(terminal);
  assert.equal(terminal.workingDirectory, fixture.verificationProject);
  assert.equal(terminal.exitCode, 7);
  await waitForTaskOverviewData(async () => {
    const text = stripVTControlCharacters((await terminalOutput(page, terminal)).data);
    return text.split(/\r\n?|\n/).includes(fixture.verificationProject);
  }, "the restored terminal working directory in the command output");
  await page.evaluate((id) => window.pi.sessionArchive(id, true), fixture.approvalSession);
  await openTaskOverview(page);
  await completed.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await page.getByText(taskOverviewApprovalReply, { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, fixture.approvalSession);
  await page.evaluate((id) => window.pi.sessionDelete(id), fixture.approvalSession);
  await openTaskOverview(page);
  await failed.waitFor();
  await completed.getByRole("button", { disabled: true }).waitFor();
  await page.keyboard.press("Escape");
  await overview.waitFor({ state: "hidden" });
}
