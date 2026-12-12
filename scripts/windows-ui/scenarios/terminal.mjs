// @env node
import assert from "node:assert/strict";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import {
  assertFits,
  assertFloatingFeedback,
  button,
  choosePalette,
  editor,
  expectFeedback,
  locales,
  narrow,
  openSettings,
  resize,
  selectAppearance,
  send,
  sendTool,
  terminalOutput,
  terminalRecords,
  terminalStatus,
  waitForNextTurnIdle,
  waitForProjectDraft,
  waitForReviewTransition,
  waitForTaskOverviewData,
  wide,
} from "./helpers.mjs";

async function assertTerminalFits(page) {
  const screen = page.locator("[data-terminal-screen]");
  await screen.waitFor();
  await waitForReviewTransition(page.locator('[data-review-layout][data-open="true"]'));
  await page.waitForFunction(() => {
    const viewport = document.querySelector("[data-terminal-screen] .xterm-screen");
    const wrapper = viewport?.closest("[data-terminal-screen]");
    if (!viewport || !wrapper) return false;
    const bounds = viewport.getBoundingClientRect();
    const region = wrapper.getBoundingClientRect();
    return bounds.width > 0 && bounds.right <= region.right && bounds.bottom <= region.bottom;
  });
  await assertFits(screen);
}

async function waitForTerminalOutput(page, record, pattern) {
  const until = Date.now() + 12_000;
  let text;
  do {
    text = stripVTControlCharacters((await terminalOutput(page, record)).data);
    if (pattern.test(text)) return text;
    await delay(100);
  } while (Date.now() < until);
  assert.match(text, pattern);
}

async function typeTerminal(page, command) {
  const field = page.locator("[data-terminal-screen] .xterm-helper-textarea");
  await field.focus();
  await page.keyboard.type(command);
  await field.press("Enter");
}

async function chooseCommandShell(page, shell) {
  await openSettings(page, locales[1], "General");
  const environment = page.locator('[aria-labelledby="settings-workspace"]');
  const control = environment.locator("#command-shell");
  const selected = await control.innerText();
  if (selected !== shell) {
    await control.click();
    await page.getByRole("option", { name: shell, exact: true }).click();
    const save = button(environment, "Save");
    await save.click();
    await expectFeedback(page, "Saved");
  }
  await page.keyboard.press("Control+l");
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));
}

