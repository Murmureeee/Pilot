// @env node
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  approvalReply,
  approvedFile,
  assertFits,
  button,
  conversationDisplayViewport,
  draft,
  editor,
  firstChunk,
  locales,
  narrow,
  openSettings,
  resize,
  selectAppearance,
  send,
  sendTool,
  streamPrompt,
  waitForConversationLayout,
  waitForIdle,
  wide,
} from "./helpers.mjs";

const streamReply = firstChunk + " before the reply finishes.";
const deniedFile = "denied.txt";
const fileContents = "Approved in the desktop scene.\n";

export async function verifyFirstRun(page, window, app, model, project) {
  await resize(page, window, wide);
  await openSettings(page, locales[0], "供应商");
  const row = page.locator('[data-provider-row="faux-default"]');
  const edit = button(row, "编辑…");
  await edit.press("Enter");
  await page.getByRole("heading", { name: "Faux 测试", exact: true }).and(page.locator(":focus")).waitFor();
  const name = page.getByLabel("名称", { exact: true });
  await name.fill("未保存的名称");
  await button(page, "返回提供方列表").press("Enter");
  const discard = page.getByRole("dialog", { name: "放弃未保存的改动？" });
  await button(discard, "取消").press("Enter");
  await discard.waitFor({ state: "hidden" });
  assert.equal(await name.inputValue(), "未保存的名称");
  await button(page, "返回提供方列表").press("Enter");
  await button(discard, "放弃改动").press("Enter");
  await edit.and(page.locator(":focus")).waitFor();
  await edit.press("Enter");
  await page.getByRole("heading", { name: "Faux 测试", exact: true }).waitFor();
  // Removing the demo from this profile makes the first-run wizard available.
  await button(page, "删除提供方").press("Enter");
  const remove = page.getByRole("dialog", { name: "删除提供方" });
  await button(remove, "删除").press("Enter");
  await row.waitFor({ state: "hidden" });
  await button(page, "添加提供方").and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Control+l");
  await button(page, "配置模型").click();
  const setup = page.getByRole("dialog", { name: "开始配置 Pilot" });
  await button(setup, /OpenAI 兼容/).click();
  await button(setup, "下一步").click();
  await setup.getByRole("textbox", { name: "Base URL" }).fill(model.baseUrl);
  await button(setup, "下一步").click();
  await button(setup, "浏览模型目录").click();
  await button(setup, model.modelId).click();
  await button(setup, "测试连接").click();
  const ping = await model.nextCompletion();
  assert.equal(ping.input.messages.at(-1).content, "ping");
  ping.write({ content: "OK" });
  ping.finish();
  await setup.getByText(/连接正常/).waitFor();
  await button(setup, "完成配置").click();
  await setup.waitFor({ state: "hidden" });
  await button(page, "配置模型").waitFor({ state: "hidden" });

  await openSettings(page, locales[0], "常规");
  const notifications = page.getByRole("switch", { name: "桌面通知", exact: true });
  assert.equal(await notifications.getAttribute("aria-checked"), "true");
  await notifications.click();
  await page.getByRole("switch", { name: "桌面通知", checked: false }).waitFor();
  await page.keyboard.press("Control+l");

  // Exercise the application's project entry with a deterministic native picker result.
  await app.evaluate(({ dialog }, folder) => {
    const showOpenDialog = dialog.showOpenDialog;
    dialog.showOpenDialog = async (_window, options) => {
      dialog.showOpenDialog = showOpenDialog;
      if (!options?.properties.includes("openDirectory"))
        throw new Error("Expected a directory picker");
      return { canceled: false, filePaths: [folder] };
    };
  }, project);
  await page.keyboard.press("Control+o");
  await button(page.locator("main"), basename(project)).waitFor();
}

export async function verifyStreamingReply(page, model) {
  await editor(page).waitFor();
  assert.equal(await editor(page).innerText(), streamPrompt);
  const before = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(before.sessionId, null);
  assert.deepEqual(before.sessions, []);
  await editor(page).press("Enter");
  const reply = await model.nextCompletion();
  const after = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(after.sessionId, before.composerId);
  assert.equal(after.sessions.length, 1);
  await page.locator("[data-session-id]").waitFor();
  assert.equal(reply.input.messages.at(-1).content, streamPrompt);
  reply.write({ content: firstChunk });
  await page.getByText(firstChunk, { exact: true }).waitFor();
  await button(page, "停止").waitFor();
  reply.write({ content: streamReply.slice(firstChunk.length) });
  reply.finish();
  await page.getByText(streamReply, { exact: true }).waitFor();
  await button(page, "停止").waitFor({ state: "hidden" });
  await waitForIdle(page);
}

