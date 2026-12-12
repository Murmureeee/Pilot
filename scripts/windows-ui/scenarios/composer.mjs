// @env node
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  assertFits,
  assertFocusedSetting,
  button,
  choosePalette,
  chooseSlash,
  editor,
  locales,
  narrow,
  resize,
  selectAppearance,
  send,
  sendTool,
  templateName,
  waitForProjectDraft,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

const templateCommand = "/prompt-" + templateName;
const templateText = "Check {{file}} against {{rule}} and summarize {{file}}.";

async function assertComposerSuggestionAlignment(page) {
  const popup = page.locator("[data-composer-suggestions]");
  await popup.waitFor();
  await page.waitForFunction(() => {
    const popupBounds = document.querySelector("[data-composer-suggestions]")?.getBoundingClientRect();
    const composer = document.querySelector("[data-composer-file-drop]")?.getBoundingClientRect();
    if (!popupBounds || !composer || !popupBounds.height) return false;
    const gap = composer.top - popupBounds.bottom;
    return gap >= -1 && gap <= 12 &&
      Math.abs(popupBounds.left - composer.left) <= 1 &&
      Math.abs(popupBounds.right - composer.right) <= 1;
  });
  await assertFits(popup);
}

async function assertComposerSuggestionRow(row, title, detail, iconSelector) {
  await row.waitFor();
  const layout = await row.evaluate((element, { title, detail, iconSelector }) => {
    const name = element.querySelector("[data-composer-suggestion-label]");
    const secondary = element.querySelector("[data-composer-suggestion-detail]");
    const icon = element.querySelector(iconSelector);
    const centerY = (node) => {
      const bounds = node.getBoundingClientRect();
      return bounds.top + bounds.height / 2;
    };
    if (name?.getAttribute("title") !== title || secondary?.getAttribute("title") !== detail || !icon) return null;
    const styles = getComputedStyle(secondary);
    return {
      horizontal: icon.getBoundingClientRect().right <= name.getBoundingClientRect().left &&
        name.getBoundingClientRect().right <= secondary.getBoundingClientRect().left,
      aligned: Math.abs(centerY(icon) - centerY(name)) <= 2 &&
        Math.abs(centerY(name) - centerY(secondary)) <= 2,
      detailColor: styles.color,
      titleColor: getComputedStyle(name).color,
      wraps: styles.whiteSpace !== "nowrap",
      ellipsis: styles.textOverflow === "ellipsis",
      clipped: secondary.scrollWidth > secondary.clientWidth,
    };
  }, { title, detail, iconSelector });
  assert.ok(layout, "Each suggestion shows the expected icon, name and secondary text");
  assert.ok(layout.horizontal && layout.aligned, "Suggestion content shares a single line");
  assert.notEqual(layout.detailColor, layout.titleColor, "Suggestion detail uses muted text");
  assert.ok(!layout.wraps && layout.ellipsis, "Long suggestion details truncate on one line");
  return layout.clipped;
}

