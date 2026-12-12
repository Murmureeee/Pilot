// @env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFocusedSetting,
  button,
  conversationDisplayViewport,
  editor,
  narrow,
  resize,
  waitForConversationLayout,
  wide,
} from "./helpers.mjs";

const conversationDisplayDraft = "Keep this draft while changing conversation display.";
const conversationDisplayProgress = "I will inspect the fixture and check the result.";
const conversationDisplayThinking = "Check the recorded actions in their original order.";
const conversationDisplayAnswer = "The fixture checks are recorded.";
const conversationDisplayLegacyAnswer = "The older fixture checks are recorded.";
const conversationDisplayLatest = "This is the latest reply in the fixture chat.";
const conversationDisplayOutput = "Fixture command output";

export function seedConversationDisplay(profile) {
  const sessions = join(profile, "sessions");
  mkdirSync(sessions, { recursive: true });
  const sessionId = randomUUID();
  const legacyId = randomUUID();
  const timestamp = Date.now() - 3_600_000;
  const text = (value) => ({ type: "text", text: value });
  const user = (content) => ({ role: "user", content, timestamp });
  const assistant = (content) => ({ role: "assistant", content, timestamp });
  const steps = [
    ["read_file", { path: "fixture-notes.txt" }, "Fixture file contents", false],
    ["bash", { command: "echo fixture-ok" }, conversationDisplayOutput, false],
    ["bash", { command: "echo fixture-error" }, "命令失败（exit 7）\n输出:\nFixture check failed", true],
  ];
  const calls = steps.map(([name, args], index) => ({
    type: "toolCall", id: "conversation-display-" + index, name, arguments: args,
  }));
  const results = steps.map(([toolName, _args, output, isError], index) => ({
    role: "toolResult",
    toolName,
    toolCallId: calls[index].id,
    content: [text(output)],
    isError,
    timestamp,
  }));
  const save = (id, records) => writeFileSync(join(sessions, id + ".jsonl"),
    [{ type: "pilot_transcript", formatVersion: 1 }, ...records]
      .map((record) => JSON.stringify(record)).join("\n") + "\n");
  writeFileSync(join(profile, "settings.json"), JSON.stringify({ formatVersion: 1, providers: [] }));
  writeFileSync(join(sessions, "index.json"), JSON.stringify({
    formatVersion: 1,
    sessions: [[sessionId, "Conversation display fixture"], [legacyId, "Older conversation fixture"]]
      .map(([id, title]) => ({ id, title, titleCustom: true, createdAt: timestamp, updatedAt: timestamp })),
  }));
  save(sessionId, [
    user("Review the conversation display fixture."),
    assistant([text(conversationDisplayProgress), { type: "thinking", thinking: conversationDisplayThinking }, ...calls]),
    ...results,
    assistant([text(conversationDisplayAnswer)]),
    ...Array.from({ length: 8 }, (_, index) => [
      user(`Fixture follow-up request ${index + 1}`),
      assistant([text(`Fixture follow-up reply ${index + 1}`)]),
    ]).flat(),
    user("Finish the fixture chat."),
    assistant([text(conversationDisplayLatest)]),
  ]);
  save(legacyId, [user("Review the older fixture."), assistant(calls), ...results, assistant([text(conversationDisplayLegacyAnswer)])]);
  return { sessionId, legacyId };
}

const conversationDisplayGroupTrigger = "> [data-slot=trace-collapsible] > [data-slot=trace-collapsible-trigger]";

async function openConversationDisplaySettings(page, current) {
  await button(page.getByRole("navigation", { name: "应用导航" }), "设置").press("Enter");
  const search = page.getByRole("searchbox", { name: "搜索设置" });
  await search.fill("对话显示");
  await search.press("Enter");
  await assertFocusedSetting(page, "对话显示");
  const control = page.getByRole("combobox", { name: "对话显示", exact: true });
  assert.equal(await control.innerText(), current);
  return control;
}

async function changeConversationDisplay(page, current, next) {
  const control = await openConversationDisplaySettings(page, current);
  await control.press("Enter");
  const selected = page.getByRole("option", { name: next, exact: true });
  await selected.waitFor();
  await selected.press("Enter");
  await control.getByText(next, { exact: true }).waitFor();
  const navigation = page.getByRole("navigation", { name: "应用导航" });
  await button(navigation, "聊天").press("Enter");
  await button(navigation, "设置").and(page.locator(":focus")).waitFor();
}

