// @env node
import assert from "node:assert/strict";
import {
  assertFits,
  button,
  editor,
  locales,
  narrow,
  openSettings,
  resize,
  selectAppearance,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

async function verifyReviewLayout(page, locale, overlay, zoomed = false) {
  const toggle = page.locator("#review-trigger");
  const trigger = toggle.and(button(page, locale.showTabs));
  await trigger.hover();
  const tooltip = page.locator('[data-slot="tooltip-content"]').filter({ hasText: locale.showTabs });
  await tooltip.locator("kbd").filter({ hasText: /^Ctrl\+Shift\+B$/ }).waitFor();
  await trigger.click();
  const review = page.locator("[data-review-layout]");
  await review.waitFor();
  assert.equal(await toggle.getAttribute("aria-label"), locale.hideTabs);
  assert.equal(await review.getAttribute("data-review-layout"), overlay ? "overlay" : "split");
  assert.equal(await page.locator("main").evaluate((node) => node.inert), overlay);
  await waitForReviewTransition(review);
  const [changes, files, validation, terminal] = locale.tabs;
  const newTab = review.locator("[data-review-new-tab]");
  const selected = review.locator('[data-review-tab][aria-selected="true"]');
  const fullWidth = review.locator("[data-review-full-width]");
  const search = review.getByLabel(locale.workbenchSearch, { exact: true });
  assert.equal(await button(review.locator("header"), locale.lang === "en" ? "Open file" : "打开文件").count(), 0);
  await assertFits(newTab);
  if (overlay) await assertFits(button(review, locale.back));
  await selected.and(page.locator(":focus")).waitFor();
  await newTab.press("Enter");
  const launcherTab = selected.and(review.locator('[data-review-tab="start"]'));
  await launcherTab.waitFor();
  await search.and(page.locator(":focus")).waitFor();
  await assertFits(search);
  await search.fill("fixture-search-clear");
  await search.press("Escape");
  await newTab.and(page.locator(":focus")).waitFor();
  assert.equal(await search.inputValue(), "");
  await newTab.press("Escape");
  await review.waitFor({ state: "hidden" });
  await toggle.and(page.locator(":focus")).waitFor();
  await toggle.press("Enter");
  await launcherTab.waitFor();
  await waitForReviewTransition(review);

  if (!overlay) {
    await assertFits(fullWidth);
    const split = await review.boundingBox();
    await fullWidth.press("Enter");
    await review.and(page.locator('[data-review-layout="full"]')).waitFor();
    await waitForReviewTransition(review);
    const full = await review.boundingBox();
    assert.ok(full.width > split.width, "Full width should expand the workbench into the chat column");
    await launcherTab.waitFor();
  }

  const entries = review.locator('[data-review-open]:visible');
  const launchers = [
    ["files", files],
    ["changes", changes],
    ["subagents", locale.subagents],
    ["terminal", terminal],
  ];
  const launcherOrder = launchers.map(([value]) => value);
  for (const [value, name] of launchers) {
    await assertFits(button(review, name).and(review.locator(`[data-review-open="${value}"]`)));
  }
  const [searchBounds, entryBounds] = await Promise.all([
    search.evaluate((node) =>
      (node.closest('[data-slot="input-group"]') ?? node).getBoundingClientRect().toJSON()),
    entries.evaluateAll((elements) => elements.map((node) => ({
      ...node.getBoundingClientRect().toJSON(),
      value: node.dataset.reviewOpen,
    }))),
  ]);
  const visualOrder = entryBounds.toSorted((a, b) => a.y - b.y || a.x - b.x);
  assert.deepEqual(visualOrder.map(({ value }) => value), launcherOrder);
  const topRow = entryBounds.filter((bounds) => bounds.y === entryBounds[0].y);
  assert.ok(Math.abs(searchBounds.x - topRow[0].x) <= 1, "Search and launcher entries should start on the same line");
  assert.ok(Math.abs(searchBounds.x + searchBounds.width - topRow.at(-1).right) <= 1,
    "Search and launcher entries should end on the same line");
  if (!overlay || zoomed) assert.equal(topRow.length, overlay ? 2 : 4);
  assert.ok(entryBounds.every(({ width }) => Math.abs(width - topRow[0].width) <= 1));

  if (!overlay) {
    await fullWidth.press("Enter");
    await review.and(page.locator('[data-review-layout="split"]')).waitFor();
    await waitForReviewTransition(review);
    await launcherTab.waitFor();
  }

  const more = button(review, locale.reviewOpenMenu);
  await more.press("Enter");
  await page.getByRole("menuitem", { name: validation, exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await more.and(page.locator(":focus")).waitFor();
  for (const value of launcherOrder) {
    await page.keyboard.press("Tab");
    await review.locator(`[data-review-open="${value}"]:focus`).waitFor();
  }
  await review.locator('[data-review-open="files"]').press("Enter");
  const filesTab = selected.and(review.getByRole("tab", { name: files, exact: true }));
  await filesTab.and(page.locator(":focus")).waitFor();
  await assertFits(filesTab);

  if (zoomed) {
    for (const value of [...launcherOrder.slice(1), "verification"]) {
      await newTab.press("Enter");
      await launcherTab.waitFor();
      if (value === "verification") await more.press("Enter");
      await page.locator(`[data-review-open="${value}"]:visible`).press("Enter");
      await selected.and(review.locator(`[data-review-tab="${value}"]`)).and(page.locator(":focus")).waitFor();
    }
    const tabList = review.getByRole("tablist");
    assert.ok(await tabList.evaluate((node) => node.scrollWidth > node.clientWidth),
      "The tab strip should scroll in the zoomed narrow window");
    const tabs = tabList.getByRole("tab");
    await tabs.last().focus();
    await page.keyboard.press("ArrowRight");
    await tabs.first().and(selected).and(page.locator(":focus")).waitFor();
    await page.keyboard.press("ArrowLeft");
    await tabs.last().and(selected).and(page.locator(":focus")).waitFor();
    await page.waitForFunction(() => {
      const tab = document.activeElement;
      const list = tab?.closest('[role="tablist"]');
      if (!list) return false;
      const tabBounds = tab.getBoundingClientRect();
      const listBounds = list.getBoundingClientRect();
      return tabBounds.left >= listBounds.left - 1 && tabBounds.right <= listBounds.right + 1;
    });
    const order = await tabs.evaluateAll((elements) => elements.map((node) => node.dataset.reviewTab));
    for (const [index, value] of order.entries()) {
      const current = review.locator(`[data-review-tab="${value}"]`);
      await current.press("Delete");
      await current.waitFor({ state: "hidden" });
      const next = order[index + 1] ?? "start";
      await selected.and(review.locator(`[data-review-tab="${next}"]`)).and(page.locator(":focus")).waitFor();
    }
    await launcherTab.waitFor();
  } else {
    await review.locator('[data-review-close-tab="files"]').press("Enter");
  }
  await filesTab.waitFor({ state: "hidden" });
  await selected.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Escape");
  await review.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.id === "review-trigger");
}

async function verifyFindLayout(page) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: /^(Search|搜索)$/ });
  await assertFits(palette);
  await assertFits(palette.getByRole("textbox"));
  await assertFits(palette.getByRole("combobox"));
  for (const tab of await palette.getByRole("button", { pressed: false }).all()) await assertFits(tab);
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  await page.locator("#review-trigger:focus").waitFor();

  await page.keyboard.press("Control+f");
  const bar = page.locator("[data-chat-find]");
  const field = bar.locator("[data-chat-find-input]");
  await field.fill("Desktop");
  await assertFits(bar);
  for (const control of await bar.getByRole("button").all()) await assertFits(control);
  await field.press("Escape");
  await bar.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.id === "review-trigger");

  const composer = editor(page);
  const original = await composer.innerText();
  await composer.fill("/permissions");
  await composer.press("End");
  await assertFits(page.getByRole("option", { selected: true }).filter({ hasText: "/permissions" }));
  await composer.press("Escape");
  await composer.fill(original);
}

