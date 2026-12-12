// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  assertLastTurnInput,
  button,
  editor,
  openReviewChanges,
  openTaskOverview,
  resize,
  send,
  sendTool,
  waitForAcceptanceVerification,
  waitForNextTurnIdle,
  waitForProjectDraft,
  wide,
} from "./helpers.mjs";

const firstWorkerAssignment = "Update the shared fixture on worktree A.";
const secondWorkerAssignment = "Save the separate fixture on worktree B.";
const firstWorkerResult = "Worktree A implemented the fixture.";
const secondWorkerResult = "Worktree B saved its own fixture.";
const workerHandoff = "Review this file, local commit, and verification from worktree A.";
const workerCwdPrefix = "worker-cwd: ";

async function loadWorkerFixtureChat(page, id) {
  await page.locator(`[data-session-id="${id}"]`).click();
  await waitForSelectedWorkerChat(page, id);
}

async function waitForSelectedWorkerChat(page, id) {
  await waitForDesktopState(() => page.evaluate(async (sessionId) => (await window.pi.getSnapshot()).sessionId === sessionId, id));
}

async function openWorkerFixtureDialog(page) {
  const dialog = page.locator("[data-worker-sessions-dialog]");
  if (!(await dialog.isVisible())) await page.locator("[data-worker-trigger]").click();
  await dialog.waitFor();
  return dialog;
}

function workerFixtureRow(dialog, id) {
  return dialog.locator(`[data-worker-session="${id}"]`);
}

async function openWorkerMergeFixture(page, id) {
  const workers = await openWorkerFixtureDialog(page);
  await workerFixtureRow(workers, id).locator("[data-worker-merge]").click();
  await workers.waitFor({ state: "hidden" });
  const review = page.locator('[data-worktree-dialog][data-worktree-step="review"]');
  await review.waitFor();
  return review;
}

async function closeWorkerMergeFixture(page) {
  const worktrees = page.locator("[data-worktree-dialog]");
  await button(worktrees, "Back to worktrees").click();
  await button(worktrees, "Close").click();
  await worktrees.waitFor({ state: "hidden" });
}

async function openWorkerFixtureForm(page) {
  const workers = await openWorkerFixtureDialog(page);
  await workers.locator("[data-worker-add]").click();
  await workers.waitFor({ state: "hidden" });
  const form = page.getByTestId("worker-worktree-dialog");
  await form.waitFor();
  return form;
}

async function linkWorkerFixtureChats(page, parentId, existing) {
  const create = await openWorkerFixtureForm(page);
  const branch = create.locator('input[data-testid="worker-worktree-branch"]');
  const assignment = create.locator('textarea[data-testid="worker-worktree-assignment"]');
  const preview = create.getByTestId("worker-worktree-preview");
  const confirm = create.getByTestId("worker-worktree-submit");
  await assignment.click();
  await assignment.fill(firstWorkerAssignment);
  await branch.fill(existing.worktree.branch);
  assert.equal(await branch.inputValue(), existing.worktree.branch);
  assert.equal(await assignment.inputValue(), firstWorkerAssignment);
  await preview.click();
  await create.getByTestId("worker-worktree-conflict").waitFor();
  assert.ok(await confirm.isDisabled());
  assert.equal((await page.evaluate(() => window.pi.sessionWorkerLinks())).length, 0);
  await create.getByTestId("worker-worktree-back").click();
  await assignment.and(page.locator(":focus")).waitFor();
  const nextBranch = "codex/worker-fixture-a";
  await branch.click();
  await branch.and(page.locator(":focus")).waitFor();
  await branch.fill(nextBranch);
  assert.equal(await branch.inputValue(), nextBranch);
  assert.equal(await assignment.inputValue(), firstWorkerAssignment);
  await preview.click();
  await create.getByText(nextBranch, { exact: true }).waitFor();
  const directory = await create.getByTestId("worker-worktree-directory").innerText();
  assert.ok(directory);
  assert.ok(!existsSync(directory));
  await confirm.click();
  await create.waitFor({ state: "hidden" });
  await waitForSelectedWorkerChat(page, parentId);
  const workers = page.locator("[data-worker-sessions-dialog]");
  await workers.getByText(firstWorkerAssignment, { exact: true }).waitFor();

  const attach = await openWorkerFixtureForm(page);
  await attach.getByTestId("worker-worktree-mode-associate").click();
  await attach.getByTestId("worker-worktree-candidate").click();
  await page.getByRole("option").filter({ hasText: existing.worktree.branch }).click();
  const attachment = attach.locator('textarea[data-testid="worker-worktree-assignment"]');
  await attachment.click();
  await attachment.fill(secondWorkerAssignment);
  assert.equal(await attachment.inputValue(), secondWorkerAssignment);
  await attach.getByTestId("worker-worktree-preview").click();
  assert.equal(await attach.getByTestId("worker-worktree-directory").innerText(), existing.worktree.directory);
  await attach.getByTestId("worker-worktree-submit").click();
  await attach.waitFor({ state: "hidden" });
  await waitForSelectedWorkerChat(page, parentId);
  await workerFixtureRow(workers, existing.id).getByText(secondWorkerAssignment, { exact: true }).waitFor();
  await button(workers, "Close").click();
  await workers.waitFor({ state: "hidden" });

  const links = await page.evaluate(() => window.pi.sessionWorkerLinks());
  const first = links.find(({ workingDirectory }) => workingDirectory === directory);
  const second = links.find(({ workerSessionId }) => workerSessionId === existing.id);
  assert.ok(first && second);
  return { first, second };
}