export async function verifyInteractiveTerminal(page, window, app, project) {
  await resize(page, window, wide);
  await chooseCommandShell(page, "PowerShell");
  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), project);
  await waitForProjectDraft(page, project);
  await button(page.getByRole("main"), basename(project)).waitFor();
  const initial = await page.evaluate(() => window.pi.getSnapshot());
  await page.locator("#review-trigger").press("Enter");
  await page.locator('[data-review-open="terminal"]:visible').press("Enter");
  const tab = page.getByRole("tab", { name: "Terminal", selected: true });
  await tab.and(page.locator(":focus")).waitFor();
  assert.deepEqual(await terminalRecords(page, initial.composerId), []);
  await tab.press("Escape");
  await page.locator("#review-trigger:focus").waitFor();
  await editor(page).focus();
  await page.keyboard.press("Control+Backquote");
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab");
  assert.deepEqual(await terminalRecords(page, initial.composerId), []);
  const open = button(page.locator("[data-terminal-panel]"), "Open terminal");
  await open.press("Enter");
  await terminalStatus(page, "running").waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Terminal input");
  const [powershell] = await terminalRecords(page, initial.composerId);
  assert.equal(powershell.shell, "powershell");
  assert.equal(powershell.workingDirectory, project);
  const draft = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(draft.sessionId, null);
  assert.equal(draft.composerId, initial.composerId);
  assert.equal(draft.sessions.length, initial.sessions.length);

  await waitForTerminalOutput(page, powershell, /PS .*>/);
  await typeTerminal(page, "('PS-' + 'DIR=') + (Split-Path -Leaf (Get-Location).Path)");
  await waitForTerminalOutput(page, powershell, new RegExp("PS-DIR=" + basename(project)));
  await typeTerminal(page, "('PILOT-' + 'INT'); Start-Sleep -Seconds 120");
  await waitForTerminalOutput(page, powershell, /PILOT-INT/);
  await page.keyboard.press("Control+c");
  await waitForTerminalOutput(page, powershell, /PILOT-INT[\s\S]*PS .*>/);
  await button(page.locator("[data-terminal-panel]"), "More actions").press("Enter");
  await page.getByRole("menuitem", { name: "Copy output", exact: true }).press("Enter");
  const outputCopied = await expectFeedback(page, "Output copied");
  await assertFloatingFeedback(outputCopied, page.locator("main header").first());
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: "detached" });
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  assert.match(copied, new RegExp("PS-DIR=" + basename(project)));

  await resize(page, window, narrow);
  const overlay = page.locator('[data-review-layout="overlay"][data-open="true"]');
  await overlay.locator(outputCopied).waitFor();
  await waitForReviewTransition(overlay);
  await assertFloatingFeedback(outputCopied, overlay.locator("header").first());

  await page.locator("[data-terminal-screen] .xterm-helper-textarea").focus();
  await page.keyboard.press("Control+Backquote");
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));

  let current = locales[1];
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await page.keyboard.press("Control+Backquote");
        const panel = page.locator("[data-terminal-panel]");
        await assertTerminalFits(page);
        for (const control of await panel.getByRole("button").all()) await assertFits(control);
        await assertFits(page.getByRole("tab", { name: locale.tabs[3], selected: true }));
        await page.keyboard.press("Escape");
        await panel.waitFor({ state: "hidden" });
      }
    }
  }

  await resize(page, window, narrow, 1.5);
  await page.keyboard.press("Control+Backquote");
  await assertTerminalFits(page);
  await assertFits(button(page.locator("[data-terminal-panel]"), "Stop terminal"));
  await page.keyboard.press("Escape");
  await resize(page, window, wide);
  await choosePalette(page, "review-terminal", /^Open the Terminal tab/);
  await terminalStatus(page, "running").waitFor();
  await button(page.locator("[data-terminal-panel]"), "Stop terminal").press("Enter");
  await terminalStatus(page, "stopped").waitFor();
  await page.getByRole("tab", { name: "Terminal", selected: true }).press("Escape");

  await chooseCommandShell(page, "Git Bash");
  await page.keyboard.press("Control+Backquote");
  await button(page.locator("[data-terminal-panel]"), "Open terminal").press("Enter");
  await terminalStatus(page, "running").waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Terminal input");
  const bash = (await terminalRecords(page, initial.composerId)).at(-1);
  assert.equal(bash.shell, "bash");
  await waitForTerminalOutput(page, bash, /bash[^$]*\$/);
  await typeTerminal(page, "printf 'BASH-%s\\n' \"$(basename \"$PWD\")\"");
  await waitForTerminalOutput(page, bash, new RegExp("BASH-" + basename(project)));
  await typeTerminal(page, "exit 7");
  await terminalStatus(page, "failed").waitFor();
  await page.getByRole("alert").getByText(/exited with code 7/).waitFor();
  await page.getByRole("tab", { name: "Terminal", selected: true }).press("Escape");
  await chooseCommandShell(page, "PowerShell");
}

