// @env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  button,
  narrow,
  openReviewChanges,
  resize,
  selectChangesScope,
  waitForProjectDraft,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

async function chooseDiffOption(page, changes, name) {
  const settings = changes.locator("[data-git-changes-toolbar] [data-diff-options]");
  const item = page.locator(`[data-diff-option="${name}"]`);
  await settings.press("Enter");
  await item.press("Enter");
  if (name !== "copy") await page.keyboard.press("Escape");
  await item.waitFor({ state: "hidden" });
  await settings.and(page.locator(":focus")).waitFor();
}

async function verifyComparisonDiffControls(page, changes, file) {
  const toolbar = changes.locator("[data-git-changes-toolbar]");
  const layout = toolbar.locator("[data-diff-layout-toggle]");
  const wrap = toolbar.locator("[data-diff-wrap-toggle]");
  const collapse = toolbar.locator("[data-diff-collapse]");
  const jump = toolbar.locator("[data-diff-jump]");
  const input = page.locator("[data-diff-jump-input]");
  const chooseOption = (name) => chooseDiffOption(page, changes, name);
  const focus = page.locator(":focus");
  const files = changes.locator("[data-git-file]");
  const diff = file.locator("[data-git-diff]");
  const toggle = file.locator("[data-git-diff-toggle]");
  await toggle.and(page.locator('[aria-expanded="true"]')).waitFor();
  const reviewed = file.locator("[data-diff-reviewed]");
  await reviewed.check();
  assert.equal(await layout.getAttribute("data-mode"), "auto");
  await collapse.and(page.locator('[data-action="collapse"]')).press("Enter");
  await collapse.and(page.locator('[data-action="expand"]')).waitFor();
  assert.equal(await files.locator('[data-git-diff-toggle][aria-expanded="true"]').count(), 0);
  await jump.press("Enter");
  await input.and(focus).press("Escape");
  await jump.and(focus).waitFor();
  await jump.press("Enter");
  await input.and(focus).fill("notes # current");
  await input.press("Enter");
  await toggle.and(focus).waitFor();
  await diff.locator('[data-diff-line="added"]').filter({ hasText: "Feature line thirty" }).waitFor();
  await diff.locator('[data-diff-layout="unified"]').first().waitFor();
  assert.ok(await reviewed.isChecked());
  await reviewed.uncheck();
  const comment = file.locator("[data-diff-comment]");
  await comment.press("Enter");
  const prompt = page.getByRole("dialog", { name: "Add file comment" });
  await prompt.getByRole("textbox", { name: "Comment" }).and(focus).press("Escape");
  await prompt.waitFor({ state: "hidden" });
  await comment.and(focus).waitFor();
  for (const mode of ["unified", "split"]) {
    await layout.press("Enter");
    await layout.and(page.locator(`[data-mode="${mode}"]`)).waitFor();
    await diff.locator(`[data-diff-layout="${mode}"]`).first().waitFor();
  }
  const left = diff.locator('[data-diff-side="before"]').first();
  const right = diff.locator('[data-diff-side="after"]').first();
  const [before, after] = await Promise.all([left.boundingBox(), right.boundingBox()]);
  assert.ok(before.x + before.width <= after.x + 1 && Math.abs(before.y - after.y) < 1);
  assert.ok(await right.evaluate((node) => node.scrollWidth > node.clientWidth));
  await wrap.press("Enter");
  await wrap.and(page.locator('[aria-pressed="true"]')).waitFor();
  await diff.locator('[data-diff-wrap="true"]').first().waitFor();
  assert.ok(await right.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await wrap.press("Enter");
  await layout.press("Enter");
  await layout.and(page.locator('[data-mode="auto"]')).waitFor();
  const gap = diff.locator('[data-git-context-gap="1"]');
  await gap.waitFor();
  await chooseOption("fullFile");
  await gap.waitFor({ state: "hidden" });
  await chooseOption("fullFile");
  await gap.waitFor();
  const word = diff.locator("[data-diff-word]").first();
  await word.waitFor();
  await chooseOption("wordDiff");
  await word.waitFor({ state: "hidden" });
  await chooseOption("wordDiff");
  await word.waitFor();
  await chooseOption("preview");
  const preview = file.locator("[data-diff-preview]");
  await preview.getByRole("heading", { name: "Feature header" }).waitFor();
  assert.match(await preview.innerText(), /Line 15/);
  assert.doesNotMatch(await preview.innerText(), /Staged-only wording|Unstaged-only wording/);
  await chooseOption("preview");
  await preview.waitFor({ state: "hidden" });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => { window.pilotCopiedPatch = text; };
  });
  try {
    await chooseOption("copy");
    await page.waitForFunction(() => Boolean(window.pilotCopiedPatch));
    const command = await page.evaluate(() => window.pilotCopiedPatch);
    assert.match(command, /git apply/);
    assert.match(command, /\+Feature line thirty/);
    assert.match(command, /GIT binary patch/);
    assert.doesNotMatch(command, /Staged-only wording|Unstaged-only wording/);
    await page.evaluate(() => { delete window.pilotCopiedPatch; });
    await file.locator("[data-diff-file-menu]").press("Enter");
    await page.locator('[data-diff-option="copy"]').press("Enter");
    await page.waitForFunction(() => Boolean(window.pilotCopiedPatch));
    const single = await page.evaluate(() => window.pilotCopiedPatch);
    assert.match(single, /\+Feature line thirty/);
    assert.equal(single.match(/^diff --git /gm)?.length, 1);
  } finally {
    await page.evaluate(() => {
      delete navigator.clipboard.writeText;
      delete window.pilotCopiedPatch;
    });
  }
  await collapse.and(page.locator('[data-action="collapse"]')).press("Enter");
  await collapse.and(page.locator('[data-action="expand"]')).press("Enter");
  await files.last().locator('[data-git-diff-toggle][aria-expanded="true"]').waitFor();
  assert.equal(await files.locator('[data-git-diff-toggle][aria-expanded="false"]').count(), 0);
}

