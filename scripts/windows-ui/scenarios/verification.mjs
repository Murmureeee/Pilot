// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  button,
  editor,
  locales,
  minimumTextContrast,
  narrow,
  resize,
  selectAppearance,
  send,
  sendTool,
  waitForProjectDraft,
  wide,
} from "./helpers.mjs";

const afterTurnCommand = "node check-after-turn.cjs";
const afterTurnFailure = "The fixture needs fixed.txt";
const afterTurnSuccess = "The after-turn check passed";

async function openVerificationConfiguration(panel, locale = locales[1]) {
  const english = locale === locales[1];
  const settings = button(panel, english ? "Verification settings" : "验证设置");
  if ((await settings.getAttribute("aria-expanded")) !== "true") await settings.press("Enter");
  const trigger = button(panel, english ? "Configure after-turn verification…" : "配置回合后验证…");
  await trigger.press("Enter");
  return trigger;
}

export async function verifyManualVerification(page, window, project) {
  const firstCommand = "node verification-success.cjs";
  const stopCommand = "Write-Output 'Manual verification running'; Start-Sleep -Seconds 45";
  writeFileSync(join(project, "verification-success.cjs"), "console.log('Manual verification complete');");
  await page.evaluate(async () => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({ providers: [], activeProviderId: "", commandShell: "powershell" });
  });
  await page.reload();
  await waitForProjectDraft(page, project);
  await resize(page, window, narrow, 1.5);
  await page.keyboard.press("Control+Shift+t");
  const panel = page.locator("[data-verification-panel]");
  const input = panel.getByRole("textbox", { name: "Command", exact: true });
  const commandToggle = button(panel, "Edit verification command");
  await commandToggle.waitFor();
  assert.equal(await commandToggle.getAttribute("aria-expanded"), "false");
  assert.equal(await input.isVisible(), false);
  await commandToggle.press("Enter");
  await input.fill(firstCommand);
  await commandToggle.press("Enter");
  await input.waitFor({ state: "hidden" });
  await panel.getByText(firstCommand, { exact: true }).waitFor();
  await button(panel, "Run").press("Enter");
  const detail = panel.locator("[data-verification-detail]");
  await detail.locator('[data-verification-status="success"]').waitFor();
  const firstRun = await detail.getAttribute("data-verification-detail");
  assert.ok(firstRun);
  await detail.locator("[data-verification-output]").waitFor({ state: "hidden" });
  const historyToggle = button(panel, "Verification history");
  const history = panel.locator("[data-verification-history]");
  assert.equal(await historyToggle.getAttribute("aria-expanded"), "false");
  assert.equal(await history.isVisible(), false);
  await historyToggle.press("Enter");
  await history.locator('button[aria-current="true"]').waitFor();
  await commandToggle.press("Enter");
  await input.fill(stopCommand);
  await commandToggle.press("Enter");
  await button(panel, "Run").press("Enter");
  await detail.locator('[data-verification-status="running"]').waitFor();
  await detail.locator("[data-verification-output]").getByText(/Manual verification running/).waitFor();
  const previous = history.getByRole("listitem")
    .filter({ has: page.locator('[data-verification-status="success"]') }).getByRole("button");
  await previous.press("Enter");
  await panel.locator('[data-verification-detail="' + firstRun + '"]').waitFor();
  const stop = button(panel, "Stop");
  await stop.scrollIntoViewIfNeeded();
  await assertFits(stop);
  assert.equal(await detail.getAttribute("data-verification-detail"), firstRun);
  assert.equal(await detail.locator("[data-verification-command]").innerText(), firstCommand);
  await button(panel, "View current run").waitFor();
  await stop.press("Enter");
  await button(panel, "Run").and(page.locator(":enabled")).waitFor();
  const latest = button(panel, "View latest result");
  if (await latest.isVisible()) await latest.press("Enter");
  await detail.locator('[data-verification-status="stopped"]').waitFor();
  assert.equal(await detail.locator("[data-verification-command]").innerText(), stopCommand);
}