const sendScrollPrompt = "Check and update one fixture note.";
const sendScrollDraft = "Keep this draft across the approval and question.";
const planReviewDraft = "Keep this draft across plan review.";
const sendScrollAnswer = "Use the shorter note.";

export async function verifySendScrollRequests(page, window, model, project) {
  await resize(page, window, wide);
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "chat-request-fixture", kind: "openai-compatible", name: "Chat request fixture",
        baseUrl, modelId, models: [{ id: modelId, name: "Fixture model" }] }],
      activeProviderId: "chat-request-fixture",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
    localStorage.setItem("pilot-locale", "zh-CN");
    localStorage.setItem("pilot-theme", "light");
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "zh-CN");

  const viewport = page.locator(conversationDisplayViewport);
  const status = (label) =>
    viewport.getByText(label, { exact: true }).and(page.locator("[data-reply-request]"));
  const focus = page.locator(":focus");
  const trust = page.locator("[data-project-trust-card]");
  await editor(page).waitFor();
  assert.equal(await page.locator("[data-session-id]").count(), 0);
  await send(page, sendScrollPrompt);
  await trust.and(focus).waitFor();
  await viewport.getByText(sendScrollPrompt, { exact: true }).waitFor();
  await status("等待项目信任").waitFor();
  const sessionId = await page.locator('[data-session-id][aria-current="page"]').getAttribute("data-session-id");
  await button(trust, "信任项目配置").press("Enter");
  const completion = await model.nextCompletion();
  await status("项目配置已信任").waitFor();
  assert.equal(await viewport.getByText(sendScrollPrompt, { exact: true }).count(), 1);
  assert.equal(completion.input.messages.at(-1).content, sendScrollPrompt);
  await editor(page).and(focus).waitFor();
  await editor(page).fill(sendScrollDraft);

  const bottom = () => page.waitForFunction((selector) => {
    const scroller = document.querySelector(selector);
    return scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 3;
  }, conversationDisplayViewport);
  const first = Array.from({ length: 30 }, (_, i) => "Fixture paragraph " + (i + 1) + ".").join("\n\n");
  completion.write({ content: first });
  await viewport.getByText("Fixture paragraph 30.", { exact: true }).waitFor();
  await bottom();
  await resize(page, window, narrow);
  await bottom();
  await waitForConversationLayout(page);
  await viewport.and(page.locator(":not([data-autoscrolling])")).waitFor();
  await viewport.press("PageUp");
  const jump = button(page, "回到最新消息").and(page.locator('[data-active="true"]'));
  await jump.waitFor();
  const offset = await viewport.evaluate((element) => new Promise((resolve) => {
    let previous = element.scrollTop;
    let settledFrames = 0;
    const sample = () => {
      const current = element.scrollTop;
      settledFrames = current === previous ? settledFrames + 1 : 0;
      previous = current;
      if (settledFrames === 4) resolve(current);
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }));
  assert.ok(offset > 0, "Keep a reading position between the beginning and the end");
  const keepReadingPosition = () => page.waitForFunction(([selector, position]) =>
    Math.abs(document.querySelector(selector).scrollTop - position) <= 3,
  [conversationDisplayViewport, offset]);
  completion.write({ content: "\n\nNew text below the reading position." });
  await viewport.getByText("New text below the reading position.", { exact: true }).waitFor();
  await keepReadingPosition();
  sendTool(completion, "chat-request-write", "write_file", { path: "chat-request.txt", content: "Checked note.\n" });
  const approval = page.locator("[data-permission-card]");
  await approval.waitFor();
  await status("等待审批").waitFor();
  await keepReadingPosition();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "搜索", exact: true });
  await button(palette, "待处理").click();
  await palette.locator('[data-pending-action="approval"][aria-selected="true"]').waitFor();
  await palette.getByRole("textbox", { name: "搜索" }).press("Enter");
  await approval.and(focus).waitFor();
  await assertFits(button(approval, "本次允许"));
  await approval.press("Enter");
  await keepReadingPosition();
  await status("本次已允许").waitFor();
  await editor(page).and(focus).waitFor();
  assert.equal(await editor(page).innerText(), sendScrollDraft);
  const questionTurn = await model.nextCompletion();
  assert.equal(readFileSync(join(project, "chat-request.txt"), "utf8"), "Checked note.\n");
  const liveChanges = page.locator("[data-live-changes]");
  await liveChanges.getByText("变更了 1 个文件", { exact: true }).waitFor();
  await assertFits(liveChanges);
  assert.equal(await viewport.locator("[data-file-changes]").count(), 0);
  await jump.press("Enter");
  await bottom();
  questionTurn.write({ content: "\n\nI need your preference before finishing the fixture." });
  await viewport.getByText("I need your preference before finishing the fixture.", { exact: true }).waitFor();
  await bottom();
  sendTool(questionTurn, "chat-request-question", "ask_question", {
    question: "Which note should be used?",
    options: [sendScrollAnswer, "Keep the longer note."],
    descriptions: ["Concise summary", "Include the original details"],
    recommended: 1,
    followUps: [{ question: "What should the note mention?" }],
  });
  const question = page.locator("[data-question-card]");
  await question.waitFor();
  await liveChanges.waitFor({ state: "hidden" });
  await status("等待回答").waitFor();
  await bottom();
  await resize(page, window, narrow, 1.5);
  await assertFits(button(question, "跳过"));
  await question.getByText("Concise summary", { exact: true }).waitFor();
  await question.press("1");
  const answer = question.getByRole("textbox", { name: "你的回答" });
  await answer.press("Enter");
  await question.getByText("请输入回答。", { exact: true }).waitFor();
  await answer.fill("Version ");
  await answer.press("2");
  await button(question, "上一题").press("Enter");
  await button(question, "下一题").press("Enter");
  assert.equal(await answer.inputValue(), "Version 2");
  await answer.press("Enter");
  await status("已回答").waitFor();
  await status("已回答").locator("..").getByText(/Use the shorter note.*Version 2/s).waitFor();
  const finished = await model.nextCompletion();
  finished.write({ content: "The approved note is ready." });
  finished.finish();
  await waitForIdle(page);
  await editor(page).and(focus).waitFor();
  assert.equal(await editor(page).innerText(), sendScrollDraft);
  await bottom();

  const changes = viewport.locator("[data-file-changes]");
  assert.equal(await liveChanges.count(), 0);
  await changes.locator("[data-slot=trace-collapsible-trigger]").press("Enter");
  const evidence = changes.locator("[data-review-file]");
  await assertFits(evidence);
  await evidence.press("Enter");
  const tab = page.getByRole("tab", { name: /^变更/, selected: true });
  await tab.and(focus).waitFor();
  await page.locator("[data-file-diff]").getByText("Checked note.", { exact: true }).waitFor();
  await tab.press("Escape");
  await evidence.and(focus).waitFor();
  assert.equal(await editor(page).innerText(), sendScrollDraft);

  await resize(page, window, narrow);
  await selectAppearance(page, locales[0], locales[1], "dark");
  const plan = page.locator("[data-plan-review]");
  for (const confirm of [true, false]) {
    await editor(page).fill("/plan");
    await page.getByRole("option", { name: /^Plan mode/ }).waitFor();
    await editor(page).press("Enter");
    await send(page, confirm ? "Plan a small fixture check." : "Plan an optional follow-up.");
    const proposal = await model.nextCompletion();
    await editor(page).fill(planReviewDraft);
    sendTool(proposal, "chat-plan-proposal-" + confirm, "propose_plan", {
      markdown: confirm ? "Check the contents of the approved note." : "Review the optional follow-up.",
    });
    const ready = await model.nextCompletion();
    ready.write({ content: "The fixture plan is ready for review." });
    ready.finish();
    await plan.and(focus).waitFor();
    await status("Plan awaiting confirmation").waitFor();
    await assertFits(button(plan, locales[1].executePlan));
    await button(plan, confirm ? locales[1].executePlan : locales[1].discardPlan).press("Enter");
    if (confirm) {
      const execution = await model.nextCompletion();
      execution.write({ content: "Checked the fixture note." });
      execution.finish();
      await viewport.getByText("Checked the fixture note.", { exact: true }).waitFor();
      await button(page, "Send").waitFor();
    }
    await status(confirm ? "Plan confirmed" : "Plan discarded").waitFor();
    await editor(page).and(focus).waitFor();
    assert.equal(await editor(page).innerText(), planReviewDraft);
  }
  return sessionId;
}

