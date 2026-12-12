// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  button,
  editor,
  resize,
  searchReviewFile,
  waitForNextTurnIdle,
  waitForProjectDraft,
  wide,
} from "./helpers.mjs";
import { nextTurnLabels, revealNextTurns } from "./next-turn.mjs";

const referenceFixturePath = "资料 空格/说明 文件.txt";
const referenceFixtureLine = 7;
const referenceFixtureMarker = (name) => `Original content in worktree ${name}, line ${referenceFixtureLine}`;
const referenceFixtureDraft = "Keep this unsent reference draft.";

export async function verifyFileLineReferences(page, window, model, project) {
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
    await window.pi.settingsSave({
      providers: [{ id: "file-line-reference-fixture", kind: "openai-compatible",
        name: "File line reference fixture", baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "file-line-reference-fixture",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const review = page.locator('[data-review-layout][data-open="true"]');
  const composer = editor(page);
  const fileName = referenceFixturePath.split("/").at(-1);
  const lineName = fileName + ":" + referenceFixtureLine;
  const parent = referenceFixturePath.split("/")[0];
  const records = [];
  for (const name of ["A", "B"]) {
    await page.evaluate((path) => window.pi.sessionOpenDroppedProject(path), project);
    await waitForProjectDraft(page, project);
    const draft = await page.evaluate(async (name) => {
      const { composerId } = await window.pi.getSnapshot();
      const { branches } = await window.pi.sessionGitWorktrees(composerId);
      const base = branches.find(({ name }) => name === "main");
      return window.pi.sessionCreateGitWorktree(composerId, {
        branch: "codex/file-reference-" + name.toLowerCase(),
        baseBranch: base.name,
        baseCommit: base.commit,
      });
    }, name);
    const { directory } = draft.worktree;
    await waitForProjectDraft(page, directory);
    mkdirSync(join(directory, parent));
    writeFileSync(join(directory, referenceFixturePath), Array.from({length: 12}, (_, index) =>
      index + 1 === referenceFixtureLine ? referenceFixtureMarker(name) : "Context line " + (index + 1),
    ).join("\n") + "\n");
    if (!(await review.isVisible())) await page.locator("#review-trigger").press("Enter");
    await review.waitFor();
    await searchReviewFile(page, review, referenceFixturePath);
    const panel = review.getByRole("tabpanel");
    const tree = panel.locator("[data-workspace-file-tree]");
    if (!(await tree.isVisible())) await panel.locator("[data-review-page-tree-toggle]").press("Enter");
    const folder = tree.locator(`[data-reference-directory="${parent}"]`);
    if (await folder.getAttribute("aria-expanded") === "false") await folder.press("Enter");
    const row = tree.locator(`[data-reference-entry="${referenceFixturePath}"]:visible`);
    await row.press("Shift+F10");
    const addFile = page.getByRole("menuitem", { name: "Add file to draft", exact: true })
      .and(page.locator("[data-workspace-tree-add-file]"));
    await addFile.waitFor();
    const menu = page.getByRole("menu");
    await menu.getByText(referenceFixturePath, { exact: true }).waitFor();
    await menu.getByText(directory, { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await row.and(page.locator(":focus")).waitFor();
    await row.press("Shift+F10");
    await addFile.press("Enter");
    await composer.and(page.locator(":focus")).waitFor();
    await composer.locator("[data-mention]").getByText(fileName, { exact: true }).waitFor();
    const more = button(panel, "More actions");
    if (!(await more.isVisible())) await panel.locator("[data-review-page-tree-toggle]").press("Enter");
    const attachLine = async () => {
      await more.press("Enter");
      await page.locator("[data-workspace-add-line-action]").press("Enter");
      const dialog = page.getByRole("dialog", { name: "Add line to draft", exact: true });
      const line = dialog.getByRole("spinbutton");
      await line.and(page.locator(":focus")).waitFor();
      await dialog.getByText(referenceFixturePath, { exact: true }).waitFor();
      await dialog.getByText(directory, { exact: true }).waitFor();
      return { dialog, line };
    };
    let attachment = await attachLine();
    await attachment.line.press("Escape");
    await attachment.dialog.waitFor({ state: "hidden" });
    await more.and(page.locator(":focus")).waitFor();
    assert.equal(await composer.locator("[data-mention]").count(), 1);
    attachment = await attachLine();
    await attachment.line.fill(String(referenceFixtureLine));
    await attachment.dialog.locator("[data-workspace-confirm-line]").press("Enter");
    await attachment.dialog.waitFor({ state: "hidden" });
    await composer.and(page.locator(":focus")).waitFor();
    await composer.locator("[data-mention]").getByText(lineName, { exact: true }).waitFor();
    const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
    const references = (await snapshot()).composerDraft.filter((part) => typeof part !== "string");
    assert.deepEqual(references.map(({ id, meta }) => [id, meta.workingDirectory, meta.line]), [
      [referenceFixturePath, directory, undefined],
      [referenceFixturePath, directory, referenceFixtureLine],
    ]);
    await page.reload();
    await composer.locator("[data-mention]").getByText(lineName, { exact: true }).waitFor();
    await composer.press("Enter");
    const completion = await model.nextCompletion();
    const sent = completion.input.messages.at(-1);
    assert.equal(sent.role, "user");
    const prompt = JSON.stringify(sent.content);
    assert.ok(prompt.includes(referenceFixturePath));
    assert.match(prompt, /line 7/);
    if (name === "A") {
      if (!(await review.isVisible())) await page.locator("#review-trigger").press("Enter");
      await searchReviewFile(page, review, referenceFixturePath);
      await button(review, "Add to draft").press("Enter");
      await composer.locator("[data-mention]").getByText(fileName, { exact: true }).waitFor();
      await waitForDesktopState(() => page.evaluate(
        async (path) => (await window.pi.getSnapshot()).composerDraft.some(
          (part) => typeof part !== "string" && part.id === path,
        ),
        referenceFixturePath,
      ));
      const labels = nextTurnLabels.en;
      await composer.press("Control+Enter");
      const queue = await revealNextTurns(page, labels, 1);
      assert.deepEqual((await snapshot()).composerDraft, []);
      await button(queue, labels.withdraw(1)).press("Enter");
    }
    const response = "Received the file and line from worktree " + name + ".";
    completion.write({ content: response });
    completion.finish();
    await page.getByText(response, { exact: true }).waitFor();
    const { sessionId } = await snapshot();
    await waitForNextTurnIdle(page, sessionId);
    const cite = button(page, lineName).and(page.locator('[data-reference-kind="file"]'));
    assert.ok((await cite.getAttribute("title")).includes(directory));
    await cite.press("Enter");
    const highlighted = review.locator(`[data-reference-line="${referenceFixtureLine}"]`);
    await highlighted.getByText(referenceFixtureMarker(name), { exact: true }).waitFor();
    const tab = review.locator(`[data-review-file="${referenceFixturePath}"][aria-selected="true"]`);
    await tab.press("Escape");
    await cite.and(page.locator(":focus")).waitFor();
    records.push({ sessionId, directory, name, response, lineName });
  }
  await composer.fill(referenceFixtureDraft);
  await waitForDesktopState(() => page.evaluate((value) => window.pi.getSnapshot().then(({ composerDraft }) => composerDraft.includes(value)),
    referenceFixtureDraft));
  return records;
}

export async function verifyRestoredFileLineReferences(page, records) {
  const review = page.locator('[data-review-layout][data-open="true"]');
  const select = async ({ sessionId, response }) => {
    await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
    await page.getByText(response, { exact: true }).waitFor();
  };
  const cite = (record) => button(page, record.lineName).and(page.locator('[data-reference-kind="file"]'));
  for (const record of records.toReversed()) {
    await select(record);
    if (record.name === "B") assert.equal(await editor(page).innerText(), referenceFixtureDraft);
    assert.ok((await cite(record).getAttribute("title")).includes(record.directory));
    await cite(record).press("Enter");
    await review.locator(`[data-reference-line="${referenceFixtureLine}"]`)
      .getByText(referenceFixtureMarker(record.name), { exact: true }).waitFor();
    await review.locator(`[data-review-file="${referenceFixturePath}"][aria-selected="true"]`).press("Escape");
    await cite(record).and(page.locator(":focus")).waitFor();
  }
  const [first] = records;
  writeFileSync(join(first.directory, referenceFixturePath), "This file no longer has line 7.\n");
  await cite(first).press("Enter");
  await page.getByRole("alert").filter({ hasText: /line.*(?:unavailable|no longer|not available)/i }).waitFor();
  assert.equal(await review.locator(`[data-reference-line="${referenceFixtureLine}"]`).count(), 0);
  unlinkSync(join(first.directory, referenceFixturePath));
  await button(page, referenceFixturePath.split("/").at(-1)).and(page.locator('[data-reference-kind="file"]')).press("Enter");
  await review.getByRole("alert").getByText("Pilot could not preview this workspace item.", { exact: true }).waitFor();
}

export async function verifyInvalidatedFileLineReference(page, record) {
  await page.evaluate((id) => window.pi.sessionLoad(id), record.sessionId);
  await page.getByText(record.response, { exact: true }).waitFor();
  await button(page, record.lineName).and(page.locator('[data-reference-kind="file"]')).press("Enter");
  await page.getByRole("alert").filter({ hasText: /workspace|worktree|line/i }).last().waitFor();
  const review = page.locator('[data-review-layout][data-open="true"]');
  assert.equal(await review.getByText(referenceFixtureMarker("A"), { exact: true }).count(), 0);
  assert.equal(await review.getByText(referenceFixtureMarker("B"), { exact: true }).count(), 0);
}
