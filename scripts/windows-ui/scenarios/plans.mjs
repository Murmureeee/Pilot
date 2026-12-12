// @env node
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  approvedFile,
  assertFits,
  button,
  editor,
  locales,
  minimumTextContrast,
  narrow,
  planPrompt,
  resize,
  selectAppearance,
  send,
  sendTool,
  wide,
} from "./helpers.mjs";

const plannedFile = "plan-mode.txt";
const revisedPlan = "1. Write the revised fixture note.\n2. Verify the file contents.";
const planningDraft = "Keep this draft while a plan awaits confirmation.";

async function verifyPlanLayout(card, locale) {
  await assertFits(card.getByRole("heading", { name: locale.plan }));
  for (const name of [locale.discardPlan, locale.editPlan, locale.executePlan])
    await assertFits(button(card, name));
  const contrast = await minimumTextContrast(card, "h2");
  assert.ok(contrast >= 4.5, "The plan status must meet text contrast requirements");
  return contrast;
}

export async function verifyPlanDraft(page, window, model, project) {
  await page.keyboard.press("Control+n");
  await page.locator('[data-session-id][aria-current="page"]').waitFor({ state: "hidden" });
  await page.keyboard.press("Control+l");
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));
  const modelTrigger = button(page, /^(Current model|Model and thinking effort)$/);
  await modelTrigger.press("Enter");
  const chooseModel = button(page, "Choose a model");
  await chooseModel.and(page.locator(":focus")).waitFor();
  await chooseModel.press("Enter");
  const savedModels = page.getByRole("toolbar", { name: "Choose a model", exact: true });
  await savedModels.getByRole("button", { name: /^Use global default/, pressed: true }).waitFor();
  await button(page, "Back to current model").press("Enter");
  await chooseModel.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Escape");
  await modelTrigger.and(page.locator(":focus")).waitFor();
  await editor(page).focus();
  for (const mode of ["Read-only", "Full access", "Ask first"]) {
    await page.keyboard.press("Shift+Tab");
    await button(page, mode).waitFor();
  }
  const planningMode = page.locator("[data-plan-mode]");
  await planningMode.waitFor({ state: "hidden" });
  await button(page, "Ask first").press("Enter");
  const menu = page.getByRole("menu");
  await menu.waitFor();
  assert.equal(await menu.getByRole("menuitem", { name: /^Plan mode/ }).count(), 0);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Ask first");

  const planCommand = page.getByRole("option", { name: /^Plan mode/ });
  await editor(page).fill("Keep this /plan draft.");
  await editor(page).evaluate((field) => {
    const caret = document.createRange();
    caret.setStart(field.firstChild, "Keep this /plan".length);
    caret.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(caret);
  });
  await assertFits(planCommand);
  await page.keyboard.press("Enter");
  await planningMode.waitFor();
  await page.locator("[data-run-status]").locator("[data-plan-mode]").waitFor();
  assert.equal((await editor(page).innerText()).replace(/\s+/g, " "), "Keep this draft.");
  await button(page, "Ask first").waitFor();
  for (const mode of ["Read-only", "Full access", "Ask first"]) {
    await page.keyboard.press("Shift+Tab");
    await button(page, mode).waitFor();
    await planningMode.waitFor();
  }
  await editor(page).fill("/plan");
  await planCommand.getByText("Exit Plan mode.").waitFor();
  await page.keyboard.press("Enter");
  await planningMode.waitFor({ state: "hidden" });
  await button(page, "Ask first").waitFor();

  await resize(page, window, narrow);
  await selectAppearance(page, locales[1], locales[0], "light");
  await editor(page).fill("/plan");
  const chinesePlanCommand = page.getByRole("option", { name: /^计划模式/ });
  await assertFits(chinesePlanCommand);
  await chinesePlanCommand.click();
  await assertFits(planningMode);
  await button(page, "确认模式").waitFor();
  await resize(page, window, wide);
  await selectAppearance(page, locales[0], locales[1], "dark");
  await send(page, planPrompt);
  const research = await model.nextCompletion();
  assert.deepEqual(research.input.tools.map((tool) => tool.function.name), [
    "read_file",
    "glob",
    "grep",
    "update_plan",
    "propose_plan",
    "ask_question",
    "run_subtask",
  ]);
  await editor(page).fill(planningDraft);
  sendTool(research, "fixture-plan-read", "read_file", { path: approvedFile });
  const proposal = await model.nextCompletion();
  assert.match(proposal.input.messages.at(-1).content, /Approved in the desktop scene/);
  sendTool(proposal, "fixture-plan-proposal", "propose_plan", {
    markdown: "1. Write the fixture note.\n2. Verify the file.",
  });
  const planning = await model.nextCompletion();
  planning.write({ content: "The plan is ready." });
  planning.finish();

  const target = "[data-plan-review]";
  const card = page.locator(target);
  await card.waitFor();
  assert.equal(await card.getAttribute("data-composer-request"), "true");
  await editor(page).waitFor({ state: "hidden" });
  await page.waitForFunction((selector) => document.activeElement?.matches(selector), target);
  assert.ok(!existsSync(join(project, plannedFile)));

  let current = locales[1];
  let minContrast = Infinity;
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme, target);
        current = locale;
        minContrast = Math.min(minContrast, await verifyPlanLayout(card, locale));
        console.log(`Checked plan review at ${size.width} × ${size.height} ${locale.lang} ${theme}`);
      }
    }
  }
  console.log("Plan status text minimum contrast " + minContrast.toFixed(2) + ":1");
  await resize(page, window, narrow, 1.5);
  await verifyPlanLayout(card, current);
  const edit = button(card, current.editPlan);
  await edit.press("Enter");
  const field = card.getByRole("textbox", { name: "Plan contents" });
  await page.waitForFunction(() => document.activeElement?.matches("[data-plan-review] textarea"));
  await field.press("Escape");
  await page.waitForFunction(
    (name) => document.activeElement?.textContent?.trim() === name,
    current.editPlan,
  );
  await page.keyboard.press("Enter");
  await field.fill(revisedPlan);
  await button(card, "Save plan").press("Enter");
  await card.getByText("Write the revised fixture note.", { exact: true }).waitFor();
  await page.waitForFunction(
    (name) => document.activeElement?.textContent?.trim() === name,
    current.editPlan,
  );
  await resize(page, window, wide);
}

