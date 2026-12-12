// @env node
import assert from "node:assert/strict";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  assertFits,
  assertFocusedSetting,
  button,
  expectFeedback,
  locales,
  narrow,
  openReviewChanges,
  openSettings,
  resize,
  selectAppearance,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

function externalEditorSection(page) {
  return page.locator('[aria-labelledby="settings-external-editor"]');
}

export async function verifyExternalEditor(page, window, fixture, { project, amended }) {
  const args = [fixture.script, fixture.output, "{file}", "line {line}"];
  writeFileSync(fixture.script, [
    'const { renameSync, writeFileSync } = require("node:fs");',
    'const [, , output, ...args] = process.argv;',
    'writeFileSync(output + ".tmp", JSON.stringify(args));',
    'renameSync(output + ".tmp", output);',
  ].join("\n"));

  const section = externalEditorSection(page);
  const picker = section.getByRole("combobox");
  const launcher = section.locator("#external-editor-command");
  const parameters = section.locator("#external-editor-args");
  const en = locales[1];
  const reference = button(page, amended + ":2–3");
  const review = page.locator('[data-review-layout][data-open="true"]');
  const preview = review.getByRole("tabpanel").locator("[data-workspace-reference-panel]");
  const openPreview = async locale => {
    if (!(await preview.isVisible())) await reference.press("Enter");
    const action = button(preview, locale === en ? "Open in editor" : "在编辑器中打开");
    await action.waitFor();
    await waitForReviewTransition(review);
    return action;
  };
  const openGeneral = async locale => {
    await openSettings(page, locale, locale === en ? "General" : "常规");
    await section.waitFor();
  };
  const save = async () => {
    await button(section, "Save").press("Enter");
    await expectFeedback(page, "Saved");
    await button(section, "Save").and(page.getByRole("button", { disabled: true })).waitFor();
  };
  const checkLaunch = async (action, line) => {
    if (existsSync(fixture.output)) unlinkSync(fixture.output);
    await action.press("Enter");
    const deadline = performance.now() + 10_000;
    while (!existsSync(fixture.output) && performance.now() < deadline) await delay(60);
    assert.ok(existsSync(fixture.output), "The configured launcher must record its arguments");
    assert.deepEqual(JSON.parse(readFileSync(fixture.output, "utf8")), [
      join(project, amended), "line " + line,
    ]);
  };

  await openGeneral(en);
  const search = page.getByRole("searchbox", { name: "Search settings" });
  await search.fill("External editor");
  await search.press("Enter");
  await assertFocusedSetting(page, "外部编辑器");
  assert.match(await picker.innerText(), /VS Code/);
  await picker.press("Space");
  for (const name of ["VS Code", "Cursor", "JetBrains", "Custom command"])
    await assertFits(page.getByRole("option", { name, exact: true }));
  await page.getByRole("option", { name: "JetBrains", exact: true }).press("Enter");
  await launcher.waitFor();
  await parameters.waitFor({ state: "hidden" });
  await picker.press("Space");
  await page.getByRole("option", { name: "Custom command", exact: true }).press("Enter");
  await launcher.fill(fixture.launcher);
  await parameters.fill("{line}");
  await button(section, "Save").press("Enter");
  await section.getByRole("alert").getByText("Add {file} to the arguments.", { exact: true }).waitFor();
  await parameters.and(page.locator(":focus")).waitFor();
  await parameters.fill(args.join("\n"));
  await save();
  await page.keyboard.press("Control+l");
  await checkLaunch(await openPreview(en), 2);
  await openReviewChanges(page);
  const file = page.locator('[data-git-file="module/' + amended + '"]');
  const toggle = file.locator("[data-git-diff-toggle]");
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.press("Enter");
  await checkLaunch(button(file, "Open line 3 in editor"), 3);

  let locale = en;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const nextLocale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, locale, nextLocale, theme);
        locale = nextLocale;
        await openGeneral(locale);
        await picker.scrollIntoViewIfNeeded();
        await assertFits(picker);
        await page.waitForFunction(() => {
          const view = document.querySelector(".settings-scroll");
          return view && view.scrollWidth <= view.clientWidth + 1;
        });
        await picker.press("Space");
        const selected = page.getByRole("option", { selected: true });
        await assertFits(selected);
        assert.match(await selected.innerText(), locale === en ? /Custom command/ : /自定义命令/);
        await page.keyboard.press("Escape");
        await picker.and(page.locator(":focus")).waitFor();
        await parameters.scrollIntoViewIfNeeded();
        await assertFits(parameters);
        await page.keyboard.press("Control+l");
        await assertFits(await openPreview(locale));
        console.log("Checked external editor at " + size.width + " × " + size.height + " " +
          zoom * 100 + "% " + locale.lang + " " + theme);
      }
    }
  }

  await openGeneral(en);
  await launcher.fill(fixture.missing);
  await save();
  await page.keyboard.press("Control+l");
  await (await openPreview(en)).press("Enter");
  await expectFeedback(page,
    "Editor not found. Check the installation or launcher under Settings → General.",
    "error",
  );
  await openGeneral(en);
  await launcher.fill(fixture.launcher);
  await save();
}

export async function verifyRestoredExternalEditor(page, fixture) {
  const current = await page.evaluate(() => window.pi.settingsGet());
  assert.deepEqual(current.externalEditor, {
    kind: "custom",
    command: fixture.launcher,
    args: [fixture.script, fixture.output, "{file}", "line {line}"],
  });
  await openSettings(page, locales[1], "General");
  const section = externalEditorSection(page);
  assert.equal(await section.locator("#external-editor-command").inputValue(), fixture.launcher);
  await page.keyboard.press("Control+l");
}
