// @env node
import assert from "node:assert/strict";
import {
  approvalReply,
  assertFits,
  assertFocusedSetting,
  button,
  choosePalette,
  draft,
  editor,
  expectFeedback,
  locales,
  narrow,
  openSettings,
  resize,
  selectAppearance,
  streamPrompt,
  wide,
} from "./helpers.mjs";

const instructions = "Use the desktop scene fixture when verifying this profile.";

async function assertNamedControls(scope, roles) {
  for (const role of roles) {
    const controls = scope.getByRole(role);
    await controls.first().waitFor();
    const unnamed = scope.getByRole(role, { name: /^\s*$/ });
    assert.equal(await unnamed.count(), 0, "Missing accessible name on " + role + " in " + scope);
  }
}

export async function verifySettings(page) {
  await page.keyboard.press("Control+,");
  const search = page.getByRole("searchbox", { name: "搜索设置" });
  await search.fill("可用思考强度");
  await search.press("Enter");
  const thinking = page.locator("[data-thinking-level-settings]");
  const levels = button(thinking, "可用思考强度");
  await levels.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitemcheckbox", { name: "最高", exact: true, checked: true }).press("Enter");
  await page.keyboard.press("Escape");
  await levels.and(page.locator(":focus")).waitFor();
  await button(thinking, "保存").press("Enter");
  await expectFeedback(page, "已保存");
  await button(thinking, "保存").and(page.locator(":focus")).waitFor();
  assert.ok(!(await page.evaluate(() => window.pi.settingsGet())).thinkingLevels.includes("max"));
  await levels.press("Enter");
  await page.getByRole("menuitem", { name: "恢复默认", exact: true }).press("Enter");
  await button(thinking, "保存").press("Enter");
  await expectFeedback(page, "已保存");
  assert.ok((await page.evaluate(() => window.pi.settingsGet())).thinkingLevels.includes("max"));
  await search.fill("自定义指令");
  await search.press("Enter");
  await page.getByRole("heading", { name: "个性化", exact: true }).waitFor();
  const field = page.getByRole("textbox", { name: "自定义指令", exact: true });
  await field.and(page.locator(":focus")).waitFor();
  await field.fill(instructions);
  const save = button(page, "保存");
  await save.click();
  await page.getByRole("button", { name: "保存", exact: true, disabled: true }).waitFor();
  await page.getByRole("heading", { name: "个性化", exact: true }).waitFor();
}

