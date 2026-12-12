// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  assertReviewToolbarOrder,
  button,
  editor,
  locales,
  minimumTextContrast,
  narrow,
  openReviewChanges,
  resize,
  selectAppearance,
  selectChangesScope,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

async function verifyLiveDiffLayout(page, window, amended) {
  const review = page.locator('[data-review-layout][data-open="true"]');
  const scope = review.locator("[data-changes-scope]");
  const toolbar = review.locator("[data-git-changes-toolbar][data-review-page-toolbar]");
  const scroll = review.locator("[data-git-changes-scroll]");
  const fullWidth = review.locator("[data-review-full-width]");
  const path = "module/" + amended;
  const staged = scroll.locator(`[data-git-area="staged"] [data-git-file="${path}"]`);
  const unstaged = scroll.locator(`[data-git-area="unstaged"] [data-git-file="${path}"]`);
  const stagedDiff = staged.locator("[data-git-diff]");
  const worktreeDiff = unstaged.locator("[data-git-diff]");
  const worktreeToggle = unstaged.locator("[data-git-diff-toggle]");

  await fullWidth.press("Enter");
  await review.and(page.locator('[data-review-layout="full"]')).waitFor();
  await waitForReviewTransition(review);
  await assertReviewToolbarOrder(toolbar);
  assert.equal(await toolbar.locator("[data-review-page-context]").locator("[data-changes-scope]").count(), 1);
  if ((await worktreeToggle.getAttribute("aria-expanded")) === "false") await worktreeToggle.press("Enter");
  await stagedDiff.locator('[data-diff-line="added"]').filter({ hasText: "New item A" }).waitFor();
  const added = worktreeDiff.locator('[data-diff-line="added"]').filter({ hasText: "Worktree-only item" });
  await added.waitFor();
  await scroll.evaluate((node) => { node.scrollTop = 0; });
  const [toolbarBounds, stagedBounds, worktreeBounds] = await Promise.all([
    toolbar.boundingBox(), stagedDiff.boundingBox(), worktreeDiff.boundingBox(),
  ]);
  assert.ok(toolbarBounds.y + toolbarBounds.height <= stagedBounds.y + 1);
  assert.ok(stagedBounds.y + stagedBounds.height <= worktreeBounds.y + 1, "Both diffs should be inline and ordered vertically");

  await selectChangesScope(page, "Staged");
  await staged.waitFor();
  await unstaged.waitFor({ state: "hidden" });
  await selectChangesScope(page, "Unstaged");
  await unstaged.waitFor();
  await staged.waitFor({ state: "hidden" });
  await selectChangesScope(page, "Uncommitted");
  await stagedDiff.waitFor();
  await added.waitFor();
  const removed = scroll.locator('[data-git-file="module/obsolete.txt"]');
  const removedToggle = removed.locator("[data-git-diff-toggle]");
  if ((await removedToggle.getAttribute("aria-expanded")) === "false") await removedToggle.press("Enter");
  const removedLine = removed.locator('[data-diff-line="removed"]').filter({ hasText: "Obsolete value" });
  await removedLine.waitFor();

  const tree = review.locator("[data-git-changes-tree]");
  const treeToggle = toolbar.locator("[data-git-changes-tree-toggle][data-review-page-tree-toggle]");
  const filter = tree.getByRole("searchbox", { name: "Filter files", exact: true });
  if (!(await tree.isVisible())) {
    await treeToggle.press("Enter");
    await filter.and(page.locator(":focus")).waitFor();
  }
  assert.equal(await treeToggle.getAttribute("aria-expanded"), "true");
  await assertFits(filter);
  const stagedEntry = tree.locator(`[data-git-tree-area="staged"][data-git-tree-file="${path}"]`);
  const moduleFolder = tree.locator('[data-git-tree-directory="module"]').first();
  await moduleFolder.and(page.locator('[aria-expanded="true"]')).waitFor();
  await stagedEntry.waitFor();
  await moduleFolder.press("Enter");
  await stagedEntry.waitFor({ state: "hidden" });
  assert.equal(await moduleFolder.getAttribute("aria-expanded"), "false");
  await moduleFolder.press("Enter");
  await stagedEntry.waitFor();
  await filter.fill(amended);
  const treeFiles = tree.locator("[data-git-tree-file]");
  await tree.locator('[data-git-tree-file="module/obsolete.txt"]').waitFor({ state: "hidden" });
  const actualOrder = await treeFiles.evaluateAll((elements) => elements.map((row) => [row.dataset.gitTreeArea, row.dataset.gitTreeFile]));
  assert.deepEqual(actualOrder, [["staged", path], ["unstaged", path]]);
  const [scrollBounds, treeBounds] = await Promise.all([scroll.boundingBox(), tree.boundingBox()]);
  assert.ok(treeBounds.x >= scrollBounds.x + scrollBounds.width - 1, "The file navigator should be right of the diffs");
  const worktreeEntry = tree.locator(`[data-git-tree-area="unstaged"][data-git-tree-file="${path}"]`);
  await filter.clear();
  await removedLine.waitFor();
  const canScroll = await scroll.evaluate((node) => {
    node.scrollTop = 0;
    return node.scrollHeight > node.clientHeight;
  });
  assert.ok(canScroll, "The unfiltered fixture should overflow the diff viewport");
  await worktreeEntry.press("Enter");
  await worktreeToggle.and(page.locator(":focus")).waitFor();
  const position = await worktreeToggle.evaluate((node) => {
    const viewport = node.closest("[data-git-changes-scroll]");
    const bounds = viewport.getBoundingClientRect();
    const header = node.getBoundingClientRect();
    return { scrollTop: viewport.scrollTop, visible: header.top >= bounds.top - 1 && header.bottom <= bounds.bottom + 1 };
  });
  assert.ok(position.scrollTop > 0 && position.visible, "The navigator should scroll the requested heading into view");

  const fileLine = button(worktreeDiff, "Open line 4 in file tab");
  await fileLine.focus();
  const scrollTop = await scroll.evaluate((node) => node.scrollTop);
  await fileLine.press("Enter");
  await review.locator(`[data-review-file="${amended}"][aria-selected="true"]`).waitFor();
  await review.locator('[data-reference-line="4"]').getByText("Worktree-only item", { exact: true }).waitFor();
  await review.locator('[data-review-tab="changes"]').press("Enter");
  await stagedDiff.waitFor();
  await added.waitFor();
  assert.ok(Math.abs((await scroll.evaluate((node) => node.scrollTop)) - scrollTop) <= 1);

  await resize(page, window, narrow, 1.5);
  await review.and(page.locator('[data-review-layout="overlay"]')).waitFor();
  await assertFits(scope);
  await assertFits(treeToggle);
  if (!(await tree.isVisible())) await treeToggle.press("Enter");
  await filter.fill(amended);
  await worktreeEntry.press("Enter");
  await worktreeToggle.and(page.locator(":focus")).waitFor();
  await tree.waitFor({ state: "hidden" });
  await worktreeDiff.locator('[data-diff-layout="unified"]').first().waitFor();
  await resize(page, window, wide);
  await review.and(page.locator('[data-review-layout="full"]')).waitFor();
  if (!(await tree.isVisible())) await treeToggle.press("Enter");
  await filter.clear();
  await treeToggle.press("Enter");
  await tree.waitFor({ state: "hidden" });
  await fullWidth.press("Enter");
  await review.and(page.locator('[data-review-layout="split"]')).waitFor();
}

