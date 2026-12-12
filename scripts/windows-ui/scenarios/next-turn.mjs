// @env node
import assert from "node:assert/strict";
import {
  assertFits,
  assertLastTurnInput,
  button,
  editor,
  locales,
  narrow,
  pasteImage,
  resize,
  selectAppearance,
  send,
  waitForNextTurnIdle,
  waitForProjectDraft,
  wide,
} from "./helpers.mjs";

export const nextTurnLabels = {
  "zh-CN": {
    enqueue: "下一轮发送",
    disclosure: "下一轮待发",
    withdraw: (index) => "撤回第 " + index + " 条待发消息",
  },
  en: {
    enqueue: "Send in next turn",
    disclosure: "Next turn queue",
    withdraw: (index) => "Withdraw queued message " + index,
  },
};
const nextTurnSteer = "Add guidance to the current turn.";
const nextTurnFirst = "Run the first queued turn.";
const nextTurnSecond = "Run the second queued turn with its image.";
const nextTurnWithdrawn = "Withdraw this queued turn.";
const nextTurnDraft = "Keep this separate unsent draft.";
const nextTurnAfterStop = "Keep this turn queued after stopping.";
const nextTurnAfterRestart = "Keep this turn queued across restart.";

async function queueForNextTurn(page, labels, text, count) {
  const composer = editor(page);
  await composer.fill(text);
  assert.equal(await button(page, labels.enqueue).count(), 0);
  await composer.press("Control+Enter");
  await queueWithCount(page, count).waitFor();
  await page.waitForFunction(() => document.querySelector("[data-composer-editor]")?.innerText.trim() === "");
  await composer.and(page.locator(":focus")).waitFor();
}

function queueWithCount(page, count) {
  return page.locator(`[data-next-turn-queue="${count}"]`);
}

export async function revealNextTurns(page, labels, count) {
  await queueWithCount(page, count).waitFor();
  const region = page.getByRole("region", { name: labels.disclosure, exact: true });
  await region.getByRole("listitem").nth(count - 1).waitFor();
  return region;
}