async function createExistingWorkerFixture(page, model, parentId) {
  const draft = await page.evaluate(async (id) => {
    const { branches } = await window.pi.sessionGitWorktrees(id);
    const base = branches.find(({ name }) => name === "main");
    return window.pi.sessionCreateGitWorktree(id, {
      branch: "codex/worker-fixture-b", baseBranch: base.name, baseCommit: base.commit,
    });
  }, parentId);
  assert.equal(draft.sessionId, null);
  await waitForDesktopState(() => page.evaluate(async (directory) => (await window.pi.getSnapshot()).worktree?.directory === directory,
    draft.worktree.directory));
  await send(page, "Initialize the existing worktree chat.");
  const thread = await model.nextCompletion();
  thread.write({ content: "Existing worktree chat is ready." });
  thread.finish();
  const id = (await page.evaluate(() => window.pi.getSnapshot())).sessionId;
  assert.ok(id);
  await waitForNextTurnIdle(page, id);
  return { id, worktree: draft.worktree };
}

async function waitForWorkerApprovals(page, workers) {
  await waitForDesktopState(() => page.evaluate(async (expected) => {
    const { activeRuns } = await window.pi.getSnapshot();
    return expected.every(({ id, directory }) =>
      activeRuns.some(({ sessionId, status, workingDirectory }) =>
        sessionId === id && status === "waiting_approval" && workingDirectory === directory,
      ),
    );
  }, workers));
}

async function verifyWorkerDirectory(page, { workerSessionId, workingDirectory }, expectedContent) {
  const result = await page.evaluate(({ id, directory, prefix }) => window.pi.sessionStartVerification(id, {
    workingDirectory: directory,
    kind: "test",
    command: `Write-Output ("${prefix}" + (Get-Location).Path); Get-Content initial.txt`,
  }), { id: workerSessionId, directory: workingDirectory, prefix: workerCwdPrefix });
  const finished = await waitForAcceptanceVerification(page, workerSessionId, result.runId, "success");
  assert.equal(finished.sessionId, workerSessionId);
  assert.equal(finished.workingDirectory, workingDirectory);
  assert.ok(finished.output.includes(workerCwdPrefix + workingDirectory));
  assert.ok(finished.output.includes(expectedContent.trim()));
  return finished;
}

async function commitWorkerFixture(page) {
  const changes = page.locator("[data-review-layout]");
  await openReviewChanges(page);
  const file = changes.locator('[data-git-area="unstaged"] [data-git-file="initial.txt"]');
  const toggle = file.locator("[data-git-diff-toggle]");
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await file.locator('[data-diff-line="added"]').filter({ hasText: firstWorkerResult }).waitFor();
  await button(file, "Stage file").click();
  const staged = changes.locator('[data-git-area="staged"] [data-git-file="initial.txt"]');
  const select = staged.locator("[data-git-select-file]");
  await select.click();
  await select.and(staged.getByRole("checkbox", { checked: true })).waitFor();
  await button(changes, "Preview commit").click();
  const commit = page.getByRole("dialog", { name: "Preview commit", exact: true });
  const message = commit.getByRole("textbox", { name: "Commit message", exact: true });
  await message.click();
  await message.fill("Complete worker A");
  assert.equal(await message.inputValue(), "Complete worker A");
  await button(commit, "Confirm commit").click();
  await commit.waitFor({ state: "hidden" });
  await page.locator("#review-trigger").click();
  await changes.waitFor({ state: "hidden" });
}

