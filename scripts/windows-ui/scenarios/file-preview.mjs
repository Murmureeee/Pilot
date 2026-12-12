// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  assertReviewToolbarOrder,
  button,
  locales,
  narrow,
  resize,
  searchReviewFile,
  selectAppearance,
  waitForProjectDraft,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

async function verifyMarkdownFileViews(page, window, project, reveal) {
  const doc = "fixture-markdown.md";
  const other = "fixture-markdown-other.markdown";
  const title = "Preview fixture heading";
  const fence = String.fromCharCode(96).repeat(3);
  const contents = [
    "# " + title, "", "| Setting | Value |", "| --- | --- |", "| Engine | Pilot |", "",
    fence + "ts", "const answer = 42;", fence, "",
    "[Read the related file](./fixture-markdown-other.markdown)", "",
    ...Array.from({ length: 75 }, (_, index) => "Preview paragraph " + (index + 1) + ".\n"),
    "## End of preview fixture",
  ].join("\n");
  writeFileSync(join(project, doc), contents);
  writeFileSync(join(project, other), "# Other Markdown file\n");

  const review = page.locator('[data-review-layout][data-open="true"]');
  const panel = review.getByRole("tabpanel");
  const mode = panel.getByRole("button", { name: "Markdown view", exact: true })
    .and(panel.locator("[data-workspace-markdown-view]"));
  const source = panel.locator("[data-workspace-file-scroll]");
  const preview = panel.locator("[data-workspace-markdown-preview]");
  const tab = review.locator('[data-review-file="' + doc + '"]');
  const item = (name) => page.getByRole("menuitemradio", { name, exact: true });
  const choose = async (name) => {
    await mode.press("Enter");
    await item(name).press("Enter");
    await mode.and(page.locator(":focus")).waitFor();
  };
  const checkMode = async (name) => {
    await mode.press("Enter");
    await item(name).and(page.getByRole("menuitemradio", { checked: true })).waitFor();
    await page.keyboard.press("Escape");
    await mode.and(page.locator(":focus")).waitFor();
  };
  const position = (viewport) => viewport.evaluate((node) => node.scrollTop);
  const layout = () => Promise.all([source.boundingBox(), preview.boundingBox()]);

  await searchReviewFile(page, review, doc);
  await source.getByText(title).waitFor();
  await preview.waitFor({ state: "hidden" });
  await checkMode("Source code");
  const treeToggle = button(panel, "File tree");
  if ((await treeToggle.getAttribute("aria-expanded")) === "true") await treeToggle.press("Enter");
  await source.evaluate(async (node) => {
    node.scrollTop = 220;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  const sourceOffset = await position(source);
  assert.ok(sourceOffset > 0, "The Markdown source fixture should scroll");

  await choose("Preview");
  await source.waitFor({ state: "hidden" });
  await preview.getByRole("heading", { name: title, exact: true }).waitFor();
  await preview.getByRole("table").getByRole("cell", { name: "Pilot", exact: true }).waitFor();
  await preview.locator("pre").filter({ hasText: /answer\s*=\s*42/ }).waitFor();
  const related = preview.getByRole("button", { name: "Read the related file", exact: true })
    .or(preview.getByRole("link", { name: "Read the related file", exact: true }));
  await related.press("Enter");
  await review.locator('[data-review-file="' + other + '"][aria-selected="true"]').waitFor();
  await source.getByText("Other Markdown file").waitFor();
  await checkMode("Source code");

  await tab.press("Enter");
  await checkMode("Preview");
  await preview.getByRole("heading", { name: "End of preview fixture", exact: true }).scrollIntoViewIfNeeded();
  const previewOffset = await position(preview);
  assert.ok(previewOffset > 0, "The rendered Markdown fixture should scroll");
  await choose("Side by side");
  await source.waitFor();
  await preview.waitFor();
  const [wideSource, widePreview] = await layout();
  assert.ok(wideSource.x + wideSource.width <= widePreview.x + 1 &&
    Math.abs(wideSource.y - widePreview.y) <= 1, "Wide Markdown should put source and preview in columns");
  assert.ok(Math.abs((await position(source)) - sourceOffset) <= 1);
  assert.ok(Math.abs((await position(preview)) - previewOffset) <= 1);

  await resize(page, window, narrow, 1.5);
  await review.and(page.locator('[data-review-layout="overlay"]')).waitFor();
  await page.waitForFunction(() => {
    const split = document.querySelector('[data-review-layout="overlay"][data-open="true"] [data-markdown-split]');
    const source = split?.querySelector("[data-workspace-file-scroll]")?.getBoundingClientRect();
    const preview = split?.querySelector("[data-workspace-markdown-preview]")?.getBoundingClientRect();
    return source && preview && source.height > 0 && preview.height > 0 &&
      source.bottom <= preview.top + 1 && Math.abs(source.left - preview.left) <= 1;
  });
  await assertFits(mode);
  await choose("Preview");
  await button(panel, "More actions").press("Enter");
  await page.getByRole("menuitem", { name: "Go to line" }).press("Enter");
  const lineDialog = page.getByRole("dialog", { name: "Go to line" });
  await lineDialog.getByRole("spinbutton").fill("100");
  await button(lineDialog, "Go to line").press("Enter");
  await source.locator('[data-reference-line="100"]').waitFor();
  await source.and(page.locator(":focus")).waitFor();
  await preview.waitFor({ state: "hidden" });
  await checkMode("Source code");

  await choose("Preview");
  await resize(page, window, wide);
  const { sessionId } = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(sessionId);
  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), project);
  await waitForProjectDraft(page, project);
  await reveal();
  await searchReviewFile(page, review, doc);
  await checkMode("Source code");
  await page.locator('[data-session-id="' + sessionId + '"]').click();
  await waitForDesktopState(() => page.evaluate(async (id) => (await window.pi.getSnapshot()).sessionId === id, sessionId));
  await reveal();
  await tab.and(page.getByRole("tab", { selected: true })).waitFor();
  await checkMode("Preview");

  await selectAppearance(page, locales[1], locales[0], "light");
  await reveal();
  await preview.getByRole("heading", { name: title, exact: true }).waitFor();
  const chineseMode = button(panel, "Markdown 视图");
  await chineseMode.press("Enter");
  await item("预览").and(page.getByRole("menuitemradio", { checked: true })).waitFor();
  await item("并排显示").press("Enter");
  await chineseMode.and(page.locator(":focus")).waitFor();
  await source.waitFor();
  await preview.waitFor();
}