export async function verifyLayouts(page, window) {
  let current = locales[0];
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await assertFits(editor(page));
        await verifyReviewLayout(page, locale, size === narrow);
        await verifyFindLayout(page);
        console.log(
          "Checked " + size.width + " × " + size.height + " " + locale.lang + " " + theme,
        );
      }
    }
  }

  await resize(page, window, narrow, 1.5);
  await verifyReviewLayout(page, current, true, true);
  await verifyFindLayout(page);
  await page.keyboard.press("Control+Shift+s");
  await page.waitForFunction(() => document.querySelector("main")?.inert);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.id === "sidebar-toggle");
  await page.keyboard.press("Control+l");
  await assertFits(editor(page));
  const navigation = page.getByRole("navigation", { name: "App navigation", exact: true });
  const search = button(navigation, "Search");
  const position = await search.boundingBox();
  assert.ok(position);
  const toggle = page.locator("#sidebar-toggle");
  await toggle.press("Enter");
  await toggle.and(page.locator('[aria-expanded="true"]')).waitFor();
  await page.waitForFunction(() => document.querySelector("main")?.inert);
  const afterToggle = await search.boundingBox();
  assert.ok(afterToggle);
  assert.equal(afterToggle.x, position.x);
  assert.equal(afterToggle.y, position.y);
  await search.press("Enter");
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  await palette.waitFor();
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  await search.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Control+l");
  await resize(page, window, wide);
  const chat = await page.evaluate(async () => (await window.pi.getSnapshot()).sessionId);
  assert.ok(chat);
  await openSettings(page, current, current.appearance);
  const returnToChat = button(navigation, "Chats");
  await returnToChat.press("Enter");
  await returnToChat.and(page.locator('[aria-current="page"]')).waitFor();
  const currentChat = await page.evaluate(async () => (await window.pi.getSnapshot()).sessionId);
  assert.equal(currentChat, chat);
  await page.keyboard.press("Control+l");
}