export async function verifyGitAnnotations(page, window, app, model, repository) {
  const project = join(repository, "module");
  mkdirSync(project);
  const git = (...args) => execFileSync("git", args, {
    cwd: repository, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const amended = "notes # current.txt";
  const amendedText = "Header\nNew item A\nNew item B\nFooter\n";
  const deleted = "obsolete.txt";
  const existingDraft = "Keep this original instruction.";
  const firstComment = "Keep the revised lines together.";
  const secondComment = "Explain why the old entry was removed.";
  git("init", "-q", "--initial-branch=main");
  git("config", "user.name", "Pilot Desktop Test");
  git("config", "user.email", "pilot@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  writeFileSync(join(project, amended), "Header\nOld item\nFooter\n");
  writeFileSync(join(project, deleted), "Previous setting\nObsolete value\nRetired help\n" + "Retired documentation\n".repeat(40));
  git("add", ".");
  git("commit", "-qm", "Baseline for diff comments");
  writeFileSync(join(project, amended), amendedText);
  unlinkSync(join(project, deleted));
  const before = git("status", "--porcelain=v1");

  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, project);
  const receipt = await page.evaluate(() => window.pi.sessionSelectProject("en"));
  const opened = await page.evaluate(() => window.pi.getSnapshot());
  assert.deepEqual(receipt, { composerId: opened.composerId });
  assert.equal(opened.draftWorkingDirectory, project);
  await editor(page).fill(existingDraft);
  await waitForDesktopState(() => page.evaluate(async ([composerId, draft]) => {
    const current = await window.pi.getSnapshot();
    return !current.sessionId && current.composerId === composerId &&
      current.composerDraft.join("") === draft;
  }, [opened.composerId, existingDraft]));

  const openComment = async (path, locale) => {
    await openReviewChanges(page);
    const review = page.locator('[data-review-layout][data-open="true"]');
    await waitForReviewTransition(review);
    const file = review.locator('[data-git-file="module/' + path + '"]');
    const toggle = file.locator("[data-git-diff-toggle]");
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    const trigger = button(file, locale === locales[1] ? "Comment on lines…" : "批注行…");
    await trigger.and(page.locator('button:not([aria-disabled="true"])')).waitFor();
    await trigger.click();
    const dialog = page.getByRole("dialog", {
      name: locale === locales[1] ? "Add diff comment" : "添加差异批注",
      exact: true,
    });
    await dialog.waitFor();
    return { trigger, dialog };
  };
  let current = locales[1];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const { trigger, dialog } = await openComment(amended, locale).catch((cause) => {
          throw new Error(
            "Open the diff comment at " + size.width + " × " + size.height +
              ", zoom " + zoom + ", " + locale.lang + ", " + theme,
            { cause },
          );
        });
        const line = dialog.locator("[data-git-annotation-row][tabindex='0']");
        await line.and(page.locator(":focus")).waitFor();
        await assertFits(dialog);
        await assertFits(button(dialog, locale === locales[1] ? "Save comment" : "保存批注"));
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, p, label"));
        await line.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await trigger.and(page.locator(":focus")).waitFor();
        await trigger.press("Escape");
        await page.locator("[data-review-layout]").waitFor({ state: "hidden" });
      }
    }
  }
  assert.ok(contrast >= 4.5, "Diff comment text must meet text contrast requirements");
  console.log("Diff comment text minimum contrast " + contrast.toFixed(2) + ":1");

  const en = locales[1];
  await selectAppearance(page, current, en, "light");
  await resize(page, window, wide);
  await openReviewChanges(page);
  git("add", "module/" + amended);
  writeFileSync(join(project, amended), amendedText.replace("Footer", "Worktree-only item\nFooter"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const file = page.locator('[data-git-area="staged"] [data-git-file="module/' + amended + '"]');
  const fileToggle = file.locator("[data-git-diff-toggle]");
  const fileSelection = file.locator("[data-git-select-file]");
  await fileSelection.waitFor();
  if ((await fileToggle.getAttribute("aria-expanded")) === "true") await fileToggle.press("Enter");
  await fileSelection.press("Space");
  await fileSelection.and(file.getByRole("checkbox", { checked: true })).waitFor();
  assert.equal(await fileToggle.getAttribute("aria-expanded"), "false");
  await fileToggle.press("Enter");
  assert.equal(await fileToggle.getAttribute("aria-expanded"), "true");
  await fileSelection.and(file.getByRole("checkbox", { checked: true })).waitFor();
  await fileSelection.press("Space");
  await fileSelection.and(file.getByRole("checkbox", { checked: false })).waitFor();
  assert.equal(await fileToggle.getAttribute("aria-expanded"), "true");
  await verifyLiveDiffLayout(page, window, amended);
  writeFileSync(join(project, amended), amendedText);
  git("restore", "--staged", "--", "module/" + amended);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await file.waitFor({ state: "hidden" });
  const refreshed = page.locator('[data-git-area="unstaged"] [data-git-file="module/' + amended + '"]');
  await refreshed.locator('[data-diff-line="removed"]').filter({ hasText: "Old item" }).waitFor();
  const add = async (path, comment, select) => {
    const { trigger, dialog } = await openComment(path, en);
    await select(dialog);
    await dialog.getByRole("textbox", { name: "Comment", exact: true }).fill(comment);
    await button(dialog, "Save comment").press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await trigger.and(page.locator(":focus")).waitFor();
  };
  await add(amended, "Earlier wording", async dialog => {
    await button(dialog, "Select old line 2").click();
    await button(dialog, "Select new line 3").click({ modifiers: ["Shift"] });
    assert.equal(await dialog.locator("[data-git-annotation-row][aria-pressed='true']").count(), 3);
    await dialog.getByText("Old lines 2", { exact: true }).waitFor();
    await dialog.getByText("New lines 2–3", { exact: true }).waitFor();
  });
  await add(deleted, secondComment, async dialog => {
    const firstLine = button(dialog, "Select old line 1");
    await firstLine.and(page.locator(":focus")).waitFor();
    await firstLine.press("Shift+ArrowDown");
    await dialog.getByText("Old lines 1–2", { exact: true }).waitFor();
  });
  await add(deleted, "Remove this draft comment", async () => {});
  await button(page, "Review comments (3)…").click();
  const queue = page.getByRole("dialog", { name: "Diff comments" });
  await assertFits(queue);
  await button(queue, "Remove comment 3").click();
  await button(queue, "Edit comment 1").click();
  await queue.getByRole("textbox", { name: "Comment", exact: true }).fill(firstComment);
  await button(queue, "Save comment").click();
  await queue.getByText(firstComment, { exact: true }).waitFor();
  await assertFits(button(queue, "Add to draft"));
  await button(queue, "Add to draft").click();
  await queue.waitFor({ state: "hidden" });
  await editor(page).and(page.locator(":focus")).waitFor();
  await editor(page).getByText(amended + ":2–3", { exact: true }).waitFor();
  await editor(page).getByText(deleted + ":1–2", { exact: true }).waitFor();
  assert.ok((await editor(page).innerText()).startsWith(existingDraft));
  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(snapshot.sessionId, null);
  assert.equal(snapshot.composerId, opened.composerId);
  assert.equal(snapshot.composerDraft.filter(part => typeof part !== "string").length, 2);

  await page.reload();
  await editor(page).getByText(amended + ":2–3", { exact: true }).waitFor();
  await editor(page).press("Enter");
  const reply = await model.nextCompletion();
  const user = reply.input.messages.filter(message => message.role === "user");
  assert.equal(user.length, 1);
  const prompt = JSON.stringify(user[0].content);
  assert.ok(prompt.includes(existingDraft) && prompt.includes(firstComment) && prompt.includes(secondComment));
  assert.match(prompt, /old \\"notes # current\.txt\\" lines 2/);
  assert.match(prompt, /new \\"notes # current\.txt\\" lines 2–3/);
  assert.match(prompt, /old \\"obsolete\.txt\\" lines 1–2/);
  assert.ok(prompt.includes("- Old item") && prompt.includes("+ New item B") && prompt.includes("- Obsolete value"));
  assert.ok(!prompt.includes("Remove this draft comment") && !prompt.includes("module/notes"));
  reply.write({ content: "Received both diff comments." });
  reply.finish();
  await page.getByText("Received both diff comments.", { exact: true }).waitFor();
  const cite = page.getByRole("button", { name: amended + ":2–3", exact: true });
  await cite.click();
  await page.locator("[data-reference-line='2']").getByText("New item A", { exact: true }).waitFor();
  assert.equal(git("status", "--porcelain=v1"), before);
  const result = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(result.sessionId && result.messages.filter(message => message.role === "user").length === 1);
  return { project, amended };
}