async function verifyWorkerFixtureRuns(page, model, project, first, second) {
  const card = page.locator("[data-permission-card]");
  await loadWorkerFixtureChat(page, first.workerSessionId);
  assert.equal(await editor(page).innerText(), firstWorkerAssignment);
  await editor(page).press("Enter");
  const firstRequest = await model.nextCompletion();
  assertLastTurnInput(firstRequest, firstWorkerAssignment);
  sendTool(firstRequest, "worker-write-a", "write_file", { path: "initial.txt", content: firstWorkerResult + "\n" });
  await card.waitFor();

  await loadWorkerFixtureChat(page, second.workerSessionId);
  await send(page, secondWorkerAssignment);
  const secondRequest = await model.nextCompletion();
  assertLastTurnInput(secondRequest, secondWorkerAssignment);
  sendTool(secondRequest, "worker-write-b", "write_file", { path: "initial.txt", content: secondWorkerResult + "\n" });
  await waitForWorkerApprovals(page, [first, second].map(({ workerSessionId: id, workingDirectory: directory }) => ({ id, directory })));
  const selected = () => page.evaluate(() => window.pi.getSnapshot());
  assert.equal((await selected()).pendingPermissions[0].callId, "worker-write-b");
  await button(card, "Allow once").click();
  sendTool(await model.nextCompletion(), "worker-stop-b", "write_file", { path: "stopped.txt", content: "Must never be written." });
  await waitForDesktopState(() => page.evaluate(async () =>
    (await window.pi.getSnapshot()).pendingPermissions[0]?.callId === "worker-stop-b"));
  await button(page, "Stop").click();
  await waitForNextTurnIdle(page, second.workerSessionId);
  await waitForWorkerApprovals(page, [{ id: first.workerSessionId, directory: first.workingDirectory }]);
  assert.ok(!existsSync(join(second.workingDirectory, "stopped.txt")));
  assert.equal(readFileSync(join(second.workingDirectory, "initial.txt"), "utf8"), secondWorkerResult + "\n");
  assert.equal(readFileSync(join(first.workingDirectory, "initial.txt"), "utf8"), "Baseline\n");

  await loadWorkerFixtureChat(page, first.workerSessionId);
  await card.waitFor();
  assert.equal((await selected()).pendingPermissions[0].callId, "worker-write-a");
  await button(card, "Allow once").click();
  const firstReply = await model.nextCompletion();
  firstReply.write({ content: firstWorkerResult });
  firstReply.finish();
  await waitForNextTurnIdle(page, first.workerSessionId);
  assert.equal(readFileSync(join(first.workingDirectory, "initial.txt"), "utf8"), firstWorkerResult + "\n");
  assert.equal(readFileSync(join(project, "initial.txt"), "utf8"), "Baseline\n");
}