export async function verifyNextTurnOrder(page, window, model, project, imageData) {
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  let labels = nextTurnLabels["zh-CN"];
  await page.evaluate(async ({ baseUrl, visionModelId }) => {
    await window.pi.settingsSave({
      providers: [{
        id: "next-turn-fixture", kind: "openai-compatible", name: "Next turn fixture",
        baseUrl, modelId: visionModelId, models: [{
          id: visionModelId, name: "Next turn vision model", overrides: { supportsImages: true },
        }],
      }],
      activeProviderId: "next-turn-fixture",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
    localStorage.setItem("pilot-locale", "zh-CN");
  }, { baseUrl: model.baseUrl, visionModelId: model.visionModelId });
  await page.reload();
  await waitForProjectDraft(page, project);
  await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
  await resize(page, window, wide);
  await selectAppearance(page, locales[0], locales[0], "light");
  await send(page, "Start the original turn.");
  const original = await model.nextCompletion();
  const origin = await snapshot();
  const id = origin.sessionId;
  const runId = origin.activeRuns.find(({ sessionId }) => sessionId === id).runId;
  assertLastTurnInput(original, "Start the original turn.");

  await send(page, nextTurnSteer);
  await queueForNextTurn(page, labels, nextTurnFirst, 1);
  assert.equal((await snapshot()).steerCount, 1);
  await pasteImage(page, "queued.png", imageData);
  await button(page, "查看图片 queued.png").waitFor();
  await queueForNextTurn(page, labels, nextTurnSecond, 2);
  await queueForNextTurn(page, labels, nextTurnWithdrawn, 3);
  await editor(page).fill(nextTurnDraft);

  let region = await revealNextTurns(page, labels, 3);
  const rows = region.getByRole("listitem");
  await button(rows.nth(1), "拖动排序").dragTo(rows.first(), { targetPosition: { x: 50, y: 4 } });
  await rows.first().getByText(nextTurnSecond, { exact: true }).waitFor();
  await button(rows.first(), "拖动排序").press("ArrowDown");
  await button(rows.nth(1), "拖动排序").and(page.locator(":focus")).waitFor();
  await page.keyboard.press("ArrowDown");
  await button(rows.last(), "拖动排序").and(page.locator(":focus")).waitFor();
  await page.keyboard.press("ArrowUp");
  await button(rows.nth(1), "拖动排序").and(page.locator(":focus")).waitFor();
  await region.getByRole("listitem").nth(0).getByText(nextTurnFirst, { exact: true }).waitFor();
  await region.getByRole("listitem").nth(1).getByText(nextTurnSecond, { exact: true }).waitFor();
  await assertFits(region);
  await resize(page, window, narrow, 1.5);
  await selectAppearance(page, locales[0], locales[1], "dark");
  labels = nextTurnLabels.en;
  region = await revealNextTurns(page, labels, 3);
  await assertFits(queueWithCount(page, 3));
  await assertFits(button(region, labels.withdraw(1)));
  await region.getByText("queued.png", { exact: true }).waitFor();
  await button(region, labels.withdraw(3)).press("Enter");
  await queueWithCount(page, 2).and(page.locator(":focus")).waitFor();
  await region.getByText(nextTurnWithdrawn, { exact: true }).waitFor({ state: "hidden" });
  await resize(page, window, wide);

  const worktree = await page.evaluate(async () => {
    const { composerId } = await window.pi.getSnapshot();
    const { branches } = await window.pi.sessionGitWorktrees(composerId);
    const base = branches.find(({ name }) => name === "main");
    const { worktree: selected } = await window.pi.sessionCreateGitWorktree(composerId, {
      baseBranch: base.name, baseCommit: base.commit, branch: "codex/queue-scene",
    });
    return selected;
  });
  assert.equal(worktree.projectDirectory, project);
  assert.notEqual(worktree.directory, project);
  await waitForProjectDraft(page, worktree.directory);
  await queueWithCount(page, 2).waitFor({ state: "hidden" });
  await send(page, "Use the separate worktree.");
  const other = await model.nextCompletion();
  assertLastTurnInput(other, "Use the separate worktree.");
  const otherSnapshot = await snapshot();
  assert.notEqual(otherSnapshot.sessionId, id);
  assert.equal(otherSnapshot.worktree.id, worktree.id);
  other.write({ content: "The separate worktree run finished." });
  other.finish();
  await waitForNextTurnIdle(page, otherSnapshot.sessionId);

  await page.locator('[data-session-id="' + id + '"]').click();
  await queueWithCount(page, 2).waitFor();
  await page.reload();
  region = await revealNextTurns(page, labels, 2);
  await region.getByText("queued.png", { exact: true }).waitFor();
  assert.equal(await editor(page).innerText(), nextTurnDraft);
  assert.deepEqual((await snapshot()).draftImages, []);

  original.write({ content: "The original reply is ready for guidance." });
  original.finish();
  const steer = await model.nextCompletion();
  assertLastTurnInput(steer, nextTurnSteer);
  assert.equal((await snapshot()).activeRuns.find(({ sessionId }) => sessionId === id).runId, runId);
  steer.write({ content: "The original turn used the guidance." });
  steer.finish();

  const first = await model.nextCompletion();
  assertLastTurnInput(first, nextTurnFirst);
  const firstRun = (await snapshot()).activeRuns.find(({ sessionId }) => sessionId === id);
  assert.notEqual(firstRun.runId, runId);
  assert.equal(firstRun.workingDirectory, project);
  first.write({ content: "The first queued turn finished." });
  first.finish();
  const second = await model.nextCompletion();
  const content = assertLastTurnInput(second, nextTurnSecond);
  assert.ok(content.some(({ type, image_url }) => type === "image_url" &&
    image_url.url === "data:image/png;base64," + imageData));
  const secondRun = (await snapshot()).activeRuns.find(({ sessionId }) => sessionId === id);
  assert.notEqual(secondRun.runId, firstRun.runId);
  assert.equal(secondRun.workingDirectory, project);
  assert.doesNotMatch(JSON.stringify(second.input.messages), /Withdraw this queued turn/);
  second.write({ content: "The second queued turn finished." });
  second.finish();
  await waitForNextTurnIdle(page, id);
  await queueWithCount(page, 1).waitFor({ state: "hidden" });
  assert.equal(await editor(page).innerText(), nextTurnDraft);
  return id;
}

export async function verifyNextTurnStopAndExit(page, app, model, id) {
  const labels = nextTurnLabels.en;
  await send(page, "Stop this active turn.");
  const stopped = await model.nextCompletion();
  await queueForNextTurn(page, labels, nextTurnAfterStop, 1);
  await button(page, "Stop").press("Enter");
  await stopped.waitForClose();
  await waitForNextTurnIdle(page, id);
  let region = await revealNextTurns(page, labels, 1);
  await region.getByText(nextTurnAfterStop, { exact: true }).waitFor();
  const queue = () => page.evaluate((sessionId) => window.pi.getNextTurnQueue(sessionId), id);
  assert.equal((await queue()).pause.kind, "stopped");
  await button(region, "Continue sending").press("Enter");
  const continued = await model.nextCompletion();
  assertLastTurnInput(continued, nextTurnAfterStop);
  await queueWithCount(page, 1).waitFor({ state: "hidden" });
  await queueForNextTurn(page, labels, nextTurnAfterRestart, 1);

  // Accept the native confirmation when withDesktop closes this running profile.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (_window, options) => {
      if (!options.detail?.includes("A task is running.")) throw new Error("Expected active task exit confirmation");
      return { response: 1, checkboxChecked: false };
    };
  });
}

export async function verifyNextTurnRestart(page, model, id) {
  const labels = nextTurnLabels.en;
  await page.locator('[data-session-id="' + id + '"]').click();
  let region = await revealNextTurns(page, labels, 1);
  await region.getByText(nextTurnAfterRestart, { exact: true }).waitFor();
  const state = () => page.evaluate((sessionId) => window.pi.getNextTurnQueue(sessionId), id);
  assert.equal((await state()).pause.kind, "restart");
  await button(page, "Resume task").press("Enter");
  const resumed = await model.nextCompletion();
  assert.doesNotMatch(JSON.stringify(resumed.input.messages), /Keep this turn queued across restart/);
  resumed.write({ content: "The interrupted task was resumed." });
  resumed.finish();
  await waitForNextTurnIdle(page, id);
  assert.equal((await state()).entries.length, 1);
  assert.equal((await state()).pause.kind, "restart");
  region = await revealNextTurns(page, labels, 1);
  await button(region, "Continue sending").press("Enter");
  const reply = await model.nextCompletion();
  assertLastTurnInput(reply, nextTurnAfterRestart);
  reply.write({ content: "The restored next turn finished." });
  reply.finish();
  await waitForNextTurnIdle(page, id);
  await queueWithCount(page, 1).waitFor({ state: "hidden" });
}
