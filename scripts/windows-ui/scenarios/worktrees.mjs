// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  assertFloatingFeedback,
  button,
  chooseGitBranchAction,
  editor,
  expectFeedback,
  gitBranchActions,
  locales,
  minimumTextContrast,
  narrow,
  openReviewChanges,
  resize,
  searchReviewFile,
  selectAppearance,
  selectChangesScope,
  send,
  sendTool,
  waitForProjectDraft,
  wide,
} from "./helpers.mjs";

export async function verifyGitWorktrees(page, window, model, project) {
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "worktree-model", kind: "openai-compatible", name: "Worktree fixture",
        baseUrl, modelId, models: [{ id: modelId, name: "Worktree test model" }] }],
      activeProviderId: "worktree-model",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);
  const dialog = page.locator("[data-worktree-dialog]");
  const card = page.locator("[data-permission-card]");
  const show = async (locale = locales[1]) => {
    const trigger = gitBranchActions(page, locale);
    if (!(await trigger.isVisible())) await page.keyboard.press("Control+Shift+d");
    await chooseGitBranchAction(page, trigger, locale.lang === "en" ? "Worktrees…" : "工作树…");
    await dialog.and(page.locator('[data-worktree-step="list"]')).waitFor();
    return trigger;
  };
  const createEntry = (locale = locales[1]) => button(
    dialog, locale.lang === "en" ? "Create worktree…" : "创建工作树…",
  );
  const openCreate = async (locale = locales[1]) => {
    await createEntry(locale).and(page.locator(":enabled")).press("Enter");
    await dialog.getByRole("combobox", { name: locale.lang === "en" ? "Base branch" : "基准分支" })
      .getByText("main", { exact: true }).waitFor();
  };
  let current = locales[0];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const trigger = await show(locale);
        await assertFits(dialog);
        await assertFits(createEntry(locale));
        assert.equal(await dialog.getByRole("combobox").count(), 0);
        await openCreate(locale);
        await assertFits(button(dialog, locale.lang === "en" ? "Create worktree" : "创建工作树"));
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, p, label"));
        await page.keyboard.press("Escape");
        await createEntry(locale).and(page.locator(":focus")).waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await trigger.and(page.locator(":focus")).waitFor();
      }
    }
  }
  assert.ok(contrast >= 4.5, "Worktree dialog contrast " + contrast.toFixed(2) + ":1");
  console.log("Worktree dialog minimum contrast " + contrast.toFixed(2) + ":1");
  await resize(page, window, wide);

  const create = async (branch) => {
    await show();
    await openCreate();
    await dialog.getByRole("textbox", { name: "Task branch name", exact: true }).fill(branch);
    await button(dialog, "Create worktree").press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await editor(page).and(page.locator(":focus")).waitFor();
    const state = await snapshot();
    assert.equal(state.sessionId, null);
    assert.equal(state.worktree.projectDirectory, project);
    assert.equal(state.worktree.branch, branch);
    assert.equal(state.worktree.baseBranch, "main");
    return state.worktree;
  };
  const first = await create("codex/desktop-one");
  await send(page, "First worktree change");
  sendTool(await model.nextCompletion(), "worktree-a", "write_file", {
    path: "result.txt", content: "First worktree",
  });
  await card.waitFor();
  const a = (await snapshot()).sessionId;
  const second = await create("codex/desktop-two");
  assert.notEqual(first.directory, second.directory);
  await send(page, "Second worktree change");
  sendTool(await model.nextCompletion(), "worktree-b", "write_file", {
    path: "result.txt", content: "Second worktree",
  });
  await card.waitFor();
  const b = (await snapshot()).sessionId;
  const runs = (await snapshot()).activeRuns;
  assert.deepEqual(runs.map(({ workingDirectory, status }) => [workingDirectory, status]), [
    [first.directory, "waiting_approval"], [second.directory, "waiting_approval"],
  ]);
  const approveWrite = async () => {
    await button(card, "Allow once").press("Enter");
    return model.nextCompletion();
  };
  const finishWrite = async (completion, reply, link = "") => {
    completion.write({ content: link ? reply + "\n\n" + link : reply });
    completion.finish();
    await page.getByText(reply, { exact: true }).waitFor();
    await waitForDesktopState(() => page.evaluate(async () => (await window.pi.getSnapshot()).status === "idle"));
  };
  sendTool(await approveWrite(), "worktree-b-research", "run_subtask", {
    question: "Read the new result file in this worktree.",
  });
  sendTool(await model.nextCompletion(), "worktree-b-evidence", "read_file", {
    path: "result.txt", offset: 1, limit: 1,
  });
  const findings = await model.nextCompletion();
  assert.match(JSON.stringify(findings.input.messages.at(-1)), /Second worktree/);
  findings.write({ content: "The second worktree contains its own result." });
  findings.finish();
  await finishWrite(await model.nextCompletion(), "Second worktree complete.",
    "[Review the result in chat](./result.txt#L1)");
  await page.locator('[data-session-id="' + a + '"]').click();
  await finishWrite(await approveWrite(), "First worktree complete.");
  assert.equal(readFileSync(join(first.directory, "result.txt"), "utf8"), "First worktree");
  assert.equal(readFileSync(join(second.directory, "result.txt"), "utf8"), "Second worktree");
  assert.ok(!existsSync(join(project, "result.txt")));
  assert.deepEqual((await snapshot()).recentProjects, [project]);

  const reviewPanel = page.locator("[data-review-layout]");
  const reviewTrigger = page.locator("#review-trigger");
  const currentTab = reviewPanel.getByRole("tab", { selected: true });
  await openReviewChanges(page);
  await selectChangesScope(page, "Task checkpoint");
  const checkpoint = reviewPanel.locator('[data-checkpoint-file="result.txt"]');
  const checkpointToggle = button(checkpoint, "result.txt");
  if ((await checkpointToggle.getAttribute("aria-expanded")) === "false") await checkpointToggle.press("Enter");
  const revert = button(checkpoint, "Preview reverting file");
  await revert.press("Enter");
  const rollback = page.getByRole("dialog", { name: "Preview rollback", exact: true });
  await rollback.getByText("Delete result.txt", { exact: true }).waitFor();
  await button(rollback, "Cancel").and(page.locator(":focus")).press("Escape");
  await rollback.waitFor({ state: "hidden" });
  await revert.and(page.locator(":focus")).waitFor();
  assert.equal(readFileSync(join(first.directory, "result.txt"), "utf8"), "First worktree");
  await selectChangesScope(page, "Task change history");
  await checkpoint.waitFor({ state: "hidden" });
  await reviewPanel.locator('[data-git-file="result.txt"]').waitFor();
  await button(reviewPanel, "Back to live changes").press("Enter");
  await reviewPanel.locator("[data-changes-scope]").getByText("Uncommitted", { exact: true }).waitFor();
  await currentTab.press("Escape");
  await reviewPanel.waitFor({ state: "hidden" });
  const resultTab = currentTab.and(reviewPanel.locator('[data-review-file="result.txt"]'));
  const resultPreview = reviewPanel.getByRole("tabpanel").locator("[data-workspace-file-scroll]");
  const resultPanel = reviewPanel.getByRole("tabpanel");
  const fileTree = resultPanel.locator("[data-workspace-file-tree]");
  const treeToggle = button(resultPanel, "File tree");
  const fileFilter = fileTree.getByRole("searchbox", { name: "Filter files", exact: true });
  const revealResultTree = async (expectedFilter) => {
    if (!(await fileTree.isVisible())) await treeToggle.press("Enter");
    assert.equal(await fileFilter.inputValue(), expectedFilter);
  };
  const openResult = async (content) => {
    await searchReviewFile(page, reviewPanel, "result.txt");
    await resultPreview.getByText(content, { exact: true }).waitFor();
  };
  const switchWorktreeChat = async (id) => {
    await currentTab.press("Escape");
    await reviewPanel.waitFor({ state: "hidden" });
    await page.locator(`[data-session-id="${id}"]`).click();
    await waitForDesktopState(() => page.evaluate(async (session) => (await window.pi.getSnapshot()).sessionId === session, id));
    await reviewTrigger.press("Enter");
  };
  await reviewTrigger.press("Enter");
  await openResult("First worktree");
  await revealResultTree("");
  await fileFilter.fill("result.txt");
  await fileTree.locator('[data-reference-entry="result.txt"]:visible').waitFor();
  await switchWorktreeChat(b);
  await currentTab.and(reviewPanel.locator('[data-review-tab="start"]')).waitFor();
  assert.equal(await reviewPanel.getByRole("tab").count(), 1);
  await openResult("Second worktree");
  await revealResultTree("");
  await fileFilter.fill("second-worktree-only-filter");
  if (!(await resultPreview.isVisible())) await treeToggle.press("Enter");
  const resultFile = reviewPanel.locator('[data-review-file="result.txt"]');
  await reviewPanel.locator("[data-review-new-tab]").press("Enter");
  await reviewPanel.locator('[data-review-open="subagents"]:visible').press("Enter");
  await reviewPanel.locator('[data-subagent-row="worktree-b-research"]').press("Enter");
  const detail = reviewPanel.locator('[data-subagent-detail="worktree-b-research"]');
  await button(detail.locator("[data-subtask-evidence]"), "result.txt:1").press("Enter");
  const citedLine = resultPreview.locator('[data-reference-line="1"]');
  await citedLine.getByText("Second worktree", { exact: true }).waitFor();
  assert.equal(await resultFile.count(), 1);
  await resultTab.press("Escape");
  await reviewPanel.waitFor({ state: "hidden" });
  await button(page, "Review the result in chat").press("Enter");
  await resultTab.waitFor();
  await citedLine.getByText("Second worktree", { exact: true }).waitFor();
  assert.equal(await resultFile.count(), 1);
  await reviewPanel.locator("[data-review-new-tab]").press("Enter");
  await reviewPanel.locator('[data-review-open="terminal"]:visible').press("Enter");
  await currentTab.and(reviewPanel.locator('[data-review-tab="terminal"]')).waitFor();
  await switchWorktreeChat(a);
  await resultTab.waitFor();
  await revealResultTree("result.txt");
  await button(fileTree, "Locate current file in file tree").and(page.locator(":enabled")).press("Enter");
  await fileTree.locator('[data-reference-entry="result.txt"][aria-current="true"]:focus-visible').waitFor();
  assert.equal(await fileFilter.inputValue(), "result.txt");
  if (!(await resultPreview.isVisible())) await treeToggle.press("Enter");
  await resultPreview.getByText("First worktree", { exact: true }).waitFor();
  await switchWorktreeChat(b);
  await currentTab.and(reviewPanel.locator('[data-review-tab="terminal"]')).waitFor();
  await resultFile.press("Enter");
  await resultPreview.getByText("Second worktree", { exact: true }).waitFor();
  await revealResultTree("second-worktree-only-filter");
  if (!(await resultPreview.isVisible())) await treeToggle.press("Enter");

  const draft = "Review the result before sending.";
  const comment = "Keep this evidence with the second worktree.";
  await editor(page).fill(draft);
  await openReviewChanges(page);
  const changesTab = currentTab.and(reviewPanel.locator('[data-review-tab="changes"]'));
  const change = reviewPanel.locator('[data-git-area="untracked"] [data-git-file="result.txt"]');
  const changeToggle = change.locator("[data-git-diff-toggle]");
  await changeToggle.press("Enter");
  const annotation = button(change, "Comment on lines…");
  await annotation.click();
  const commentDialog = page.getByRole("dialog", { name: "Add diff comment", exact: true });
  const newLine = button(commentDialog, "Select new line 1");
  await newLine.press("Space");
  await commentDialog.getByRole("textbox", { name: "Comment", exact: true }).fill(comment);
  await button(commentDialog, "Save comment").press("Enter");
  await commentDialog.waitFor({ state: "hidden" });
  await button(reviewPanel, "Review comments (1)…").press("Enter");
  const queue = page.getByRole("dialog", { name: "Diff comments", exact: true });
  await queue.getByText(comment, { exact: true }).waitFor();
  await button(queue, "Add to draft").press("Enter");
  await queue.waitFor({ state: "hidden" });
  await editor(page).and(page.locator(":focus")).waitFor();
  await editor(page).getByText("result.txt:1", { exact: true }).waitFor();
  assert.ok((await editor(page).innerText()).startsWith(draft));

  await switchWorktreeChat(a);
  await resultTab.waitFor();
  await resultPreview.getByText("First worktree", { exact: true }).waitFor();
  assert.equal((await snapshot()).composerDraft.length, 0);
  assert.equal(await reviewPanel.locator('[data-review-tab="subagents"]').count(), 0);
  await switchWorktreeChat(b);
  await changesTab.waitFor();
  await change.locator('[data-diff-line="added"]').getByText("Second worktree").waitFor();
  assert.ok((await editor(page).innerText()).startsWith(draft));
  await editor(page).getByText("result.txt:1", { exact: true }).waitFor();

  const gitAt = (directory, ...args) =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8", windowsHide: true }).trim();
  const firstHead = gitAt(first.directory, "rev-parse", "HEAD");
  const projectHead = gitAt(project, "rev-parse", "HEAD");
  await button(change, "Stage file").click();
  const staged = reviewPanel.locator('[data-git-area="staged"] [data-git-file="result.txt"]');
  const select = staged.locator("[data-git-select-file]");
  await select.press("Space");
  await select.and(staged.getByRole("checkbox", { checked: true })).waitFor();
  await button(reviewPanel, "Preview commit").press("Enter");
  const commit = page.getByRole("dialog", { name: "Preview commit", exact: true });
  await commit.getByText("Commit to branch " + second.branch, { exact: true }).waitFor();
  await commit.locator("[data-git-commit-patch]").getByText(/\+Second worktree/).waitFor();
  const commitMessage = "Second worktree result";
  await commit.getByRole("textbox", { name: "Commit message", exact: true }).fill(commitMessage);
  await button(commit, "Confirm commit").press("Enter");
  await commit.waitFor({ state: "hidden" });
  await changesTab.and(page.locator(":focus")).waitFor();
  assert.equal(gitAt(second.directory, "log", "-1", "--pretty=%s"), commitMessage);
  assert.equal(gitAt(second.directory, "show", "HEAD:result.txt"), "Second worktree");
  assert.equal(gitAt(second.directory, "status", "--porcelain"), "");
  assert.equal(gitAt(first.directory, "rev-parse", "HEAD"), firstHead);
  assert.equal(gitAt(first.directory, "status", "--porcelain"), "?? result.txt");
  assert.equal(gitAt(project, "rev-parse", "HEAD"), projectHead);
  assert.ok(!existsSync(join(project, "result.txt")));
  await switchWorktreeChat(a);
  await currentTab.press("Escape");

  const worktreeTrigger = await show();
  const review = (branch) => button(dialog.getByRole("listitem").filter({ hasText: branch }), "Review worktree…");
  await review(second.branch).press("Enter");
  const diff = button(dialog, "Committed diff");
  await diff.waitFor();
  assert.equal(await diff.getAttribute("aria-expanded"), "false");
  await diff.press("Enter");
  await dialog.locator("[data-slot=code-block]").getByText(/\+Second worktree/).waitFor();
  await button(dialog, "Back to worktrees").press("Enter");
  await review(second.branch).and(page.locator(":focus")).waitFor();
  await review(second.branch).press("Enter");
  const merge = button(dialog, "Merge into main…");
  await merge.press("Enter");
  await dialog.and(page.locator('[data-worktree-step="merge"]')).waitFor();
  await button(dialog, "Cancel").and(page.locator(":focus")).waitFor();
  await button(dialog, "Cancel").press("Enter");
  await merge.and(page.locator(":focus")).waitFor();
  assert.ok(!existsSync(join(project, "result.txt")));
  await merge.press("Enter");
  await button(dialog, "Confirm merge").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await expectFeedback(page, "Task branch merged.");
  await worktreeTrigger.and(page.locator(":focus")).waitFor();
  assert.equal(readFileSync(join(project, "result.txt"), "utf8"), "Second worktree");
  await page.keyboard.press("Escape");
  const row = page.locator('[data-session-id="' + a + '"]');
  await row.hover();
  await button(row.locator(".."), "Archive chat").click();
  const archive = page.locator("[data-worktree-archive]");
  await archive.getByText("result.txt", { exact: true }).waitFor();
  await assertFits(archive);
  await button(archive, "Archive chat").press("Enter");
  await archive.waitFor({ state: "hidden" });
  await expectFeedback(page, "Chat archived");
  assert.equal((await snapshot()).sessions.find(({ id }) => id === a).archived, true);
  assert.ok(existsSync(first.directory));

  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), project);
  await waitForProjectDraft(page, project);
  await show();
  await review(first.branch).press("Enter");
  await button(dialog, "Remaining files (1)").waitFor();
  assert.equal(await button(dialog, "Remaining files (1)").getAttribute("aria-expanded"), "false");
  await button(dialog, "Remove worktree…").press("Enter");
  await dialog.and(page.locator('[data-worktree-step="remove"]')).waitFor();
  await dialog.getByText(first.directory, { exact: true }).waitFor();
  await dialog.getByText("result.txt", { exact: true }).waitFor();
  await button(dialog, "Cancel").press("Enter");
  await button(dialog, "Remove worktree…").and(page.locator(":focus")).waitFor();
  assert.ok(existsSync(first.directory));
  await button(dialog, "Remove worktree…").press("Enter");
  await button(dialog, "Discard changes and remove").press("Enter");
  const removed = await expectFeedback(page, "Worktree removed.");
  assert.equal(await dialog.locator("[data-feedback-bar]").count(), 1);
  await assertFloatingFeedback(removed);
  await page.keyboard.press("Alt+t");
  await dialog.locator("[data-sonner-toaster]:focus").waitFor();
  await page.keyboard.press("Escape");
  await removed.waitFor({ state: "hidden" });
  await dialog.waitFor({ state: "visible" });
  assert.equal((await snapshot()).sessions.find((item) => item.id === a)?.worktree?.removed, true);
  assert.ok(!existsSync(first.directory));
  assert.ok(existsSync(second.directory));
  assert.equal((await snapshot()).sessions.find(({ id }) => id === b).worktree.branch, second.branch);
  assert.equal(execFileSync("git", ["rev-parse", first.branch], { cwd: project, encoding: "utf8" }).trim(),
    first.baseCommit);
  await dialog.getByRole("button", { name: "Close", exact: true, disabled: false }).press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await page.reload();
  await waitForProjectDraft(page, project);
  await editor(page).waitFor();
  await show();
  await review(second.branch).press("Enter");
  await button(dialog, "Open chat").and(page.locator(":enabled")).press("Enter");
  await page.getByText("Second worktree complete.", { exact: true }).waitFor();
  assert.equal((await snapshot()).sessionId, b);
}