export async function verifyWorkerWorktrees(page, window, model, project) {
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "worker-worktree-model", kind: "openai-compatible", name: "Worker worktree fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "worker-worktree-model",
      commandShell: "powershell",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);

  await send(page, "Coordinate two independent worktree changes.");
  const parentReply = await model.nextCompletion();
  parentReply.write({ content: "The parent task is ready." });
  parentReply.finish();
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const parentId = (await snapshot()).sessionId;
  assert.ok(parentId);
  await waitForNextTurnIdle(page, parentId);
  const existing = await createExistingWorkerFixture(page, model, parentId);
  await loadWorkerFixtureChat(page, parentId);
  const { first, second } = await linkWorkerFixtureChats(page, parentId, existing);
  assert.equal((await snapshot()).sessionId, parentId);
  assert.equal((await snapshot()).activeRuns.length, 0);
  assert.equal(second.workerSessionId, existing.id);
  assert.equal(second.workingDirectory, existing.worktree.directory);
  for (const worker of [first, second]) {
    assert.equal(worker.parentSessionId, parentId);
    assert.equal(worker.projectDirectory, project);
    assert.equal(worker.baseBranch, "main");
    assert.equal(worker.baseCommit, execFileSync("git", ["rev-parse", "HEAD"], { cwd: project, encoding: "utf8" }).trim());
    assert.notEqual(worker.workingDirectory, project);
  }
  assert.notEqual(first.workingDirectory, second.workingDirectory);

  await verifyWorkerFixtureRuns(page, model, project, first, second);
  const firstVerification = await verifyWorkerDirectory(page, first, firstWorkerResult);
  await loadWorkerFixtureChat(page, parentId);
  const dirty = await openWorkerMergeFixture(page, first.workerSessionId);
  await dirty.getByText("Commit the worktree changes and finish any Git operation first.", { exact: true }).waitFor();
  assert.ok(await button(dirty, "Merge into main…").isDisabled());
  await button(dirty, "Remaining files (1)").click();
  await dirty.getByText("initial.txt", { exact: true }).waitFor();
  await closeWorkerMergeFixture(page);

  await loadWorkerFixtureChat(page, first.workerSessionId);
  await commitWorkerFixture(page);
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: first.workingDirectory, encoding: "utf8" }).trim();
  const workers = await openWorkerFixtureDialog(page);
  const row = workerFixtureRow(workers, first.workerSessionId);
  await row.locator("[data-worker-edit-handoff]").click();
  await row.getByRole("textbox", { name: "Handoff note" }).fill(workerHandoff);
  await button(row, "Save").click();
  await row.locator("[data-worker-handoff]").filter({ hasText: workerHandoff }).waitFor();
  await button(workers, "Close").click();
  await workers.waitFor({ state: "hidden" });
  await loadWorkerFixtureChat(page, second.workerSessionId);
  const secondVerification = await verifyWorkerDirectory(page, second, secondWorkerResult);
  assert.notEqual(firstVerification.task.taskId, secondVerification.task.taskId);
  assert.doesNotMatch(firstVerification.output, /Worktree B saved its own fixture/);
  assert.doesNotMatch(secondVerification.output, /Worktree A implemented the fixture/);
  return { parentId, first, second, firstVerification, secondVerification, commit };
}