export async function verifyEditableShortcuts(page, window) {
  const en = locales[1];
  const action = page.locator('[data-keybinding-action="toggle-review"]');
  const trigger = page.locator("#review-trigger");
  const review = page.locator('[data-review-layout][data-open="true"]');
  const capture = page.locator("[data-keybinding-capture]");
  const openAction = async () => {
    await page.keyboard.press("Control+,");
    const navigation = page.getByRole("navigation", { name: en.settings, exact: true });
    await navigation.getByRole("searchbox").fill("");
    await button(navigation, "Keyboard shortcuts").click();
    const search = page.getByRole("searchbox", { name: "Search shortcuts", exact: true });
    await search.fill("Show or hide tabs");
    await action.waitFor();
  };
  const edit = async () => {
    await action.locator("[data-keybinding-edit]").first().press("Enter");
    await capture.and(page.locator(":focus")).waitFor();
  };
  const returnToChat = async () => {
    await page.keyboard.press("Control+l");
    await editor(page).and(page.locator(":focus")).waitFor();
  };
  const verifyTrigger = async (binding, display) => {
    await trigger.and(page.locator('[aria-keyshortcuts*="' + binding + '"]')).waitFor();
    await trigger.hover();
    await page.locator('[data-slot="tooltip-content"] kbd').filter({ hasText: display }).waitFor();
    await page.mouse.move(0, 0);
  };

  await resize(page, window, wide);
  await openAction();
  await edit();
  await capture.press("Control+Shift+U");
  await button(page.getByRole("dialog"), "Save").press("Enter");
  await capture.waitFor({ state: "hidden" });
  await action.getByText("Ctrl+Shift+U", { exact: true }).waitFor();
  await returnToChat();
  await verifyTrigger("Control+Shift+U", "Ctrl+Shift+U");
  await editor(page).press("Control+Shift+B");
  assert.equal(await review.count(), 0, "The old shortcut should no longer open the workbench");
  await editor(page).press("Control+Shift+U");
  await review.waitFor();
  await page.keyboard.press("Control+Shift+U");
  await review.waitFor({ state: "hidden" });

  await openAction();
  await edit();
  await capture.press("Control+K");
  await page.locator("[data-keybinding-conflict]").waitFor();
  assert.ok(await button(page.getByRole("dialog"), "Save").isDisabled());
  await capture.press("Escape");
  await capture.waitFor({ state: "hidden" });
  await action.getByText("Ctrl+Shift+U", { exact: true }).waitFor();
  await action.locator("[data-keybinding-reset]").press("Enter");
  await action.getByText("Ctrl+Shift+B", { exact: true }).waitFor();
  await returnToChat();
  await verifyTrigger("Control+Shift+B", "Ctrl+Shift+B");
  await editor(page).press("Control+Shift+B");
  await review.waitFor();
  await page.keyboard.press("Control+Shift+B");
  await review.waitFor({ state: "hidden" });
}