export async function verifyAfterTurnVerification(page, window, app, model, project, otherProject) {
  writeFileSync(join(project, "check-after-turn.cjs"), [
    "const fs = require('node:fs');",
    "fs.appendFileSync('after-turn.log', process.cwd() + '\\n');",
    `if (fs.existsSync('fixed.txt')) console.log(${JSON.stringify(afterTurnSuccess)});`,
    `else { console.error(${JSON.stringify(afterTurnFailure)}); process.exitCode = 7; }`,
  ].join("\n"));
  const log = join(project, "after-turn.log");
  const openProject = async (directory) => {
    await app.evaluate(({ dialog }, folder) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original;
        return { canceled: false, filePaths: [folder] };
      };
    }, directory);
    await page.keyboard.press("Control+o");
    await waitForProjectDraft(page, directory);
  };
  const panel = page.locator("[data-verification-panel]");
  const openConfiguration = async (locale) => {
    const en = locale.lang === "en";
    await page.keyboard.press("Control+Shift+t");
    const trigger = await openVerificationConfiguration(panel, locale);
    const dialog = page.getByRole("dialog", { name: en ? "After-turn verification" : "回合后验证" });
    const command = dialog.getByRole("textbox", { name: en ? "Command" : "命令", exact: true });
    await command.waitFor();
    return { dialog, command, trigger };
  };

  await openProject(project);
  let current = locales[1];
  let contrast = Infinity;
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const { dialog, command, trigger } = await openConfiguration(locale);
        await assertFits(dialog);
        await assertFits(command);
        await command.fill(afterTurnCommand);
        await assertFits(button(dialog, locale.lang === "en" ? "Save" : "保存"));
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, p, dt, dd, label"));
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction((label) => document.activeElement?.textContent?.trim() === label, await trigger.innerText());
        console.log("Checked after-turn verification at " + size.width + " × " + size.height + " " + locale.lang + " " + theme);
      }
    }
  }
  assert.ok(contrast >= 4.5, "Verification configuration text must meet the contrast requirement");
  console.log("After-turn verification text minimum contrast " + contrast.toFixed(2) + ":1");
  await page.keyboard.press("Control+l");
  await resize(page, window, narrow, 1.5);
  const { dialog, command } = await openConfiguration(current);
  assert.equal(await command.inputValue(), "");
  await command.fill(afterTurnCommand);
  await assertFits(dialog);
  await button(dialog, "Save").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  const settings = panel.locator('[data-after-turn-verification="enabled"]');
  await settings.waitFor();
  await settings.getByText(afterTurnCommand, { exact: true }).waitFor();
  const draft = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(draft.sessionId, null);
  await page.keyboard.press("Control+l");
  await resize(page, window, wide);

  await send(page, "Implement the after-turn verification fixture.");
  const first = await model.nextCompletion();
  assert.ok(!existsSync(log));
  sendTool(first, "after-turn-read", "read_file", { path: "check-after-turn.cjs" });
  const next = await model.nextCompletion();
  assert.ok(!existsSync(log), "Interim tool calls must not trigger verification");
  await openProject(otherProject);
  next.write({ content: "The fixture turn is complete." });
  next.finish();
  await waitForDesktopState(() => page.evaluate(async () => (await window.pi.getSnapshot()).activeRuns.length === 0));
  const other = await page.evaluate(async () => {
    const { composerId } = await window.pi.getSnapshot();
    return window.pi.sessionVerification(composerId);
  });
  assert.equal(other.project.directory, otherProject);
  assert.equal(other.project.afterTurn, undefined);
  assert.deepEqual(other.runs, []);

  await page.evaluate((id) => window.pi.sessionLoad(id), draft.composerId);
  await editor(page).fill("Keep this draft while the agent repairs the fixture.");
  await resize(page, window, narrow);
  const completedCheck = page.locator("[data-reply-verification-run]").filter({ hasText: "Failed" });
  await completedCheck.press("Enter");
  const details = panel.locator('[data-verification-trigger="after-turn"]');
  await details.locator('[data-verification-status="failed"]').waitFor();
  assert.equal(await details.locator("[data-verification-exit-code]").innerText(), "7");
  await details.locator("[data-verification-output]").getByText(afterTurnFailure).waitFor();
  await page.keyboard.press("Escape");
  await completedCheck.and(page.locator(":focus")).waitFor();
  await completedCheck.press("Enter");
  const failed = await page.evaluate((id) => window.pi.sessionVerification(id), draft.composerId);
  assert.equal(failed.runs.length, 1);
  assert.equal(failed.runs[0].workingDirectory, project);
  assert.equal(failed.runs[0].task.title, "Implement the after-turn verification fixture.");
  assert.equal(readFileSync(log, "utf8").trim(), project);

  await button(details, "Send to agent to fix").press("Enter");
  const repair = await model.nextCompletion();
  const repairText = repair.input.messages.at(-1).content;
  for (const detail of [project, afterTurnCommand, "Exit code 7", afterTurnFailure])
    assert.ok(repairText.includes(detail));
  await panel.waitFor({ state: "hidden" });
  assert.equal(await editor(page).innerText(), "Keep this draft while the agent repairs the fixture.");
  sendTool(repair, "after-turn-fix", "write_file", { path: "fixed.txt", content: "fixture fixed" });
  await button(page.locator("[data-permission-card]"), "Allow once").press("Enter");
  const fixed = await model.nextCompletion();
  fixed.write({ content: "The fixture file is fixed." });
  fixed.finish();
  await page.getByText("The fixture file is fixed.", { exact: true }).waitFor();
  const passedCheck = page.locator("[data-reply-verification-run]").filter({ hasText: "Passed" });
  await passedCheck.press("Enter");
  await details.locator('[data-verification-status="success"]').waitFor();
  await details.locator("[data-verification-output]").waitFor({ state: "hidden" });
  await resize(page, window, wide);
  return draft.composerId;
}

export async function verifyRestoredAfterTurnVerification(page, model, sessionId) {
  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  await page.getByText("The fixture file is fixed.", { exact: true }).waitFor();
  await page.keyboard.press("Control+Shift+t");
  const panel = page.locator("[data-verification-panel]");
  await panel.locator('[data-after-turn-verification="enabled"]').waitFor();
  const state = () => page.evaluate((id) => window.pi.sessionVerification(id), sessionId);
  const saved = await state();
  assert.deepEqual(saved.runs.map(({ status, trigger }) => [status, trigger]), [
    ["success", "after-turn"], ["failed", "after-turn"],
  ]);
  await openVerificationConfiguration(panel);
  await panel.locator('[data-after-turn-verification="enabled"]').getByText(afterTurnCommand, { exact: true }).waitFor();
  const dialog = page.getByRole("dialog", { name: "After-turn verification" });
  await button(dialog, "Turn off after-turn verification").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await panel.locator('[data-after-turn-verification="disabled"]').waitFor();
  await page.keyboard.press("Control+l");
  await send(page, "Complete a turn with the automatic check off.");
  const reply = await model.nextCompletion();
  reply.write({ content: "The final fixture turn is complete." });
  reply.finish();
  await page.getByText("The final fixture turn is complete.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const disabled = await state();
  assert.equal(disabled.project.afterTurn, undefined);
  assert.deepEqual(disabled.runs, saved.runs);
}