async function verifyFileBreadcrumb(page, window, review) {
  const original = "references/nested/notes.txt";
  const appendix = "references/nested/appendix.txt";
  const longParent = "workspace-layout";
  const longFolder = longParent + "/release-notes";
  const longFile = longFolder + "/release-notes.md";
  const tab = (path) => review.locator(`[data-review-file="${path}"]`);
  const activeTab = review.getByRole("tab", { selected: true });
  const pathBar = review.getByRole("tabpanel").locator("[data-workspace-file-breadcrumb]");
  const segment = (path) => pathBar.locator(`[data-workspace-breadcrumb-segment="${path}"]`);
  const popup = page.locator("[data-workspace-breadcrumb-popover]:visible");
  const file = (path) => popup.locator(`[data-reference-entry="${path}"]`);
  const folder = (path) => popup.locator(`[data-reference-directory="${path}"]`);
  const opened = page.locator('[aria-expanded="true"]');
  const currentRow = page.locator('[aria-current="true"][data-workspace-breadcrumb-current]');
  const waitForCurrentRowInView = async (row) => {
    const target = await row.elementHandle();
    await page.waitForFunction((element) => {
      const scroller = element.closest("[data-workspace-breadcrumb-popover]");
      if (!scroller || scroller.scrollTop <= 0) return false;
      const top = scroller.getBoundingClientRect().top + scroller.clientTop;
      const item = element.getBoundingClientRect();
      return item.top >= top - 1 && item.bottom <= top + scroller.clientHeight + 1;
    }, target);
  };

  await resize(page, window, wide);
  await searchReviewFile(page, review, original);
  const closeButton = tab(original).locator("..").locator("[data-review-close-tab]");
  const closeLabel = await closeButton.getAttribute("aria-label");
  assert.match(closeLabel ?? "", /notes\.txt/);
  await closeButton.hover();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await closeButton.getAttribute("title"), null);
  assert.equal(await closeButton.getAttribute("aria-describedby"), null);
  assert.equal(
    await page.locator('[data-slot="tooltip-content"]:visible').filter({ hasText: closeLabel }).count(),
    0,
  );
  await page.mouse.move(0, 0);
  await segment(".").click();
  await popup.and(page.locator('[data-workspace-breadcrumb-popover="."]')).waitFor();
  await file("notes.txt").waitFor();
  await folder("examples").waitFor();
  await folder("references").waitFor();
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await segment(".").and(page.locator(":focus")).waitFor();

  const nested = "references/nested";
  await segment(".").click();
  await segment(".").and(opened).waitFor();
  await segment("references").click();
  await segment("references").and(opened).waitFor();
  await folder("references").and(opened).and(currentRow).waitFor();
  await segment(nested).click();
  await segment(nested).and(opened).waitFor();
  await popup.and(page.locator('[data-workspace-breadcrumb-popover="references"]')).waitFor();
  const currentFolder = folder(nested).and(opened).and(currentRow);
  await currentFolder.waitFor();
  await waitForCurrentRowInView(currentFolder);
  await file("references/summary.txt").waitFor();
  await file(original).waitFor();
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await segment(nested).and(page.locator(":focus")).waitFor();

  await resize(page, window, narrow, 1.5);
  await review.and(page.locator('[data-review-layout="overlay"]')).waitFor();
  await segment(original).press("Enter");
  await popup.and(page.locator('[data-workspace-breadcrumb-popover="references/nested"]')).waitFor();
  await assertFits(popup);
  const current = file(original).and(currentRow);
  await current.waitFor();
  assert.ok(await current.isDisabled(), "The open file should be marked and disabled in its parent listing");
  await waitForCurrentRowInView(current);
  assert.equal(await tab(appendix).count(), 0);
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await segment(original).and(page.locator(":focus")).waitFor();
  await segment(original).press("Enter");
  await file(appendix).press("Enter");
  await popup.waitFor({ state: "hidden" });
  await tab(appendix).and(activeTab).waitFor();
  await segment(appendix).press("Enter");
  await file(original).press("Enter");
  await popup.waitFor({ state: "hidden" });
  await tab(original).and(activeTab).waitFor();
  assert.equal(await tab(original).count(), 1, "Breadcrumb navigation should reuse the existing file tab");

  await resize(page, window, { width: 880, height: 580 });
  if ((await review.getAttribute("data-review-layout")) === "split") {
    await review.locator("[data-review-full-width]").press("Enter");
  }
  await waitForReviewTransition(review);
  await searchReviewFile(page, review, longFile);
  const overflow = pathBar.locator("[data-workspace-breadcrumb-overflow]");
  await overflow.waitFor({ state: "hidden" });
  assert.deepEqual(
    await pathBar.locator("[data-workspace-breadcrumb-separator]:visible").allTextContents(),
    ["/", "/", "/"],
  );
  assert.equal(await pathBar.locator("[data-workspace-file-icon]").count(), 0);
  for (const path of [".", longParent, longFolder, longFile]) {
    await assertFits(segment(path));
    await segment(path).evaluate((control) => {
      const pathBar = control.closest("[data-workspace-file-breadcrumb]");
      const rect = control.getBoundingClientRect();
      for (let parent = control.parentElement; parent; parent = parent.parentElement) {
        const bounds = parent.getBoundingClientRect();
        const clipped = getComputedStyle(parent).overflowX !== "visible";
        if (clipped && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) {
          throw new Error("A breadcrumb segment is clipped even though the path fits");
        }
        if (parent === pathBar) break;
      }
      const label = control.querySelector("[dir]");
      if (label && label.scrollWidth > label.clientWidth + 1) {
        throw new Error("A breadcrumb label is truncated even though the path fits");
      }
    });
  }

  await resize(page, window, narrow, 1.5);
  await assertFits(overflow);
  await segment(".").waitFor();
  await segment(longFile).waitFor();
  await segment(longParent).waitFor({ state: "hidden" });
  await overflow.press("Enter");
  const overflowList = page.locator("[data-workspace-breadcrumb-overflow-list]:visible");
  await assertFits(overflowList);
  await overflowList.locator(`[data-workspace-breadcrumb-segment="${longParent}"]`).press("Enter");
  await popup.and(page.locator('[data-workspace-breadcrumb-popover="."]')).waitFor();
  await folder(longParent).and(page.locator('[aria-expanded="true"]')).waitFor();
  await folder(longFolder).waitFor();
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await overflow.and(page.locator(":focus")).waitFor();

  await resize(page, window, wide);
  await overflow.waitFor({ state: "hidden" });
  await segment(longParent).waitFor();
}