export async function verifyComposerSuggestions(page, window, project) {
  const firstName = "anchor-one.md";
  const secondName = "anchor-two.ts";
  const folders = ["documentation-with-long-name", "workspace-with-a-long-directory-name", "more-nested-reference-notes"];
  mkdirSync(join(project, ...folders), { recursive: true });
  for (const file of [firstName, secondName]) writeFileSync(join(project, ...folders, file), "\n");
  const firstPath = [...folders, firstName].join("/");
  const secondPath = [...folders, secondName].join("/");
  const field = editor(page);
  const en = locales[1];
  const zh = locales[0];
  await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
  await waitForProjectDraft(page, project);
  await selectAppearance(page, zh, en, "light");
  const mentions = page.getByRole("listbox", { name: "Mention a resource", exact: true });
  const actions = page.getByRole("listbox", { name: "Actions", exact: true });
  const fileOption = (name) => mentions.getByRole("option").filter({
    has: page.getByText(name, { exact: true }),
  });
  const init = actions.getByRole("option").filter({
    has: page.getByText("Generate project instructions", { exact: true }),
  });

  for (const [size, zoom, theme] of [[wide, 1, "light"], [narrow, 1, "dark"], [narrow, 1.5, "light"]]) {
    await resize(page, window, size, zoom);
    await selectAppearance(page, en, en, theme);
    await field.fill("Previous line\nInspect these notes: @anchor");
    await field.press("End");
    const first = fileOption(firstName);
    const second = fileOption(secondName);
    const clipped = await assertComposerSuggestionRow(first, firstName, firstPath, '[data-workspace-file-icon="_markdown"]');
    await assertComposerSuggestionRow(second, secondName, secondPath, '[data-workspace-file-icon="_typescript"]');
    if (zoom === 1.5) assert.ok(clipped, "The narrow composer truncates a long relative path");
    await assertComposerSuggestionAlignment(page);
    if (size === wide) {
      await resize(page, window, narrow);
      await assertComposerSuggestionAlignment(page);
      assert.ok(await assertComposerSuggestionRow(first, firstName, firstPath, '[data-workspace-file-icon="_markdown"]'));
    }
    await field.press("ArrowDown");
    assert.equal(await second.getAttribute("aria-selected"), "true");
    await field.press("Enter");
    await mentions.waitFor({ state: "hidden" });
    await field.locator("[data-mention]").filter({ hasText: secondName }).waitFor();

    await field.fill("@anchor");
    await field.press("End");
    await first.click();
    await mentions.waitFor({ state: "hidden" });
    await field.locator("[data-mention]").filter({ hasText: firstName }).waitFor();
    await field.and(page.locator(":focus")).waitFor();

    await field.fill("/init");
    await field.press("End");
    await init.locator("kbd").filter({ hasText: /^\/init$/ }).waitFor();
    await assertComposerSuggestionRow(init, "Generate project instructions", "Draft a request to create or update AGENTS.md.", "svg.lucide-file-plus");
    await assertComposerSuggestionAlignment(page);
    await field.press("Enter");
    await actions.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.querySelector("[data-composer-editor]")?.innerText.includes("Create or update AGENTS.md"));
    assert.equal(await page.locator("[data-session-id]").count(), 0);
    console.log("Checked composer suggestions", size.width, size.height, zoom, theme);
  }
}