export async function verifyBackgroundTerminal(page, model, project) {
  const initial = await page.evaluate(() => window.pi.getSnapshot());
  await send(page, "Start a background fixture command and report its result.");
  const first = await model.nextCompletion();
  for (const name of ["bash", "read_background_command", "stop_background_command"])
    assert.ok(first.input.tools.some((tool) => tool.function.name === name));
  const command = "Write-Output 'fixture-background-ready'; Start-Sleep -Seconds 120";
  sendTool(first, "start-job", "bash", { command, background: true });
  const approval = page.locator("[data-permission-card]");
  await approval.getByText(command, { exact: true }).waitFor();
  const records = await terminalRecords(page, initial.composerId);
  assert.equal(records.filter(({ source }) => source === "agent").length, 0);
  assert.ok(records.some(({ source, shell }) => source === "user" && shell === "powershell"));
  const promoted = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(promoted.sessionId, initial.composerId, "Sending promotes the existing terminal's draft");
  await button(approval, "Allow once").click();
  const started = await model.nextCompletion();
  const [job] = (await terminalRecords(page, initial.composerId)).filter(({ source }) => source === "agent");
  assert.match(started.input.messages.at(-1).content, new RegExp(job.id));
  assert.equal(job.workingDirectory, project);

  await page.keyboard.press("Control+Backquote");
  const chooser = button(page.locator("[data-terminal-panel]"), "Choose a terminal or background command");
  await chooser.press("Enter");
  await page.getByRole("menuitem", { name: /fixture-background-ready/ }).press("Enter");
  await terminalStatus(page, "running").waitFor();
  await page.locator("[data-terminal-screen] [role=listitem]").filter({ hasText: /^fixture-background-ready$/ }).waitFor();
  sendTool(started, "read-job", "read_background_command", { id: job.id });
  const read = await model.nextCompletion();
  assert.match(read.input.messages.at(-1).content, /running[\s\S]*fixture-background-ready/);
  sendTool(read, "stop-job", "stop_background_command", { id: job.id });
  const stopped = await model.nextCompletion();
  assert.match(stopped.input.messages.at(-1).content, /has ended/);
  await terminalStatus(page, "stopped").waitFor();
  await page.getByRole("tab", { name: "Terminal", selected: true }).press("Escape");

  const tree = "node -e 'console.log(process.pid); setInterval(()=>{}, 1000)'";
  sendTool(stopped, "start-job-tree", "bash", { command: tree, background: true });
  await approval.getByText(tree, { exact: true }).waitFor();
  await button(approval, "Allow once").click();
  const last = await model.nextCompletion();
  const automatic = (await terminalRecords(page, initial.composerId)).at(-1);
  const pid = Number((await waitForTerminalOutput(page, automatic, /\b\d+\r?\n/)).trim());
  assert.ok(Number.isInteger(pid) && pid > 0);
  process.kill(pid, 0);
  last.write({ content: "The background command fixture is complete." });
  last.finish();
  await page.getByText("The background command fixture is complete.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const finished = await terminalRecords(page, initial.composerId);
  assert.equal(finished.find(({ id }) => id === automatic.id).status, "stopped");
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
}

export async function prepareTerminalExit(page, app) {
  await editor(page).focus();
  await page.keyboard.press("Control+Backquote");
  await button(page.locator("[data-terminal-panel]"), "Open terminal").press("Enter");
  await terminalStatus(page, "running").waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Terminal input");
  const { composerId } = await page.evaluate(() => window.pi.getSnapshot());
  const shell = (await terminalRecords(page, composerId)).at(-1);
  await waitForTerminalOutput(page, shell, /PS .*>/);
  await typeTerminal(page, "('PILOT-' + 'SHELL-PID=') + $PID");
  const text = await waitForTerminalOutput(page, shell, /PILOT-SHELL-PID=\d+/);
  const pid = Number(/PILOT-SHELL-PID=(\d+)/.exec(text)[1]);
  process.kill(pid, 0);
  await app.evaluate(({ dialog }) => {
    dialog.pilotTerminalExitRequests = 0;
    dialog.showMessageBox = async (_window, options) => {
      if (!options.detail?.includes("A terminal or background command is running."))
        throw new Error("The exit confirmation did not mention the active terminal");
      return { response: dialog.pilotTerminalExitRequests++, checkboxChecked: false };
    };
  });
  await page.evaluate(() => window.pi.menuAction("quit"));
  assert.equal(await app.evaluate(({ dialog }) => dialog.pilotTerminalExitRequests), 1);
  assert.equal((await terminalRecords(page, composerId)).at(-1).status, "running");
  return pid;
}

export async function verifyBackgroundCommandResults(page, window, model, project) {
  const shell = process.platform === "win32" ? "powershell" : "bash";
  await page.evaluate(async ({ baseUrl, modelId, shell }) => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
    await window.pi.settingsSave({
      providers: [{ id: "background-results-fixture", kind: "openai-compatible",
        name: "Background results fixture", baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "background-results-fixture", approvalMode: "standard", commandShell: shell,
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId, shell });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const results = [];
  for (const [name, exitCode] of [["a", 0], ["b", 7]]) {
    await page.evaluate((path) => window.pi.sessionOpenDroppedProject(path), project);
    await waitForProjectDraft(page, project);
    const draft = await page.evaluate(async (name) => {
      const { composerId } = await window.pi.getSnapshot();
      const { branches } = await window.pi.sessionGitWorktrees(composerId);
      const main = branches.find(({ name }) => name === "main");
      return window.pi.sessionCreateGitWorktree(composerId, {
        branch: `codex/background-result-${name}`, baseBranch: main.name, baseCommit: main.commit,
      });
    }, name);
    const directory = draft.worktree.directory;
    await waitForProjectDraft(page, directory);
    const marker = `Saved background output from worktree ${name.toUpperCase()}`;
    const reply = `The background task in worktree ${name.toUpperCase()} is recorded.`;
    writeFileSync(join(directory, "background-result.cjs"), [
      'require("node:fs").appendFileSync("background-invocations.log", "run\\n");',
      `console.log(${JSON.stringify(marker)}); console.log(process.cwd()); process.exitCode = ${exitCode};`,
    ].join("\n"));
    const command = "node background-result.cjs" + (shell === "powershell" ? "; exit $LASTEXITCODE" : "");
    await send(page, `Run the background fixture in worktree ${name.toUpperCase()}.`);
    const running = await model.nextCompletion();
    const { sessionId: composerId, activeRuns } = await snapshot();
    const { runId } = activeRuns.find(({ sessionId }) => sessionId === composerId);
    sendTool(running, `background-result-${name}`, "bash", { command, background: true });
    const permission = page.locator("[data-permission-card]");
    await permission.getByText(command, { exact: true }).waitFor();
    await button(permission, "Allow once").press("Enter");
    const answer = await model.nextCompletion();
    const status = exitCode === 0 ? "success" : "failed";
    const record = await waitForTaskOverviewData(async () => (await terminalRecords(page, composerId))
      .find((record) => record.source === "agent" && record.status === status && record.saved), "saved background command");
    answer.write({ content: reply });
    answer.finish();
    await page.getByText(reply, { exact: true }).waitFor();
    await waitForNextTurnIdle(page, composerId);
    assert.equal(record.runId, runId);
    assert.equal(record.workingDirectory, directory);
    assert.equal(record.exitCode, exitCode);
    results.push({ record, marker, reply });
  }
  assert.notEqual(results[0].record.workingDirectory, results[1].record.workingDirectory);
  return results;
}

export async function verifyRestoredBackgroundCommandResults(page, window, model, [first, second]) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const load = (id) => page.evaluate((id) => window.pi.sessionLoad(id), id);
  const panel = page.locator("[data-terminal-panel]:visible");
  const continuation = panel.locator("[data-terminal-continue]");
  const openFromReply = async ({ record, marker, reply }) => {
    await load(record.composerId);
    await page.getByText(reply, { exact: true }).waitFor();
    const list = await terminalRecords(page, record.composerId);
    assert.deepEqual(list.filter((item) => item.saved).map(({ id }) => id), [record.id]);
    const original = list.find(({ id }) => id === record.id);
    assert.equal(original.workingDirectory, record.workingDirectory);
    assert.equal(original.exitCode, record.exitCode);
    await page.locator(`[data-reply-background-command="${record.id}"]`).press("Enter");
    await terminalStatus(page, record.status).waitFor();
    assert.equal(await panel.locator("[data-terminal-cwd]").innerText(), record.workingDirectory);
    assert.equal(await panel.locator("[data-terminal-exit-code]").innerText(), `Exit code ${record.exitCode}`);
    assert.match((await terminalOutput(page, record)).data, new RegExp(marker));
  };
  await openFromReply(first);
  await openFromReply(second);
  const { composerId, id, workingDirectory, exitCode, command } = first.record;
  await page.evaluate((id) => window.pi.sessionArchive(id, true), composerId);
  await openFromReply(first);
  await continuation.and(panel.getByRole("button", { disabled: true })).waitFor();
  await page.evaluate((id) => window.pi.sessionArchive(id, false), composerId);
  await openFromReply(first);
  const draft = "Keep this unsent draft while reading the result.";
  await editor(page).fill(draft);
  await continuation.press("Enter");
  const requested = await model.nextCompletion();
  const last = requested.input.messages.at(-1);
  assert.equal(last.role, "user");
  const text = typeof last.content === "string" ? last.content : last.content.find(({ type }) => type === "text")?.text;
  assert.match(text, /^Continue the current task using this saved background command result\./);
  const evidence = JSON.parse(text.slice(text.indexOf("\n\n") + 2));
  assert.deepEqual({ workingDirectory: evidence.workingDirectory, exitCode: evidence.exitCode, command: evidence.command },
    { workingDirectory, exitCode, command });
  assert.match(evidence.output, new RegExp(first.marker));
  assert.doesNotMatch(evidence.output, new RegExp(second.marker));
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).activeRuns.find(({ sessionId }) => sessionId === composerId).workingDirectory, workingDirectory);
  assert.equal(await editor(page).innerText(), draft);
  requested.write({ content: "Continued in the original worktree using the saved result." });
  requested.finish();
  await page.getByText("Continued in the original worktree using the saved result.", { exact: true }).waitFor();
  await waitForNextTurnIdle(page, composerId);
  assert.equal(readFileSync(join(workingDirectory, "background-invocations.log"), "utf8"), "run\n");
  const notices = await page.evaluate(async (id) => (await window.pi.taskNotificationHistory())
    .filter((notice) => notice.command?.terminalId === id), id);
  assert.equal(notices.length, 1);

  renameSync(second.record.workingDirectory, second.record.workingDirectory + " moved");
  await openFromReply(second);
  if (!(await continuation.isDisabled())) {
    await continuation.press("Enter");
    await panel.locator("[data-terminal-continue-error]").waitFor();
  }
  assert.ok(!(await page.evaluate(() => window.pi.getSnapshot())).activeRuns.length);
  await page.evaluate((id) => window.pi.sessionDelete(id), composerId);
  await page.locator(`[data-session-id="${composerId}"]`).waitFor({ state: "hidden" });
  await openFromReply(second);
  await assert.rejects(terminalOutput(page, first.record));
}
