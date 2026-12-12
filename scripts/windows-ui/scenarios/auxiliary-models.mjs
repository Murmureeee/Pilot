// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import {
  assertFits,
  button,
  editor,
  expectFeedback,
  locales,
  narrow,
  openSettings,
  resize,
  selectAppearance,
  send,
  wide,
} from "./helpers.mjs";

async function chooseUtilityModel(page, option, role = "Auxiliary model") {
  await openSettings(page, locales[1], "Providers");
  const trigger = button(page.locator('[data-provider-row="aux-model-fixture"]'), "Model roles…");
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Model roles for Utility provider", exact: true });
  const search = dialog.getByRole("textbox", { name: "Search models", exact: true });
  await search.and(page.locator(":focus")).waitFor();
  if (role !== "Auxiliary model") await button(dialog, role).press("Enter");
  await search.fill("vision");
  await dialog.getByText("No matching models", { exact: true }).waitFor();
  await search.fill("utility");
  const item = button(dialog, option);
  await item.press("Enter");
  await button(dialog, "Save").press("Enter");
  const saved = await expectFeedback(page, "Saved");
  await dialog.locator(saved).waitFor();
  await button(dialog, "Save").and(dialog.locator('[aria-disabled="true"]')).waitFor();
  await page.keyboard.press("Escape");
  await trigger.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Control+l");
  await editor(page).and(page.locator(":focus")).waitFor();
}

async function waitForSessionTitle(page, title) {
  return waitForDesktopState(() => page.evaluate(async (title) => {
    const snapshot = await window.pi.getSnapshot();
    const session = snapshot.sessions.find(({ id }) => id === snapshot.sessionId);
    return session?.title === title ? session : false;
  }, title));
}