export async function verifySettingLocations(page, window) {
  const searchLocales = [
    { ...locales[0], thinking: "可用思考强度", language: "语言" },
    {
      lang: "zh-TW",
      name: "繁體中文",
      settings: "設定",
      appearance: "外觀",
      theme: "主題",
      light: "亮色",
      dark: "暗色",
      thinking: "可用思考強度",
      language: "語言",
    },
    { ...locales[1], thinking: "Available thinking levels", language: "Language" },
  ];
  let current = locales[0];
  for (const [size, zoom] of [[wide, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of searchLocales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await page.keyboard.press("Control+,");
        const navigation = page.getByRole("navigation", { name: locale.settings, exact: true });
        const search = navigation.getByRole("searchbox");
        await search.fill(locale.thinking);
        await navigation.getByText(locale.thinking, { exact: true }).waitFor();
        await assertNamedControls(navigation, ["searchbox", "button"]);
        await search.press("Enter");
        await assertFocusedSetting(page, "可用思考强度");
        await page.keyboard.press("Enter");
        const levels = page.getByRole("menuitemcheckbox").first();
        await levels.waitFor();
        await assertNamedControls(page, ["menuitemcheckbox"]);
        await page.keyboard.press("Escape");
        await levels.waitFor({ state: "hidden" });
        await assertFocusedSetting(page, "可用思考强度");

        await page.keyboard.press("Control+l");
        await choosePalette(page, locale.language, new RegExp("^" + locale.language + "(?:\\s|$)"), locale.settings);
        await assertFocusedSetting(page, "语言");
        await page.keyboard.press("Enter");
        const activeLanguage = page.getByRole("option", { name: locale.name, exact: true });
        await activeLanguage.waitFor();
        await assertNamedControls(page, ["option"]);
        await page.keyboard.press("Escape");
        await activeLanguage.waitFor({ state: "hidden" });
        await assertFocusedSetting(page, "语言");
        console.log("Checked settings search", size.width, size.height, zoom, locale.lang, theme);
      }
    }
  }

  await openSettings(page, current, "Personalization");
  const projectInstructions = page.locator('[data-settings-target="项目指令"]');
  const instructionOrder = page.locator("details").filter({ has: projectInstructions });
  assert.equal(await instructionOrder.getAttribute("open"), null);
  const search = page.getByRole("searchbox", { name: "Search settings", exact: true });
  await search.fill("AGENTS.md");
  await search.press("Enter");
  await assertFocusedSetting(page, "项目指令");
  assert.notEqual(await instructionOrder.getAttribute("open"), null);

  await search.fill("Personalization");
  await search.press("Enter");
  const heading = page.locator("[data-settings-heading]").and(page.locator(":focus"));
  await assertFits(heading.filter({ hasText: /^Personalization$/ }));
  await search.fill("pilot-no-setting-for-this-query");
  await page.getByText("No matching settings", { exact: true }).waitFor();
  await search.press("Enter");
  await search.and(page.locator(":focus")).waitFor();
  await button(page, "Clear search").press("Enter");
  await search.and(page.locator(":focus")).waitFor();
  assert.equal(await search.inputValue(), "");

  await page.keyboard.press("Control+l");
  await choosePalette(page, "App data folder", /^App data folder/, "Settings");
  await assertFocusedSetting(page, "应用数据目录");

  await page.keyboard.press("Control+l");
  await choosePalette(page, "Automatically download updates", /^Automatically download updates/, "Settings");
  assert.equal(await page.locator('[data-settings-target="自动下载更新"]').count(), 0);
  await assertFits(heading.filter({ hasText: /^About$/ }));
  await selectAppearance(page, current, locales[0], "light");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "搜索" });
  await button(palette, "全部").click();
  const input = palette.getByRole("textbox", { name: "搜索", exact: true });
  await input.fill("设置");
  await input.fill("");
  await assertNamedControls(palette, ["textbox", "button", "listbox", "option"]);
  const options = palette.getByRole("option");
  const selected = palette.getByRole("option", { selected: true });
  await options.nth(1).waitFor();
  const expectActive = async (index) => {
    await options.nth(index).and(selected).waitFor();
    assert.equal(await options.nth(index).getAttribute("aria-selected"), "true");
    assert.equal(await input.getAttribute("aria-activedescendant"), await selected.getAttribute("id"));
  };
  await expectActive(0);
  await input.press("ArrowDown");
  await expectActive(1);
  await input.fill("设置");
  await expectActive(0);
  await input.fill("");
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  await resize(page, window, wide);
}

export async function verifyRestoredSettings(page, model) {
  await page.waitForFunction(
    () =>
      document.documentElement.lang === "en" && document.documentElement.classList.contains("dark"),
  );
  const { settings } = await page.evaluate(() => window.pi.getSnapshot());
  const active = settings.providers.find(({ id }) => id === settings.activeProviderId);
  assert.equal(active?.baseUrl, model.baseUrl);
  assert.equal(active?.modelId, model.modelId);
  await openSettings(page, locales[1], "General");
  await page.getByRole("switch", { name: "Desktop notifications", checked: false }).waitFor();
  await openSettings(page, locales[1], "Personalization");
  assert.equal(
    await page.getByRole("textbox", { name: "Custom instructions", exact: true }).inputValue(),
    instructions,
  );
  await page.keyboard.press("Control+l");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("textbox", { name: "Search" }).fill(streamPrompt);
  await palette.getByRole("textbox", { name: "Search" }).press("Enter");
  await page.getByText(approvalReply, { exact: true }).waitFor();
  assert.equal(await editor(page).innerText(), draft);
}