async function verifyWorkerMergeBlockers(page, project, { parentId, first, second }) {
  const git = (directory, ...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8", windowsHide: true }).trim();
  const preview = (worker) => page.evaluate(([id, worktreeId]) => window.pi.sessionPreviewGitWorktree(id, worktreeId),
    [parentId, worker.worktreeId]);
  const apply = (token, action) => page.evaluate(([id, token, action]) => window.pi.sessionApplyGitWorktree(id, token, action),
    [parentId, token, action]);
  await loadWorkerFixtureChat(page, parentId);
  git(first.workingDirectory, "switch", "--detach", "HEAD");
  assert.match((await preview(first)).mergeBlock, /工作树的分支已切换/);
  const switched = await page.evaluate(async (id) =>
    (await window.pi.sessionWorkerLinks()).find((link) => link.id === id), first.id);
  assert.equal(switched.worktreeState, "unavailable");
  git(first.workingDirectory, "switch", first.branch);

  writeFileSync(join(project, "initial.txt"), "Conflicting parent change\n");
  git(project, "add", "initial.txt");
  git(project, "commit", "-qm", "Parent changes the same fixture line");
  const parentHead = git(project, "rev-parse", "HEAD");
  const firstHead = git(first.workingDirectory, "rev-parse", "HEAD");
  const conflict = await openWorkerMergeFixture(page, first.workerSessionId);
  await button(conflict, "Merge into main…").click();
  const confirmation = page.locator('[data-worktree-dialog][data-worktree-step="merge"]');
  await button(confirmation, "Confirm merge").click();
  await confirmation.getByText("The merge has conflicts. Resolve them on the task branch and refresh the preview.", { exact: true }).waitFor();
  assert.equal(git(project, "rev-parse", "HEAD"), parentHead);
  assert.equal(git(project, "status", "--porcelain"), "");
  assert.equal(git(first.workingDirectory, "rev-parse", "HEAD"), firstHead);
  assert.equal(readFileSync(join(project, "initial.txt"), "utf8"), "Conflicting parent change\n");
  assert.equal(readFileSync(join(first.workingDirectory, "initial.txt"), "utf8"), firstWorkerResult + "\n");
  await button(confirmation, "Cancel").click();
  await closeWorkerMergeFixture(page);

  const removal = await preview(second);
  assert.match(removal.mergeBlock, /请先提交工作树中的改动/);
  await apply(removal.token, "remove");
  assert.ok(!existsSync(second.workingDirectory));
  assert.ok(existsSync(first.workingDirectory));
  assert.ok(git(project, "rev-parse", second.branch));
}

async function verifyWorkerResultLinks(page, { parentId, first, second, firstVerification, secondVerification, commit }) {
  const overview = await openTaskOverview(page);
  await button(overview, "Worker chats").click();
  await overview.locator(`[data-overview-worker="${first.workerSessionId}"]`).click();
  await overview.waitFor({ state: "hidden" });
  await waitForSelectedWorkerChat(page, parentId);

  let dialog = page.locator("[data-worker-sessions-dialog]");
  await dialog.waitFor();
  await assertFits(dialog);
  for (const link of [first, second]) {
    const row = workerFixtureRow(dialog, link.workerSessionId);
    await row.getByText(link.assignment, { exact: true }).waitFor();
    assert.equal(await row.getAttribute("data-worker-directory"), link.workingDirectory);
    assert.equal(await row.getAttribute("data-worker-state"), "available");
  }
  let row = workerFixtureRow(dialog, first.workerSessionId);
  await row.locator("[data-worker-handoff]").filter({ hasText: workerHandoff }).waitFor();
  await row.locator("[data-worker-results]").click();
  const committed = row.locator("[data-worker-commit]");
  await committed.waitFor();
  assert.equal(await committed.getAttribute("title"), commit);
  await button(row.locator("[data-worker-evidence]"), "initial.txt").click();
  await dialog.waitFor({ state: "hidden" });
  await waitForSelectedWorkerChat(page, first.workerSessionId);
  const review = page.locator("[data-review-layout]");
  await review.locator('[data-review-file="initial.txt"]').waitFor();
  await review.locator("[data-workspace-file-scroll]").getByText(firstWorkerResult, { exact: true }).waitFor();
  await page.locator("#review-trigger").click();
  await review.waitFor({ state: "hidden" });

  for (const [link, verification, expected] of [
    [first, firstVerification, firstWorkerResult],
    [second, secondVerification, secondWorkerResult],
  ]) {
    await loadWorkerFixtureChat(page, parentId);
    dialog = await openWorkerFixtureDialog(page);
    row = workerFixtureRow(dialog, link.workerSessionId);
    await row.locator("[data-worker-results]").click();
    await row.locator("[data-worker-verification]").click();
    await dialog.waitFor({ state: "hidden" });
    await waitForSelectedWorkerChat(page, link.workerSessionId);
    const detail = review.locator(`[data-verification-detail="${verification.runId}"]`);
    await detail.waitFor();
    const disclosure = button(detail, "Output");
    if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.press("Enter");
    const output = detail.locator("[data-verification-output]");
    await output.getByText(expected, { exact: false }).waitFor();
    assert.ok((await output.innerText()).includes(workerCwdPrefix + link.workingDirectory));
    await page.locator("#review-trigger").click();
    await review.waitFor({ state: "hidden" });
  }
}

export async function verifyRestoredWorkerWorktrees(page, window, project, saved) {
  const { parentId, first, second } = saved;
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await loadWorkerFixtureChat(page, parentId);
  const links = () => page.evaluate(() => window.pi.sessionWorkerLinks());
  const restored = (await links()).filter(({ parentSessionId }) => parentSessionId === parentId);
  assert.equal(restored.length, 2);
  for (const worker of [first, second]) {
    const restoredWorker = restored.find(({ id }) => id === worker.id);
    assert.equal(restoredWorker.workerSessionId, worker.workerSessionId);
    assert.equal(restoredWorker.workingDirectory, worker.workingDirectory);
    assert.equal(restoredWorker.assignment, worker.assignment);
  }
  assert.equal(restored.find(({ id }) => id === first.id).handoff.note, workerHandoff);
  await verifyWorkerResultLinks(page, saved);
  await verifyWorkerMergeBlockers(page, project, saved);
  const removed = (await links()).find(({ id }) => id === second.id);
  assert.equal(removed.worktreeState, "removed");
  assert.equal(removed.workerSessionId, second.workerSessionId);
  const dialog = await openWorkerFixtureDialog(page);
  const removedRow = workerFixtureRow(dialog, second.workerSessionId);
  await removedRow.and(page.locator('[data-worker-state="removed"]')).waitFor();
  assert.ok(await removedRow.locator("[data-worker-merge]").isDisabled());
  await removedRow.locator("[data-worker-open-chat]").click();
  await waitForSelectedWorkerChat(page, second.workerSessionId);
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("region", { name: "Chat messages", exact: true })
    .getByText(secondWorkerAssignment, { exact: true }).waitFor();
}