function visibleConversationSteps(activity) {
  return activity.locator('[data-tool-state]:visible [data-transcript-field="input"]').allTextContents();
}

async function moveToConversationPart(page, text) {
  const viewport = page.locator(conversationDisplayViewport);
  const part = viewport.locator("[data-transcript-part]").filter({ has: page.getByText(text, { exact: true }) });
  await part.scrollIntoViewIfNeeded();
  await waitForConversationLayout(page);
  const key = await part.getAttribute("data-transcript-part");
  await viewport.evaluate(async (scroller, key) => {
    const element = scroller.querySelector(`[data-transcript-part="${CSS.escape(key)}"]`);
    // Offscreen message rows can replace their intrinsic heights as they enter the viewport.
    for (let attempt = 0; attempt < 10; attempt++) {
      const adjustment = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 3;
      if (Math.abs(adjustment) <= 1) break;
      scroller.scrollTop += adjustment;
      await new Promise(requestAnimationFrame);
    }
  }, key);
  await waitForConversationPart(page, key);
  return key;
}

async function waitForConversationPart(page, key, offset = -3) {
  await page.waitForFunction(({ selector, key, offset }) => {
    const scroller = document.querySelector(selector);
    const element = scroller?.querySelector(`[data-transcript-part="${CSS.escape(key)}"]`);
    return element && Math.abs(element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset) <= 3;
  }, { selector: conversationDisplayViewport, key, offset });
}

async function scrollUpFromConversationEnd(page, viewport) {
  await viewport.press("PageUp");
  await page.waitForFunction((selector) => {
    const scroller = document.querySelector(selector);
    return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > scroller.clientHeight / 2;
  }, conversationDisplayViewport);
  const anchor = await viewport.evaluate(async (scroller) => {
    let stable = 0;
    for (let frame = 0; frame < 30 && stable < 3; frame++) {
      const top = scroller.scrollTop;
      await new Promise(requestAnimationFrame);
      stable = top === scroller.scrollTop ? stable + 1 : 0;
    }
    const { top, bottom } = scroller.getBoundingClientRect();
    for (const part of scroller.querySelectorAll("[data-transcript-part]")) {
      const rect = part.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > top && rect.top < bottom)
        return { key: part.dataset.transcriptPart, offset: rect.top - top };
    }
  });
  assert.ok(anchor, "Scrolling up must leave a visible transcript anchor");
  return anchor;
}