export async function verifyGitComparison(page, window, app, project, alternate) {
  const git = (directory, ...args) => execFileSync("git", args, {
    cwd: directory, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  }).trim();
  const run = (...args) => git(project, ...args);
  const path = "资料/very-long-directory-name-for-the-desktop-review/notes # current.md";
  const pathParts = path.split("/");
  const notes = ["# Original header", ...Array.from({ length: 48 }, (_, index) => `Line ${index + 2}`)];
  notes[1] = "A long line shared by both revisions. ".repeat(6);
  const writeNotes = (lines) => writeFileSync(join(project, ...pathParts), lines.join("\n") + "\n");
  mkdirSync(join(project, ...pathParts.slice(0, -1)), { recursive: true });
  run("init", "-q", "--initial-branch=main");
  run("config", "user.name", "Pilot Desktop Test");
  run("config", "user.email", "pilot@example.invalid");
  run("config", "commit.gpgsign", "false");
  run("config", "core.autocrlf", "false");
  run("config", "core.quotePath", "false");
  writeNotes(notes);
  writeFileSync(join(project, "rename old.txt"), "The rename keeps this original content.\n");
  writeFileSync(join(project, "removed.txt"), "Removed from the feature branch.\n");
  writeFileSync(join(project, "binary.bin"), Buffer.from([0, 32, 40, 0]));
  run("add", ".");
  run("commit", "-qm", "Root review fixture");
  const root = run("rev-parse", "HEAD");
  writeFileSync(join(project, "main-only.txt"), "This base-only file is outside the comparison.\n");
  run("add", "main-only.txt");
  run("commit", "-qm", "Advance the base branch");
  run("update-ref", "refs/remotes/origin/main", "HEAD");
  run("switch", "-qc", "feature/review", root);
  notes[0] = "# Feature header";
  notes[29] = "Feature line thirty";
  writeNotes(notes);
  renameSync(join(project, "rename old.txt"), join(project, "rename new.txt"));
  unlinkSync(join(project, "removed.txt"));
  writeFileSync(join(project, "binary.bin"), Buffer.from([0, 64, 48, 0]));
  run("add", "-A");
  run("commit", "-qm", "Feature review fixture");
  run("worktree", "add", "-qb", "feature/alternate", alternate, root);
  writeFileSync(join(alternate, "alternate-only.txt"), "The second worktree introduces this line.\n");
  git(alternate, "add", "alternate-only.txt");
  git(alternate, "commit", "-qm", "Alternate worktree fixture");
  run("merge", "--no-ff", "-qm", "Merge alternate fixture", "feature/alternate");
  const emptyTree = run("mktree");
  run("branch", "unrelated", run("commit-tree", "-m", "Disconnected fixture", emptyTree));
  notes[39] = "Staged-only wording";
  writeNotes(notes);
  run("add", "--", path);
  notes[44] = "Unstaged-only wording";
  writeNotes(notes);

  const snapshot = (directory) => ({
    head: git(directory, "rev-parse", "HEAD"),
    status: git(directory, "status", "--porcelain=v1", "-z"),
    index: readFileSync(git(directory, "rev-parse", "--path-format=absolute", "--git-path", "index")),
    patch: git(directory, "diff", "--binary", "--no-ext-diff"),
  });
  const before = snapshot(project);
  const beforeAlternate = snapshot(alternate);
  const openProject = async (directory) => {
    await app.evaluate(({ dialog }, folder) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original;
        return { canceled: false, filePaths: [folder] };
      };
    }, directory);
    await page.evaluate(() => window.pi.sessionSelectProject("en"));
    await waitForProjectDraft(page, directory);
    await openReviewChanges(page);
  };
  const changes = page.locator("[data-git-changes]:visible");
  const scope = changes.locator("[data-changes-scope]");
  const picker = page.getByRole("dialog");
  const openPicker = async (kind) => {
    await scope.press("Enter");
    await page.locator(`[data-changes-range-option="compare-${kind}"]`).press("Enter");
    await picker.getByRole("searchbox").and(page.locator(":focus")).waitFor();
  };
  const choose = async (query, name) => {
    const search = picker.getByRole("searchbox");
    await search.fill(query);
    const choice = picker.getByRole("button", { name, exact: typeof name === "string" })
      .and(picker.locator("[data-git-comparison-option]"));
    await choice.waitFor();
    await search.press("ArrowDown");
    await choice.and(page.locator(":focus")).waitFor();
    await choice.press("Enter");
    await picker.waitFor({ state: "hidden" });
  };
  const checkFiles = async (expected) => {
    const files = changes.locator("[data-git-file]");
    await files.last().waitFor();
    assert.deepEqual(await files.evaluateAll((rows) => rows.map((row) => row.dataset.gitFile).sort()), expected.toSorted());
  };
  const row = (name) => changes.locator(`[data-git-file="${name}"]`);
  const showDiff = async (file, text) => {
    const toggle = file.locator("[data-git-diff-toggle]");
    await toggle.scrollIntoViewIfNeeded();
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.press("Enter");
    const diff = file.locator("[data-git-diff]");
    await diff.filter({ hasText: text }).waitFor();
    return diff;
  };
  const expandContext = async (diff, gapIndex, direction, line, text) => {
    const gap = diff.locator(`[data-git-context-gap="${gapIndex}"]`);
    const added = diff.locator(`[data-git-context-line="${line}"]`);
    await added.waitFor({ state: "hidden" });
    await gap.locator(`[data-git-context-expand="${direction}"]`).press("Enter");
    await added.filter({ hasText: text }).waitFor();
    return gap;
  };

  await page.evaluate(() => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
  });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await openProject(project);
  const staged = changes.locator('[data-git-area="staged"]').locator(`[data-git-file="${path}"]`);
  const unstaged = changes.locator('[data-git-area="unstaged"]').locator(`[data-git-file="${path}"]`);
  const stagedDiff = await showDiff(staged, "Staged-only wording");
  const unstagedDiff = await showDiff(unstaged, "Unstaged-only wording");
  const stagedHunk = stagedDiff.locator('[data-git-select-hunk="0"]');
  await stagedHunk.check();
  await expandContext(stagedDiff, 1, "forward", 45, "Line 45");
  assert.ok(await stagedHunk.isChecked());
  assert.doesNotMatch(await stagedDiff.innerText(), /Unstaged-only wording/);
  await expandContext(unstagedDiff, 0, "backward", 40, "Staged-only wording");
  assert.ok(await stagedHunk.isChecked());
  await changes.locator("[data-diff-jump]").press("Enter");
  const input = page.locator("[data-diff-jump-input]");
  await input.and(page.locator(":focus")).fill("notes # current");
  const matches = page.getByRole("listbox").getByRole("option");
  assert.equal(await matches.count(), 2);
  await input.press("ArrowDown");
  await matches.last().and(page.locator('[aria-selected="true"]')).waitFor();
  await input.press("Enter");
  await unstaged.locator("[data-git-diff-toggle]:focus").waitFor();
  await chooseDiffOption(page, changes, "preview");
  const stagedPreview = stagedDiff.locator("[data-diff-preview]");
  const worktreePreview = unstagedDiff.locator("[data-diff-preview]");
  await stagedPreview.filter({ hasText: "Staged-only wording" }).waitFor();
  assert.doesNotMatch(await stagedPreview.innerText(), /Unstaged-only wording/);
  await worktreePreview.filter({ hasText: "Unstaged-only wording" }).waitFor();
  assert.match(await worktreePreview.innerText(), /Staged-only wording/);
  await chooseDiffOption(page, changes, "preview");
  assert.ok(await stagedHunk.isChecked());
  await openPicker("branch");
  await picker.getByRole("searchbox").press("Escape");
  await picker.waitFor({ state: "hidden" });
  await scope.and(page.locator(":focus")).waitFor();
  await openPicker("branch");
  await choose("origin/main", "origin/main");
  const directory = (value) => changes.locator("[data-git-comparison-directory]").and(page.locator(`[title=${JSON.stringify(value)}]`));
  await directory(project).waitFor();
  await checkFiles([path, "alternate-only.txt", "binary.bin", "removed.txt", "rename new.txt"]);
  await changes.locator("[data-git-select-file]").waitFor({ state: "hidden" });
  await button(changes, "Preview commit").waitFor({ state: "hidden" });
  assert.match((await row(path).innerText()).replace(/\s/g, ""), /\+2[−-]2/);
  await verifyComparisonDiffControls(page, changes, row(path));
  const notesDiff = await showDiff(row(path), "Feature line thirty");
  await notesDiff.locator('[data-diff-line="added"]').filter({ hasText: "Feature line thirty" }).waitFor();
  assert.doesNotMatch(await notesDiff.innerText(), /Staged-only wording|Unstaged-only wording/);
  const gap = await expandContext(notesDiff, 1, "forward", 5, "Line 5");
  const collapse = gap.locator("[data-git-context-collapse]");
  await collapse.and(page.locator(":focus")).waitFor();
  await collapse.press("Enter");
  await notesDiff.locator('[data-git-context-line="5"]').waitFor({ state: "hidden" });
  await gap.locator('[data-git-context-expand="forward"]').and(page.locator(":focus")).waitFor();
  await notesDiff.locator('[data-diff-open-file-line="30"]').press("Enter");
  await page.locator('[data-reference-line="30"]').getByText("Feature line thirty", { exact: true }).waitFor();
  await openReviewChanges(page);
  await showDiff(row("binary.bin"), /Binary files/);
  await showDiff(row("removed.txt"), "Removed from the feature branch.");
  await showDiff(row("rename new.txt"), /rename from rename old\.txt/);

  await resize(page, window, narrow, 1.5);
  await waitForReviewTransition(page.locator('[data-review-layout][data-open="true"]'));
  const assertComparisonControlsFit = async () => {
    await assertFits(scope);
    await assertFits(changes.locator("[data-git-comparison-change]"));
    await assertFits(changes.locator("[data-diff-options]"));
    await assertFits(changes.locator("[data-diff-layout-toggle]"));
    await assertFits(changes.locator("[data-git-changes-tree-toggle]"));
  };
  await assertComparisonControlsFit();
  await openPicker("commit");
  const commitSearch = picker.getByRole("searchbox");
  for (const length of [40, 64]) {
    const id = "0".repeat(length);
    await commitSearch.fill(id);
    const exact = picker.locator('[data-git-comparison-option][title="' + id + '"]');
    await exact.waitFor();
    await commitSearch.press("ArrowDown");
    await exact.and(page.locator(":focus")).waitFor();
    await page.keyboard.press("ArrowUp");
    await commitSearch.and(page.locator(":focus")).waitFor();
  }
  await choose("Root review fixture", /Root review fixture/);
  await changes.getByText("Root commit compared with the empty tree", { exact: true }).waitFor();
  await assertComparisonControlsFit();
  await checkFiles([path, "binary.bin", "removed.txt", "rename old.txt"]);
  await changes.locator("[data-git-comparison-change]").press("Enter");
  await picker.getByRole("searchbox").and(page.locator(":focus")).waitFor();
  await choose("Merge alternate fixture", /Merge alternate fixture/);
  await changes.getByText("Merge commit compared with its first parent", { exact: true }).waitFor();
  await checkFiles(["alternate-only.txt"]);
  await openPicker("branch");
  await choose("unrelated", "unrelated");
  await changes.getByRole("alert").filter({ hasText: "The current branch and base branch have no common ancestor." }).waitFor();

  await resize(page, window, wide);
  await openProject(alternate);
  await openPicker("branch");
  await choose("main", "main");
  await directory(alternate).waitFor();
  await checkFiles(["alternate-only.txt"]);
  await openProject(project);
  if (await scope.getAttribute("data-changes-range") !== "live") await selectChangesScope(page, "Uncommitted");
  await staged.waitFor();
  await unstaged.waitFor();
  assert.deepEqual(snapshot(project), before);
  assert.deepEqual(snapshot(alternate), beforeAlternate);
}