export async function verifyPlanExecution(page, model, project) {
  await page.getByText(planPrompt.slice(0, 24), { exact: true }).first().waitFor();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await button(palette, "Pending").click();
  const search = palette.getByRole("textbox", { name: "Search" });
  await search.fill(planPrompt.slice(0, 20));
  await palette.locator('[data-pending-action="plan"]').waitFor();
  await search.press("Enter");
  const card = page.locator("[data-plan-review]");
  await card.getByText("Write the revised fixture note.", { exact: true }).waitFor();
  await card.getByText("Confirm to execute this plan in Ask first mode.", { exact: true }).waitFor();
  assert.ok(!existsSync(join(project, plannedFile)));
  await page.waitForFunction(() => document.activeElement?.matches("[data-plan-review]"));
  const execute = button(card, "Confirm and execute");
  const focusStops = [];
  for (let index = 0; index < 8; index++) {
    await page.keyboard.press("Tab");
    if (await execute.evaluate((element) => element === document.activeElement)) break;
    focusStops.push(await page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 60)));
  }
  assert.ok(
    await execute.evaluate((element) => element === document.activeElement),
    "Plan confirmation must be reachable with Tab. Focus reached: " + focusStops.join(", "),
  );
  await page.keyboard.press("Enter");
  const implementation = await model.nextCompletion();
  assert.match(implementation.input.messages.at(-1).content, /Write the revised fixture note/);
  assert.match(implementation.input.messages.at(-1).content, /The user approved the plan/);
  assert.ok(implementation.input.tools.some((tool) => tool.function.name === "write_file"));
  sendTool(implementation, "fixture-plan-write", "write_file", {
    path: plannedFile,
    content: "Revised plan implemented.\n",
  });
  const permission = page.locator("[data-permission-card]");
  await permission.getByText(join(project, plannedFile), { exact: true }).waitFor();
  assert.ok(!existsSync(join(project, plannedFile)), "Plan confirmation keeps tool approvals in effect");
  await page.waitForFunction(() => document.activeElement?.matches("[data-permission-card]"));
  await page.keyboard.press("Enter");
  const done = await model.nextCompletion();
  assert.equal(readFileSync(join(project, plannedFile), "utf8"), "Revised plan implemented.\n");
  done.write({ content: "The revised plan is implemented." });
  done.finish();
  await page.getByText("The revised plan is implemented.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  assert.equal(await editor(page).innerText(), planningDraft);
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));
  await button(page, "Ask first").waitFor();
  await page.keyboard.press("Control+k");
  await button(palette, "All").click();
  await search.clear();
  await search.press("Escape");
  await palette.waitFor({ state: "hidden" });
}