export async function verifyConversationDisplay(page, window, { sessionId }) {
  await resize(page, window, wide);
  const session = page.locator(`[data-session-id="${sessionId}"]`);
  await session.click();
  const viewport = page.locator(conversationDisplayViewport);
  const latest = viewport.getByText(conversationDisplayLatest, { exact: true });
  await latest.waitFor();
  await page.waitForFunction((selector) => {
    const scroller = document.querySelector(selector);
    return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 3 && scroller.scrollTop > 0;
  }, conversationDisplayViewport);
  await editor(page).fill(conversationDisplayDraft);

  const progress = viewport.getByText(conversationDisplayProgress, { exact: true });
  const answer = viewport.getByText(conversationDisplayAnswer, { exact: true });
  const thinking = viewport.getByText(conversationDisplayThinking, { exact: true });
  const activity = viewport.locator("[data-reply-activity]");
  const trigger = activity.locator(conversationDisplayGroupTrigger);
  await progress.scrollIntoViewIfNeeded();
  await answer.waitFor();
  await trigger.and(page.locator('[aria-expanded="false"]')).waitFor();
  await trigger.getByText("读取 1 个文件 · 运行 2 条命令", { exact: true }).waitFor();
  await trigger.getByText("1 步失败", { exact: true }).waitFor();
  await viewport.locator("[data-reply-summary]").getByText("已处理 3 步", { exact: true }).waitFor();
  assert.equal(await thinking.isVisible(), false);
  assert.deepEqual(await visibleConversationSteps(activity), []);
  await trigger.press("Enter");
  const steps = ["读取文件 fixture-notes.txt", "运行了 echo fixture-ok", "失败 echo fixture-error"];
  await activity.getByText(steps[1], { exact: true }).waitFor();
  assert.deepEqual(await visibleConversationSteps(activity), steps);
  await activity.getByText("退出码 7", { exact: true }).waitFor();
  const failureOutput = activity.getByText("Fixture check failed", { exact: true });
  assert.equal(await failureOutput.isVisible(), false);
  const commandOutput = activity.getByText(conversationDisplayOutput, { exact: true });
  assert.equal(await commandOutput.isVisible(), false);
  await button(activity, steps[1]).press("Enter");
  await commandOutput.waitFor();

  // Use the viewport's scroll key to leave bottom following before choosing the reading anchor.
  await viewport.press("Home");
  await page.waitForFunction((selector) => document.querySelector(selector)?.scrollTop <= 1, conversationDisplayViewport);
  const answerPart = await moveToConversationPart(page, conversationDisplayAnswer);
  await changeConversationDisplay(page, "标准", "思考");
  await session.and(page.locator('[aria-current="page"]')).waitFor();
  assert.equal(await editor(page).innerText(), conversationDisplayDraft);
  await thinking.waitFor();
  await commandOutput.waitFor();
  await trigger.and(page.locator('[aria-expanded="true"]')).waitFor();
  await waitForConversationLayout(page);
  await waitForConversationPart(page, answerPart);
  const note = viewport.locator('[data-thinking-state="complete"]');
  await note.getByText("思考摘要", { exact: true }).waitFor();
  await note.getByRole("button").press("Enter");
  await thinking.waitFor({ state: "hidden" });
  await note.getByRole("button").press("Space");
  await thinking.waitFor();

  await resize(page, window, narrow);
  await page.locator('[data-slot="message-scroller-button"][data-direction="end"]').press("Enter");
  await waitForConversationLayout(page);
  const waitForBottom = async () => {
    try {
      await page.waitForFunction((selector) => {
        const scroller = document.querySelector(selector);
        return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 3;
      }, conversationDisplayViewport);
    } catch (error) {
      const remaining = await viewport.evaluate((scroller) =>
        scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
      throw new Error(`Conversation viewport remained ${remaining}px from the bottom`, { cause: error });
    }
  };
  await waitForBottom();
  await changeConversationDisplay(page, "思考", "详细");
  await waitForBottom();
  await trigger.waitFor({ state: "hidden" });
  assert.deepEqual(await visibleConversationSteps(activity), steps);
  assert.equal(await failureOutput.isVisible(), false);
  await progress.waitFor();
  await answer.waitFor();
  await thinking.waitFor();

  await page.keyboard.press("Control+f");
  const find = page.locator("[data-chat-find-input]");
  await find.fill(conversationDisplayLatest);
  await latest.locator('xpath=ancestor::*[@data-chat-find-current]').waitFor();
  await page.waitForFunction(() => CSS.highlights?.has("pilot-chat-find"));
  const narrowPart = await scrollUpFromConversationEnd(page, viewport);
  await changeConversationDisplay(page, "详细", "标准");
  assert.equal(await find.inputValue(), conversationDisplayLatest);
  await trigger.and(page.locator('[aria-expanded="true"]')).waitFor();
  await commandOutput.waitFor();
  await waitForConversationLayout(page);
  await waitForConversationPart(page, narrowPart.key, narrowPart.offset);
  await changeConversationDisplay(page, "标准", "详细");
}

export async function verifyRestoredConversationDisplay(page, window, { legacyId }) {
  await resize(page, window, wide);
  await page.locator(`[data-session-id="${legacyId}"]`).click();
  const viewport = page.locator(conversationDisplayViewport);
  await viewport.getByText(conversationDisplayLegacyAnswer, { exact: true }).waitFor();
  const activity = viewport.locator("[data-reply-activity]");
  await activity.locator(conversationDisplayGroupTrigger).waitFor({ state: "hidden" });
  await activity.getByText("读取文件 fixture-notes.txt", { exact: true }).waitFor();
  assert.equal(await viewport.locator("[data-thinking-state]").count(), 0);
  await openConversationDisplaySettings(page, "详细");
}