export async function verifyReviewFilePresentation(page, window, project) {
  const files = [
    ["fixture-appearance.ts", "_typescript",
      "export const first: string = 'themed';\n" + "// preview context\n".repeat(76) +
      "export const last: number = 123;\n"],
    ["fixture-appearance.tsx", "_react", "export const Logo = () => <span>Pilot</span>;\n"],
    ["fixture-appearance.json", "_json", '{"name":"Pilot","active":true,"version":9}\n'],
    ["fixture-appearance.yaml", "_yml", "active: true\n"],
    ["fixture-appearance.md", "_markdown", "# File icons\n"],
    [".gitignore", "_git", "*.local\n"],
    ["css.d.ts", "_typescript", 'declare module "*.css";\n'],
    ["tsconfig.json", "_tsconfig", "{}\n"],
    ["Dockerfile", "_docker", "FROM scratch\n"],
    ["fixture-appearance.rs", "_rust", "fn main() {}\n"],
    ["fixture-appearance.raw", "_default", "Generic file\n"],
  ];
  for (const [path, , content] of files) writeFileSync(join(project, path), content);

  const en = locales[1];
  const review = page.locator('[data-review-layout][data-open="true"]');
  const reveal = async () => {
    if (!(await review.count())) await page.locator("#review-trigger").click();
    await review.waitFor();
    await waitForReviewTransition(review);
  };
  const tab = (path) => review.locator('[data-review-file="' + path + '"]');
  const viewport = review.getByRole("tabpanel").locator("[data-workspace-file-scroll]");
  const tsPath = files[0][0];
  const jsonPath = files[2][0];
  const colors = async (path) => {
    await tab(path).press("Enter");
    const tokens = viewport.locator("[data-workspace-file-highlighted]")
      .locator("span[style*='--shiki-light'][style*='--shiki-dark']");
    await tokens.first().waitFor();
    const actual = await tokens.evaluateAll((spans) =>
      [...new Set(spans.map((span) => getComputedStyle(span).color))].sort(),
    );
    assert.ok(actual.length >= 2, path + " should display multiple syntax colors");
    return actual;
  };

  await selectAppearance(page, en, en, "light");
  await reveal();
  for (const [path, icon] of files) {
    await searchReviewFile(page, review, path, icon);
    await tab(path).locator(`[data-workspace-file-icon="${icon}"]`).waitFor();
  }
  await viewport.getByText("Generic file", { exact: true }).waitFor();
  assert.equal(await viewport.locator("[data-workspace-file-highlighted]").count(), 0);
  assert.equal(await review.locator("[data-workspace-markdown-view]").count(), 0);
  const iconColors = () => tab(tsPath).or(tab(jsonPath)).locator("[data-workspace-file-icon]")
    .evaluateAll(async (icons) => {
      await document.fonts.ready;
      if (![...document.fonts].some((font) => font.family.replaceAll('"', "") === "Seti File Icons" && font.status === "loaded"))
        throw new Error("Bundled Seti font did not load");
      return icons.map((icon) => getComputedStyle(icon).color);
    });
  const lightIcons = await iconColors();
  assert.equal(new Set(lightIcons).size, 2, "File types should use distinct icon colors");

  await review.locator("[data-review-full-width]").press("Enter");
  await review.and(page.locator('[data-review-layout="full"]')).waitFor();
  await waitForReviewTransition(review);
  const filePanel = review.getByRole("tabpanel").locator('[data-workspace-file-layout="side"]');
  await filePanel.waitFor();
  const tree = filePanel.locator("[data-workspace-file-tree]");
  const header = filePanel.locator("[data-review-page-toolbar]");
  const treeToggle = header.locator("[data-review-page-tree-toggle]").and(button(header, "File tree"));
  const filter = tree.getByRole("searchbox", { name: "Filter files", exact: true });
  await assertReviewToolbarOrder(header);
  if ((await treeToggle.getAttribute("aria-expanded")) === "true") {
    await treeToggle.press("Enter");
    await tree.waitFor({ state: "hidden" });
  }
  await treeToggle.press("Enter");
  await filter.and(page.locator(":focus")).waitFor();
  assert.equal(await treeToggle.getAttribute("aria-expanded"), "true");
  const breadcrumb = header.locator("[data-workspace-file-breadcrumb]");
  const editorButton = button(header, "Open in editor");
  const moreActions = button(header, "More actions");
  const headerBounds = await Promise.all([breadcrumb, editorButton, moreActions, treeToggle]
    .map(async (control) => {
      await assertFits(control);
      return control.boundingBox();
    }));
  assert.ok(headerBounds.every((bounds, index) =>
    index === 0 || headerBounds[index - 1].x + headerBounds[index - 1].width <= bounds.x + 1
  ), "The file path should precede the actions and the tree toggle should be farthest right");
  await treeToggle.hover();
  await page.locator('[data-slot="tooltip-content"]').getByText("Hide file tree", { exact: true }).waitFor();
  await page.mouse.move(0, 0);
  await filter.clear();
  const folders = [button(tree, "references"), button(tree, "examples")];
  for (const folder of folders) {
    if ((await folder.getAttribute("aria-expanded")) === "false") await folder.press("Enter");
    await folder.and(page.locator('[aria-expanded="true"]')).waitFor();
  }
  const currentFile = tree.locator('[data-reference-entry][aria-current="true"]:visible');
  for (const path of ["references/summary.txt", "examples/example.ts"]) {
    const row = tree.locator(`[data-reference-entry="${path}"]:visible`);
    await row.press("Enter");
    await row.and(currentFile).waitFor();
    await filter.focus();
    await page.mouse.move(0, 0);
    assert.equal(await currentFile.count(), 1);
    for (const folder of folders) {
      assert.equal(await folder.getAttribute("aria-expanded"), "true");
      const background = await folder.evaluate(async (element) => {
        await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
        return getComputedStyle(element).backgroundColor;
      });
      assert.equal(background, "rgba(0, 0, 0, 0)", "Expanded directories should keep a clear background");
    }
    const highlighted = await tree.locator("[data-reference-entry]:visible").evaluateAll(async (rows) => {
      const animations = rows.flatMap((element) => element.getAnimations());
      await Promise.allSettled(animations.map((animation) => animation.finished));
      return rows
        .filter((element) => getComputedStyle(element).backgroundColor !== "rgba(0, 0, 0, 0)")
        .map((element) => element.getAttribute("data-reference-entry"));
    });
    assert.deepEqual(highlighted, [path], "Only the current file should keep the selected background");
  }
  for (const [path, icon] of files) {
    await filter.fill(path);
    await tree.locator(`[data-reference-entry="${path}"]:visible [data-workspace-file-icon="${icon}"]`).waitFor();
  }
  const locateFile = button(tree, "Locate current file in file tree");
  await assertFits(locateFile);
  await locateFile.press("Enter");
  await currentFile.and(page.locator(":focus-visible")).waitFor();
  assert.equal(await filter.inputValue(), "");

  const lightJson = await colors(jsonPath);
  const lightTs = await colors(tsPath);
  const tsPanel = review.getByRole("tabpanel", { name: tsPath, exact: true });
  await button(tsPanel, "More actions").press("Enter");
  await page.getByRole("menuitem", { name: "Go to line" }).press("Enter");
  const lineDialog = page.getByRole("dialog", { name: "Go to line" });
  await lineDialog.getByRole("spinbutton").fill("78");
  await button(lineDialog, "Go to line").press("Enter");
  const last = viewport.locator('[data-reference-line="78"]');
  await last.getByText("last", { exact: true }).waitFor();
  await viewport.and(page.locator(":focus")).waitFor();
  const before = await viewport.evaluate((node) => node.scrollTop);
  assert.ok(before > 0, "Go to line should scroll highlighted TypeScript");

  await selectAppearance(page, en, en, "dark");
  await reveal();
  assert.notDeepEqual(await iconColors(), lightIcons, "File icon colors should follow the theme");
  assert.notDeepEqual(await colors(jsonPath), lightJson, "JSON syntax colors should follow the app theme");
  assert.notDeepEqual(await colors(tsPath), lightTs, "TypeScript syntax colors should follow the app theme");
  await last.getByText("last", { exact: true }).waitFor();
  await last.evaluate((line) => {
    const scroller = line.closest("[data-workspace-file-scroll]");
    const rect = line.getBoundingClientRect();
    const bounds = scroller.getBoundingClientRect();
    if (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1)
      throw new Error("Highlighted line is outside the file viewport after switching theme and tabs");
  });
  assert.ok(Math.abs((await viewport.evaluate((node) => node.scrollTop)) - before) <= 1);
  await selectAppearance(page, en, locales[0], "dark");
  await reveal();
  const localizedLocate = button(tree, "在文件树中定位已打开的文件");
  await assertFits(localizedLocate);
  await localizedLocate.hover();
  await page.locator('[data-slot="tooltip-content"]').getByText("在文件树中定位已打开的文件", { exact: true }).waitFor();
  await localizedLocate.click();
  await currentFile.and(page.locator(":focus")).waitFor();
  await selectAppearance(page, locales[0], en, "dark");
  await reveal();
  await verifyFileBreadcrumb(page, window, review);
  await verifyMarkdownFileViews(page, window, project, reveal);
}
