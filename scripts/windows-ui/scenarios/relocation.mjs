// @env node
import assert from "node:assert/strict";
import { basename } from "node:path";
import { restoredWorkbench, workbenchPreferences } from "./file-tabs.mjs";
import {
  assertFits,
  button,
  editor,
  narrow,
  resize,
  searchReviewFile,
  send,
  waitForProjectDraft,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

const relocationReference = "relocation-reference.txt";
const relocationDraft = "Use the relocated reference ";
const relocationNewDraft = "Preserve this separate project draft.";
const relocationHistory = "The original project chat has history.";

export async function seedProjectRelocation(page, model, { source, conflict }) {
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "relocation-model", kind: "openai-compatible", name: "Relocation fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "relocation-model",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, source);
  await send(page, "Start a chat in the original project.");
  const trust = page.locator("[data-project-trust-card]");
  await button(trust, "Trust project configuration").press("Enter");
  const first = await model.nextCompletion();
  first.write({ content: relocationHistory });
  first.finish();
  await button(page, "Send").waitFor();
  const { sessionId } = await snapshot();
  const { worktree, draftId } = await page.evaluate(async ({ id, oldRoot, name, text, conflict, newDraft }) => {
    await window.pi.sessionSaveDraft(id, [text, {
      type: "file", id: name, label: name, meta: { workingDirectory: oldRoot },
    }]);
    const { branches } = await window.pi.sessionGitWorktrees(id);
    const base = branches.find(({ name }) => name === "main");
    const { worktree } = await window.pi.sessionCreateGitWorktree(id, {
      baseBranch: base.name, baseCommit: base.commit, branch: "codex/relocation-fixture",
    });
    const { composerId: draftId } = await window.pi.sessionNew({ directory: oldRoot });
    await window.pi.sessionSaveDraft(draftId, [newDraft]);
    await window.pi.sessionOpenDroppedProject(conflict);
    const { composerId: conflictId } = await window.pi.getSnapshot();
    await window.pi.sessionSaveDraft(conflictId, ["This project already owns a draft."]);
    await window.pi.sessionLoad(id);
    return { worktree, draftId };
  }, { id: sessionId, oldRoot: source, name: relocationReference, text: relocationDraft, conflict, newDraft: relocationNewDraft });
  await editor(page).locator("[data-mention]").getByText(relocationReference, { exact: true }).waitFor();
  const bench = restoredWorkbench(page);
  await page.locator("#review-trigger").press("Enter");
  await waitForReviewTransition(bench.review);
  await searchReviewFile(page, bench.review, relocationReference);
  await page.waitForFunction(({ key, id, directory, path }) => {
    const entries = JSON.parse(localStorage.getItem(key) ?? "null")?.entries ?? [];
    return entries.some((entry) => entry.sessionId === id && entry.workingDirectory === directory && entry.selectedPath === path);
  }, { key: workbenchPreferences, id: sessionId, directory: source, path: relocationReference });
  await bench.close();
  return { sessionId, draftId, worktree };
}

export async function verifyProjectRelocation(page, window, app, model, { source, destination, conflict }, seeded) {
  const { sessionId, draftId, worktree } = seeded;
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const selectFolder = (directory) => app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, directory);
  const sourceRegion = page.getByRole("region", { name: source, exact: true });
  const more = button(sourceRegion, "Project actions for " + basename(source));
  const dialog = page.getByRole("dialog", { name: "Relocate project", exact: true });
  const open = async (directory) => {
    await selectFolder(directory);
    await more.press("Enter");
    await page.getByRole("menuitem", { name: "Relocate project…", exact: true }).click();
    await dialog.waitFor();
  };

  await resize(page, window, wide);
  await open(conflict);
  await dialog.locator('[data-project-relocation-blocked="target-conflict"]').waitFor();
  await dialog.getByText(conflict, { exact: true }).waitFor();
  assert.equal(await button(dialog, "Relocate").isDisabled(), true);
  await button(dialog, "Cancel").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await more.and(page.locator(":focus")).waitFor();
  assert.equal((await snapshot()).sessions.find(({ id }) => id === sessionId).workingDirectory, source);

  await open(conflict);
  await selectFolder(destination);
  await button(dialog, "Choose another folder…").press("Enter");
  await dialog.getByText(destination, { exact: true }).waitFor();
  await dialog.locator('[data-project-relocation-worktree="verified"]').getByText(worktree.directory, { exact: true }).waitFor();
  await resize(page, window, narrow, 1.5);
  await assertFits(dialog);
  await button(dialog, "Relocate").and(page.locator(":enabled")).press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await resize(page, window, wide);
  const moved = await snapshot();
  assert.equal(moved.sessions.find(({ id }) => id === sessionId).workingDirectory, destination);
  assert.ok(moved.recentProjects.includes(destination));
  assert.ok(!moved.recentProjects.includes(source));
  await page.waitForFunction(({ key, id, directory }) => {
    const entries = JSON.parse(localStorage.getItem(key) ?? "null")?.entries ?? [];
    return !entries.some((entry) => entry.sessionId === id && entry.workingDirectory === directory);
  }, { key: workbenchPreferences, id: sessionId, directory: source });

  const project = page.getByRole("region", { name: destination, exact: true });
  await button(project, "Project actions for " + basename(destination)).press("Enter");
  await page.getByRole("menuitem", { name: "Resume project draft", exact: true }).click();
  await page.waitForFunction((text) => document.querySelector("[data-composer-editor]")?.innerText === text, relocationNewDraft);
  const resumed = await snapshot();
  assert.equal(resumed.composerId, draftId);
  assert.equal(resumed.draftWorkingDirectory, destination);

  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  await page.getByText(relocationHistory, { exact: true }).waitFor();
  await editor(page).locator("[data-mention]").getByText(relocationReference, { exact: true }).waitFor();
  const bench = restoredWorkbench(page);
  await page.locator("#review-trigger").press("Enter");
  await bench.review.locator('[data-review-tab="start"][aria-selected="true"]').waitFor();
  assert.equal(await bench.tabs.count(), 0);
  await bench.close();
  const trees = await page.evaluate((id) => window.pi.sessionGitWorktrees(id), sessionId);
  assert.equal(trees.worktrees.find(({ id }) => id === worktree.id).directory, worktree.directory);
  await editor(page).press("Enter");
  const trust = page.locator("[data-project-trust-card]");
  await trust.getByText("Trust this project's configuration?", { exact: true }).waitFor();
  await trust.getByText(destination, { exact: true }).waitFor();
  await button(trust, "Trust project configuration").press("Enter");
  const second = await model.nextCompletion();
  assert.match(second.input.messages.at(-1).content, /Selected mentions[\s\S]*relocation-reference\.txt/);
  assert.equal((await snapshot()).activeRuns.find(({ sessionId: id }) => id === sessionId).workingDirectory, destination);
  second.write({ content: "The moved project started a new turn." });
  second.finish();
  await button(page, "Send").waitFor();
}

export async function verifyRestoredProjectRelocation(page, destination, { sessionId, draftId }) {
  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  await page.getByText("The moved project started a new turn.", { exact: true }).waitFor();
  const moved = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(moved.sessionId, sessionId);
  assert.equal(moved.sessions.find(({ id }) => id === sessionId).workingDirectory, destination);
  const receipt = await page.evaluate((dir) => window.pi.sessionUseRecentProject(dir), destination);
  assert.deepEqual(receipt, { composerId: draftId });
  const draft = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(draft.composerId, draftId);
  assert.equal(draft.draftWorkingDirectory, destination);
  assert.deepEqual(draft.composerDraft, [relocationNewDraft]);
}