export async function verifyProjectSearchIgnores(page, window, project) {
  const visible = "discovery-root.txt";
  const retained = "中文 discovery-keep.txt";
  const ignored = "discovery-private.txt";
  const nestedIgnored = "discovery-generated.txt";
  const explicitText = "Opened by an explicit workspace reference.";
  const manifest = "discovery-links.md";
  for (const folder of ["notes", "discovery-cache", "node_modules", "empty-folder"]) {
    mkdirSync(join(project, folder));
  }
  writeFileSync(join(project, ".gitignore"), `/${ignored}\n/discovery-cache/\n`);
  writeFileSync(join(project, "notes", ".gitignore"), `*.txt\n!${retained}\n`);
  writeFileSync(join(project, "notes", retained), "Visible by negation.\n");
  writeFileSync(join(project, "notes", nestedIgnored), "Generated file.\n");
  writeFileSync(join(project, "discovery-cache", "discovery-artifact.txt"), "Cache entry.\n");
  writeFileSync(join(project, "node_modules", "discovery-dependency.txt"), "Dependency.\n");
  writeFileSync(join(project, visible), "Visible at the root.\n");
  writeFileSync(join(project, ignored), explicitText + "\n");
  writeFileSync(join(project, manifest), `[Open the known file](./${ignored})\n`);

  await resize(page, window, wide);
  const field = editor(page);
  const mentions = page.getByRole("listbox", { name: "Mention a resource", exact: true });
  const hiddenNames = [ignored, nestedIgnored, "discovery-cache", "discovery-artifact.txt", "discovery-dependency.txt"];
  await field.fill("@discovery-");
  await field.press("End");
  for (const name of [visible, retained, manifest]) {
    await mentions.getByText(name, { exact: true }).waitFor();
  }
  for (const name of hiddenNames) {
    assert.equal(await mentions.getByText(name, { exact: true }).count(), 0, name);
  }
  await field.clear();
  await mentions.waitFor({ state: "hidden" });

  const review = page.locator('[data-review-layout][data-open="true"]');
  await page.locator("#review-trigger").press("Enter");
  await waitForReviewTransition(review);
  await review.locator('[data-review-open="files"]').press("Enter");
  const panel = review.getByRole("tabpanel");
  const tree = panel.locator("[data-workspace-file-tree]");
  const row = (path) => tree.locator(`[data-reference-entry="${path}"]:visible`);
  const folder = (path) => tree.locator(`[data-reference-directory="${path}"]:visible`);
  await row(visible).waitFor();
  await folder("notes").press("Enter");
  await row(`notes/${retained}`).waitFor();
  assert.equal(await row(`notes/${nestedIgnored}`).count(), 0);
  assert.equal(await row(ignored).count(), 0);
  assert.equal(await folder("discovery-cache").count(), 0);
  assert.equal(await folder("node_modules").count(), 0);
  await folder("empty-folder").press("Enter");
  await tree.getByText("Empty folder", { exact: true }).waitFor();

  const filter = tree.getByRole("searchbox", { name: "Filter files", exact: true });
  await filter.fill("discovery-");
  await row(visible).waitFor();
  await row(`notes/${retained}`).waitFor();
  assert.deepEqual(await tree.locator("[data-reference-entry]:visible").evaluateAll((entries) =>
    entries.map((entry) => entry.dataset.referenceEntry).sort()),
    [manifest, visible, `notes/${retained}`].sort());
  await filter.fill(ignored);
  await tree.getByText("No matching files. Try a different search.", { exact: true }).waitFor();

  const query = "page-fixture-";
  const files = Array.from({ length: 42 }, (_, index) => {
    const path = query + String(index).padStart(2, "0") + " 中文.txt";
    writeFileSync(join(project, path), "Workspace search page fixture.\n");
    return path;
  });
  const count = (scope, visible) => scope.locator(
    `[data-workspace-search-visible="${visible}"][data-workspace-search-matched="${files.length}"]`,
  );
  const last = files.at(-1);
  await filter.fill(query);
  await count(tree, 40).waitFor();
  await button(tree, "Load more").press("Enter");
  await count(tree, 42).waitFor();
  await row(last).waitFor();
  assert.deepEqual(await tree.locator("[data-reference-entry]:visible").evaluateAll((rows) =>
    rows.map((entry) => entry.dataset.referenceEntry)), files);
  await filter.clear();
  await row(manifest).press("Enter");

  const mode = button(panel, "Markdown view");
  await mode.press("Enter");
  await page.getByRole("menuitemradio", { name: "Preview", exact: true }).press("Enter");
  const linkName = "Open the known file";
  await panel.getByRole("button", { name: linkName, exact: true })
    .or(panel.getByRole("link", { name: linkName, exact: true })).press("Enter");
  await review.locator(`[data-review-file="${ignored}"][aria-selected="true"]`).waitFor();
  await panel.locator("[data-workspace-file-scroll]").getByText(explicitText, { exact: true }).waitFor();

  await review.locator("[data-review-new-tab]").press("Enter");
  const search = review.getByRole("combobox", { name: locales[1].workbenchSearch, exact: true });
  await search.and(page.locator(":focus")).waitFor();
  await search.fill(query);
  await count(review, 40).waitFor();
  await search.press("ArrowUp");
  await review.getByRole("option", { name: "Load more", selected: true }).waitFor();
  await search.press("Enter");
  await count(review, 42).waitFor();
  await search.and(page.locator(":focus")).waitFor();
  await review.getByRole("option").and(review.locator(`[title="${last}"]`)).waitFor();
  await search.fill(last);
  await review.getByRole("option").and(review.locator(`[title="${last}"]`)).waitFor();
  await review.locator("[data-workspace-search-visible=\"1\"][data-workspace-search-matched=\"1\"]").waitFor();

  await page.locator("#review-trigger").press("Enter");
  await review.waitFor({ state: "hidden" });
  await field.fill("@" + query);
  await field.press("End");
  await count(page.locator("[data-composer-suggestions]"), 40).waitFor();
  await mentions.getByRole("option", { name: "Load more", exact: true }).click();
  await count(page.locator("[data-composer-suggestions]"), 42).waitFor();
  await mentions.getByText(last, { exact: true }).waitFor();
  await field.and(page.locator(":focus")).waitFor();
  await field.clear();
  await mentions.waitFor({ state: "hidden" });
}