export async function verifyRestoredSendScrollRequests(page, sessionId) {
  const title = sendScrollPrompt.slice(0, 24);
  await editor(page).waitFor();
  await button(page, "Search").press("Enter");
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  const search = palette.getByRole("textbox", { name: "Search" });
  await search.fill(title);
  await palette.getByRole("option", { name: new RegExp(title), selected: true }).waitFor();
  await search.press("Enter");
  await palette.waitFor({ state: "hidden" });
  await page.locator('[data-session-id="' + sessionId + '"][aria-current="page"]')
    .waitFor({ state: "attached" });
  const viewport = page.locator(conversationDisplayViewport);
  for (const label of ["Project configuration trusted", "Allowed once", "Answered", "Plan confirmed", "Plan discarded"]) {
    const outcome = viewport.locator("[data-reply-request]").filter({ hasText: label });
    await outcome.scrollIntoViewIfNeeded();
    await outcome.waitFor();
  }
  assert.equal(await viewport.getByText(sendScrollPrompt, { exact: true }).count(), 1);
  await editor(page).waitFor();
  assert.equal(await editor(page).innerText(), planReviewDraft);
  assert.equal(await page.locator("[data-composer-request]").count(), 0);
}

async function rewindState(page, sessionId) {
  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(snapshot.sessionId, sessionId);
  const session = snapshot.sessions.find(({ id }) => id === sessionId);
  assert.ok(session?.lastTask?.taskId);
  return {
    task: session.lastTask.taskId,
    result: session.lastRunResult,
    messages: snapshot.messages.map(({ id }) => id),
  };
}