export async function verifyAuxiliaryModels(page, window, model) {
  const en = locales[1];
  await page.evaluate(async ({ baseUrl, modelId, visionModelId, utilityModelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [
        {
          id: "primary-model-fixture", kind: "openai-compatible", name: "Conversation provider",
          baseUrl, modelId, models: [
            { id: modelId, name: "Main conversation model" },
            { id: visionModelId, name: "Vision conversation model" },
          ],
        },
        {
          id: "empty-model-fixture", kind: "openai-compatible", name: "Unconfigured provider",
          baseUrl, modelId: "", models: [],
        },
        {
          id: "aux-model-fixture", kind: "openai-compatible", name: "Utility provider",
          baseUrl, modelId: utilityModelId, models: [{ id: utilityModelId, name: "Small utility model" }],
        },
      ],
      activeProviderId: "primary-model-fixture",
    });
  }, { baseUrl: model.baseUrl, modelId: model.modelId, visionModelId: model.visionModelId, utilityModelId: model.utilityModelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await editor(page).waitFor();

  await openSettings(page, en, "Providers");
  const conversation = page.getByRole("radio", { name: "Conversation provider", exact: true });
  const utility = page.getByRole("radio", { name: "Utility provider", exact: true });
  const empty = page.getByRole("radio", { name: "Unconfigured provider", exact: true });
  await conversation.and(page.locator('[aria-checked="true"]')).waitFor();
  assert.ok(await empty.isDisabled());
  await conversation.focus();
  for (const [key, target, providerId] of [
    ["ArrowDown", utility, "aux-model-fixture"],
    ["ArrowUp", conversation, "primary-model-fixture"],
  ]) {
    // Radix moves focus asynchronously and selects the next radio while the arrow key is held.
    await page.keyboard.down(key);
    try {
      await target.and(page.locator('[aria-checked="true"]:focus')).waitFor();
      assert.equal((await page.evaluate(() => window.pi.settingsGet())).activeProviderId, providerId);
    } finally {
      await page.keyboard.up(key);
    }
  }
  await page.locator('[data-provider-row="aux-model-fixture"]').getByText("Utility provider", { exact: true }).click();
  await utility.and(page.locator('[aria-checked="true"]')).waitFor();
  await page.reload();
  await openSettings(page, en, "Providers");
  await utility.and(page.locator('[aria-checked="true"]')).waitFor();
  await conversation.press("Space");
  await conversation.and(page.locator('[aria-checked="true"]:focus')).waitFor();

  await chooseUtilityModel(page, /Small utility model/);
  await chooseUtilityModel(page, /Small utility model/, "Subagent model");
  const assignments = await page.evaluate(() => window.pi.settingsGet());
  assert.deepEqual(assignments.auxiliaryModel, { providerId: "aux-model-fixture", modelId: model.utilityModelId });
  assert.deepEqual(assignments.subtaskModel, assignments.auxiliaryModel);
  await chooseUtilityModel(page, "Follow current conversation", "Subagent model");
  const reset = await page.evaluate(() => window.pi.settingsGet());
  assert.equal(reset.subtaskModel, null);
  assert.deepEqual(reset.auxiliaryModel, assignments.auxiliaryModel);

  let locale = en;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const next of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, locale, next, theme);
        locale = next;
        await openSettings(page, locale, locale === en ? "Providers" : "供应商");
        const row = page.locator('[data-provider-row="aux-model-fixture"]');
        const edit = button(row, locale === en ? "Edit…" : "编辑…");
        const trigger = button(row, locale === en ? "Model roles…" : "模型用途…");
        await trigger.scrollIntoViewIfNeeded();
        await assertFits(edit);
        await assertFits(trigger);
        const [rowBox, editBox, rolesBox] = await Promise.all([
          row.boundingBox(), edit.boundingBox(), trigger.boundingBox(),
        ]);
        assert.ok(rowBox && editBox && rolesBox, "Expected both provider row actions");
        assert.ok(
          Math.abs(editBox.y - rolesBox.y) <= 1 &&
            (editBox.x + editBox.width <= rolesBox.x + 1 || rolesBox.x + rolesBox.width <= editBox.x + 1) &&
            Math.abs(editBox.y + editBox.height / 2 - (rowBox.y + rowBox.height / 2)) <= 1,
          "Provider row actions should sit side by side in the vertical center",
        );
        await trigger.press("Enter");
        const dialog = page.getByRole("dialog", { name: /Utility provider/ });
        const selected = dialog.getByRole("button", { pressed: true, name: /Small utility model/ });
        await selected.scrollIntoViewIfNeeded();
        await assertFits(selected);
        await dialog.getByText("Utility provider", { exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await trigger.and(page.locator(":focus")).waitFor();
        await page.keyboard.press("Control+l");
        await editor(page).and(page.locator(":focus")).waitFor();
        console.log("Checked auxiliary model at " + size.width + " × " + size.height + " " +
          zoom * 100 + "% " + locale.lang + " " + theme);
      }
    }
  }
  await resize(page, window, wide);

  const firstPrompt = "Draft a weekly report with these earlier requirements. " + "Keep project details. ".repeat(80);
  const generatedTitle = "Weekly project report";
  await send(page, firstPrompt);
  const first = await model.nextCompletion();
  assert.equal(first.input.model, model.modelId);
  first.write({ content: "First report reply." });
  first.finish();
  const title = await model.nextUtilityCompletion();
  assert.equal(title.input.model, model.utilityModelId);
  assert.match(title.input.messages[0].content, /^Generate a short conversation title/);
  assert.equal((title.input.tools ?? []).length, 0);
  const source = JSON.parse(title.input.messages.at(-1).content);
  assert.ok(firstPrompt.startsWith(source.user) && source.user.startsWith("Draft a weekly report"));
  assert.equal(source.reply, "First report reply.");
  title.write({ content: generatedTitle });
  title.finish();
  const firstChat = await waitForSessionTitle(page, generatedTitle);
  assert.equal(firstChat.titleGenerated, true);
  await page.locator('[data-session-id="' + firstChat.id + '"]').getByText(generatedTitle, { exact: true }).waitFor();

  await send(page, "Continue the weekly report.");
  const second = await model.nextCompletion();
  assert.equal(second.input.model, model.modelId);
  second.write({ content: "Second report reply." });
  second.finish();
  await waitForDesktopState(() => page.evaluate(async () => (await window.pi.getSnapshot()).activeRuns.length === 0));
  await page.locator("[data-context-usage]").press("Enter");
  await button(page, "Compact context").press("Enter");
  const summary = await model.nextUtilityCompletion();
  assert.equal(summary.input.model, model.utilityModelId);
  assert.match(summary.input.messages[0].content, /^Summarize the supplied conversation history/);
  assert.match(summary.input.messages.at(-1).content, /earlier requirements/);
  summary.write({ content: "Keep project details in the weekly report." });
  summary.finish();
  const compacted = page.locator("[data-context-compaction]");
  await button(compacted, "Context compacted").press("Enter");
  await compacted.getByText("Keep project details in the weekly report.", { exact: true }).waitFor();
  await waitForSessionTitle(page, generatedTitle);

  await page.keyboard.press("Control+n");
  await waitForDesktopState(() => page.evaluate(async () => !(await window.pi.getSnapshot()).sessionId));
  await send(page, "Prepare a note with a title I will change.");
  const next = await model.nextCompletion();
  assert.equal(next.input.model, model.modelId);
  next.write({ content: "Here is the note." });
  next.finish();
  const late = await model.nextUtilityCompletion();
  assert.match(late.input.messages[0].content, /^Generate a short conversation title/);
  const manual = await page.evaluate(async () => {
    const { sessionId } = await window.pi.getSnapshot();
    await window.pi.sessionRename(sessionId, "My manual title");
    return sessionId;
  });
  late.write({ content: "Late generated title" });
  late.finish();
  await waitForSessionTitle(page, "My manual title");
  return { generated: firstChat.id, manual, title: generatedTitle };
}

export async function verifyRestoredAuxiliaryModels(page, model, chats) {
  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  assert.deepEqual(snapshot.settings.auxiliaryModel, {
    providerId: "aux-model-fixture", modelId: model.utilityModelId,
  });
  assert.equal(snapshot.sessions.find(({ id }) => id === chats.generated)?.title, chats.title);
  assert.equal(snapshot.sessions.find(({ id }) => id === chats.manual)?.title, "My manual title");
  await chooseUtilityModel(page, "Follow current model");
  assert.equal((await page.evaluate(() => window.pi.settingsGet())).auxiliaryModel, null);
  await page.keyboard.press("Control+n");
  await waitForDesktopState(() => page.evaluate(async () => !(await window.pi.getSnapshot()).sessionId));
  await page.evaluate(async modelId => {
    const { composerId } = await window.pi.getSnapshot();
    await window.pi.sessionUpdateSettings(composerId, { model: { providerId: "primary-model-fixture", modelId } });
  }, model.visionModelId);
  await send(page, "Use this chat model");
  const reply = await model.nextCompletion();
  assert.equal(reply.input.model, model.visionModelId);
  reply.write({ content: "Reply using this chat model." });
  reply.finish();
  await waitForDesktopState(() => page.evaluate(async () => {
    const snapshot = await window.pi.getSnapshot();
    return snapshot.sessions.some(session => session.id === snapshot.sessionId && session.titleGenerated);
  }));
  assert.ok(model.titles.some(title => title.user === "Use this chat model" && title.model === model.visionModelId));
}