export async function verifyCommandsAndTemplates(page, app, model, originalProject, project) {
  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, project);
  await choosePalette(page, "open-project", /^Open project…/);
  await waitForProjectDraft(page, project);
  await choosePalette(page, basename(originalProject), /^fixture-project/, "Projects");
  await waitForProjectDraft(page, originalProject);
  await choosePalette(page, basename(project), /^commands-project/, "Projects");
  await waitForProjectDraft(page, project);

  await choosePalette(page, "theme-light", /^Switch theme/);
  await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
  await choosePalette(page, "简体中文", /^Switch language\s+简体中文$/, "Actions");
  await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
  await choosePalette(page, "locale-en", /^切换语言/);
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await choosePalette(page, "theme-dark", /^Switch theme/);
  await page.waitForFunction(() => document.documentElement.classList.contains("dark"));

  await choosePalette(page, "Prompt templates", /^Prompt templates/, "Settings");
  await assertFocusedSetting(page, "提示词模板");
  await button(page, "Add template").press("Enter");
  const create = page.getByRole("dialog", { name: "Add prompt template" });
  await assertFits(create);
  await create.getByRole("textbox", { name: "Command name" }).fill(templateName);
  await create.getByRole("textbox", { name: "Prompt text" }).fill(templateText);
  await button(create, "Save").press("Enter");
  await create.waitFor({ state: "hidden" });
  await page.getByText(templateCommand, { exact: true }).waitFor();
  await page.keyboard.press("Control+l");
  const initialCount = await page.locator("[data-session-id]").count();

  await chooseSlash(page, templateCommand);
  const parameters = page.getByRole("dialog", { name: "Fill template parameters" });
  await assertFits(parameters);
  await page.keyboard.press("Escape");
  await parameters.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));
  assert.equal(await editor(page).innerText(), templateCommand);
  await editor(page).press("Enter");
  await parameters.getByRole("textbox", { name: "file", exact: true }).fill("main.ts");
  await parameters.getByRole("textbox", { name: "rule", exact: true }).fill("project policy");
  await button(parameters, "Insert into draft").press("Enter");
  await parameters.waitFor({ state: "hidden" });
  await page.waitForFunction(() =>
    document.querySelector("[data-composer-editor]")?.innerText ===
    "Check main.ts against project policy and summarize main.ts.",
  );
  await waitForProjectDraft(page, project);
  assert.equal(await page.locator("[data-session-id]").count(), initialCount);

  await choosePalette(page, templateCommand, /^audit-note/);
  await parameters.getByRole("textbox", { name: "file", exact: true }).fill("other.ts");
  await parameters.getByRole("textbox", { name: "rule", exact: true }).fill("second rule");
  await button(parameters, "Insert into draft").press("Enter");
  await page.waitForFunction(() => {
    const value = document.querySelector("[data-composer-editor]")?.innerText ?? "";
    return value.startsWith("Check main.ts") && value.endsWith("summarize other.ts.");
  });

  await chooseSlash(page, "/init");
  await page.waitForFunction(() => document.querySelector("[data-composer-editor]")?.innerText.includes("Create or update AGENTS.md"));
  const instructionsPath = join(project, "AGENTS.md");
  await waitForProjectDraft(page, project);
  assert.ok(!existsSync(instructionsPath));
  await editor(page).press("Enter");
  const init = await model.nextCompletion();
  assert.match(init.input.messages.at(-1).content, /Create or update AGENTS\.md/);
  sendTool(init, "command-init-write", "write_file", { path: "AGENTS.md", content: "# Project fixture\n" });
  const approval = page.locator("[data-permission-card]");
  await approval.getByText(instructionsPath, { exact: true }).waitFor();
  assert.ok(!existsSync(instructionsPath));
  await button(approval, "Allow once").click();
  const created = await model.nextCompletion();
  created.write({ content: "Created the command fixture instructions." });
  created.finish();
  await page.getByText("Created the command fixture instructions.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  assert.equal(readFileSync(instructionsPath, "utf8"), "# Project fixture\n");
  await page.locator("[data-step-change]").last().press("Enter");
  await page.locator("[data-file-changes-panel]").waitFor();
  await page.keyboard.press("Control+l");

  await chooseSlash(page, "/diff");
  await page.getByRole("tab", { name: /^Changes/, selected: true }).waitFor();
  await page.keyboard.press("Control+l");
  await chooseSlash(page, "/review");
  await page.waitForFunction(() => document.querySelector("[data-composer-editor]")?.innerText.includes("Review the uncommitted changes"));
  await editor(page).press("Enter");
  const review = await model.nextCompletion();
  assert.match(review.input.messages.at(-1).content, /including staged, unstaged, and untracked files/);
  review.write({ content: "The command fixture review is complete." });
  review.finish();
  await page.getByText("The command fixture review is complete.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();

  await send(page, "/compact retain the project decision");
  const compact = await model.nextCompletion();
  assert.match(JSON.stringify(compact.input.messages.at(-1).content), /retain the project decision/);
  compact.write({ content: "The workspace has a short AGENTS.md." });
  compact.finish();
  await page.locator("[data-context-compaction]").waitFor();
  await button(page, "Send").waitFor();

  await choosePalette(page, "verify-test", /^Run verification/);
  await page.getByRole("tab", { name: /^Verify/, selected: true }).waitFor();
  await page.waitForFunction(() => document.querySelector("[data-verification-exit-code]")?.textContent === "0");
  const output = button(page.locator("[data-verification-detail]"), "Output");
  if (await output.getAttribute("aria-expanded") === "false") await output.click();
  await page.locator("[data-verification-output]").filter({ hasText: "123456789" }).waitFor();

  const active = page.locator('[data-session-id][aria-current="page"]');
  const sessionId = await active.getAttribute("data-session-id");
  await page.keyboard.press("Control+l");
  await chooseSlash(page, "/clear");
  await waitForProjectDraft(page, project);
  await active.waitFor({ state: "hidden" });
  assert.equal(await page.locator('[data-session-id="' + sessionId + '"]').count(), 1);
  assert.equal(await page.locator("[data-session-id]").count(), initialCount + 1);
}

export async function verifyRestoredPromptTemplates(page) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await editor(page).focus();
  const { settings } = await page.evaluate(() => window.pi.getSnapshot());
  assert.deepEqual(settings.promptTemplates, [{ name: templateName, text: templateText }]);
  await choosePalette(page, "Prompt templates", /^Prompt templates/, "Settings");
  await assertFocusedSetting(page, "提示词模板");
  await page.getByText(templateText, { exact: true }).waitFor();
  await button(page, "Edit " + templateCommand).press("Enter");
  const edit = page.getByRole("dialog", { name: "Edit prompt template" });
  await edit.getByRole("textbox", { name: "Prompt text" }).fill("Review {{file}}.");
  await button(edit, "Save").press("Enter");
  await page.getByText("Review {{file}}.", { exact: true }).waitFor();

  await button(page, "Delete " + templateCommand).press("Enter");
  const remove = page.getByRole("dialog", { name: "Delete prompt template?" });
  await button(remove, "Delete").press("Enter");
  await remove.waitFor({ state: "hidden" });
  await page.getByText(templateCommand, { exact: true }).waitFor({ state: "hidden" });
}