export async function verifyTextRewind(page, model, sessionId) {
  const expected = await rewindState(page, sessionId);
  await send(page, "Add one temporary text turn.");
  const completion = await model.nextCompletion();
  await editor(page).fill(planReviewDraft);
  const reply = "Remove just this temporary reply.";
  completion.write({ content: reply });
  completion.finish();
  const viewport = page.locator(conversationDisplayViewport);
  await viewport.getByText(reply, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const later = await rewindState(page, sessionId);
  assert.notEqual(later.task, expected.task);
  assert.equal(later.messages.length, expected.messages.length + 2);

  await button(viewport, "Rewind to here").last().press("Enter");
  const dialog = page.locator("[data-message-rewind]");
  await dialog.getByText(/^Remove 2 messages after/).waitFor();
  await dialog.getByText("This range contains only chat messages.", { exact: true }).waitFor();
  await button(dialog, "Confirm rewind").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await viewport.getByText(reply, { exact: true }).waitFor({ state: "hidden" });
  await editor(page).and(page.locator(":focus")).waitFor();
  assert.equal(await editor(page).innerText(), planReviewDraft);
  assert.deepEqual(await rewindState(page, sessionId), expected);
  return expected;
}

export async function verifyRestoredTextRewind(page, sessionId, expected) {
  await verifyRestoredSendScrollRequests(page, sessionId);
  assert.deepEqual(await rewindState(page, sessionId), expected);
}

export async function verifyUnsentDraft(page) {
  const composer = editor(page);
  await composer.fill(streamPrompt);
  const draftStatus = () => page.evaluate(() => window.pi.getSnapshot());
  const typed = await draftStatus();
  assert.equal(typed.sessionId, null);
  assert.deepEqual(typed.sessions, []);
  assert.deepEqual(typed.composerDraft, [streamPrompt]);
  assert.equal(await page.locator("[data-session-id]").count(), 0);
  await composer.press("Shift+Tab");
  await button(page, "只读").waitFor();
  await composer.fill("/plan");
  await page.getByRole("option", { name: /^计划模式/ }).waitFor();
  await composer.press("Enter");
  await page.locator("[data-plan-mode]").waitFor();
  const planning = await draftStatus();
  assert.equal(planning.sessionId, null);
  assert.deepEqual(planning.sessions, []);
  assert.equal(planning.composerId, typed.composerId);
  await composer.fill("/plan");
  await composer.press("Enter");
  await page.locator("[data-plan-mode]").waitFor({ state: "hidden" });
  await composer.press("Shift+Tab");
  await button(page, "完全访问").waitFor();
  await composer.press("Shift+Tab");
  await button(page, "确认模式").waitFor();
  await composer.fill(streamPrompt);
  const saved = await draftStatus();
  assert.equal(saved.sessionId, null);
  assert.deepEqual(saved.sessions, []);
  assert.deepEqual(saved.composerDraft, [streamPrompt]);
}

export async function verifyApprovals(page, window, model, project) {
  await send(page, "Request two fixture file writes for review.");
  const reply = await model.nextCompletion();
  await editor(page).fill(draft);
  reply.write({
    tool_calls: [approvedFile, deniedFile].map((path, index) => ({
      index,
      id: "fixture-write-" + index,
      type: "function",
      function: { name: "write_file", arguments: JSON.stringify({ path, content: fileContents }) },
    })),
  });
  reply.finish("tool_calls");
  const approval = page.locator("[data-permission-card]");
  await approval.getByText(join(project, approvedFile), { exact: true }).waitFor();
  await approval.getByText(fileContents.trim(), { exact: true }).waitFor();
  assert.equal(existsSync(join(project, approvedFile)), false, "No write before approval");
  await editor(page).waitFor({ state: "hidden" });
  await resize(page, window, narrow);
  await assertFits(button(approval, "本次允许"));
  await assertFits(button(approval, "拒绝"));
  await page.waitForFunction(() => document.activeElement?.matches("[data-permission-card]"));
  await page.keyboard.press("Enter");
  await approval.getByText(join(project, deniedFile), { exact: true }).waitFor();
  assert.equal(existsSync(join(project, deniedFile)), false, "No write before denial");
  await page.waitForFunction(() => document.activeElement?.matches("[data-permission-card]"));
  await page.keyboard.press("Escape");

  const result = await model.nextCompletion();
  const tools = result.input.messages.filter(({ role }) => role === "tool");
  assert.deepEqual(
    tools.map(({ tool_call_id }) => tool_call_id),
    ["fixture-write-0", "fixture-write-1"],
  );
  assert.match(JSON.stringify(tools[1]), /用户拒绝了本次工具调用/);
  assert.equal(readFileSync(join(project, approvedFile), "utf8"), fileContents);
  assert.equal(existsSync(join(project, deniedFile)), false, "A denied write stays absent");
  result.write({ content: approvalReply });
  result.finish();
  await approval.waitFor({ state: "hidden" });
  await waitForIdle(page);
  assert.equal(await editor(page).innerText(), draft);
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));
  await page.getByText(approvalReply, { exact: true }).waitFor();
  const changes = page.locator("[data-file-changes]");
  const summary = changes.locator("[data-slot=trace-collapsible-trigger]");
  await summary.and(page.locator('[aria-expanded="false"]')).waitFor();
  await summary.press("Enter");
  const open = changes.locator("[data-review-file]");
  await open.press("Enter");
  const selectedTab = page.getByRole("tab", { name: /^变更/, selected: true });
  await selectedTab.and(page.locator(":focus")).waitFor();
  const panel = page.locator('[data-file-changes-panel]:visible');
  const section = panel.locator("[data-change-section]");
  await section.locator("[data-file-diff]").getByText(fileContents.trim(), { exact: true }).waitFor();
  const undo = button(section, "撤销…");
  await undo.press("Enter");
  const confirmation = page.getByRole("dialog", { name: "预览撤销范围", exact: true });
  await confirmation.getByText(approvedFile, { exact: true }).waitFor();
  await button(confirmation, "取消").and(page.locator(":focus")).press("Escape");
  await confirmation.waitFor({ state: "hidden" });
  await undo.and(page.locator(":focus")).waitFor();
  assert.equal(readFileSync(join(project, approvedFile), "utf8"), fileContents);
  await selectedTab.press("Escape");
  await open.and(page.locator(":focus")).waitFor();
}
