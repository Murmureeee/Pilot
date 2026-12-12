// @env node
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";

import { stopProcessTree } from "../windows-process.mjs";

const wide = { width: 1100, height: 750 };
const narrow = { width: 720, height: 480 };
const streamPrompt = "Desktop stream scene";
const firstChunk = "The first part is visible";
const streamReply = firstChunk + " before the reply finishes.";
const approvalReply = "The desktop file approvals are complete.";
const draft = "Keep this draft while approval is pending.";
const instructions = "Use the desktop scene fixture when verifying this profile.";
const approvedFile = "approved.txt";
const deniedFile = "denied.txt";
const fileContents = "Approved in the desktop scene.\n";
const planPrompt = "Plan a change to a desktop fixture file.";
const plannedFile = "plan-mode.txt";
const revisedPlan = "1. Write the revised fixture note.\n2. Verify the file contents.";
const planningDraft = "Keep this draft while a plan awaits confirmation.";
const shellSearch = 'Write-Output "PilotFindCommand"';
const templateName = "audit-note";
const templateCommand = "/prompt-" + templateName;
const templateText = "Check {{file}} against {{rule}} and summarize {{file}}.";

const locales = [
  {
    lang: "zh-CN",
    name: "简体中文",
    settings: "设置",
    appearance: "外观",
    theme: "主题",
    light: "亮色",
    dark: "暗色",
    tabs: ["变更", "文件", "验证", "终端"],
    subagents: "子智能体",
    reviewOpenMenu: "更多打开方式",
    showTabs: "显示标签页",
    hideTabs: "隐藏标签页",
    back: "返回对话",
    workbenchSearch: "搜索文件或输入 URL",
    plan: "等待确认计划",
    editPlan: "编辑计划",
    discardPlan: "放弃计划",
    executePlan: "确认并执行",
    more: "更多操作",
    instructionSources: "指令来源",
    instructionOrder: "指令生效顺序",
    close: "关闭",
  },
  {
    lang: "en",
    name: "English",
    settings: "Settings",
    appearance: "Appearance",
    theme: "Theme",
    light: "Light",
    dark: "Dark",
    tabs: ["Changes", "Files", "Verify", "Terminal"],
    subagents: "Subagents",
    reviewOpenMenu: "More ways to open",
    showTabs: "Show tabs",
    hideTabs: "Hide tabs",
    back: "Back to chat",
    workbenchSearch: "Search files or enter URL",
    plan: "Plan awaiting confirmation",
    editPlan: "Edit plan",
    discardPlan: "Discard plan",
    executePlan: "Confirm and execute",
    more: "More actions",
    instructionSources: "Instruction sources",
    instructionOrder: "Instruction order",
    close: "Close",
  },
];

function button(scope, name) {
  return scope.getByRole("button", { name, exact: typeof name === "string" });
}

function editor(page) {
  return page.locator("[data-composer-editor]");
}

function feedback(page) {
  return page.locator("[data-feedback-bar] [data-sonner-toast][data-visible=true][data-removed=false]");
}

async function expectFeedback(page, title, type = "success") {
  const notice = feedback(page).filter({ has: page.getByText(title, { exact: typeof title === "string" }) });
  await notice.and(page.locator('[data-type="' + type + '"]')).waitFor();
  assert.equal(await feedback(page).count(), 1, "Only one feedback notice should be visible");
  return notice;
}

async function assertMutedActivity(locator, animation) {
  const page = locator.page();
  await locator.waitFor();
  try {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await page.emulateMedia({ reducedMotion });
      const { color, mutedForeground, animationName } = await locator.evaluate((element) => {
        const probe = document.createElement("span");
        probe.style.color = "var(--muted-foreground)";
        element.parentElement.append(probe);
        const mutedForeground = getComputedStyle(probe).color;
        probe.remove();
        const style = getComputedStyle(element);
        return { color: style.color, mutedForeground, animationName: style.animationName };
      });
      assert.equal(color, mutedForeground, `${animation} activity should use the muted foreground`);
      assert.equal(animationName, reducedMotion === "reduce" ? "none" : animation);
    }
  } finally {
    await page.emulateMedia({ reducedMotion: null });
  }
}

async function assertFloatingFeedback(notice, heading) {
  await assertFits(notice);
  const headingElement = await heading?.elementHandle();
  // The heading and slot can move together while the sidebar width transitions.
  const { card, slot, bounds, maxWidth, radius, shadow } = await notice.evaluate((element, headingElement) => {
    const style = getComputedStyle(element);
    return {
      card: element.getBoundingClientRect().toJSON(),
      slot: element.closest("[data-feedback-bar]").getBoundingClientRect().toJSON(),
      bounds: headingElement?.getBoundingClientRect().toJSON(),
      maxWidth: 26 * parseFloat(getComputedStyle(document.documentElement).fontSize),
      radius: parseFloat(style.borderTopLeftRadius),
      shadow: style.boxShadow,
    };
  }, headingElement);
  await headingElement?.dispose();
  const verticalGap = card.top - slot.top;
  assert.equal(slot.height, 0, "The feedback anchor should take up no layout height");
  assert.ok(Math.abs(card.x + card.width / 2 - slot.x - slot.width / 2) <= 1, "The card should be centered");
  assert.ok(verticalGap >= 7 && verticalGap <= 13, `Unexpected floating card gap: ${verticalGap}`);
  assert.ok(card.width <= Math.min(slot.width - 22, maxWidth) + 1, `Unexpected floating card width: ${card.width}`);
  assert.ok(radius > 0 && shadow !== "none", "The feedback card should have rounded corners and a shadow");
  if (bounds) {
    assert.ok(Math.abs(slot.top - bounds.y - bounds.height) <= 1, "The feedback should be below the heading");
    assert.ok(Math.abs(slot.left - bounds.x) <= 1 && Math.abs(slot.width - bounds.width) <= 1,
      "The feedback anchor should span the heading's content column");
  }
}

async function resize(page, window, { width, height }, zoom = 1) {
  await window.evaluate(
    (win, size) => {
      win.webContents.setZoomFactor(size.zoom);
      win.setContentSize(size.width, size.height);
    },
    { width, height, zoom },
  );
  await page.waitForFunction(
    ([expectedWidth, expectedHeight]) =>
      Math.abs(innerWidth - expectedWidth) <= 1 && Math.abs(innerHeight - expectedHeight) <= 1,
    [width / zoom, height / zoom],
  );
}

async function waitForReviewTransition(review) {
  await review.evaluate(async (panel) => {
    const transitions = panel.getAnimations().filter((animation) => animation instanceof CSSTransition);
    await Promise.allSettled(transitions.map((animation) => animation.finished));
  });
}

async function assertFits(locator) {
  await locator.waitFor();
  await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    if (
      rect.left < -1 ||
      rect.right > innerWidth + 1 ||
      rect.top < -1 ||
      rect.bottom > innerHeight + 1 ||
      element.scrollWidth > element.clientWidth + 1
    ) {
      throw new Error(
        "Control is clipped at " + innerWidth + " × " + innerHeight + ": " + element.innerText +
          " " + JSON.stringify({ rect: rect.toJSON(), scrollWidth: element.scrollWidth, clientWidth: element.clientWidth }),
      );
    }
  });
}

async function assertReviewToolbarOrder(toolbar) {
  const controls = [
    toolbar.locator("[data-review-page-context]"),
    toolbar.locator("[data-review-page-actions]"),
    toolbar.locator("[data-review-page-tree-toggle]"),
  ];
  const bounds = await Promise.all(controls.map(async (control) => {
    await control.waitFor();
    return control.boundingBox();
  }));
  assert.ok(bounds.every((box, index) =>
    index === 0 || bounds[index - 1].x + bounds[index - 1].width <= box.x + 1
  ), "Review toolbar context should precede actions, with the file tree toggle farthest right");
}

async function send(page, text) {
  await editor(page).fill(text);
  await page.keyboard.press("Enter");
}

async function waitForIdle(page) {
  await editor(page).waitFor();
  await button(page, "发送").waitFor();
}

async function openSettings(page, locale, section) {
  await button(page, locale.settings).click();
  const navigation = page.getByRole("navigation", { name: locale.settings, exact: true });
  await navigation.getByRole("searchbox").fill("");
  await button(navigation, section).click();
  await page.getByRole("heading", { name: section, exact: true }).and(page.locator(":focus")).waitFor();
}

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

async function selectAppearance(page, current, locale, theme, focusTarget = "[data-composer-editor]") {
  await openSettings(page, current, current.appearance);
  if (locale !== current) {
    await page.locator("#settings-language").click();
    await page.getByRole("option", { name: locale.name, exact: true }).click();
    await page.getByRole("listbox").waitFor({ state: "hidden" });
  }
  await page.waitForFunction((lang) => document.documentElement.lang === lang, locale.lang);
  const themeButton = button(page.getByRole("group", { name: locale.theme }), locale[theme]);
  await themeButton.click();
  await page.waitForFunction(
    (dark) => document.documentElement.classList.contains("dark") === dark,
    theme === "dark",
  );
  await themeButton.press("Control+l");
  await page.waitForFunction((target) => document.activeElement?.matches(target), focusTarget);
}

async function assertFocusedSetting(page, key) {
  const control = page.locator(`[data-settings-target="${key}"]`).and(page.locator(":focus"));
  await control.waitFor();
  await waitForReviewTransition(page.locator(".workbench-sidebar-slot"));
  await assertFits(control);
}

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

const conversationDisplayViewport = 'main [data-slot="message-scroller-viewport"]';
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

async function waitForConversationLayout(page) {
  await page.waitForFunction((selector) => {
    const scroller = document.querySelector(selector);
    if (!scroller) return false;
    const sidebar = document.querySelector(".workbench-sidebar-slot");
    return [...scroller.getAnimations({ subtree: true }), ...(sidebar?.getAnimations() ?? [])]
      .every((animation) => animation.playState !== "running" ||
        !Number.isFinite(animation.effect?.getComputedTiming().endTime));
  }, conversationDisplayViewport);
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
        await search.press("Enter");
        await assertFocusedSetting(page, "可用思考强度");
        await page.keyboard.press("Enter");
        const levels = page.getByRole("menuitemcheckbox").first();
        await levels.waitFor();
        await page.keyboard.press("Escape");
        await levels.waitFor({ state: "hidden" });
        await assertFocusedSetting(page, "可用思考强度");

        await page.keyboard.press("Control+l");
        await choosePalette(page, locale.language, new RegExp("^" + locale.language + "(?:\\s|$)"), locale.settings);
        await assertFocusedSetting(page, "语言");
        await page.keyboard.press("Enter");
        const activeLanguage = page.getByRole("option", { name: locale.name, exact: true });
        await activeLanguage.waitFor();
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
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  await resize(page, window, wide);
}

const diagnosticSecret = "pilot-diagnostic-fixture-credential";
const diagnosticTime = "2020-01-02T03:04:05.000Z";

export function seedDiagnosticProfile(profile) {
  const record = {
    time: diagnosticTime,
    level: "error",
    source: "renderer",
    event: "process-gone",
    reason: "crashed",
    code: 7,
    path: diagnosticSecret,
    details: { message: diagnosticSecret },
    version: diagnosticSecret,
  };
  const files = join(profile, "logs");
  mkdirSync(files);
  const line = JSON.stringify(record) + "\n";
  writeFileSync(join(files, "pilot.log"), line.repeat(225));
  writeFileSync(join(files, "pilot.log.1"), JSON.stringify({ ...record, code: 8, reason: diagnosticSecret }) + "\n");
}

export async function verifyDiagnostics(page, window, app, profile, scratch) {
  const events = await page.evaluate(() => window.pi.diagnosticEvents());
  assert.equal(events.length, 200);
  const crash = events.find(({ time, source, event, code }) =>
    time === diagnosticTime && source === "renderer" && event === "process-gone" && code === 7,
  );
  assert.equal(crash?.reason, "crashed");
  assert.ok(!JSON.stringify(events).includes(diagnosticSecret));

  const labels = [
    { section: "存储与诊断", open: "查看事件", title: "诊断事件", event: "进程退出", refresh: "刷新事件" },
    { section: "Storage and diagnostics", open: "View events", title: "Diagnostic events", event: "Process exited", refresh: "Refresh events" },
  ];
  let current = locales[0];
  let contrast = Infinity;
  for (const [index, locale] of locales.entries()) {
    const copy = labels[index];
    for (const theme of ["light", "dark"]) {
      await selectAppearance(page, current, locale, theme);
      current = locale;
      await openSettings(page, locale, copy.section);
      for (const size of [wide, narrow]) {
        await resize(page, window, size);
        const open = button(page, copy.open);
        await open.scrollIntoViewIfNeeded();
        await open.focus();
        await page.keyboard.press("Enter");
        const dialog = page.getByRole("dialog", { name: copy.title });
        const list = dialog.getByRole("region", { name: copy.title });
        await list.getByText(copy.event, { exact: true }).first().waitFor();
        await assertFits(dialog);
        await assertFits(button(dialog, locale.close));
        assert.equal(await list.getByRole("listitem").count(), 200);
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, p, time"));
        assert.ok(contrast >= 4.5, "Diagnostic text contrast " + contrast.toFixed(2));
        if (theme === "dark" && size === narrow) {
          await list.and(page.locator(":focus-visible")).waitFor();
          await page.keyboard.press("End");
          await list.evaluate((node) => {
            if (node.scrollHeight <= node.clientHeight) throw new Error("Expected a scrollable list");
          });
          await page.waitForFunction((title) =>
            [...document.querySelectorAll("section")].some(
              (node) => node.getAttribute("aria-label") === title &&
                node.scrollTop > 0 && node.scrollHeight - node.clientHeight - node.scrollTop <= 1,
            ), copy.title);
          const scrollTop = await list.evaluate((node) => node.scrollTop);
          await page.keyboard.press("Tab");
          const refresh = button(dialog, copy.refresh).and(page.locator(":focus-visible"));
          await refresh.waitFor();
          await page.keyboard.press("Enter");
          await refresh.and(page.locator(":not([aria-disabled='true'])")).waitFor();
          await list.getByText(copy.event, { exact: true }).first().waitFor();
          assert.ok(Math.abs((await list.evaluate((node) => node.scrollTop)) - scrollTop) <= 1);
        }
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction((label) => document.activeElement?.textContent.trim() === label, copy.open);
      }
      await page.keyboard.press("Control+l");
    }
  }
  console.log("Diagnostic text minimum contrast " + contrast.toFixed(2) + ":1");

  await selectAppearance(page, current, locales[0], "light");
  await openSettings(page, locales[0], labels[0].section);
  const save = button(page, "导出 JSON");
  const target = join(scratch, "诊断报告.json");
  const choose = (filePath) => app.evaluate(({ dialog }, filePath) => {
    const original = dialog.showSaveDialog;
    dialog.showSaveDialog = async (parent, options) => {
      dialog.showSaveDialog = original;
      if (!parent || options.title !== "导出脱敏诊断" || options.defaultPath !== "pilot-diagnostics.json" ||
          options.filters[0].extensions[0] !== "json") throw new Error("Unexpected save dialog options");
      return filePath ? { canceled: false, filePath } : { canceled: true };
    };
  }, filePath);
  await choose(null);
  await save.click();
  await save.waitFor();
  assert.equal(await feedback(page).count(), 0);
  assert.ok(!existsSync(target));
  await choose(join(profile, "logs"));
  await save.click();
  const failed = await expectFeedback(page, /无法导出诊断/, "error");
  const reason = await failed.locator("[data-description]").innerText();
  assert.match(reason, /logs/i);
  await choose(target);
  await save.click();
  await expectFeedback(page, "已导出脱敏诊断。");
  const json = readFileSync(target, "utf8");
  assert.ok(!json.includes(diagnosticSecret));
  assert.ok(!json.includes(profile));
  const { runtime, events: saved } = JSON.parse(json);
  assert.equal(runtime.platform, process.platform);
  assert.match(runtime.electron, /^\d+\.\d+\.\d+$/);
  assert.match(runtime.node, /^\d+\.\d+\.\d+$/);
  const fixtureEvents = saved.filter(({ time }) => time === diagnosticTime);
  assert.equal(fixtureEvents.filter(({ code, reason }) => code === 7 && reason === "crashed").length, 225);
  assert.ok(fixtureEvents.some(({ code, reason }) => code === 8 && reason === undefined));
}

export async function verifyCredentialMigration(page, app, profile, model) {
  const path = join(profile, "settings.json");
  const provider = {
    id: "diagnostics-model",
    name: "Migration fixture",
    kind: "openai-compatible",
    baseUrl: model.baseUrl,
    modelId: model.modelId,
  };
  const legacy = await app.evaluate(({ safeStorage }) =>
    safeStorage.encryptString("pilot-test-legacy-key").toString("base64"),
  );
  const input = { activeProviderId: provider.id, providers: [provider] };
  const savedInput = { ...input, providers: [{ ...provider, apiKey: "pilot-test-replacement-key" }] };
  writeFileSync(path, JSON.stringify({ ...input, providers: [{ ...provider, apiKey: legacy }] }));
  const original = readFileSync(path, "utf8");
  await app.evaluate(({ safeStorage }) => {
    const available = safeStorage.isAsyncEncryptionAvailable;
    const encrypt = safeStorage.encryptStringAsync;
    const decrypt = safeStorage.decryptStringAsync;
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    globalThis.pilotCredentialTest = { available, encrypt, decrypt, started, release, recovered: false };
    safeStorage.isAsyncEncryptionAvailable = async () => false;
  });
  let pending;
  try {
    await assert.rejects(page.evaluate((id) => window.pi.modelCatalog(id), provider.id), /系统密钥服务暂不可用/);
    await assert.rejects(page.evaluate((input) => window.pi.settingsSave(input), savedInput), /无法保存密钥/);
    assert.equal(readFileSync(path, "utf8"), original);
    await app.evaluate(({ safeStorage }) => {
      const state = globalThis.pilotCredentialTest;
      safeStorage.isAsyncEncryptionAvailable = state.available;
      safeStorage.decryptStringAsync = async (cipher) => {
        const result = await state.decrypt.call(safeStorage, cipher);
        state.recovered = result.result === "pilot-test-legacy-key";
        return result;
      };
      safeStorage.encryptStringAsync = async (plain) => {
        if (plain === "pilot-test-replacement-key") {
          state.started.resolve();
          await state.release.promise;
        }
        return state.encrypt.call(safeStorage, plain);
      };
    });
    assert.ok((await page.evaluate((id) => window.pi.modelCatalog(id), provider.id))
      .some(({ id }) => id === model.modelId));
    assert.equal(await app.evaluate(() => globalThis.pilotCredentialTest.recovered), true);

    pending = page.evaluate((input) => window.pi.settingsSave(input), savedInput);
    void pending.catch(() => {});
    await app.evaluate(() => Promise.race([
      globalThis.pilotCredentialTest.started.promise,
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("Provider encryption did not start")), 3_000).unref();
      }),
    ]));
    await page.evaluate(async () => {
      await window.pi.settingsSetLogLevel("debug");
      await window.pi.mcpSave({
        id: "d5980bef-3a5d-4a6b-9083-c310ad6a298b",
        name: "MCP migration fixture",
        enabled: false,
        policy: "confirm",
        transport: { type: "http", url: "https://example.test/mcp" },
        headers: [["Authorization", "Bearer pilot-test-mcp"]],
      });
    });
    await app.evaluate(() => { globalThis.pilotCredentialTest.release.resolve(); });
    const publicSettings = await pending;
    assert.equal(publicSettings.providers[0].hasKey, true);
    assert.ok(!Object.hasOwn(publicSettings.providers[0], "apiKey"));
    assert.equal(publicSettings.logLevel, "debug");

    const body = readFileSync(path, "utf8");
    assert.ok(!body.includes("pilot-test-"));
    const settings = JSON.parse(body);
    assert.equal(settings.logLevel, "debug");
    assert.notEqual(settings.providers[0].apiKey, legacy);
    assert.equal(await app.evaluate(({ safeStorage }, saved) => {
      const read = (cipher) => safeStorage.decryptString(Buffer.from(cipher, "base64"));
      return read(saved.providers[0].apiKey) === "pilot-test-replacement-key" &&
        JSON.parse(read(saved.mcpServers[0].encryptedHeaders))[0][1] === "Bearer pilot-test-mcp";
    }, settings), true);
  } finally {
    await app.evaluate(({ safeStorage }) => {
      const state = globalThis.pilotCredentialTest;
      if (!state) return;
      state.release.resolve();
      safeStorage.isAsyncEncryptionAvailable = state.available;
      safeStorage.encryptStringAsync = state.encrypt;
      safeStorage.decryptStringAsync = state.decrypt;
      delete globalThis.pilotCredentialTest;
    });
    await pending?.catch(() => {});
  }
}

export function seedStorageProfiles(legacy, newer) {
  mkdirSync(join(legacy, "sessions"), { recursive: true });
  mkdirSync(join(newer, "sessions"), { recursive: true });
  const legacyId = "48687a06-2cb0-43a1-a627-9752f1621f1b";
  const newerId = "7a6c4360-bb48-4cbd-ae92-b515fdd9ce8b";
  const legacyTranscript = JSON.stringify({
    role: "user", content: "Unversioned transcript", timestamp: 1,
  }) + "\n";
  const newerTranscript = '{"formatVersion":99,"type":"pilot_transcript"}\n{"future":true}\n';
  const newerSettings = '{"formatVersion":99,"futureSettings":{}}';
  const newerIndex = '{"formatVersion":98,"futureIndex":{}}';
  writeFileSync(join(legacy, "settings.json"), JSON.stringify({
    providers: [{ id: "faux-default", kind: "faux", name: "Faux 测试", modelId: "faux-default" }],
    activeProviderId: "faux-default",
    persona: "Keep this setting",
  }));
  writeFileSync(join(legacy, "sessions", "index.json"), JSON.stringify({
    sessions: [
      { id: legacyId, title: "Legacy chat", titleCustom: true, createdAt: 1, updatedAt: 1 },
      { id: newerId, title: "Newer chat", createdAt: 2, updatedAt: 2 },
    ],
  }));
  writeFileSync(join(legacy, "sessions", legacyId + ".jsonl"), legacyTranscript);
  writeFileSync(join(legacy, "sessions", legacyId + ".draft.json"), JSON.stringify(["Existing draft"]));
  writeFileSync(join(legacy, "sessions", newerId + ".jsonl"), newerTranscript);
  writeFileSync(join(newer, "settings.json"), newerSettings);
  writeFileSync(join(newer, "sessions", "index.json"), newerIndex);
  return { legacyId, newerId, legacyTranscript, newerTranscript, newerSettings, newerIndex };
}

export function seedBackupProfile(source, destination, archive) {
  const id = "48687a06-2cb0-43a1-a627-9752f1621f1b";
  const oldId = "7a6c4360-bb48-4cbd-ae92-4b8500d6ced7";
  const plugin = "backup-fixture";
  const skill = "backup-skill";
  for (const dir of [source, destination]) mkdirSync(join(dir, "sessions"), { recursive: true });
  const putChat = (dir, sessionId, title, message) => {
    writeFileSync(join(dir, "sessions", "index.json"), JSON.stringify({
      sessions: [{ id: sessionId, title, createdAt: 1, updatedAt: 1 }],
    }));
    writeFileSync(join(dir, "sessions", sessionId + ".jsonl"), JSON.stringify({
      role: "user", content: message, timestamp: 1,
    }) + "\n");
  };
  putChat(source, id, "Backed up chat", "Backed up transcript");
  putChat(destination, oldId, "Local-only chat", "Local transcript");
  writeFileSync(join(source, "sessions", id + ".draft.json"), JSON.stringify(["Backed up draft"]));
  mkdirSync(join(source, "skills", skill), { recursive: true });
  writeFileSync(join(source, "skills", skill, "SKILL.md"), "---\nname: Backup fixture\ndescription: Restored skill\n---\nKeep me.\n");
  mkdirSync(join(source, "imported-plugin-data", plugin), { recursive: true });
  writeFileSync(join(source, "imported-plugin-data", plugin, "asset.bin"), Buffer.from([0, 241, 255]));
  const corrupt = join(destination, "..", "坏备份.pilot-backup");
  writeFileSync(corrupt, "not a backup");
  return { id, oldId, source, destination, archive, corrupt, plugin, skill };
}

async function chooseBackup(app, kind, path, extension = "pilot-backup") {
  await app.evaluate(({ dialog }, { kind, path, extension }) => {
    const method = kind === "save" ? "showSaveDialog" : "showOpenDialog";
    const original = dialog[method];
    dialog[method] = async (parent, options) => {
      dialog[method] = original;
      if (!parent || !options.filters.some(({ extensions }) => extensions.includes(extension)))
        throw new Error("Expected a Pilot file picker for " + extension);
      return kind === "save"
        ? { canceled: !path, filePath: path }
        : { canceled: !path, filePaths: path ? [path] : [] };
    };
  }, { kind, path, extension });
}

export async function verifyBackupExport(page, app, { source, archive, plugin }) {
  const { legacy, current } = await app.evaluate(async ({ safeStorage }) => ({
    legacy: safeStorage.encryptString("legacy-fixture-key").toString("base64"),
    current: (await safeStorage.encryptStringAsync("current-fixture-key")).toString("base64"),
  }));
  const models = [
    { id: "faux-default", name: "Faux", kind: "faux", modelId: "faux-default" },
    ...[["legacy", legacy], ["current", current], ["foreign", "bm90LXJlYWRhYmxl"]]
      .map(([id, apiKey]) => ({ id, apiKey, name: id, kind: "openai-compatible", modelId: id })),
  ];
  writeFileSync(join(source, "settings.json"), JSON.stringify({
    providers: models, activeProviderId: "faux-default", persona: "Restored persona",
    toolRules: [{ toolName: "read_file", pathPrefix: source }],
    importedPlugins: [{ id: plugin, name: "Backup fixture", source: "skill", partial: false, skillIds: [], serverIds: [] }],
    mcpServers: [{
      id: "7a6c4360-bb48-4cbd-ae92-4b8500d6ced7", name: "Foreign fixture", enabled: true, policy: "confirm",
      transport: { type: "http", url: "https://example.invalid/mcp" }, encryptedHeaders: "bm90LXJlYWRhYmxl",
    }],
  }));
  await openSettings(page, locales[0], "存储与诊断");
  await chooseBackup(app, "save", null);
  await button(page, "导出备份").click();
  await button(page, "导出备份").waitFor();
  assert.equal(await feedback(page).count(), 0);
  assert.ok(!existsSync(archive));
  await chooseBackup(app, "save", archive);
  await button(page, "导出备份").click();
  await expectFeedback(page, "已导出数据备份。");
  assert.equal(readFileSync(archive).subarray(0, 2).toString("hex"), "1f8b");
}

export async function verifyBackupImport(page, window, app, fixture) {
  const { destination, archive, corrupt } = fixture;
  const staging = join(destination, ".pilot-restore");
  const labels = [
    { section: "存储与诊断", choose: "选择备份包", cancel: "取消", dialog: "恢复备份" },
    { section: "Storage and diagnostics", choose: "Choose backup", cancel: "Cancel", dialog: "Restore backup" },
  ];
  await openSettings(page, locales[0], labels[0].section);
  await chooseBackup(app, "open", null);
  await button(page, labels[0].choose).click();
  await button(page, labels[0].choose).waitFor();
  await chooseBackup(app, "open", corrupt);
  await button(page, labels[0].choose).click();
  await page.getByText(/请选择有效的 Pilot 备份/).waitFor();
  assert.ok(!existsSync(staging));
  let current = locales[0];
  for (const [index, locale] of locales.entries()) {
    const copy = labels[index];
    for (const theme of ["light", "dark"]) {
      await selectAppearance(page, current, locale, theme);
      current = locale;
      await openSettings(page, locale, copy.section);
      for (const size of [wide, narrow]) {
        await resize(page, window, size);
        await chooseBackup(app, "open", archive);
        const trigger = button(page, copy.choose);
        await trigger.scrollIntoViewIfNeeded();
        await trigger.press("Enter");
        const preview = page.getByRole("dialog", { name: copy.dialog, exact: true });
        await preview.getByText(basename(archive), { exact: true }).waitFor();
        await assertFits(preview);
        await preview.getByRole("table").waitFor();
        const cancel = button(preview, copy.cancel);
        await page.waitForFunction((name) => document.activeElement?.textContent === name, copy.cancel);
        await cancel.press("Escape");
        await preview.waitFor({ state: "hidden" });
        await page.waitForFunction((name) => document.activeElement?.textContent === name, copy.choose);
        assert.ok(!existsSync(staging));
      }
    }
  }
  await selectAppearance(page, current, locales[0], "light");
  await openSettings(page, locales[0], labels[0].section);
  await chooseBackup(app, "open", archive);
  await button(page, labels[0].choose).click();
  const confirm = button(page, "覆盖并重启");
  await confirm.waitFor();
  await page.evaluate(() => window.pi.settingsSetLogLevel("warn"));
  await confirm.click();
  await page.getByText(/本机数据已变化/).waitFor();
  await button(page.getByRole("dialog", { name: labels[0].dialog }), "取消").click();
  await chooseBackup(app, "open", archive);
  await button(page, labels[0].choose).click();
  await confirm.waitFor();
  await confirmBackupRestart(page, app, destination);
  assert.ok(existsSync(join(destination, "sessions", fixture.oldId + ".jsonl")));
}

async function confirmBackupRestart(page, app, profile) {
  const marker = join(profile, "requested-relaunch");
  await app.evaluate(({ app }, path) => {
    // Playwright owns the replacement process in the next scene.
    app.relaunch = () => process.mainModule.require("node:fs").writeFileSync(path, "1", { flag: "wx" });
  }, marker);
  const [[status]] = await Promise.all([
    once(app.process(), "exit", { signal: AbortSignal.timeout(15_000) }),
    button(page, "覆盖并重启").click().catch((error) => {
      // The app can exit before Playwright receives the click response.
      if (!error.message.includes("Target page, context or browser has been closed")) throw error;
    }),
  ]);
  assert.equal(status, 0);
  assert.equal(readFileSync(marker, "utf8"), "1");
  assert.equal(JSON.parse(readFileSync(join(profile, ".pilot-restore", "state.json"), "utf8")).phase, "pending");
}

export async function verifyBackupSameProfile(page, app, { source, archive }) {
  await openSettings(page, locales[0], "存储与诊断");
  await chooseBackup(app, "open", archive);
  await button(page, "选择备份包").click();
  await page.getByText("恢复后需重新填写凭据或登录（提供方 1 项，MCP 服务 1 项）。", { exact: true }).waitFor();
  await confirmBackupRestart(page, app, source);
}

export async function verifyBackupRestored(page, app, fixture, keepKeys) {
  const { source, destination, id, oldId, plugin, skill } = fixture;
  const profile = keepKeys ? source : destination;
  const result = page.getByRole("dialog", { name: "已恢复数据备份" });
  await result.getByText("请在「供应商」重新填写 " + (keepKeys ? 1 : 3) + " 项失效密钥。").waitFor();
  await result.getByText("请在「MCP 服务」重新填写凭据或登录（1 项）。").waitFor();
  await button(result, "知道了").click();
  await result.waitFor({ state: "hidden" });
  await resize(page, await app.browserWindow(page), wide);
  await page.locator('[data-session-id="' + id + '"]').click();
  await page.getByText("Backed up transcript", { exact: true }).waitFor();
  assert.equal(await editor(page).innerText(), "Backed up draft");
  const { settings } = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(settings.persona, "Restored persona");
  assert.deepEqual(settings.providers.map(({ hasKey }) => hasKey), [false, keepKeys, keepKeys, false]);
  assert.ok(settings.toolRules.some(({ toolName }) => toolName === "read_file"));
  assert.match(readFileSync(join(profile, "skills", skill, "SKILL.md"), "utf8"), /Keep me/);
  assert.deepEqual(readFileSync(join(profile, "imported-plugin-data", plugin, "asset.bin")), Buffer.from([0, 241, 255]));
  const saved = JSON.parse(readFileSync(join(profile, "settings.json"), "utf8"));
  assert.equal(saved.mcpServers[0].enabled, false);
  assert.ok(!Object.hasOwn(saved.mcpServers[0], "encryptedHeaders"));
  if (keepKeys) {
    assert.deepEqual(await app.evaluate(({ safeStorage }, keys) => keys.map((key) =>
      safeStorage.decryptString(Buffer.from(key, "base64")),
    ), saved.providers.slice(1, 3).map(({ apiKey }) => apiKey)), ["legacy-fixture-key", "current-fixture-key"]);
  }
  assert.ok(!existsSync(join(profile, "sessions", oldId + ".jsonl")));
  assert.ok(!existsSync(join(profile, ".pilot-restore")));
}

const migrationProvider = "portable-fixture-provider";
const migrationKey = "synthetic-provider-key-that-must-not-transfer";
const migrationMcpId = "edef986e-be54-414c-8a19-09f8ad77c9ac";
const migrationMcpHeader = "synthetic-mcp-header-that-must-not-transfer";
const migrationSessionTitle = "Backed up chat";
const migrationTab = "migration-reference.txt";
const migrationTabText = "This file tab belongs to the backed-up chat.";
const migrationScheduleTitle = "Review the migrated project";
const migrationTemplate = { name: "portable-review", text: "Review the changes in this project." };

function writeLegacyMigrationBackup(path, records) {
  const archive = [JSON.stringify({ type: "pilot-backup", formatVersion: 1 })];
  for (const [relativePath, text] of Object.entries(records)) {
    const content = Buffer.from(text, "utf8");
    archive.push(JSON.stringify({ path: relativePath, size: content.length, mode: 0o600 }));
    if (content.length) archive.push(content.toString("base64"));
  }
  writeFileSync(path, gzipSync(archive.concat("end", "").join("\n")));
}

export function seedBackupMigrationProfile(scratch) {
  const source = join(scratch, "migration-source-profile");
  const destination = join(scratch, "migration-destination-profile");
  const project = join(scratch, "migration project");
  const archive = join(scratch, "Extended migration backup.pilot-backup");
  const portable = join(scratch, "Portable fixture.pilotsettings");
  const corruptPortable = join(scratch, "Invalid portable fixture.pilotsettings");
  const legacy = join(scratch, "Legacy migration backup.pilot-backup");
  const fixture = seedBackupProfile(source, destination, archive);
  mkdirSync(project);
  writeFileSync(join(project, migrationTab), migrationTabText + "\n");
  const now = Date.now();
  const worktree = {
    id: "319c07b3-3adc-4b0a-95b7-ac66dc51f537", projectDirectory: project,
    directory: join(scratch, "previous device worktree"), branch: "codex/missing-worktree",
    baseBranch: "main", baseCommit: "a".repeat(40),
  };
  const unavailableId = "7e27cfe7-55d6-4e08-a33b-4f43a796fba0";
  writeFileSync(join(source, "sessions", "index.json"), JSON.stringify({
    formatVersion: 1,
    sessions: [
      { id: fixture.id, title: migrationSessionTitle, createdAt: 1, updatedAt: 1, workingDirectory: project },
      { id: unavailableId, title: "Previous worktree chat", createdAt: 2, updatedAt: 2,
        workingDirectory: worktree.directory, worktree },
    ],
    worktrees: [worktree], recentProjects: [project],
  }));
  writeFileSync(join(source, "sessions", unavailableId + ".jsonl"), JSON.stringify({
    role: "user", content: "Historical worktree transcript", timestamp: 2,
  }) + "\n");
  const run = { id: "ac8218ae-7326-4d7f-a70c-b85064987121", at: now - 120_000,
    trigger: "manual", status: "success", sessionId: fixture.id };
  const start = new Date(now + 7 * 86_400_000).toISOString().slice(0, 16);
  const task = {
    id: "b2fde955-7233-4151-9d49-d53ada2e2ee9", title: migrationScheduleTitle,
    prompt: "Read the local project.", directory: project, frequency: "daily", start, timeZone: "UTC",
    paused: false, nextAt: Date.parse(start + "Z"), runs: [run],
  };
  writeFileSync(join(source, "scheduled-tasks.json"), JSON.stringify({ formatVersion: 1, tasks: [task] }));
  const notification = {
    id: "b".repeat(64), sessionId: fixture.id, runId: run.id, title: migrationSessionTitle,
    kind: "success", status: "finished", createdAt: now, updatedAt: now,
    availability: "active", workingDirectory: project,
  };
  writeFileSync(join(source, "task-notifications.json"), JSON.stringify({ formatVersion: 1, entries: [notification] }));
  const localProvider = { id: migrationProvider, name: "Migration provider", kind: "openai-compatible",
    baseUrl: "http://127.0.0.1:48061/v1", modelId: "local-model", models: [{ id: "local-model", name: "Local model" }] };
  writeLegacyMigrationBackup(legacy, {
    "settings.json": JSON.stringify({ providers: [localProvider], activeProviderId: localProvider.id }),
    "sessions/index.json": readFileSync(join(destination, "sessions", "index.json"), "utf8"),
    [`sessions/${fixture.oldId}.jsonl`]: readFileSync(join(destination, "sessions", fixture.oldId + ".jsonl"), "utf8"),
  });
  writeFileSync(corruptPortable, "{ corrupt portable settings");
  return { ...fixture, project, unavailableId, worktree, task, notification, localProvider, legacy, portable, corruptPortable };
}

export async function verifyBackupMigrationExport(page, window, app, fixture) {
  const { source, archive, project, portable, id, localProvider } = fixture;
  const credentials = await app.evaluate(async ({ safeStorage }, values) => {
    const encrypt = async (value) => (await safeStorage.encryptStringAsync(value)).toString("base64");
    return { apiKey: await encrypt(values.key), encryptedHeaders: await encrypt(JSON.stringify({ Authorization: values.header })) };
  }, { key: migrationKey, header: migrationMcpHeader });
  const provider = {
    ...localProvider, apiKey: credentials.apiKey, baseUrl: "http://127.0.0.1:48062/v1",
    modelId: "source-model", models: [{ id: "source-model", name: "Source model" }],
  };
  const mcp = {
    id: migrationMcpId, name: "Portable MCP fixture", enabled: true, policy: "confirm",
    transport: { type: "http", url: "http://127.0.0.1:48063/mcp" }, encryptedHeaders: credentials.encryptedHeaders,
  };
  writeFileSync(join(source, "settings.json"), JSON.stringify({
    providers: [provider], activeProviderId: provider.id, promptTemplates: [migrationTemplate], mcpServers: [mcp],
    toolRules: [{ toolName: "read_file", pathPrefix: join(project, "source-only-rule") }],
  }));
  await page.evaluate(({ id, project, path }) => {
    localStorage.setItem("pilot-workbench-preferences", JSON.stringify({
      version: 1,
      entries: [
        { sessionId: id, workingDirectory: project, files: [{ path, line: 1 }, { path: "../invalid.txt" }], selectedPath: path },
        { sessionId: id, workingDirectory: project + "-different", files: [{ path }] },
      ],
    }));
  }, { id, project, path: migrationTab });
  await openSettings(page, locales[0], "存储与诊断");
  await chooseBackup(app, "save", archive);
  await button(page, "导出备份").click();
  await expectFeedback(page, "已导出数据备份。");
  const records = gunzipSync(readFileSync(archive)).toString("utf8");
  assert.equal(JSON.parse(records.split("\n", 1)[0]).formatVersion, 2);
  for (const name of ["scheduled-tasks.json", "task-notifications.json", "workbench-tabs.json"])
    assert.ok(records.includes(JSON.stringify(name)), name);

  await selectAppearance(page, locales[0], locales[1], "light");
  await resize(page, window, wide);
  await openSettings(page, locales[1], "Storage and diagnostics");
  await page.locator("[data-settings-migration-export]").click();
  const dialog = page.locator("[data-settings-migration-export-dialog]");
  await assertFits(dialog);
  const categories = ["providers", "skills", "mcp", "workflow"];
  for (const category of categories) {
    const checkbox = dialog.getByRole("checkbox").and(dialog.locator(`[data-migration-category="${category}"]`));
    if (!(await checkbox.isChecked())) await checkbox.click();
  }
  await chooseBackup(app, "save", portable, "pilotsettings");
  await button(dialog, "Export selected settings").click();
  await dialog.waitFor({ state: "hidden" });
  const portableBytes = readFileSync(portable);
  const content = (portableBytes.subarray(0, 2).toString("hex") === "1f8b" ? gunzipSync(portableBytes) : portableBytes).toString("utf8");
  for (const secret of [migrationKey, migrationMcpHeader, ...Object.values(credentials)]) assert.ok(!content.includes(secret));
  assert.ok(!content.includes("source-only-rule"));
  const bundle = JSON.parse(content);
  assert.equal(bundle.format, "pilot-settings");
  assert.deepEqual(categories.filter((category) => Object.hasOwn(bundle, category)), categories);

  const selectedOnly = join(source, "..", "Selected settings fixture.pilotsettings");
  await page.locator("[data-settings-migration-export]").click();
  for (const category of categories.slice(1)) {
    const checkbox = dialog.getByRole("checkbox").and(dialog.locator(`[data-migration-category="${category}"]`));
    await checkbox.click();
    await checkbox.and(dialog.getByRole("checkbox", { checked: false })).waitFor();
  }
  await chooseBackup(app, "save", selectedOnly, "pilotsettings");
  await button(dialog, "Export selected settings").click();
  await dialog.waitFor({ state: "hidden" });
  const selection = JSON.parse(readFileSync(selectedOnly, "utf8"));
  assert.deepEqual(categories.filter((category) => Object.hasOwn(selection, category)), ["providers"]);
}

export async function verifyBackupMigrationRestore(page, window, app, fixture) {
  const { destination, corrupt, archive, project, oldId } = fixture;
  const transcript = join(destination, "sessions", oldId + ".jsonl");
  const original = readFileSync(transcript);
  await resize(page, window, wide);
  await openSettings(page, locales[0], "存储与诊断");
  const choose = button(page, "选择备份包");
  await chooseBackup(app, "open", corrupt);
  await choose.click();
  await page.getByText(/请选择有效的 Pilot 备份/).waitFor();
  assert.deepEqual(readFileSync(transcript), original);
  assert.ok(!existsSync(join(destination, ".pilot-restore")));

  const preview = page.getByRole("dialog", { name: "恢复备份", exact: true });
  await chooseBackup(app, "open", archive);
  await choose.click();
  const ownership = preview.locator('[data-backup-ownership="incoming"]');
  await ownership.locator("summary").click();
  for (const [kind, title] of [
    ["scheduledTasks", migrationScheduleTitle],
    ["notifications", migrationSessionTitle],
    ["fileTabs", migrationSessionTitle],
  ]) {
    const entries = ownership.locator(`[data-backup-ownership-kind="${kind}"]`);
    await entries.first().waitFor();
    assert.equal(await entries.count(), 1, kind);
    const text = await entries.innerText();
    assert.ok(text.includes(title) && text.includes(project), kind);
  }
  await ownership.locator('[data-backup-ownership-kind="scheduledTasks"]').getByText(/恢复后暂停/).waitFor();
  assert.ok(!(await ownership.innerText()).includes(project + "-different"));
  await assertFits(preview);
  await button(preview, "取消").click();
  await preview.waitFor({ state: "hidden" });
  assert.deepEqual(readFileSync(transcript), original);
  assert.ok(!existsSync(join(destination, ".pilot-restore", "state.json")));

  await chooseBackup(app, "open", archive);
  await choose.click();
  await button(preview, "覆盖并重启").waitFor();
  await confirmBackupRestart(page, app, destination);
}

async function finishBackupMigrationRestore(page) {
  const restored = page.getByRole("dialog", { name: "已恢复数据备份", exact: true });
  await button(restored, "知道了").click();
  await restored.waitFor({ state: "hidden" });
}

export async function verifyBackupMigrationRestored(page, window, app, fixture) {
  const { destination, id, legacy, project, task, notification, unavailableId, worktree } = fixture;
  await finishBackupMigrationRestore(page);
  await resize(page, window, wide);
  const schedules = await page.evaluate(() => window.pi.scheduledTasksList());
  assert.equal(schedules.length, 1);
  const [restored] = schedules;
  const { nextAt: _restoredNextAt, ...restoredDefinition } = restored;
  const { nextAt: _sourceNextAt, ...sourceDefinition } = task;
  assert.deepEqual(restoredDefinition, { ...sourceDefinition, paused: true });
  const { activeRuns, sessions: restoredSessions } = await page.evaluate(() => window.pi.getSnapshot());
  assert.deepEqual(activeRuns, []);
  assert.ok(restoredSessions.every(({ scheduled }) => !scheduled));
  const history = await page.evaluate(() => window.pi.taskNotificationHistory());
  assert.ok(history.some(({ id, sessionId, workingDirectory, status }) =>
    id === notification.id && sessionId === notification.sessionId && workingDirectory === project && status === "finished"));

  await page.locator(`[data-session-id="${id}"]`).click();
  await page.getByText("Backed up transcript", { exact: true }).waitFor();
  const review = page.locator('[data-review-layout][data-open="true"]');
  if (!(await review.isVisible())) await page.locator("#review-trigger").click();
  await review.locator(`[data-review-file="${migrationTab}"][aria-selected="true"]`).waitFor();
  await review.locator("[data-workspace-file-scroll]").getByText(migrationTabText, { exact: true }).waitFor();
  assert.equal(await review.locator("[data-review-file]").count(), 1);

  await page.locator(`[data-session-id="${unavailableId}"]`).click();
  await page.getByText("Historical worktree transcript", { exact: true }).waitFor();
  const { sessions } = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(sessions.find(({ id }) => id === unavailableId).worktree.directory, worktree.directory);
  assert.ok(!existsSync(worktree.directory));

  await openSettings(page, locales[0], "存储与诊断");
  await chooseBackup(app, "open", legacy);
  await button(page, "选择备份包").click();
  const preview = page.getByRole("dialog", { name: "恢复备份", exact: true });
  await preview.getByText(basename(legacy), { exact: true }).waitFor();
  assert.equal(await preview.locator('[data-backup-ownership="incoming"] [data-backup-ownership-kind]').count(), 0);
  unlinkSync(join(destination, "requested-relaunch"));
  await confirmBackupRestart(page, app, destination);
}

async function openPortableMigration(page, app, path) {
  await chooseBackup(app, "open", path, "pilotsettings");
  await page.locator("[data-settings-migration-import]").click();
  const dialog = page.locator("[data-settings-migration-preview]");
  await dialog.waitFor();
  return dialog;
}

async function setPortablePolicy(page, dialog, category, label) {
  const row = dialog.locator(`[data-migration-category="${category}"]`);
  await row.locator("[data-migration-policy]").click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

export async function verifySelectiveBackupMigration(page, window, app, fixture) {
  const { destination, oldId, localProvider, portable, corruptPortable, skill, task } = fixture;
  await finishBackupMigrationRestore(page);
  await page.locator(`[data-session-id="${oldId}"]`).click();
  await page.getByText("Local transcript", { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.pi.scheduledTasksList())).length, 0);
  assert.equal((await page.evaluate(() => window.pi.taskNotificationHistory())).length, 0);

  await selectAppearance(page, locales[0], locales[1], "light");
  await resize(page, window, wide);
  await openSettings(page, locales[1], "Storage and diagnostics");
  const settingsPath = join(destination, "settings.json");
  const chatPath = join(destination, "sessions", oldId + ".jsonl");
  const settingsBefore = readFileSync(settingsPath);
  const chatBefore = readFileSync(chatPath);
  await chooseBackup(app, "open", corruptPortable, "pilotsettings");
  await page.locator("[data-settings-migration-import]").click();
  await feedback(page).first().waitFor();
  assert.deepEqual(readFileSync(settingsPath), settingsBefore);
  assert.deepEqual(readFileSync(chatPath), chatBefore);

  let dialog = await openPortableMigration(page, app, portable);
  await assertFits(dialog);
  const conflict = dialog.locator('[data-migration-category="providers"]');
  const providerMentions = conflict.getByRole("paragraph").filter({ hasText: localProvider.name });
  await providerMentions.nth(1).waitFor();
  assert.equal(await providerMentions.count(), 2);
  await button(dialog, "Cancel").click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(readFileSync(settingsPath), settingsBefore);
  assert.deepEqual(readFileSync(chatPath), chatBefore);

  dialog = await openPortableMigration(page, app, portable);
  await setPortablePolicy(page, dialog, "providers", "Keep local conflicts");
  await setPortablePolicy(page, dialog, "workflow", "Skip this category");
  await button(dialog, "Apply selected settings").click();
  await dialog.waitFor({ state: "hidden" });
  const readSettings = () => JSON.parse(readFileSync(settingsPath, "utf8"));
  const kept = readSettings();
  assert.equal(kept.providers.find(({ id }) => id === migrationProvider).baseUrl, localProvider.baseUrl);
  const service = kept.mcpServers.find(({ id }) => id === migrationMcpId);
  assert.equal(service.enabled, false);
  assert.ok(!Object.hasOwn(service, "encryptedHeaders"));
  assert.match(readFileSync(join(destination, "skills", skill, "SKILL.md"), "utf8"), /Keep me/);
  assert.equal((await page.evaluate(() => window.pi.scheduledTasksList())).length, 0);

  dialog = await openPortableMigration(page, app, portable);
  await setPortablePolicy(page, dialog, "providers", "Replace local conflicts");
  await setPortablePolicy(page, dialog, "skills", "Skip this category");
  await setPortablePolicy(page, dialog, "mcp", "Skip this category");
  await button(dialog, "Apply selected settings").click();
  await dialog.waitFor({ state: "hidden" });
  const replaced = readSettings();
  const provider = replaced.providers.find(({ id }) => id === migrationProvider);
  assert.equal(provider.baseUrl, "http://127.0.0.1:48062/v1");
  assert.ok(!Object.hasOwn(provider, "apiKey"));
  assert.ok(replaced.promptTemplates.some(({ name, text }) => name === migrationTemplate.name && text === migrationTemplate.text));
  assert.deepEqual(replaced.mcpServers.find(({ id }) => id === migrationMcpId), service);
  const [migrated] = await page.evaluate(() => window.pi.scheduledTasksList());
  assert.equal(migrated.title, task.title);
  assert.equal(migrated.paused, true);
  assert.equal(migrated.nextAt, null);
  assert.deepEqual(migrated.runs, []);
  assert.deepEqual(readFileSync(chatPath), chatBefore);
}

export async function verifyVersionedStorage(page, profile, fixture) {
  const { legacyId, newerId, legacyTranscript, newerTranscript } = fixture;
  const data = join(profile, "sessions");
  const legacyPath = join(data, legacyId + ".jsonl");
  const newerPath = join(data, newerId + ".jsonl");
  const settingsPath = join(profile, "settings.json");
  const indexPath = join(data, "index.json");
  await button(page, /^Legacy chat/).click();
  await page.getByText("Unversioned transcript", { exact: true }).waitFor();
  await editor(page).getByText("Existing draft", { exact: true }).waitFor();
  assert.equal(readFileSync(legacyPath, "utf8"), legacyTranscript);
  assert.equal(JSON.parse(readFileSync(settingsPath, "utf8")).formatVersion, undefined);

  const newerChat = button(page, /^Newer chat/);
  await newerChat.press("Enter");
  await page.locator("[data-feedback-bar]").getByText("此数据文件来自较新版 Pilot。请升级 Pilot 后重试。", { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, legacyId);
  await newerChat.click({ button: "right" });
  await page.getByRole("menuitem", { name: "分叉", exact: true }).click();
  await page.locator("[data-feedback-bar]").getByText("无法分叉聊天。", { exact: true }).waitFor();
  await assert.rejects(page.evaluate((id) => window.pi.sessionDelete(id), newerId), /升级 Pilot/);
  assert.equal(readFileSync(newerPath, "utf8"), newerTranscript);

  await page.evaluate(async (id) => {
    await window.pi.settingsSetLogLevel("warn");
    await window.pi.sessionSaveDraft(id, ["Saved draft"]);
  }, legacyId);
  assert.deepEqual(JSON.parse(readFileSync(join(data, legacyId + ".draft.json"), "utf8")), {
    formatVersion: 1, entries: ["Saved draft"],
  });
  const savedSettings = JSON.parse(readFileSync(settingsPath, "utf8"));
  assert.equal(savedSettings.formatVersion, 1);
  assert.equal(savedSettings.persona, "Keep this setting");
  await send(page, "Versioned follow-up");
  await page.getByText(/faux.*Versioned follow-up/i).waitFor();
  await waitForIdle(page);
  const [header] = readFileSync(legacyPath, "utf8").split("\n");
  assert.deepEqual(JSON.parse(header), { type: "pilot_transcript", formatVersion: 1 });
  assert.equal(JSON.parse(readFileSync(indexPath, "utf8")).formatVersion, 1);
}

export async function verifyStorageUpgradeNotice(page, window, app, profile, fixture) {
  const settingsPath = join(profile, "settings.json");
  const indexPath = join(profile, "sessions", "index.json");
  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  assert.deepEqual(snapshot.settings.recovery, { status: "upgrade", path: settingsPath, version: 99 });
  assert.deepEqual(snapshot.sessionStorageUpgrade, { path: indexPath, version: 98 });
  await assert.rejects(page.evaluate(() => window.pi.settingsSetLogLevel("debug")), /升级 Pilot/);
  assert.equal(await editor(page).count(), 0);
  const labels = [
    { title: "需要新版 Pilot", link: "全部版本" },
    { title: "A newer version of Pilot is required", link: "All releases" },
  ];
  let current = locales[0];
  let contrast = Infinity;
  for (const [index, locale] of locales.entries()) {
    const { title, link } = labels[index];
    for (const theme of ["light", "dark"]) {
      await openSettings(page, current, current.appearance);
      if (locale !== current) {
        await page.locator("#settings-language").click();
        await page.getByRole("option", { name: locale.name, exact: true }).click();
      }
      await button(page.getByRole("group", { name: locale.theme }), locale[theme]).click();
      current = locale;
      await page.waitForFunction((dark) => document.documentElement.classList.contains("dark") === dark, theme === "dark");
      const alerts = page.getByRole("alert").filter({ hasText: title });
      await alerts.first().waitFor();
      assert.equal(await alerts.count(), 2);
      await page.keyboard.press("Control+l");
      for (const size of [wide, narrow]) {
        await resize(page, window, size);
        for (const alert of await alerts.all()) {
          await alert.scrollIntoViewIfNeeded();
          await assertFits(alert);
          contrast = Math.min(contrast, await minimumTextContrast(alert, '[data-slot="alert-title"], p'));
          const upgrade = alert.getByText(link, { exact: true });
          assert.equal(await upgrade.getAttribute("href"), "https://github.com/Murmureeee/Pilot/releases");
        }
      }
    }
  }
  assert.ok(contrast >= 4.5, "Upgrade notice text contrast " + contrast.toFixed(2) + ":1");
  console.log("Upgrade notice text minimum contrast " + contrast.toFixed(2) + ":1");
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.setWindowOpenHandler(({ url }) => {
      globalThis.pilotVersionLink = url;
      return { action: "deny" };
    });
  });
  await page.getByText("All releases", { exact: true }).first().press("Enter");
  const end = performance.now() + 3_000;
  while (!(await app.evaluate(() => globalThis.pilotVersionLink)) && performance.now() < end) {
    await delay(50);
  }
  assert.equal(await app.evaluate(() => globalThis.pilotVersionLink), "https://github.com/Murmureeee/Pilot/releases");
  assert.equal(readFileSync(settingsPath, "utf8"), fixture.newerSettings);
  assert.equal(readFileSync(indexPath, "utf8"), fixture.newerIndex);
  assert.ok(!readdirSync(profile).some((name) => name.startsWith("settings.corrupt-")));
  assert.deepEqual(readdirSync(join(profile, "sessions")), ["index.json"]);
}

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

async function openReviewChanges(page) {
  const changes = page.locator('[data-review-tab="changes"]');
  if (await changes.isVisible()) {
    if ((await changes.getAttribute("aria-selected")) !== "true") await changes.press("Enter");
  } else {
    await page.keyboard.press("Control+Shift+d");
  }
  await changes.and(page.locator('[aria-selected="true"]')).waitFor();
}

async function selectChangesScope(page, name) {
  const scope = page.locator('[data-changes-scope]:visible');
  await scope.press("Enter");
  await page.getByRole("option", { name, exact: true }).and(page.locator("[data-changes-range-option]")).press("Enter");
  await scope.filter({ hasText: name }).waitFor();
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

export async function verifySidebarOrganization(page, window, project) {
  await resize(page, window, wide);
  await page.evaluate(() => localStorage.setItem("pilot-locale", "en"));
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const profile = () => page.evaluate(() => window.pi.getSnapshot());
  const { sessions } = await profile();
  const chat = sessions.find((session) => session.workingDirectory === project && !session.archived);
  assert.ok(chat, "The sidebar scene needs a saved project chat");
  const projectName = basename(project);
  const selector = '[data-session-id="' + chat.id + '"]';
  const sidebar = page.getByRole("navigation", { name: "Chats", exact: true });
  const region = (name) => sidebar.getByRole("region", { name, exact: true });
  const projectRow = (scope) => scope.getByRole("region", { name: project, exact: true });
  const projectTitle = (scope) => projectRow(scope).locator("[data-project-directory]");
  const projectActions = (scope, name = projectName) => button(projectRow(scope), "Project actions for " + name);
  const menu = (name) => page.getByRole("menuitem", { name, exact: true });
  const option = (name) => page.getByRole("menuitemradio", { name, exact: true });
  const openRecentMenu = () => button(page, "Organize sidebar").press("Enter");
  const openSubmenu = (name) => menu(name).press("ArrowRight");
  const sectionHeader = (name) => region(name).locator("[data-sidebar-section-header]");
  const sectionToggle = (name) => button(region(name), name);
  const waitForSection = (name, expanded) => sectionToggle(name)
    .and(page.locator('[aria-expanded="' + expanded + '"]')).waitFor();
  const waitForSectionControls = async (name, actionName, chevronVisible, actionsVisible) => {
    const section = region(name);
    const heading = await sectionHeader(name).elementHandle();
    const action = await button(section, actionName).elementHandle();
    await page.waitForFunction(({ heading, action, chevronVisible, actionsVisible }) => {
      const visible = (element) => {
        while (heading.contains(element)) {
          const style = getComputedStyle(element);
          if (style.opacity === "0" || style.visibility === "hidden" || style.display === "none")
            return false;
          element = element.parentElement;
        }
        return true;
      };
      const chevron = heading.querySelector("[data-sidebar-section-chevron]");
      return Boolean(chevron && visible(chevron)) === chevronVisible &&
        visible(action) === actionsVisible &&
        (getComputedStyle(action).pointerEvents !== "none") === actionsVisible;
    }, { heading, action, chevronVisible, actionsVisible });
  };
  const waitForSectionAppearance = async (toggle, expanded) => {
    const button = await toggle.elementHandle();
    await page.waitForFunction(({ button, expanded }) => {
      const header = button.closest("[data-sidebar-section-header]");
      const chevron = button.querySelector("[data-sidebar-section-chevron]");
      const rotation = Number.parseFloat(getComputedStyle(chevron).rotate) || 0;
      return [header, button].every((element) => getComputedStyle(element).backgroundColor === "rgba(0, 0, 0, 0)") &&
        Math.abs(rotation - (expanded ? 90 : 0)) < 0.1;
    }, { button, expanded });
  };
  const assertSidebarIconSize = async (icon) => {
    const { width, height, fontSize } = await icon.evaluate((element) => {
      const { width, height } = getComputedStyle(element);
      return { width, height, fontSize: getComputedStyle(element.closest("button")).fontSize };
    });
    assert.deepEqual({ width, height, fontSize }, { width: "14px", height: "14px", fontSize: "13px" });
  };
  const verifySection = async (name, actionName, row) => {
    const toggle = sectionToggle(name);
    const action = button(region(name), actionName);
    await editor(page).hover();
    await editor(page).focus();
    await waitForSection(name, true);
    await waitForSectionControls(name, actionName, false, false);
    await waitForSectionAppearance(toggle, true);

    await toggle.hover();
    await waitForSectionControls(name, actionName, true, true);
    await waitForSectionAppearance(toggle, true);
    await toggle.click();
    await waitForSection(name, false);
    await row.waitFor({ state: "hidden" });
    await waitForSectionAppearance(toggle, false);
    await editor(page).hover();
    await toggle.and(page.locator(":focus")).waitFor();
    await waitForSectionControls(name, actionName, true, false);

    await toggle.click();
    await waitForSection(name, true);
    await row.waitFor();
    await editor(page).hover();
    await toggle.and(page.locator(":focus")).waitFor();
    await waitForSectionControls(name, actionName, false, false);

    await page.keyboard.press("Tab");
    await action.and(page.locator(":focus-visible")).waitFor();
    await waitForSectionControls(name, actionName, true, true);
    await page.keyboard.press("Shift+Tab");
    await toggle.and(page.locator(":focus-visible")).waitFor();
    await page.keyboard.press("Space");
    await waitForSection(name, false);
    await row.waitFor({ state: "hidden" });
    await page.keyboard.press("Space");
    await waitForSection(name, true);
    await row.waitFor();
    await toggle.and(page.locator(":focus-visible")).waitFor();
  };
  const toggleProjectChats = async () => {
    await openRecentMenu();
    await openSubmenu("Show");
    await page.getByRole("menuitemcheckbox", { name: "Chats from projects", exact: true }).press("Enter");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  };

  await projectRow(region("Projects")).locator(selector).waitFor();
  await region("Recent").waitFor({ state: "hidden" });
  await region("Pinned").waitFor({ state: "hidden" });
  const sidebarPanel = page.locator("#sidebar-panel");
  for (const label of ["Open project…", "New chat"]) {
    await assertSidebarIconSize(button(sidebarPanel, label).locator("svg"));
  }
  const projectChevron = sectionHeader("Projects").locator("[data-sidebar-section-chevron]");
  try {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await page.emulateMedia({ reducedMotion });
      const rotatesWithTransition = await projectChevron.evaluate((element) => {
        const { transitionDuration, transitionProperty } = getComputedStyle(element);
        return transitionProperty.split(", ").includes("rotate") && Number.parseFloat(transitionDuration) > 0;
      });
      assert.equal(rotatesWithTransition, reducedMotion === "no-preference");
    }
  } finally {
    await page.emulateMedia({ reducedMotion: null });
  }
  await openRecentMenu();
  await menu("New chat without a project").press("Enter");
  await page.waitForFunction(async () => {
    const snapshot = await window.pi.getSnapshot();
    return !snapshot.sessionId && snapshot.draftStandalone;
  });
  await editor(page).and(page.locator(":focus")).waitFor();
  await region("Recent").waitFor({ state: "hidden" });
  await verifySection("Projects", "Sort projects", projectRow(region("Projects")).locator(selector));
  await sectionToggle("Projects").press("Enter");
  await page.reload();
  await waitForSection("Projects", false);
  await projectRow(region("Projects")).waitFor({ state: "hidden" });
  await sectionToggle("Projects").press("Enter");
  await toggleProjectChats();
  await region("Recent").locator(selector).click();
  assert.equal((await profile()).sessionId, chat.id);
  await projectRow(region("Projects")).locator(selector).waitFor();
  await verifySection("Recent", "Organize sidebar", region("Recent").locator(selector));

  const projects = region("Projects");
  const rightClickProject = () => projectTitle(projects).click({ button: "right" });
  const projectMenu = async () => {
    const actions = page.getByRole("menuitem");
    await menu("Pin project").waitFor();
    const labels = [];
    for (const action of await actions.all()) {
      assert.equal(await action.locator('svg[aria-hidden="true"]').count(), 1);
      labels.push((await action.innerText()).trim());
    }
    return labels;
  };
  await rightClickProject();
  const contextActions = await projectMenu();
  for (const label of ["Pin project", "Edit project name", "Open in file manager", "Archive project chats", "Remove project"])
    assert.ok(contextActions.includes(label), "The project menu should include " + label);
  await page.keyboard.press("Escape");
  await menu("Pin project").waitFor({ state: "hidden" });
  await projectActions(projects).press("Enter");
  assert.deepEqual(await projectMenu(), contextActions);
  await menu("Pin project").press("Enter");
  await projectRow(region("Pinned")).locator(selector).waitFor();
  await projectRow(region("Projects")).waitFor({ state: "hidden" });
  await verifySection("Pinned", "Sort pinned items", projectRow(region("Pinned")).locator(selector));
  await openRecentMenu();
  await openSubmenu("Organize sidebar");
  await option("In one list").press("Enter");
  await region("Projects").waitFor({ state: "hidden" });
  await projectRow(region("Pinned")).locator(selector).waitFor();

  await sectionToggle("Pinned").press("Enter");
  await sectionToggle("Recent").press("Enter");
  await page.reload();
  await waitForSection("Pinned", false);
  await waitForSection("Recent", false);
  await projectRow(region("Pinned")).waitFor({ state: "hidden" });
  await region("Recent").locator(selector).waitFor({ state: "hidden" });
  const pinnedHeading = await sectionHeader("Pinned").boundingBox();
  const recentHeading = await sectionHeader("Recent").boundingBox();
  assert.ok(pinnedHeading && recentHeading);
  assert.ok(Math.abs(recentHeading.y - pinnedHeading.y - pinnedHeading.height - 12) < 0.5,
    "Collapsed sections should retain a 12px gap");
  await sectionToggle("Pinned").press("Enter");
  await sectionToggle("Recent").press("Enter");
  await projectRow(region("Pinned")).locator(selector).waitFor();
  await region("Projects").waitFor({ state: "hidden" });
  const pinned = region("Pinned");
  await page.evaluate((id) => window.pi.sessionPin(id, true), chat.id);
  await pinned.locator(selector).waitFor();
  const pinnedRows = () => pinned.locator("[data-sidebar-item-icon]").evaluateAll((icons) =>
    icons.map((icon) => icon.getAttribute("data-sidebar-item-icon")),
  );
  const projectButton = projectTitle(pinned);
  const projectDrag = projectButton.locator("..");
  const chatDrag = pinned.locator(selector).locator("..");
  const chatIcon = pinned.locator(selector).locator('svg[data-sidebar-item-icon="chat"]');
  const projectIcon = projectButton.locator('svg[data-sidebar-item-icon="project"]');
  await chatIcon.waitFor();
  await projectIcon.waitFor();
  assert.notEqual(await chatIcon.innerHTML(), await projectIcon.innerHTML());
  await assertSidebarIconSize(chatIcon);
  await assertSidebarIconSize(projectIcon);

  const longTitle = "Clarifying What to Do With 123123";
  const previousSidebarWidth = await page.evaluate(async ({ id, title }) => {
    const previousWidth = localStorage.getItem("pilot-sidebar-width");
    localStorage.setItem("pilot-sidebar-width", "220");
    await window.pi.sessionRename(id, title);
    return previousWidth;
  }, { id: chat.id, title: longTitle });
  await page.reload();
  const pinnedTitle = pinned.locator(selector).locator("[data-session-title-text]");
  await pinned.locator(selector).getByText(longTitle, { exact: true }).waitFor();
  assert.equal(await sidebarPanel.evaluate((element) => element.clientWidth), 220);
  await editor(page).hover();
  await assertFits(sidebar);
  assert.ok(await pinnedTitle.evaluate((title) => title.scrollWidth > title.clientWidth),
    "A long title should truncate within the sidebar");
  await chatDrag.hover({ position: { x: 4, y: 15 } });
  await assertFits(sidebar);
  for (const label of ["Unpin", "Archive chat"]) {
    const action = button(chatDrag, label);
    await action.waitFor();
    const withinSidebar = await action.evaluate((element) => {
      const nav = element.closest("nav");
      const list = nav.getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      return bounds.left >= list.left && bounds.right <= list.left + nav.clientWidth &&
        bounds.top >= list.top && bounds.bottom <= list.top + nav.clientHeight;
    });
    assert.ok(withinSidebar, label + " should fit in the sidebar viewport on hover");
  }
  await page.evaluate(async ({ id, title, width }) => {
    if (width === null) localStorage.removeItem("pilot-sidebar-width");
    else localStorage.setItem("pilot-sidebar-width", width);
    await window.pi.sessionRename(id, title);
  }, { id: chat.id, title: chat.title, width: previousSidebarWidth });
  await page.reload();
  await chatIcon.waitFor();
  await projectIcon.waitFor();

  assert.equal(await chatDrag.getAttribute("draggable"), "true");
  assert.equal(await projectDrag.getAttribute("draggable"), "true");
  let order = await pinnedRows();
  assert.deepEqual([...order].sort(), ["chat", "project"]);
  await chatDrag.evaluate((row) => {
    row.addEventListener("dragstart", () => { row.dataset.testDragStarted = "true"; }, { once: true });
    const observer = new MutationObserver(() => {
      if (row.dataset.sidebarDragging !== "true") return;
      row.dataset.testDragFeedback = "true";
      observer.disconnect();
    });
    observer.observe(row, { attributes: true, attributeFilter: ["data-sidebar-dragging"] });
  });
  const automaticTarget = await projectDrag.boundingBox();
  assert.ok(automaticTarget);
  await chatDrag.dragTo(projectDrag, {
    targetPosition: { x: 18, y: order[0] === "chat" ? automaticTarget.height - 3 : 3 },
  });
  assert.equal(await chatDrag.getAttribute("data-test-drag-started"), "true");
  assert.equal(await chatDrag.getAttribute("data-test-drag-feedback"), "true");
  assert.deepEqual(await pinnedRows(), order);

  await button(pinned, "Sort pinned items").press("Enter");
  await option("Manual order").press("Enter");
  await projectActions(pinned).press("Enter");
  await menu(order[0] === "project" ? "Move down" : "Move up").press("Enter");
  await menu("Unpin project").waitFor({ state: "hidden" });
  assert.deepEqual(await pinnedRows(), order.reverse());

  const target = await chatDrag.boundingBox();
  assert.ok(target);
  order = await pinnedRows();
  await projectDrag.dragTo(chatDrag, {
    targetPosition: { x: 18, y: order[0] === "project" ? target.height - 3 : 3 },
  });
  assert.deepEqual(await pinnedRows(), order.reverse());
  await page.reload();
  await projectButton.waitFor();
  assert.deepEqual(await pinnedRows(), order);
  await button(pinned, "Sort pinned items").press("Enter");
  await option("Last updated").press("Enter");
  await page.evaluate((id) => window.pi.sessionPin(id, false), chat.id);
  await projectRow(pinned).locator(selector).waitFor();

  await button(projectRow(region("Pinned")), "New chat in this project").press("Enter");
  await waitForProjectDraft(page, project);
  await editor(page).and(page.locator(":focus")).waitFor();
  await button(region("Recent"), "New chat without a project").press("Enter");
  await page.waitForFunction(async () => {
    const snapshot = await window.pi.getSnapshot();
    return !snapshot.sessionId && snapshot.draftStandalone;
  });
  await editor(page).and(page.locator(":focus")).waitFor();

  await openRecentMenu();
  await openSubmenu("Show");
  await menu("Archived chats").press("Enter");
  await page.getByRole("heading", { name: "Archived chats", exact: true }).waitFor();
  const appNavigation = page.getByRole("navigation", { name: "App navigation", exact: true });
  await button(appNavigation, "Chats").press("Enter");
  await openRecentMenu();
  await openSubmenu("Organize sidebar");
  await option("By project").press("Enter");
  await projectActions(pinned).press("Enter");
  await menu("Unpin project").press("Enter");
  await projectRow(projects).locator(selector).click();

  const renamedProject = "Renamed sidebar fixture";
  const renameDialog = page.getByRole("dialog", { name: "Edit project name", exact: true });
  const name = renameDialog.getByRole("textbox", { name: "Name", exact: true });
  await rightClickProject();
  await menu("Edit project name").click();
  await name.and(page.locator(":focus")).waitFor();
  await name.fill(renamedProject);
  await button(renameDialog, "Save").click();
  await renameDialog.waitFor({ state: "hidden" });
  await projectTitle(projects).getByText(renamedProject, { exact: true }).waitFor();
  await page.reload();
  await projectTitle(projects).getByText(renamedProject, { exact: true }).waitFor();
  await projectActions(projects, renamedProject).press("Enter");
  await menu("Edit project name").press("Enter");
  await name.fill("");
  await button(renameDialog, "Save").click();
  await renameDialog.waitFor({ state: "hidden" });
  await projectTitle(projects).getByText(projectName, { exact: true }).waitFor();

  const beforeArchive = (await profile()).sessions.filter(
    (session) => !session.standalone && !session.archived &&
      (session.worktree?.projectDirectory ?? session.workingDirectory) === project,
  );
  const archive = "Archive project chats";
  const archiveDialog = page.getByRole("dialog", { name: archive, exact: true });
  const openArchiveDialog = async () => {
    await projectActions(projects).press("Enter");
    await menu(archive).press("Enter");
    await button(archiveDialog, "Cancel").and(page.locator(":focus")).waitFor();
  };
  await openArchiveDialog();
  await page.keyboard.press("Escape");
  await archiveDialog.waitFor({ state: "hidden" });
  await projectActions(projects).and(page.locator(":focus")).waitFor();
  assert.ok((await profile()).sessions.some(({ id, archived }) => id === chat.id && !archived));
  await openArchiveDialog();
  await button(archiveDialog, archive).click();
  await archiveDialog.waitFor({ state: "hidden" });
  await region("Recent").locator(selector).waitFor({ state: "hidden" });
  const archivedSessions = (await profile()).sessions;
  for (const { id } of beforeArchive) assert.equal(archivedSessions.find((session) => session.id === id)?.archived, true);
  await page.evaluate(async (ids) => {
    for (const id of ids) await window.pi.sessionArchive(id, false);
  }, beforeArchive.map(({ id }) => id));
  await projectRow(projects).locator(selector).waitFor();

  const remove = "Remove project";
  const removeDialog = page.getByRole("dialog", { name: remove, exact: true });
  const openRemoveDialog = async () => {
    await rightClickProject();
    await menu(remove).click();
    await button(removeDialog, "Cancel").and(page.locator(":focus")).waitFor();
  };
  await openRemoveDialog();
  await button(removeDialog, "Cancel").click();
  await removeDialog.waitFor({ state: "hidden" });
  await projectRow(projects).locator(selector).waitFor();
  await openRemoveDialog();
  await button(removeDialog, remove).click();
  await removeDialog.waitFor({ state: "hidden" });
  await projectRow(projects).waitFor({ state: "hidden" });
  await button(page, "Open project…").and(page.locator(":focus")).waitFor();
  await page.reload();
  await region("Recent").locator(selector).click();
  await projectRow(projects).waitFor({ state: "hidden" });
  const savedChat = (await profile()).sessions.find(({ id }) => id === chat.id);
  assert.equal(savedChat?.workingDirectory, project);
  assert.equal((await profile()).sessionId, chat.id);
  assert.ok(existsSync(project));
  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), project);
  await projectRow(projects).locator(selector).click();
  await toggleProjectChats();
  await region("Recent").waitFor({ state: "hidden" });
  await button(page, "Organize sidebar").waitFor();
  assert.equal((await profile()).sessionId, chat.id);
}

function sendTool(completion, id, name, args, usage) {
  completion.write({
    tool_calls: [
      {
        index: 0,
        id,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  });
  completion.finish("tool_calls", usage);
}

const projectMemory = "Use the project's integration fixtures.";
const globalMemory = "Quote file paths in explanations.";
const memoryPrompt = "Please remember to cite file paths in all my chats.";

export async function verifyQuickMemory(page, window, app, project) {
  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, project);
  await page.keyboard.press("Control+o");
  await waitForProjectDraft(page, project);
  const composer = editor(page);
  const draft = "# " + projectMemory;
  const path = join(project, "AGENTS.md");
  await composer.fill(draft);
  let current = locales[1];
  let contrast = Infinity;
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      const en = locale.lang === "en";
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await composer.press("Enter");
        const dialog = page.getByRole("dialog", { name: en ? "Review memory" : "审阅记忆" });
        const instruction = dialog.getByRole("textbox", { name: en ? "Instruction" : "约定内容" });
        await instruction.waitFor();
        assert.equal(await instruction.inputValue(), projectMemory);
        await assertFits(dialog);
        await assertFits(button(dialog, en ? "Preview changes" : "预览差异"));
        await button(dialog, en ? "Preview changes" : "预览差异").press("Enter");
        const diff = dialog.getByRole("region", { name: en ? "Proposed memory changes" : "拟议记忆差异" });
        await diff.getByText(projectMemory, { exact: true }).waitFor();
        await assertFits(button(dialog, en ? "Save memory" : "保存记忆"));
        assert.equal(await diff.evaluate((element) => element === document.activeElement), true);
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, p"));
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));
        assert.equal(await composer.innerText(), draft);
        console.log("Checked memory at " + size.width + " × " + size.height + " " + locale.lang + " " + theme);
      }
    }
  }
  assert.ok(contrast >= 4.5, "Memory review text must meet the contrast requirement");
  console.log("Memory review text minimum contrast " + contrast.toFixed(2) + ":1");
  assert.ok(!existsSync(path));
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, null);

  await resize(page, window, narrow, 1.5);
  await composer.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Review memory" });
  const scope = dialog.getByRole("combobox", { name: "Save to" });
  await scope.press("Enter");
  await page.getByRole("option", { name: "Global personalization", exact: true }).press("Enter");
  await button(dialog, "Preview changes").press("Enter");
  await dialog.getByText("Settings → Personalization → Custom instructions", { exact: true }).waitFor();
  await assertFits(dialog);
  await assertFits(button(dialog, "Save memory"));
  await button(dialog, "Back to editing").press("Enter");
  await scope.press("Enter");
  await page.getByRole("option", { name: "Project instructions", exact: true }).press("Enter");
  for (const undo of [true, false]) {
    await button(dialog, "Preview changes").press("Enter");
    await dialog.getByText(path, { exact: true }).waitFor();
    assert.ok(!existsSync(path));
    await button(dialog, "Save memory").press("Enter");
    await dialog.getByText("Memory saved", { exact: true }).waitFor();
    assert.equal(readFileSync(path, "utf8"), projectMemory + "\n");
    if (undo) {
      await button(dialog, "Undo save").press("Enter");
      await dialog.getByText("Memory undone", { exact: true }).waitFor();
      assert.ok(!existsSync(path));
    }
    await button(dialog, "Done").press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));
    if (undo) await composer.press("Enter");
  }
  assert.equal(await composer.innerText(), "");
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, null);
  await resize(page, window, wide);
}

export async function verifyAgentMemory(page, model, project) {
  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  const initial = snapshot.settings.persona;
  await send(page, memoryPrompt);
  const first = await model.nextCompletion();
  assert.ok(JSON.stringify(first.input.messages).includes(projectMemory));
  assert.ok(first.input.tools.some(({ function: { name } }) => name === "propose_memory"));
  sendTool(first, "memory-suggestion", "propose_memory", { text: "Mention file paths in replies.", scope: "global" });
  const reply = await model.nextCompletion();
  assert.match(reply.input.messages.at(-1).content, /proposal is ready/);
  reply.write({ content: "You can now review the proposed memory." });
  reply.finish();
  await button(page, "Send").waitFor();
  const open = button(page, "Review memory…");
  await open.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Review memory" });
  const instruction = dialog.getByRole("textbox", { name: "Instruction" });
  assert.equal(await instruction.inputValue(), "Mention file paths in replies.");
  await instruction.fill(globalMemory);
  await button(dialog, "Preview changes").press("Enter");
  await dialog.getByText("Settings → Personalization → Custom instructions", { exact: true }).waitFor();
  await dialog.getByRole("region").getByText(globalMemory, { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.pi.settingsGet())).persona, initial);
  await button(dialog, "Save memory").press("Enter");
  await dialog.getByText("Memory saved", { exact: true }).waitFor();
  assert.ok((await page.evaluate(() => window.pi.settingsGet())).persona.endsWith(globalMemory + "\n"));
  await button(dialog, "Done").click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Review memory…");
  assert.equal(readFileSync(join(project, "AGENTS.md"), "utf8"), projectMemory + "\n");
  return (await page.evaluate(() => window.pi.getSnapshot())).sessionId;
}

export async function verifyRestoredMemory(page, model, project, sessionId) {
  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  await button(page, "Review memory…").waitFor();
  const heading = "# Markdown heading";
  await send(page, heading);
  await button(page.getByRole("dialog", { name: "Review memory" }), "Send as message").press("Enter");
  const prompt = await model.nextCompletion();
  assert.equal(prompt.input.messages.at(-1).content, heading);
  assert.ok(JSON.stringify(prompt.input.messages).includes(projectMemory));
  assert.ok(JSON.stringify(prompt.input.messages).includes(globalMemory));
  assert.match(readFileSync(join(project, "AGENTS.md"), "utf8"), /integration fixtures/);
  prompt.write({ content: "Both instruction scopes were restored." });
  prompt.finish();
  await page.getByText("Both instruction scopes were restored.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
}

export async function verifyProjectHooks(page, window, model, project) {
  const beforeCommand = 'Write-Output ("hook before " + $env:PILOT_HOOK_TOOL)';
  const afterCommand = 'Write-Output ("hook after " + $env:PILOT_HOOK_TOOL)';
  const turnCommand = 'Write-Output ("hook" + " turn")';
  writeFileSync(join(project, "notes.txt"), "Hook desktop fixture.\n");
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "hooks", kind: "openai-compatible", name: "Hook fixture", baseUrl, modelId }],
      activeProviderId: "hooks",
    });
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);

  const showHooks = async (locale) => {
    const en = locale.lang === "en";
    await openSettings(page, locale, en ? "General" : "常规");
    const trigger = button(page, en ? "Configure hooks…" : "配置钩子…");
    await trigger.press("Enter");
    const dialog = page.getByRole("dialog", { name: en ? "Project hooks" : "项目钩子" });
    await dialog.waitFor();
    return { dialog, trigger };
  };
  let current = locales[0];
  let minimum = Infinity;
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const { dialog, trigger } = await showHooks(locale);
        await assertFits(dialog);
        minimum = Math.min(minimum, await minimumTextContrast(dialog, "h2, p, label"));
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await trigger.and(page.locator(":focus")).waitFor();
      }
    }
  }
  assert.ok(minimum >= 4.5, "Project hook text contrast " + minimum.toFixed(2) + ":1");
  await resize(page, window, narrow, 1.5);
  const { dialog, trigger } = await showHooks(current);
  await dialog.getByRole("textbox", { name: "Before-tool hook" }).fill(beforeCommand);
  await dialog.getByRole("textbox", { name: "After-tool hook" }).fill(afterCommand);
  await dialog.getByRole("textbox", { name: "After-turn hook" }).fill(turnCommand);
  await button(dialog, "Save").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await trigger.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Control+l");
  await resize(page, window, wide);

  await send(page, "Read the Hook desktop fixture.");
  const first = await model.nextCompletion();
  const thinking = page.locator("[data-reply-working]").getByText("Thinking…", { exact: true });
  await assertMutedActivity(thinking, "shimmer");
  assert.equal(await page.locator("[data-run-status]").count(), 0);
  sendTool(first, "hook-read", "read_file", { path: "notes.txt" });
  const afterRead = await model.nextCompletion();
  assert.match(JSON.stringify(afterRead.input.messages.at(-1)), /Hook desktop fixture/);
  assert.doesNotMatch(JSON.stringify(afterRead.input.messages), /hook before read_file|hook after read_file/);
  afterRead.write({ content: "Finished the hook fixture." });
  afterRead.finish();
  await button(page, "Send").waitFor();
  assert.equal(await page.locator("[data-reply-working]").count(), 0);
  const openTrace = async () => {
    const activity = page.locator("[data-reply-activity] > [data-slot=trace-collapsible] > [data-slot=trace-collapsible-trigger]").first();
    const title = await activity.innerText();
    assert.match(title, /Ran 2 hooks/);
    assert.match(title, /Read 1 file/);
    await page.locator("[data-reply-summary]").getByText(/(· 4 steps|Steps taken: 4)$/).waitFor();
    await activity.press("Enter");
    const hooks = page.locator("[data-reply-turn-hooks] > [data-slot=trace-collapsible] > [data-slot=trace-collapsible-trigger]");
    await hooks.and(page.locator('[aria-expanded="false"]')).waitFor();
    await hooks.press("Enter");
    for (const [name, output] of [
      ["Before-tool hook", "hook before read_file"],
      ["After-tool hook", "hook after read_file"],
      ["After-turn hook", "hook turn"],
    ]) {
      const line = page.getByRole("button", { name: new RegExp(name) });
      assert.match(await line.innerText(), /\d+(?:\.\d+)?\s+s\b/i);
      await line.press("Enter");
      await page.getByText(output, { exact: true }).waitFor();
    }
  };
  await openTrace();
  await page.reload();
  await page.getByText("Finished the hook fixture.", { exact: true }).waitFor();
  const turnHooks = page.locator("[data-reply-turn-hooks]");
  const hookSummary = turnHooks.locator(":scope > [data-slot=trace-collapsible] > [data-slot=trace-collapsible-trigger]");
  await hookSummary.and(page.locator('[aria-expanded="false"]')).waitFor();
  await page.keyboard.press("Control+f");
  const find = page.locator("[data-chat-find-input]");
  await find.fill("hook turn");
  await hookSummary.and(page.locator('[aria-expanded="true"]')).waitFor();
  await turnHooks.locator("[data-chat-find-current]").getByText("hook turn", { exact: true }).waitFor();
  await find.press("Escape");
  console.log("Hook configuration contrast " + minimum.toFixed(2) + ":1");
}

const afterTurnCommand = "node check-after-turn.cjs";
const afterTurnFailure = "The fixture needs fixed.txt";
const afterTurnSuccess = "The after-turn check passed";

async function openVerificationConfiguration(panel, locale = locales[1]) {
  const english = locale === locales[1];
  const settings = button(panel, english ? "Verification settings" : "验证设置");
  if ((await settings.getAttribute("aria-expanded")) !== "true") await settings.press("Enter");
  const trigger = button(panel, english ? "Configure after-turn verification…" : "配置回合后验证…");
  await trigger.press("Enter");
  return trigger;
}

export async function verifyManualVerification(page, window, project) {
  const firstCommand = "node verification-success.cjs";
  const stopCommand = "Write-Output 'Manual verification running'; Start-Sleep -Seconds 45";
  writeFileSync(join(project, "verification-success.cjs"), "console.log('Manual verification complete');");
  await page.evaluate(async () => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({ providers: [], activeProviderId: "", commandShell: "powershell" });
  });
  await page.reload();
  await waitForProjectDraft(page, project);
  await resize(page, window, narrow, 1.5);
  await page.keyboard.press("Control+Shift+t");
  const panel = page.locator("[data-verification-panel]");
  const input = panel.getByRole("textbox", { name: "Command", exact: true });
  const commandToggle = button(panel, "Edit verification command");
  await commandToggle.waitFor();
  assert.equal(await commandToggle.getAttribute("aria-expanded"), "false");
  assert.equal(await input.isVisible(), false);
  await commandToggle.press("Enter");
  await input.fill(firstCommand);
  await commandToggle.press("Enter");
  await input.waitFor({ state: "hidden" });
  await panel.getByText(firstCommand, { exact: true }).waitFor();
  await button(panel, "Run").press("Enter");
  const detail = panel.locator("[data-verification-detail]");
  await detail.locator('[data-verification-status="success"]').waitFor();
  const firstRun = await detail.getAttribute("data-verification-detail");
  assert.ok(firstRun);
  await detail.locator("[data-verification-output]").waitFor({ state: "hidden" });
  const historyToggle = button(panel, "Verification history");
  const history = panel.locator("[data-verification-history]");
  assert.equal(await historyToggle.getAttribute("aria-expanded"), "false");
  assert.equal(await history.isVisible(), false);
  await historyToggle.press("Enter");
  await history.locator('button[aria-current="true"]').waitFor();
  await commandToggle.press("Enter");
  await input.fill(stopCommand);
  await commandToggle.press("Enter");
  await button(panel, "Run").press("Enter");
  await detail.locator('[data-verification-status="running"]').waitFor();
  await detail.locator("[data-verification-output]").getByText(/Manual verification running/).waitFor();
  const previous = history.getByRole("listitem")
    .filter({ has: page.locator('[data-verification-status="success"]') }).getByRole("button");
  await previous.press("Enter");
  await panel.locator('[data-verification-detail="' + firstRun + '"]').waitFor();
  const stop = button(panel, "Stop");
  await stop.scrollIntoViewIfNeeded();
  await assertFits(stop);
  assert.equal(await detail.getAttribute("data-verification-detail"), firstRun);
  assert.equal(await detail.locator("[data-verification-command]").innerText(), firstCommand);
  await button(panel, "View current run").waitFor();
  await stop.press("Enter");
  await button(panel, "Run").and(page.locator(":enabled")).waitFor();
  const latest = button(panel, "View latest result");
  if (await latest.isVisible()) await latest.press("Enter");
  await detail.locator('[data-verification-status="stopped"]').waitFor();
  assert.equal(await detail.locator("[data-verification-command]").innerText(), stopCommand);
}

export async function verifyAfterTurnVerification(page, window, app, model, project, otherProject) {
  writeFileSync(join(project, "check-after-turn.cjs"), [
    "const fs = require('node:fs');",
    "fs.appendFileSync('after-turn.log', process.cwd() + '\\n');",
    `if (fs.existsSync('fixed.txt')) console.log(${JSON.stringify(afterTurnSuccess)});`,
    `else { console.error(${JSON.stringify(afterTurnFailure)}); process.exitCode = 7; }`,
  ].join("\n"));
  const log = join(project, "after-turn.log");
  const openProject = async (directory) => {
    await app.evaluate(({ dialog }, folder) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original;
        return { canceled: false, filePaths: [folder] };
      };
    }, directory);
    await page.keyboard.press("Control+o");
    await waitForProjectDraft(page, directory);
  };
  const panel = page.locator("[data-verification-panel]");
  const openConfiguration = async (locale) => {
    const en = locale.lang === "en";
    await page.keyboard.press("Control+Shift+t");
    const trigger = await openVerificationConfiguration(panel, locale);
    const dialog = page.getByRole("dialog", { name: en ? "After-turn verification" : "回合后验证" });
    const command = dialog.getByRole("textbox", { name: en ? "Command" : "命令", exact: true });
    await command.waitFor();
    return { dialog, command, trigger };
  };

  await openProject(project);
  let current = locales[1];
  let contrast = Infinity;
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const { dialog, command, trigger } = await openConfiguration(locale);
        await assertFits(dialog);
        await assertFits(command);
        await command.fill(afterTurnCommand);
        await assertFits(button(dialog, locale.lang === "en" ? "Save" : "保存"));
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, p, dt, dd, label"));
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction((label) => document.activeElement?.textContent?.trim() === label, await trigger.innerText());
        console.log("Checked after-turn verification at " + size.width + " × " + size.height + " " + locale.lang + " " + theme);
      }
    }
  }
  assert.ok(contrast >= 4.5, "Verification configuration text must meet the contrast requirement");
  console.log("After-turn verification text minimum contrast " + contrast.toFixed(2) + ":1");
  await page.keyboard.press("Control+l");
  await resize(page, window, narrow, 1.5);
  const { dialog, command } = await openConfiguration(current);
  assert.equal(await command.inputValue(), "");
  await command.fill(afterTurnCommand);
  await assertFits(dialog);
  await button(dialog, "Save").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  const settings = panel.locator('[data-after-turn-verification="enabled"]');
  await settings.waitFor();
  await settings.getByText(afterTurnCommand, { exact: true }).waitFor();
  const draft = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(draft.sessionId, null);
  await page.keyboard.press("Control+l");
  await resize(page, window, wide);

  await send(page, "Implement the after-turn verification fixture.");
  const first = await model.nextCompletion();
  assert.ok(!existsSync(log));
  sendTool(first, "after-turn-read", "read_file", { path: "check-after-turn.cjs" });
  const next = await model.nextCompletion();
  assert.ok(!existsSync(log), "Interim tool calls must not trigger verification");
  await openProject(otherProject);
  next.write({ content: "The fixture turn is complete." });
  next.finish();
  await page.waitForFunction(async () => (await window.pi.getSnapshot()).activeRuns.length === 0);
  const other = await page.evaluate(async () => {
    const { composerId } = await window.pi.getSnapshot();
    return window.pi.sessionVerification(composerId);
  });
  assert.equal(other.project.directory, otherProject);
  assert.equal(other.project.afterTurn, undefined);
  assert.deepEqual(other.runs, []);

  await page.evaluate((id) => window.pi.sessionLoad(id), draft.composerId);
  await editor(page).fill("Keep this draft while the agent repairs the fixture.");
  await resize(page, window, narrow);
  const completedCheck = page.locator("[data-reply-verification-run]").filter({ hasText: "Failed" });
  await completedCheck.press("Enter");
  const details = panel.locator('[data-verification-trigger="after-turn"]');
  await details.locator('[data-verification-status="failed"]').waitFor();
  assert.equal(await details.locator("[data-verification-exit-code]").innerText(), "7");
  await details.locator("[data-verification-output]").getByText(afterTurnFailure).waitFor();
  await page.keyboard.press("Escape");
  await completedCheck.and(page.locator(":focus")).waitFor();
  await completedCheck.press("Enter");
  const failed = await page.evaluate((id) => window.pi.sessionVerification(id), draft.composerId);
  assert.equal(failed.runs.length, 1);
  assert.equal(failed.runs[0].workingDirectory, project);
  assert.equal(failed.runs[0].task.title, "Implement the after-turn verification fixture.");
  assert.equal(readFileSync(log, "utf8").trim(), project);

  await button(details, "Send to agent to fix").press("Enter");
  const repair = await model.nextCompletion();
  const repairText = repair.input.messages.at(-1).content;
  for (const detail of [project, afterTurnCommand, "Exit code 7", afterTurnFailure])
    assert.ok(repairText.includes(detail));
  await panel.waitFor({ state: "hidden" });
  assert.equal(await editor(page).innerText(), "Keep this draft while the agent repairs the fixture.");
  sendTool(repair, "after-turn-fix", "write_file", { path: "fixed.txt", content: "fixture fixed" });
  await button(page.locator("[data-permission-card]"), "Allow once").press("Enter");
  const fixed = await model.nextCompletion();
  fixed.write({ content: "The fixture file is fixed." });
  fixed.finish();
  await page.getByText("The fixture file is fixed.", { exact: true }).waitFor();
  const passedCheck = page.locator("[data-reply-verification-run]").filter({ hasText: "Passed" });
  await passedCheck.press("Enter");
  await details.locator('[data-verification-status="success"]').waitFor();
  await details.locator("[data-verification-output]").waitFor({ state: "hidden" });
  await resize(page, window, wide);
  return draft.composerId;
}

export async function verifyRestoredAfterTurnVerification(page, model, sessionId) {
  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  await page.getByText("The fixture file is fixed.", { exact: true }).waitFor();
  await page.keyboard.press("Control+Shift+t");
  const panel = page.locator("[data-verification-panel]");
  await panel.locator('[data-after-turn-verification="enabled"]').waitFor();
  const state = () => page.evaluate((id) => window.pi.sessionVerification(id), sessionId);
  const saved = await state();
  assert.deepEqual(saved.runs.map(({ status, trigger }) => [status, trigger]), [
    ["success", "after-turn"], ["failed", "after-turn"],
  ]);
  await openVerificationConfiguration(panel);
  await panel.locator('[data-after-turn-verification="enabled"]').getByText(afterTurnCommand, { exact: true }).waitFor();
  const dialog = page.getByRole("dialog", { name: "After-turn verification" });
  await button(dialog, "Turn off after-turn verification").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await panel.locator('[data-after-turn-verification="disabled"]').waitFor();
  await page.keyboard.press("Control+l");
  await send(page, "Complete a turn with the automatic check off.");
  const reply = await model.nextCompletion();
  reply.write({ content: "The final fixture turn is complete." });
  reply.finish();
  await page.getByText("The final fixture turn is complete.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const disabled = await state();
  assert.equal(disabled.project.afterTurn, undefined);
  assert.deepEqual(disabled.runs, saved.runs);
}

async function openInstructionSources(page, locale) {
  const trigger = button(page.locator("main"), locale.more);
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name: locale.instructionSources + "…", exact: true }).press("Enter");
  const dialog = page.getByRole("dialog", { name: locale.instructionSources, exact: true });
  await dialog.waitFor();
  const order = dialog.getByRole("region", { name: locale.instructionOrder, exact: true });
  return { dialog, order, trigger };
}

async function closeInstructionSources(page, { dialog, trigger }) {
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction((label) => document.activeElement?.getAttribute("aria-label") === label,
    await trigger.getAttribute("aria-label"));
}

export async function verifyProjectInstructions(page, app, model, project) {
  const files = {
    "CLAUDE.md": "Fixture root guidance",
    "features/CLAUDE.md": "Fixture parent guidance",
    "features/forms/AGENTS.md": "Fixture form guidance",
    "features/forms/CLAUDE.md": "Fixture shadowed guidance",
    "features/forms/scope-note.txt": "Use this file to find form guidance.",
    "delivery/AGENTS.md": "Fixture delivery guidance",
  };
  for (const path of ["features/forms", "delivery"])
    mkdirSync(join(project, path), { recursive: true });
  for (const [path, content] of Object.entries(files)) writeFileSync(join(project, path), content);
  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, project);
  await page.keyboard.press("Control+l");
  await page.keyboard.press("Control+o");
  await waitForProjectDraft(page, project);

  const composer = editor(page);
  await composer.fill("Check @scope-note");
  await composer.press("End");
  await page.getByRole("option", { name: /^scope-note\.txt/ }).waitFor();
  await composer.press("Enter");
  await composer.locator("[data-mention]").waitFor();

  const shown = await openInstructionSources(page, locales[1]);
  await shown.order.getByText("Applies within features/forms/", { exact: true }).waitFor();
  assert.deepEqual(await shown.order.locator("[data-instruction-scope]").evaluateAll((rows) =>
    rows.map((row) => row.dataset.instructionScope)), ["features/forms", "features", "."]);
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, null);
  await closeInstructionSources(page, shown);

  await composer.press("Enter");
  const first = await model.nextCompletion();
  const systemInstructions = (request) => request.input.messages
    .filter(({ role }) => role === "system" || role === "developer")
    .map(({ content }) => content).join("\n");
  assert.match(systemInstructions(first), /Fixture form guidance[\s\S]*Fixture parent guidance[\s\S]*Fixture root guidance/);
  assert.doesNotMatch(systemInstructions(first), /Fixture shadowed guidance|Fixture delivery guidance/);
  const running = await openInstructionSources(page, locales[1]);
  const target = "delivery/result.txt";
  sendTool(first, "discover-delivery", "write_file", { path: target, content: "Too early" });
  const review = await model.nextCompletion();
  assert.match(systemInstructions(review), /Fixture delivery guidance/);
  assert.match(review.input.messages.at(-1).content, /请按这些指令检查并重试文件操作/);
  assert.ok(!existsSync(join(project, target)));
  assert.equal(await page.locator("[data-permission-card]").count(), 0);
  await running.order.getByText("Applies within delivery/", { exact: true }).waitFor();
  await closeInstructionSources(page, running);

  sendTool(review, "write-to-delivery", "write_file", { path: target, content: "Reviewed" });
  await button(page.locator("[data-permission-card]"), "Allow once").press("Enter");
  const done = await model.nextCompletion();
  assert.equal(readFileSync(join(project, target), "utf8"), "Reviewed");
  done.write({ content: "The scoped instructions fixture is complete." });
  done.finish();
  await button(page, "Send").waitFor();
  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(snapshot.sessionId);
  return snapshot.sessionId;
}

export async function verifyInstructionSourceLayouts(page, window, sessionId) {
  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  let current = locales[1];
  let contrast = Infinity;
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const shown = await openInstructionSources(page, locale);
        await shown.order.locator('[data-instruction-scope="delivery"]').waitFor();
        await assertFits(shown.dialog);
        await assertFits(shown.order);
        await assertFits(shown.dialog.getByRole("heading", { name: locale.instructionSources }));
        await assertFits(button(shown.dialog, locale.close));
        contrast = Math.min(contrast, await minimumTextContrast(shown.dialog, "h2, p"));
        await closeInstructionSources(page, shown);
        console.log("Checked instruction sources at " + size.width + " × " + size.height + " " + locale.lang + " " + theme);
      }
    }
  }

  assert.ok(contrast >= 4.5, "Instruction source text must meet the contrast requirement");
  console.log("Instruction source text minimum contrast " + contrast.toFixed(2) + ":1");
  await resize(page, window, narrow, 1.5);
  const zoomed = await openInstructionSources(page, current);
  await zoomed.order.locator('[data-instruction-scope="delivery"]').waitFor();
  await assertFits(zoomed.dialog);
  await assertFits(zoomed.order);
  await zoomed.order.press("End");
  await page.waitForFunction(() => {
    const region = document.activeElement;
    return region?.matches('[role="region"]:focus-visible') && region.scrollTop > 0;
  });
  await closeInstructionSources(page, zoomed);
  await resize(page, window, wide);
}

export async function verifyWebTools(page, window, app, model) {
  const firstUrl = "https://docs.pilot.example/guide";
  const sectionUrl = firstUrl + "#fixture";
  const otherUrl = "https://other.pilot.example/latest";
  const searchQuery = "Pilot public web fixture";
  await app.evaluate(({ app, session, shell }, { firstUrl, otherUrl }) => {
    const requireApp = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/package.json");
    const dns = process.getBuiltinModule("node:dns").promises;
    const { Readable } = process.getBuiltinModule("node:stream");
    const undici = requireApp("undici");
    const requests = [];
    const opened = [];
    globalThis.pilotWebTest = { requests, opened };
    const domains = ["docs.pilot.example", "other.pilot.example"];
    const oldLookup = dns.lookup;
    dns.lookup = (host, options) => domains.includes(host) && options?.all
      ? Promise.resolve([{ address: "93.184.215.14", family: 4 }])
      : oldLookup(host, options);
    const oldRequest = undici.request;
    undici.request = async (input, options) => {
      const host = options?.headers?.Host;
      if (!domains.includes(host)) return oldRequest(input, options);
      const url = new URL(String(input));
      requests.push({ host, path: url.pathname, query: url.searchParams.get("q") });
      if (url.pathname === "/redirect")
        return { statusCode: 302, headers: { location: otherUrl }, body: Readable.from([]) };
      const body = '<title>Pilot fixture guide</title><nav>fixture navigation</nav><main><h2 id="fixture">Fixture section</h2><p>Fixture body</p><p>' +
        "z".repeat(13_000) + "</p></main><script>fixture script</script>";
      return { statusCode: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: Readable.from([Buffer.from(body)]) };
    };
    const browser = session.fromPartition("pilot-network", { cache: false });
    const oldFetch = browser.fetch.bind(browser);
    browser.fetch = async (input, options) => {
      const url = new URL(typeof input === "string" ? input : input.url ?? input.href);
      if (url.hostname !== "html.duckduckgo.com") return oldFetch(input, options);
      requests.push({ host: url.host, path: url.pathname, query: url.searchParams.get("q") });
      const body = '<div class="result"><a class="result__a" href="' + firstUrl +
        '">Pilot web fixture source</a><div class="result__snippet">A search snippet</div></div>';
      return new Response(body, { headers: { "content-type": "text/html; charset=utf-8" } });
    };
    const oldOpen = shell.openExternal;
    shell.openExternal = async (url, options) => {
      if (url === firstUrl || url === firstUrl + "#fixture") opened.push(url);
      else return oldOpen(url, options);
    };
  }, { firstUrl, otherUrl });
  const receipts = () => app.evaluate(() => globalThis.pilotWebTest);
  await resize(page, window, wide);
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await send(page, "Find and read the public web fixture.");
  const initial = await model.nextCompletion();
  for (const name of ["web_search", "web_fetch"])
    assert.ok(initial.input.tools.some((tool) => tool.function.name === name));
  sendTool(initial, "fixture-search", "web_search", { query: searchQuery });
  const card = page.locator("[data-permission-card]");
  await card.locator("[data-permission-domain]").getByText("html.duckduckgo.com").waitFor();
  await card.locator("[data-permission-input]").getByText(searchQuery, { exact: true }).waitFor();
  assert.deepEqual((await receipts()).requests, []);

  let current = locales[1];
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme, "[data-permission-card]");
        current = locale;
        await assertFits(card.locator("[data-permission-domain]"));
        await assertFits(card.getByRole("button", { name: /^(Allow once|本次允许)$/ }));
      }
    }
  }
  await resize(page, window, narrow, 1.5);
  await assertFits(card.getByRole("button", { name: /^Allow once$/ }));
  await assertFits(card.getByRole("button", { name: /^More approval options$/ }));
  await card.focus();
  await page.keyboard.press("Enter");
  const results = await model.nextCompletion();
  assert.match(results.input.messages.at(-1).content, /Pilot web fixture source[\s\S]*A search snippet/);
  assert.ok(results.input.messages.at(-1).content.includes(firstUrl));
  assert.deepEqual((await receipts()).requests, [{
    host: "html.duckduckgo.com", path: "/html/", query: searchQuery,
  }]);

  await resize(page, window, wide);
  sendTool(results, "fixture-read", "web_fetch", { url: firstUrl });
  await card.locator("[data-permission-domain]").getByText("docs.pilot.example").waitFor();
  await card.locator("[data-permission-input]").getByText(firstUrl, { exact: true }).waitFor();
  await button(card, "More approval options").press("Enter");
  const grant = page.getByRole("menuitem", { name: /^Always allow Only docs\.pilot\.example$/ });
  await assertFits(grant);
  await grant.press("Enter");
  const read = await model.nextCompletion();
  const text = read.input.messages.at(-1).content;
  assert.ok(text.includes(sectionUrl));
  assert.match(text, /Fixture body[\s\S]*Page text truncated/);
  assert.doesNotMatch(text, /fixture navigation|fixture script|z{12001}/);
  const { toolRules } = await page.evaluate(() => window.pi.settingsGet());
  assert.ok(toolRules.some(({ toolName, domain }) => toolName === "web_fetch" && domain === "docs.pilot.example"));

  sendTool(read, "fixture-same-domain", "web_fetch", { url: new URL("/next", firstUrl).href });
  const allowed = await model.nextCompletion();
  assert.match(allowed.input.messages.at(-1).content, /Fixture body/);
  sendTool(allowed, "fixture-redirect", "web_fetch", { url: new URL("/redirect", firstUrl).href });
  const redirected = await model.nextCompletion();
  assert.ok(redirected.input.messages.at(-1).content.includes(otherUrl));
  assert.ok((await receipts()).requests.every(({ host }) => host !== "other.pilot.example"));
  sendTool(redirected, "fixture-other-domain", "web_fetch", { url: otherUrl });
  await card.locator("[data-permission-domain]").getByText("other.pilot.example").waitFor();
  await card.focus();
  await page.keyboard.press("Escape");
  const denied = await model.nextCompletion();
  assert.match(denied.input.messages.at(-1).content, /用户拒绝/);
  assert.ok((await receipts()).requests.every(({ host }) => host !== "other.pilot.example"));
  denied.write({ content: "The web source fixture is complete." });
  denied.finish();
  await page.getByText("The web source fixture is complete.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();

  await page.reload();
  await page.getByText("The web source fixture is complete.", { exact: true }).waitFor();
  const replySources = page.locator("[data-reply-sources]").last();
  let sourceContrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const trigger = button(replySources, /^(Web sources \(|网页来源（)/);
        await trigger.press("Enter");
        const section = replySources.getByRole("link", { name: "Fixture section", exact: true }).first();
        await section.scrollIntoViewIfNeeded();
        await assertFits(section);
        sourceContrast = Math.min(sourceContrast, await minimumTextContrast(replySources, "a, bdi"));
        assert.equal(await section.getAttribute("href"), sectionUrl);
        await trigger.press("Enter");
      }
    }
  }
  assert.ok(sourceContrast >= 4.5, "External source text meets contrast requirements");
  console.log("External source text minimum contrast " + sourceContrast.toFixed(2) + ":1");
  await resize(page, window, wide);
  await button(replySources, /^Web sources \(/).press("Enter");
  const section = replySources.getByRole("link", { name: "Fixture section", exact: true }).first();
  await assertFits(section);
  assert.equal(await section.getAttribute("href"), sectionUrl);
  await section.press("Enter");
  const searchStep = button(
    page.locator(conversationDisplayViewport),
    new RegExp("^Allowed once Search the web " + searchQuery),
  );
  await searchStep.press("Enter");
  const source = page.locator("[data-tool-sources]")
    .getByRole("link", { name: "Pilot web fixture source", exact: true });
  await assertFits(source);
  assert.equal(await source.getAttribute("href"), firstUrl);
  await source.press("Enter");
  await page.waitForFunction(() => document.querySelector("[data-tool-sources] a") === document.activeElement);
  assert.deepEqual((await receipts()).opened, [sectionUrl, firstUrl]);

  await openSettings(page, locales[1], "Permissions");
  const row = page.locator(".settings-row").filter({ hasText: "Only docs.pilot.example" });
  await row.getByText("Read web page", { exact: true }).waitFor();
  await button(row, "Revoke rule").press("Enter");
  await row.waitFor({ state: "hidden" });
  const revoked = await page.evaluate(() => window.pi.settingsGet());
  assert.ok(!revoked.toolRules?.some(({ domain }) => domain === "docs.pilot.example"));
}

function terminalRecords(page, composerId) {
  return page.evaluate((id) => window.pi.sessionTerminals(id), composerId);
}

function terminalOutput(page, record) {
  return page.evaluate(
    ({ composerId, id }) => window.pi.sessionTerminalOutput(composerId, id),
    { composerId: record.composerId, id: record.id },
  );
}

function terminalStatus(page, status) {
  return page.locator('[data-terminal-panel] [data-terminal-status="' + status + '"]');
}

async function assertTerminalFits(page) {
  const screen = page.locator("[data-terminal-screen]");
  await screen.waitFor();
  await waitForReviewTransition(page.locator('[data-review-layout][data-open="true"]'));
  await page.waitForFunction(() => {
    const viewport = document.querySelector("[data-terminal-screen] .xterm-screen");
    const wrapper = viewport?.closest("[data-terminal-screen]");
    if (!viewport || !wrapper) return false;
    const bounds = viewport.getBoundingClientRect();
    const region = wrapper.getBoundingClientRect();
    return bounds.width > 0 && bounds.right <= region.right && bounds.bottom <= region.bottom;
  });
  await assertFits(screen);
}

async function waitForTerminalOutput(page, record, pattern) {
  const until = Date.now() + 12_000;
  let text;
  do {
    text = stripVTControlCharacters((await terminalOutput(page, record)).data);
    if (pattern.test(text)) return text;
    await delay(100);
  } while (Date.now() < until);
  assert.match(text, pattern);
}

async function typeTerminal(page, command) {
  const field = page.locator("[data-terminal-screen] .xterm-helper-textarea");
  await field.focus();
  await page.keyboard.type(command);
  await field.press("Enter");
}

async function chooseCommandShell(page, shell) {
  await openSettings(page, locales[1], "General");
  const environment = page.locator('[aria-labelledby="settings-workspace"]');
  const control = environment.locator("#command-shell");
  const selected = await control.innerText();
  if (selected !== shell) {
    await control.click();
    await page.getByRole("option", { name: shell, exact: true }).click();
    const save = button(environment, "Save");
    await save.click();
    await expectFeedback(page, "Saved");
  }
  await page.keyboard.press("Control+l");
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));
}

export async function verifyInteractiveTerminal(page, window, app, project) {
  await resize(page, window, wide);
  await chooseCommandShell(page, "PowerShell");
  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), project);
  await waitForProjectDraft(page, project);
  await button(page.getByRole("main"), basename(project)).waitFor();
  const initial = await page.evaluate(() => window.pi.getSnapshot());
  await page.locator("#review-trigger").press("Enter");
  await page.locator('[data-review-open="terminal"]:visible').press("Enter");
  const tab = page.getByRole("tab", { name: "Terminal", selected: true });
  await tab.and(page.locator(":focus")).waitFor();
  assert.deepEqual(await terminalRecords(page, initial.composerId), []);
  await tab.press("Escape");
  await page.locator("#review-trigger:focus").waitFor();
  await editor(page).focus();
  await page.keyboard.press("Control+Backquote");
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab");
  assert.deepEqual(await terminalRecords(page, initial.composerId), []);
  const open = button(page.locator("[data-terminal-panel]"), "Open terminal");
  await open.press("Enter");
  await terminalStatus(page, "running").waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Terminal input");
  const [powershell] = await terminalRecords(page, initial.composerId);
  assert.equal(powershell.shell, "powershell");
  assert.equal(powershell.workingDirectory, project);
  const draft = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(draft.sessionId, null);
  assert.equal(draft.composerId, initial.composerId);
  assert.equal(draft.sessions.length, initial.sessions.length);

  await waitForTerminalOutput(page, powershell, /PS .*>/);
  await typeTerminal(page, "('PS-' + 'DIR=') + (Split-Path -Leaf (Get-Location).Path)");
  await waitForTerminalOutput(page, powershell, new RegExp("PS-DIR=" + basename(project)));
  await typeTerminal(page, "('PILOT-' + 'INT'); Start-Sleep -Seconds 120");
  await waitForTerminalOutput(page, powershell, /PILOT-INT/);
  await page.keyboard.press("Control+c");
  await waitForTerminalOutput(page, powershell, /PILOT-INT[\s\S]*PS .*>/);
  await button(page.locator("[data-terminal-panel]"), "More actions").press("Enter");
  await page.getByRole("menuitem", { name: "Copy output", exact: true }).press("Enter");
  const outputCopied = await expectFeedback(page, "Output copied");
  await assertFloatingFeedback(outputCopied, page.locator("main header").first());
  await page.locator('[data-slot="dropdown-menu-content"]').waitFor({ state: "detached" });
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  assert.match(copied, new RegExp("PS-DIR=" + basename(project)));

  await resize(page, window, narrow);
  const overlay = page.locator('[data-review-layout="overlay"][data-open="true"]');
  await overlay.locator(outputCopied).waitFor();
  await waitForReviewTransition(overlay);
  await assertFloatingFeedback(outputCopied, overlay.locator("header").first());

  await page.locator("[data-terminal-screen] .xterm-helper-textarea").focus();
  await page.keyboard.press("Control+Backquote");
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "tab");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));

  let current = locales[1];
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await page.keyboard.press("Control+Backquote");
        const panel = page.locator("[data-terminal-panel]");
        await assertTerminalFits(page);
        for (const control of await panel.getByRole("button").all()) await assertFits(control);
        await assertFits(page.getByRole("tab", { name: locale.tabs[3], selected: true }));
        await page.keyboard.press("Escape");
        await panel.waitFor({ state: "hidden" });
      }
    }
  }

  await resize(page, window, narrow, 1.5);
  await page.keyboard.press("Control+Backquote");
  await assertTerminalFits(page);
  await assertFits(button(page.locator("[data-terminal-panel]"), "Stop terminal"));
  await page.keyboard.press("Escape");
  await resize(page, window, wide);
  await choosePalette(page, "review-terminal", /^Open the Terminal tab/);
  await terminalStatus(page, "running").waitFor();
  await button(page.locator("[data-terminal-panel]"), "Stop terminal").press("Enter");
  await terminalStatus(page, "stopped").waitFor();
  await page.getByRole("tab", { name: "Terminal", selected: true }).press("Escape");

  await chooseCommandShell(page, "Git Bash");
  await page.keyboard.press("Control+Backquote");
  await button(page.locator("[data-terminal-panel]"), "Open terminal").press("Enter");
  await terminalStatus(page, "running").waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Terminal input");
  const bash = (await terminalRecords(page, initial.composerId)).at(-1);
  assert.equal(bash.shell, "bash");
  await waitForTerminalOutput(page, bash, /bash[^$]*\$/);
  await typeTerminal(page, "printf 'BASH-%s\\n' \"$(basename \"$PWD\")\"");
  await waitForTerminalOutput(page, bash, new RegExp("BASH-" + basename(project)));
  await typeTerminal(page, "exit 7");
  await terminalStatus(page, "failed").waitFor();
  await page.getByRole("alert").getByText(/exited with code 7/).waitFor();
  await page.getByRole("tab", { name: "Terminal", selected: true }).press("Escape");
  await chooseCommandShell(page, "PowerShell");
}

export async function verifyBackgroundTerminal(page, model, project) {
  const initial = await page.evaluate(() => window.pi.getSnapshot());
  await send(page, "Start a background fixture command and report its result.");
  const first = await model.nextCompletion();
  for (const name of ["bash", "read_background_command", "stop_background_command"])
    assert.ok(first.input.tools.some((tool) => tool.function.name === name));
  const command = "Write-Output 'fixture-background-ready'; Start-Sleep -Seconds 120";
  sendTool(first, "start-job", "bash", { command, background: true });
  const approval = page.locator("[data-permission-card]");
  await approval.getByText(command, { exact: true }).waitFor();
  const records = await terminalRecords(page, initial.composerId);
  assert.equal(records.filter(({ source }) => source === "agent").length, 0);
  assert.ok(records.some(({ source, shell }) => source === "user" && shell === "powershell"));
  const promoted = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(promoted.sessionId, initial.composerId, "Sending promotes the existing terminal's draft");
  await button(approval, "Allow once").click();
  const started = await model.nextCompletion();
  const [job] = (await terminalRecords(page, initial.composerId)).filter(({ source }) => source === "agent");
  assert.match(started.input.messages.at(-1).content, new RegExp(job.id));
  assert.equal(job.workingDirectory, project);

  await page.keyboard.press("Control+Backquote");
  const chooser = button(page.locator("[data-terminal-panel]"), "Choose a terminal or background command");
  await chooser.press("Enter");
  await page.getByRole("menuitem", { name: /fixture-background-ready/ }).press("Enter");
  await terminalStatus(page, "running").waitFor();
  await page.locator("[data-terminal-screen] [role=listitem]").filter({ hasText: /^fixture-background-ready$/ }).waitFor();
  sendTool(started, "read-job", "read_background_command", { id: job.id });
  const read = await model.nextCompletion();
  assert.match(read.input.messages.at(-1).content, /running[\s\S]*fixture-background-ready/);
  sendTool(read, "stop-job", "stop_background_command", { id: job.id });
  const stopped = await model.nextCompletion();
  assert.match(stopped.input.messages.at(-1).content, /has ended/);
  await terminalStatus(page, "stopped").waitFor();
  await page.getByRole("tab", { name: "Terminal", selected: true }).press("Escape");

  const tree = "node -e 'console.log(process.pid); setInterval(()=>{}, 1000)'";
  sendTool(stopped, "start-job-tree", "bash", { command: tree, background: true });
  await approval.getByText(tree, { exact: true }).waitFor();
  await button(approval, "Allow once").click();
  const last = await model.nextCompletion();
  const automatic = (await terminalRecords(page, initial.composerId)).at(-1);
  const pid = Number((await waitForTerminalOutput(page, automatic, /\b\d+\r?\n/)).trim());
  assert.ok(Number.isInteger(pid) && pid > 0);
  process.kill(pid, 0);
  last.write({ content: "The background command fixture is complete." });
  last.finish();
  await page.getByText("The background command fixture is complete.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const finished = await terminalRecords(page, initial.composerId);
  assert.equal(finished.find(({ id }) => id === automatic.id).status, "stopped");
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
}

export async function prepareTerminalExit(page, app) {
  await editor(page).focus();
  await page.keyboard.press("Control+Backquote");
  await button(page.locator("[data-terminal-panel]"), "Open terminal").press("Enter");
  await terminalStatus(page, "running").waitFor();
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Terminal input");
  const { composerId } = await page.evaluate(() => window.pi.getSnapshot());
  const shell = (await terminalRecords(page, composerId)).at(-1);
  await waitForTerminalOutput(page, shell, /PS .*>/);
  await typeTerminal(page, "('PILOT-' + 'SHELL-PID=') + $PID");
  const text = await waitForTerminalOutput(page, shell, /PILOT-SHELL-PID=\d+/);
  const pid = Number(/PILOT-SHELL-PID=(\d+)/.exec(text)[1]);
  process.kill(pid, 0);
  await app.evaluate(({ dialog }) => {
    dialog.pilotTerminalExitRequests = 0;
    dialog.showMessageBox = async (_window, options) => {
      if (!options.detail?.includes("A terminal or background command is running."))
        throw new Error("The exit confirmation did not mention the active terminal");
      return { response: dialog.pilotTerminalExitRequests++, checkboxChecked: false };
    };
  });
  await page.evaluate(() => window.pi.menuAction("quit"));
  assert.equal(await app.evaluate(({ dialog }) => dialog.pilotTerminalExitRequests), 1);
  assert.equal((await terminalRecords(page, composerId)).at(-1).status, "running");
  return pid;
}

function minimumTextContrast(container, selector) {
  return container.evaluate((element, textSelector) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const luminance = (color) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const rgb = context.getImageData(0, 0, 1, 1).data.slice(0, 3);
      return [0.2126, 0.7152, 0.0722].reduce((total, weight, index) => {
        const value = rgb[index] / 255;
        const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        return total + weight * linear;
      }, 0);
    };
    let surface = element;
    while (getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)" && surface.parentElement)
      surface = surface.parentElement;
    const background = luminance(getComputedStyle(surface).backgroundColor);
    const ratios = Array.from(element.querySelectorAll(textSelector), (text) => {
      const foreground = luminance(getComputedStyle(text).color);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    });
    if (!ratios.length) throw new Error("There is no text to measure");
    return Math.min(...ratios);
  }, selector);
}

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

export async function verifySearchAndExport(page, app, model, project) {
  const activeChat = page.locator('[data-session-id][aria-current="page"]');
  const sessionId = await activeChat.getAttribute("data-session-id");
  assert.ok(sessionId, "The stream fixture must be the active chat");
  await send(page, "Prepare the search and Markdown export fixture.");
  const reply = await model.nextCompletion();
  sendTool(reply, "fixture-search-shell", "bash", { command: shellSearch });
  const approval = page.locator("[data-permission-card]");
  await approval.getByText(shellSearch, { exact: true }).waitFor();
  await button(approval, "Allow once").click();
  const result = await model.nextCompletion();
  assert.match(result.input.messages.at(-1).content, /PilotFindCommand/);
  result.write({ content: "**Search fixture** uses jump needle twice.\n\nThe second jump needle is here." });
  result.finish();
  await button(page, "Send").waitFor();

  await page.keyboard.press("Control+l");
  await page.keyboard.press("Control+f");
  const find = page.locator("[data-chat-find-input]");
  await find.fill("jump needle");
  const count = page.locator("[data-chat-find-count]");
  await count.getByText("1 / 2", { exact: true }).waitFor();
  await page.waitForFunction(() => CSS.highlights?.has("pilot-chat-find"));
  await find.press("Enter");
  await count.getByText("2 / 2", { exact: true }).waitFor();
  await find.press("Shift+Enter");
  await count.getByText("1 / 2", { exact: true }).waitFor();
  await find.press("Escape");
  await find.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));

  await page
    .locator("[data-session-id]")
    .getByText(planPrompt.slice(0, 24), { exact: true })
    .click();
  await page.locator("[data-plan-review]").waitFor();
  assert.notEqual(await activeChat.getAttribute("data-session-id"), sessionId);

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const search = palette.getByRole("textbox", { name: "Search" });
  const scope = palette.getByRole("combobox", { name: "Search project scope" });
  await search.fill(shellSearch);
  await scope.click();
  await page.getByRole("option", { name: "No linked project", exact: true }).click();
  await palette.getByText("No matching results", { exact: true }).waitFor();
  await scope.click();
  await page.getByRole("option", { name: new RegExp("^" + basename(project)) }).click();
  const hit = palette.locator(`[data-session-search-hit="${sessionId}"]`).first();
  await hit.getByText(shellSearch, { exact: true }).waitFor();
  await search.press("Enter");
  await find.waitFor();
  assert.equal(await activeChat.getAttribute("data-session-id"), sessionId);
  assert.equal(await find.inputValue(), shellSearch);
  const foundPart = page.locator("main [data-chat-find-current]");
  await foundPart.getByText("PilotFindCommand", { exact: true }).waitFor();
  assert.equal(await foundPart.locator("[data-tool-state=success]").count(), 1);
  await find.press("Escape");

  await page.keyboard.press("Control+k");
  await search.fill("APPROVED.TXT");
  await hit.click();
  await find.waitFor();
  assert.equal(await activeChat.getAttribute("data-session-id"), sessionId);
  assert.equal(await find.inputValue(), "APPROVED.TXT");
  await page.locator("[data-chat-find-snippet] mark").getByText(approvedFile, { exact: true }).waitFor();
  await find.press("Escape");

  const destination = join(project, "exported-chat.md");
  await verifyChatMarkdownExport(page, app, destination);
  const markdown = readFileSync(destination, "utf8");
  for (const value of ["# Desktop stream scene", "## User", "## Assistant", "**Search fixture**", shellSearch, approvedFile])
    assert.ok(markdown.includes(value), "Markdown must include " + value);
}

async function verifyChatMarkdownExport(page, app, destination) {
  const trigger = button(page.locator("main"), "More actions");
  const exportItem = page.getByRole("menuitem", { name: "Export Markdown…", exact: true });
  const chooseDestination = (filePath) => app.evaluate(({ dialog }, filePath) => {
    const original = dialog.showSaveDialog;
    dialog.showSaveDialog = async (_window, config) => {
      dialog.showSaveDialog = original;
      if (config.title !== "Export Markdown" || !config.defaultPath.endsWith(".md"))
        throw new Error("Expected a Markdown save dialog");
      return filePath ? { canceled: false, filePath } : { canceled: true };
    };
  }, filePath);
  await chooseDestination(null);
  await trigger.press("Enter");
  await exportItem.press("Enter");
  await trigger.press("Enter");
  await exportItem.waitFor();
  assert.equal(await feedback(page).count(), 0);
  assert.ok(!existsSync(destination));
  await chooseDestination(destination);
  await exportItem.press("Enter");
  await expectFeedback(page, "Chat exported");
  await exportItem.waitFor({ state: "hidden" });
  await trigger.focus();
}

export async function verifyOperationFeedback(page, window, app, model, project) {
  const replyText = "A reply to verify operation feedback.";
  const codeText = "const feedbackFixture = true;";
  const question = "Operation feedback fixture";
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await waitForProjectDraft(page, project);
  await resize(page, window, wide);
  await selectAppearance(page, locales[1], locales[1], "light");
  await send(page, question);
  const reply = await model.nextCompletion();
  reply.write({ content: [replyText, "", "```js", codeText, "```"].join("\n") });
  reply.finish();
  await page.getByText(replyText, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const { sessionId } = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(sessionId);

  const header = page.locator("main header").first();
  const viewport = page.locator('main [data-slot="message-scroller-viewport"]');
  const noticeStyle = (notice) => notice.evaluate((element) => {
    const style = getComputedStyle(element);
    const icon = element.querySelector("[data-icon] svg");
    const title = element.querySelector("[data-title]");
    if (!icon || !title) throw new Error("Feedback needs an icon and title");
    return [style.backgroundColor, style.borderBottomColor, getComputedStyle(icon).color,
      getComputedStyle(title).color, getComputedStyle(title).fontWeight];
  });
  const closeWithKeyboard = async (notice) => {
    await page.keyboard.press("Alt+t");
    await page.locator("[data-sonner-toaster]:focus").waitFor();
    const close = button(notice, "Dismiss feedback").and(page.locator(":focus"));
    await page.keyboard.press("Tab");
    if (!(await close.count())) await page.keyboard.press("Tab");
    await close.waitFor();
    await page.keyboard.press("Enter");
    await feedback(page).waitFor({ state: "hidden" });
  };

  const viewportBeforeExport = await viewport.boundingBox();
  assert.ok(viewportBeforeExport);
  await verifyChatMarkdownExport(page, app, join(project, "operation-feedback.md"));
  const exported = await expectFeedback(page, "Chat exported");
  await assertFloatingFeedback(exported, header);
  assert.deepEqual(await viewport.boundingBox(), viewportBeforeExport, "Export feedback should leave the chat viewport in place");
  const lightStyle = await noticeStyle(exported);
  await closeWithKeyboard(exported);
  await button(header, "More actions").and(page.locator(":focus")).waitFor();

  const row = page.locator('[data-session-id="' + sessionId + '"]');
  const copyTranscript = async () => {
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Copy transcript", exact: true }).click();
  };
  await copyTranscript();
  await page.mouse.move(0, 0);
  const started = performance.now();
  const copied = await expectFeedback(page, "Chat transcript copied");
  assert.deepEqual(await noticeStyle(copied), lightStyle);
  const clipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
  assert.ok(clipboard.includes(question) && clipboard.includes(replyText));
  await feedback(page).waitFor({ state: "hidden", timeout: 6_000 });
  assert.ok(performance.now() - started >= 3_500, "The feedback should last about four seconds");

  const copyCode = page.locator('[data-streamdown="code-block-copy-button"]');
  await copyCode.press("Enter");
  const codeCopied = await expectFeedback(page, "Copied");
  assert.deepEqual(await noticeStyle(codeCopied), lightStyle);
  assert.equal((await app.evaluate(({ clipboard }) => clipboard.readText())).trim(), codeText);
  await button(codeCopied, "Dismiss feedback").click();

  await resize(page, window, narrow);
  await selectAppearance(page, locales[1], locales[1], "dark");
  const toggleSidebar = page.locator("#sidebar-toggle");
  const sidebar = page.locator("#sidebar-panel");
  await toggleSidebar.press("Enter");
  await waitForReviewTransition(sidebar);
  await copyTranscript();
  const darkNotice = await expectFeedback(page, "Chat transcript copied");
  assert.equal(await sidebar.locator(darkNotice).count(), 1);
  await assertFloatingFeedback(darkNotice, sidebar.locator(":scope > div").first());
  const darkStyle = await noticeStyle(darkNotice);
  assert.notEqual(darkStyle[0], lightStyle[0], "The feedback background follows the theme");
  await copyTranscript();
  await expectFeedback(page, "Chat transcript copied");
  await toggleSidebar.press("Enter");
  assert.equal(await page.locator("main").locator(darkNotice).count(), 1);
  await assertFloatingFeedback(darkNotice, header);
  await toggleSidebar.press("Enter");
  await waitForReviewTransition(sidebar);
  await row.focus();
  await button(row.locator(".."), "Archive chat").press("Enter");
  const archived = await expectFeedback(page, "Chat archived");
  assert.deepEqual(await noticeStyle(archived), darkStyle);
  await darkNotice.waitFor({ state: "hidden" });
  await page.waitForFunction(async (id) =>
    (await window.pi.getSnapshot()).sessions.some((session) => session.id === id && session.archived), sessionId);
  await row.waitFor({ state: "detached" });
  assert.equal(await sidebar.getByText("Archived", { exact: true }).count(), 0);
  await sidebar.and(page.locator('[data-open="false"]')).waitFor();
  await toggleSidebar.and(page.locator(":focus")).waitFor();

  const archivedTitle = await page.evaluate(async (id) =>
    (await window.pi.getSnapshot()).sessions.find((session) => session.id === id)?.title, sessionId);
  assert.ok(archivedTitle);
  await openSettings(page, locales[1], "Archived chats");
  const archiveSearch = page.getByRole("textbox", { name: "Search archived chats", exact: true });
  await archiveSearch.fill("no-matching-archive-fixture");
  await page.getByText("No matching chats", { exact: true }).waitFor();
  await archiveSearch.fill(archivedTitle);
  const archivedRow = page.locator("main .settings-row").filter({ has: button(page, archivedTitle) });
  await button(archivedRow, "Unarchive").press("Enter");
  const restored = await expectFeedback(page, "Chat restored");
  await assertFloatingFeedback(restored);
  await page.locator("main").locator(restored).waitFor();
  assert.deepEqual(await noticeStyle(restored), darkStyle);
  await page.waitForFunction(async (id) =>
    (await window.pi.getSnapshot()).sessions.some((session) => session.id === id && !session.archived), sessionId);
  await page.getByText("No archived chats", { exact: true }).waitFor();

  await page.keyboard.press("Control+l");
  await toggleSidebar.press("Enter");
  await sidebar.locator(row).waitFor();
  const projectRow = page.getByRole("region", { name: project, exact: true });
  await button(projectRow, "Project actions for " + basename(project)).press("Enter");
  const remove = "Remove project";
  await page.getByRole("menuitem", { name: remove, exact: true }).press("Enter");
  await button(page.getByRole("dialog", { name: remove, exact: true }), remove).click();
  await expectFeedback(page, "Project removed");
  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(!snapshot.recentProjects.includes(project));
  assert.ok(snapshot.sessions.some(({ id }) => id === sessionId));
  assert.ok(existsSync(project));
}

async function choosePalette(page, query, name, category = /^(All|全部)$/) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: /^(Search|搜索|搜尋)$/ });
  await button(palette, category).click();
  const search = palette.getByRole("textbox");
  await search.fill(query);
  await palette.getByRole("option", { name, selected: true }).waitFor();
  await search.press("Enter");
  await palette.waitFor({ state: "hidden" });
}

async function chooseSlash(page, command) {
  const composer = editor(page);
  await composer.fill(command);
  await composer.press("End");
  await page
    .getByRole("option", { selected: true })
    .getByText(command, { exact: true })
    .waitFor();
  await composer.press("Enter");
}

async function waitForProjectDraft(page, directory) {
  await page.waitForFunction(async (project) => {
    const snapshot = await window.pi.getSnapshot();
    return !snapshot.sessionId && snapshot.draftWorkingDirectory === project;
  }, directory);
}

async function searchReviewFile(page, review, path, iconId) {
  await review.locator("[data-review-new-tab]").press("Enter");
  const search = review.getByRole("combobox", {
    name: locales[1].workbenchSearch,
    exact: true,
  });
  await search.and(page.locator(":focus")).waitFor();
  await search.fill(path);
  const result = review.getByRole("option").and(review.locator(`[title="${path}"]`));
  await result.waitFor();
  if (iconId) await result.locator(`[data-workspace-file-icon="${iconId}"]`).waitFor();
  await search.press("ArrowDown");
  await result.and(page.getByRole("option", { selected: true })).waitFor();
  await search.press("Enter");
  await review.locator(`[data-review-file="${path}"][aria-selected="true"]`).waitFor();
}

export async function verifyFileTabContextMenu(page, window, app, project, copy) {
  const source = "source.txt";
  const second = "second.txt";
  const extra = "untracked.txt";
  const sourcePath = join(project, source);
  const contents = readFileSync(sourcePath, "utf8");
  await page.evaluate(() => localStorage.setItem("pilot-locale", "en"));
  await page.reload();
  await waitForProjectDraft(page, project);
  await resize(page, window, wide);
  const review = page.locator('[data-review-layout][data-open="true"]');
  await page.locator("#review-trigger").press("Enter");
  await waitForReviewTransition(review);
  const tab = (path) => review.locator(`[data-review-file="${path}"]`);
  const selected = review.getByRole("tab", { selected: true });
  const menu = page.locator("[data-review-tab-context-menu]:visible");
  const action = (name) => menu.locator(`[data-review-tab-menu-action="${name}"]`);
  const openMenu = async (path, keyboard = false) => {
    if (keyboard) await tab(path).press("Shift+F10");
    else await tab(path).click({ button: "right" });
    await menu.waitFor();
  };
  const useAction = async (path, name) => {
    await openMenu(path);
    await action(name).click();
    await menu.waitFor({ state: "hidden" });
  };
  const waitForCall = async (name, expected) => {
    const deadline = performance.now() + 5_000;
    let value;
    do {
      value = await app.evaluate(({ clipboard }, name) =>
        name === "clipboard" ? clipboard.readText() : globalThis.pilotFileTabCalls[name], name);
      if (name === "clipboard" && typeof value === "string") value = value.replaceAll("\r\n", "\n");
      if (value === expected) return;
      await delay(50);
    } while (performance.now() < deadline);
    assert.equal(value, expected, name);
  };
  await app.evaluate(({ shell }) => {
    globalThis.pilotFileTabCalls = {};
    shell.showItemInFolder = (path) => { globalThis.pilotFileTabCalls.reveal = path; };
    shell.openPath = async (path) => { globalThis.pilotFileTabCalls.open = path; return ""; };
    shell.openExternal = async (url) => { globalThis.pilotFileTabCalls.github = url; };
  });
  const prepareSaveDialog = (filePath) => app.evaluate(({ dialog }, filePath) => {
    const original = dialog.showSaveDialog;
    dialog.showSaveDialog = async (_window, options) => {
      dialog.showSaveDialog = original;
      globalThis.pilotFileTabCalls.save = options.defaultPath;
      return filePath ? { canceled: false, filePath } : { canceled: true };
    };
  }, filePath);

  for (const path of [source, second, extra]) await searchReviewFile(page, review, path);
  await openMenu(source);
  assert.equal(await tab(extra).getAttribute("aria-selected"), "true");
  await action("copy-path").click();
  await waitForCall("clipboard", source);
  await useAction(source, "copy-content");
  await waitForCall("clipboard", contents);

  await openMenu(extra, true);
  await action("github").and(page.locator('[aria-disabled="true"]')).waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await tab(extra).and(page.locator(":focus")).waitFor();
  await useAction(source, "github");
  const deadline = performance.now() + 5_000;
  let github;
  do {
    github = await app.evaluate(() => globalThis.pilotFileTabCalls.github);
    if (github) break;
    await delay(50);
  } while (performance.now() < deadline);
  assert.match(github ?? "", /^https:\/\/github\.com\/pilot-fixtures\/file-tabs\/blob\/.+\/source\.txt$/);

  await prepareSaveDialog(null);
  await useAction(source, "save-as");
  await waitForCall("save", source);
  assert.ok(!existsSync(copy));
  await prepareSaveDialog(copy);
  await useAction(source, "save-as");
  const saveDeadline = performance.now() + 5_000;
  while (!existsSync(copy) && performance.now() < saveDeadline) await delay(50);
  assert.equal(readFileSync(copy, "utf8"), contents);
  assert.equal(readFileSync(sourcePath, "utf8"), contents);

  await useAction(source, "reveal");
  await waitForCall("reveal", sourcePath);
  await openMenu(source);
  await action("open-with").press("ArrowRight");
  const systemOpener = page.getByRole("menuitem", { name: "Open with system default", exact: true });
  await systemOpener.waitFor();
  await page.keyboard.press("End");
  await systemOpener.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  await menu.waitFor({ state: "hidden" });
  await waitForCall("open", sourcePath);

  await openMenu(source);
  const submenuTrigger = action("open-with");
  await submenuTrigger.hover();
  const submenu = page.locator('[data-slot="context-menu-sub-content"]:visible');
  await submenu.waitFor();
  const [triggerBox, submenuBox] = await Promise.all([submenuTrigger.boundingBox(), submenu.boundingBox()]);
  assert.ok(triggerBox && submenuBox);
  const targetX = submenuBox.x + submenuBox.width / 2;
  const entryY = Math.max(submenuBox.y + 8, triggerBox.y + triggerBox.height / 2);
  await page.mouse.move(targetX, entryY, { steps: 8 });
  const mouseOpener = submenu.getByRole("menuitem", { name: "Open with system default", exact: true });
  const targetBox = await mouseOpener.boundingBox();
  assert.ok(targetBox);
  const targetY = targetBox.y + targetBox.height / 2;
  await page.mouse.move(targetX, targetY, { steps: 8 });
  assert.ok(await mouseOpener.evaluate((node, { x, y }) => node.contains(document.elementFromPoint(x, y)), { x: targetX, y: targetY }));
  await page.mouse.click(targetX, targetY);
  await menu.waitFor({ state: "hidden" });

  await useAction(source, "pin");
  const pinned = page.locator(`[data-sidebar-pinned-file="${source}"]`);
  await pinned.waitFor();
  await useAction(second, "close-right");
  await tab(extra).waitFor({ state: "hidden" });
  await tab(source).waitFor();
  await tab(second).waitFor();
  await useAction(second, "close-others");
  await tab(second).and(selected).waitFor();
  assert.equal(await review.locator("[data-review-file]").count(), 1);
  await pinned.press("Enter");
  await tab(source).and(selected).waitFor();
  await useAction(source, "close");
  await tab(source).waitFor({ state: "hidden" });
  await tab(second).and(selected).waitFor();
  await useAction(second, "close-all");
  await review.locator('[data-review-tab="start"]').and(selected).waitFor();
  assert.equal(await review.locator("[data-review-file]").count(), 0);

  await searchReviewFile(page, review, second);
  await resize(page, window, narrow, 1.5);
  await waitForReviewTransition(review);
  await openMenu(second, true);
  await assertFits(menu);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  await tab(second).and(page.locator(":focus")).waitFor();
}

export async function verifyRestoredPinnedFile(page, window, app, project, worktree) {
  await waitForProjectDraft(page, worktree);
  await resize(page, window, wide);
  const discoveryFile = "worktree-discovery.txt";
  for (const directory of [project, worktree]) {
    writeFileSync(join(directory, discoveryFile), "Workspace discovery fixture.\n");
  }
  writeFileSync(join(worktree, ".gitignore"), `/${discoveryFile}\n`);
  const field = editor(page);
  const mentions = page.getByRole("listbox", { name: "Mention a resource", exact: true });
  const findDiscoveryFile = async () => {
    await field.fill(`@${discoveryFile}`);
    await field.press("End");
  };
  await findDiscoveryFile();
  const emptySuggestions = page.getByRole("status").getByText("No matching results", { exact: true });
  await emptySuggestions.waitFor();
  await field.clear();
  await emptySuggestions.waitFor({ state: "hidden" });

  const sidebar = page.locator("#sidebar-toggle");
  if ((await sidebar.getAttribute("aria-expanded")) === "false") await sidebar.press("Enter");
  await sidebar.and(page.locator('[aria-expanded="true"]')).waitFor();
  const source = "source.txt";
  const pinned = page.locator(`[data-sidebar-pinned-file="${source}"]`);
  await pinned.waitFor({ state: "hidden" });
  await app.evaluate(({ dialog }, project) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [project] };
    };
  }, project);
  await page.evaluate(() => window.pi.sessionSelectProject("en"));
  await waitForProjectDraft(page, project);
  await findDiscoveryFile();
  await mentions.getByText(discoveryFile, { exact: true }).waitFor();
  await field.clear();
  await mentions.waitFor({ state: "hidden" });
  await pinned.waitFor();
  await pinned.press("Enter");
  const preview = page.locator("[data-workspace-reference-panel]:visible");
  await preview.getByText("File tab menu fixture", { exact: true }).waitFor();
  unlinkSync(join(project, source));
  const tab = page.locator(`[data-review-file="${source}"]:visible`);
  await tab.press("Delete");
  await tab.waitFor({ state: "hidden" });
  await pinned.press("Enter");
  await preview.getByRole("alert").waitFor();
  await tab.press("Shift+F10");
  const menu = page.locator("[data-review-tab-context-menu]:visible");
  await menu.locator('[data-review-tab-menu-action="pin"]').press("Enter");
  await menu.waitFor({ state: "hidden" });
  await pinned.waitFor({ state: "hidden" });
}

const workbenchPreferences = "pilot-workbench-preferences";
const workbenchReading = "workbench-reading.txt";
const workbenchNeighbor = "workbench-neighbor.txt";
const workbenchInactive = "workbench-inactive.txt";

export function seedWorkbenchRestoreSessions(profile, project, worktree, baseCommit) {
  const sessions = join(profile, "sessions");
  mkdirSync(sessions, { recursive: true });
  const timestamp = Date.now() - 6_000;
  const chats = [
    { id: "59544a17-aed8-4b5c-900f-0b0410677585", title: "Restore the checkout workbench", workingDirectory: project },
    { id: "59c7d639-e980-42b6-bd6a-7d8b794a572c", title: "Restore the linked worktree workbench", workingDirectory: worktree },
  ];
  writeFileSync(join(sessions, "index.json"), JSON.stringify({
    formatVersion: 1,
    sessions: chats.map((chat) => ({ ...chat, titleCustom: true, createdAt: timestamp, updatedAt: timestamp })),
    recentProjects: [project],
    worktrees: [{
      id: "a165b781-ee17-46c0-bc8c-41aeb50ea22a", projectDirectory: project,
      directory: worktree, branch: "codex/file-tab-fixture", baseBranch: "main", baseCommit,
    }],
  }));
  for (const chat of chats) {
    const rows = [
      { type: "pilot_transcript", formatVersion: 1 },
      { role: "user", content: chat.title, timestamp },
    ];
    writeFileSync(join(sessions, chat.id + ".jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
    for (const path of [workbenchReading, workbenchNeighbor, workbenchInactive]) {
      const text = Array.from({ length: 150 }, (_, index) => `${chat.title}, line ${index + 1}.`).join("\n");
      writeFileSync(join(chat.workingDirectory, path), text + "\n");
    }
  }
  return chats;
}

function restoredWorkbench(page) {
  const review = page.locator('[data-review-layout][data-open="true"]');
  const trigger = page.locator("#review-trigger");
  return {
    review,
    tabs: review.locator("[data-review-file]"),
    tab: (path) => review.locator(`[data-review-file="${path}"]`),
    preview: review.getByRole("tabpanel").locator("[data-workspace-file-scroll]"),
    async close() {
      if (await review.count()) {
        // A stationary pointer can open the context popover as the split pane changes width.
        await page.mouse.move(1, 1);
        await page.locator('[data-context-usage][aria-expanded="true"]').waitFor({ state: "hidden" });
        const ready = review.and(page.locator(':not([aria-hidden="true"], [aria-hidden="true"] *, [inert], [inert] *)'));
        await ready.waitFor();
        await waitForReviewTransition(ready);
        await button(ready, "Hide tabs").click();
      }
      await review.waitFor({ state: "detached" });
    },
    async open(chat) {
      await page.evaluate((id) => window.pi.sessionLoad(id), chat.id);
      await page.locator('[data-slot="message-scroller-viewport"]').getByText(chat.title, { exact: true }).waitFor();
      await review.waitFor({ state: "hidden" });
      await trigger.press("Enter");
      await waitForReviewTransition(review);
    },
  };
}

const referenceFixturePath = "资料 空格/说明 文件.txt";
const referenceFixtureLine = 7;
const referenceFixtureMarker = (name) => `Original content in worktree ${name}, line ${referenceFixtureLine}`;
const referenceFixtureDraft = "Keep this unsent reference draft.";

export async function verifyFileLineReferences(page, window, model, project) {
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
    await window.pi.settingsSave({
      providers: [{ id: "file-line-reference-fixture", kind: "openai-compatible",
        name: "File line reference fixture", baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "file-line-reference-fixture",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const review = page.locator('[data-review-layout][data-open="true"]');
  const composer = editor(page);
  const fileName = referenceFixturePath.split("/").at(-1);
  const lineName = fileName + ":" + referenceFixtureLine;
  const parent = referenceFixturePath.split("/")[0];
  const records = [];
  for (const name of ["A", "B"]) {
    await page.evaluate((path) => window.pi.sessionOpenDroppedProject(path), project);
    await waitForProjectDraft(page, project);
    const draft = await page.evaluate(async (name) => {
      const { composerId } = await window.pi.getSnapshot();
      const { branches } = await window.pi.sessionGitWorktrees(composerId);
      const base = branches.find(({ name }) => name === "main");
      return window.pi.sessionCreateGitWorktree(composerId, {
        branch: "codex/file-reference-" + name.toLowerCase(),
        baseBranch: base.name,
        baseCommit: base.commit,
      });
    }, name);
    const { directory } = draft.worktree;
    await waitForProjectDraft(page, directory);
    mkdirSync(join(directory, parent));
    writeFileSync(join(directory, referenceFixturePath), Array.from({length: 12}, (_, index) =>
      index + 1 === referenceFixtureLine ? referenceFixtureMarker(name) : "Context line " + (index + 1),
    ).join("\n") + "\n");
    if (!(await review.isVisible())) await page.locator("#review-trigger").press("Enter");
    await review.waitFor();
    await searchReviewFile(page, review, referenceFixturePath);
    const panel = review.getByRole("tabpanel");
    const tree = panel.locator("[data-workspace-file-tree]");
    if (!(await tree.isVisible())) await panel.locator("[data-review-page-tree-toggle]").press("Enter");
    const folder = tree.locator(`[data-reference-directory="${parent}"]`);
    if (await folder.getAttribute("aria-expanded") === "false") await folder.press("Enter");
    const row = tree.locator(`[data-reference-entry="${referenceFixturePath}"]:visible`);
    await row.press("Shift+F10");
    const addFile = page.getByRole("menuitem", { name: "Add file to draft", exact: true })
      .and(page.locator("[data-workspace-tree-add-file]"));
    await addFile.waitFor();
    const menu = page.getByRole("menu");
    await menu.getByText(referenceFixturePath, { exact: true }).waitFor();
    await menu.getByText(directory, { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await row.and(page.locator(":focus")).waitFor();
    await row.press("Shift+F10");
    await addFile.press("Enter");
    await composer.and(page.locator(":focus")).waitFor();
    await composer.locator("[data-mention]").getByText(fileName, { exact: true }).waitFor();
    const more = button(panel, "More actions");
    if (!(await more.isVisible())) await panel.locator("[data-review-page-tree-toggle]").press("Enter");
    const attachLine = async () => {
      await more.press("Enter");
      await page.locator("[data-workspace-add-line-action]").press("Enter");
      const dialog = page.getByRole("dialog", { name: "Add line to draft", exact: true });
      const line = dialog.getByRole("spinbutton");
      await line.and(page.locator(":focus")).waitFor();
      await dialog.getByText(referenceFixturePath, { exact: true }).waitFor();
      await dialog.getByText(directory, { exact: true }).waitFor();
      return { dialog, line };
    };
    let attachment = await attachLine();
    await attachment.line.press("Escape");
    await attachment.dialog.waitFor({ state: "hidden" });
    await more.and(page.locator(":focus")).waitFor();
    assert.equal(await composer.locator("[data-mention]").count(), 1);
    attachment = await attachLine();
    await attachment.line.fill(String(referenceFixtureLine));
    await attachment.dialog.locator("[data-workspace-confirm-line]").press("Enter");
    await attachment.dialog.waitFor({ state: "hidden" });
    await composer.and(page.locator(":focus")).waitFor();
    await composer.locator("[data-mention]").getByText(lineName, { exact: true }).waitFor();
    const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
    const references = (await snapshot()).composerDraft.filter((part) => typeof part !== "string");
    assert.deepEqual(references.map(({ id, meta }) => [id, meta.workingDirectory, meta.line]), [
      [referenceFixturePath, directory, undefined],
      [referenceFixturePath, directory, referenceFixtureLine],
    ]);
    await page.reload();
    await composer.locator("[data-mention]").getByText(lineName, { exact: true }).waitFor();
    await composer.press("Enter");
    const completion = await model.nextCompletion();
    const sent = completion.input.messages.at(-1);
    assert.equal(sent.role, "user");
    const prompt = JSON.stringify(sent.content);
    assert.ok(prompt.includes(referenceFixturePath));
    assert.match(prompt, /line 7/);
    if (name === "A") {
      if (!(await review.isVisible())) await page.locator("#review-trigger").press("Enter");
      await searchReviewFile(page, review, referenceFixturePath);
      await button(review, "Add to draft").press("Enter");
      await composer.locator("[data-mention]").getByText(fileName, { exact: true }).waitFor();
      await page.waitForFunction(
        async (path) => (await window.pi.getSnapshot()).composerDraft.some(
          (part) => typeof part !== "string" && part.id === path,
        ),
        referenceFixturePath,
      );
      const labels = nextTurnLabels.en;
      await composer.press("Control+Enter");
      const queue = await revealNextTurns(page, labels, 1);
      assert.deepEqual((await snapshot()).composerDraft, []);
      await button(queue, labels.withdraw(1)).press("Enter");
    }
    const response = "Received the file and line from worktree " + name + ".";
    completion.write({ content: response });
    completion.finish();
    await page.getByText(response, { exact: true }).waitFor();
    const { sessionId } = await snapshot();
    await waitForNextTurnIdle(page, sessionId);
    const cite = button(page, lineName).and(page.locator('[data-reference-kind="file"]'));
    assert.ok((await cite.getAttribute("title")).includes(directory));
    await cite.press("Enter");
    const highlighted = review.locator(`[data-reference-line="${referenceFixtureLine}"]`);
    await highlighted.getByText(referenceFixtureMarker(name), { exact: true }).waitFor();
    const tab = review.locator(`[data-review-file="${referenceFixturePath}"][aria-selected="true"]`);
    await tab.press("Escape");
    await cite.and(page.locator(":focus")).waitFor();
    records.push({ sessionId, directory, name, response, lineName });
  }
  await composer.fill(referenceFixtureDraft);
  await page.waitForFunction((value) => window.pi.getSnapshot().then(({ composerDraft }) => composerDraft.includes(value)),
    referenceFixtureDraft);
  return records;
}

export async function verifyRestoredFileLineReferences(page, records) {
  const review = page.locator('[data-review-layout][data-open="true"]');
  const select = async ({ sessionId, response }) => {
    await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
    await page.getByText(response, { exact: true }).waitFor();
  };
  const cite = (record) => button(page, record.lineName).and(page.locator('[data-reference-kind="file"]'));
  for (const record of records.toReversed()) {
    await select(record);
    if (record.name === "B") assert.equal(await editor(page).innerText(), referenceFixtureDraft);
    assert.ok((await cite(record).getAttribute("title")).includes(record.directory));
    await cite(record).press("Enter");
    await review.locator(`[data-reference-line="${referenceFixtureLine}"]`)
      .getByText(referenceFixtureMarker(record.name), { exact: true }).waitFor();
    await review.locator(`[data-review-file="${referenceFixturePath}"][aria-selected="true"]`).press("Escape");
    await cite(record).and(page.locator(":focus")).waitFor();
  }
  const [first] = records;
  writeFileSync(join(first.directory, referenceFixturePath), "This file no longer has line 7.\n");
  await cite(first).press("Enter");
  await page.getByRole("alert").filter({ hasText: /line.*(?:unavailable|no longer|not available)/i }).waitFor();
  assert.equal(await review.locator(`[data-reference-line="${referenceFixtureLine}"]`).count(), 0);
  unlinkSync(join(first.directory, referenceFixturePath));
  await button(page, referenceFixturePath.split("/").at(-1)).and(page.locator('[data-reference-kind="file"]')).press("Enter");
  await review.getByRole("alert").getByText("Pilot could not preview this workspace item.", { exact: true }).waitFor();
}

export async function verifyInvalidatedFileLineReference(page, record) {
  await page.evaluate((id) => window.pi.sessionLoad(id), record.sessionId);
  await page.getByText(record.response, { exact: true }).waitFor();
  await button(page, record.lineName).and(page.locator('[data-reference-kind="file"]')).press("Enter");
  await page.getByRole("alert").filter({ hasText: /workspace|worktree|line/i }).last().waitFor();
  const review = page.locator('[data-review-layout][data-open="true"]');
  assert.equal(await review.getByText(referenceFixtureMarker("A"), { exact: true }).count(), 0);
  assert.equal(await review.getByText(referenceFixtureMarker("B"), { exact: true }).count(), 0);
}

export async function verifyWorkbenchRestorePreparation(page, window, chats) {
  const bench = restoredWorkbench(page);
  await resize(page, window, wide);
  await bench.close();
  for (const [index, chat] of chats.entries()) {
    await bench.open(chat);
    const files = index === 0 ? [workbenchNeighbor, workbenchReading] : [workbenchReading, workbenchInactive, workbenchNeighbor];
    for (const path of files) await searchReviewFile(page, bench.review, path);
    await bench.tab(workbenchReading).press("Enter");
    await bench.tab(workbenchReading).and(page.locator('[aria-selected="true"]')).waitFor();
    const panel = bench.review.getByRole("tabpanel");
    await button(panel, "More actions").press("Enter");
    await page.getByRole("menuitem", { name: "Go to line" }).press("Enter");
    const goToLine = page.getByRole("dialog", { name: "Go to line" });
    const line = index === 0 ? 25 : 50;
    await goToLine.getByRole("spinbutton").fill(String(line));
    await button(goToLine, "Go to line").press("Enter");
    const selectedLine = bench.preview.locator(`[data-reference-line="${line}"]`);
    await selectedLine.getByText(`${chat.title}, line ${line}.`, { exact: true }).waitFor();
    const scrollTop = await bench.preview.evaluate((node, offset) => {
      node.scrollTop += offset;
      return node.scrollTop;
    }, index === 0 ? 45 : 90);
    assert.ok(scrollTop > 0, "The selected line and the manually adjusted offset must be saved");
    await page.waitForFunction(({ key, id, path, line, scrollTop }) => {
      const item = JSON.parse(localStorage.getItem(key) ?? "null")?.entries?.find(({ sessionId }) => sessionId === id);
      const file = item?.files.find((file) => file.path === path);
      return item?.selectedPath === path && file?.line === line && file?.scrollTop === scrollTop;
    }, { key: workbenchPreferences, id: chat.id, path: workbenchReading, line, scrollTop });
    chat.scrollTop = scrollTop;
    await bench.close();
  }
}

export async function verifyWorkbenchRestore(page, chats) {
  const bench = restoredWorkbench(page);
  await bench.close();
  const assertOrder = async (expected) => {
    assert.deepEqual(await bench.tabs.evaluateAll((tabs) => tabs.map((tab) => tab.dataset.reviewFile)), expected);
  };
  for (const [index, chat] of chats.entries()) {
    await bench.open(chat);
    await bench.tab(workbenchReading).and(page.locator('[aria-selected="true"]')).waitFor();
    await assertOrder(index === 0 ? [workbenchNeighbor, workbenchReading] : [workbenchReading, workbenchInactive, workbenchNeighbor]);
    const line = index === 0 ? 25 : 50;
    await bench.preview.locator(`[data-reference-line="${line}"]`)
      .getByText(`${chat.title}, line ${line}.`, { exact: true }).waitFor();
    await bench.preview.evaluate((node, scrollTop) => new Promise((resolve, reject) => {
      const deadline = performance.now() + 2_000;
      const check = () => {
        if (Math.abs(node.scrollTop - scrollTop) < 2) resolve();
        else if (performance.now() < deadline) requestAnimationFrame(check);
        else reject(new Error(`Expected a restored scroll position of ${scrollTop}, received ${node.scrollTop}`));
      };
      requestAnimationFrame(check);
    }), chat.scrollTop);
    await bench.close();
  }

  const [root, linked] = chats;
  unlinkSync(join(linked.workingDirectory, workbenchInactive));
  await bench.open(linked);
  assert.ok(await bench.tab(workbenchInactive).isVisible());
  await bench.tab(workbenchInactive).press("Enter");
  const unavailable = feedback(page).filter({ hasText: "Could not restore the file tab." });
  await unavailable.waitFor();
  await bench.tab(workbenchInactive).waitFor({ state: "hidden" });
  await bench.tab(workbenchNeighbor).and(page.locator('[aria-selected="true"]:focus')).waitFor();
  await bench.tab(workbenchReading).press("Enter");
  await bench.tab(workbenchReading).and(page.locator('[aria-selected="true"]')).waitFor();
  await bench.close();
  unlinkSync(join(linked.workingDirectory, workbenchReading));
  await page.evaluate(({ key, id }) => {
    const saved = JSON.parse(localStorage.getItem(key));
    saved.entries.find(({ sessionId }) => sessionId === id).files.push({ path: "../escaped.txt", scrollTop: 0 });
    localStorage.setItem(key, JSON.stringify(saved));
  }, { key: workbenchPreferences, id: root.id });
  await page.reload();
  await bench.open(linked);
  await unavailable.locator("[data-description]")
    .getByText("Pilot could not preview this workspace item.", { exact: true }).waitFor();
  await bench.tab(workbenchNeighbor).and(page.locator('[aria-selected="true"]:focus')).waitFor();
  await assertOrder([workbenchNeighbor]);
  await bench.close();
  await bench.open(root);
  await bench.tab(workbenchReading).and(page.locator('[aria-selected="true"]')).waitFor();
  await assertOrder([workbenchNeighbor, workbenchReading]);
  await bench.close();

  const archive = (archived) => page.evaluate(({ id, archived }) => window.pi.sessionArchive(id, archived), { id: root.id, archived });
  await archive(true);
  await bench.open(root);
  await bench.review.locator('[data-review-tab="start"][aria-selected="true"]').waitFor();
  await assertOrder([]);
  const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), workbenchPreferences);
  assert.ok(saved.entries.some(({ sessionId }) => sessionId === root.id));
  await bench.close();
  await archive(false);
  await bench.open(root);
  await bench.tab(workbenchReading).and(page.locator('[aria-selected="true"]')).waitFor();
  await bench.close();
  await archive(true);
  await page.evaluate((id) => window.pi.sessionDelete(id), root.id);
  await page.waitForFunction(({ key, removed, retained }) => {
    const entries = JSON.parse(localStorage.getItem(key) ?? "null")?.entries ?? [];
    return !entries.some(({ sessionId }) => sessionId === removed) && entries.some(({ sessionId }) => sessionId === retained);
  }, { key: workbenchPreferences, removed: root.id, retained: linked.id });

  unlinkSync(join(linked.workingDirectory, workbenchNeighbor));
  await page.reload();
  await bench.open(linked);
  await unavailable.waitFor();
  const launcher = bench.review.locator('[data-review-tab="start"][aria-selected="true"]');
  await launcher.and(page.locator(":focus")).waitFor();
  await launcher.press("Tab");
  await bench.review.locator("[data-review-new-tab]:focus").waitFor();
  await page.keyboard.press("Enter");
  await bench.review.getByRole("combobox", { name: locales[1].workbenchSearch, exact: true })
    .and(page.locator(":focus")).waitFor();
  await assertOrder([]);
}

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
  await page.waitForFunction(async (id) => (await window.pi.getSnapshot()).sessionId === id, sessionId);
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

async function verifyReviewFilePresentation(page, window, project) {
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

export async function verifySubtasks(page, window, app, model, project) {
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const tokenUsage = (input, output) => ({
    prompt_tokens: input,
    completion_tokens: output,
    total_tokens: input + output,
  });
  const toolNames = ({ input }) => input.tools.map(({ function: tool }) => tool.name);
  const question = "What does notes.txt say?";
  const evidence = "Private trace fixture details.";
  const notes = ["Fixture heading.", evidence, "Fixture context.", ...Array.from(
    { length: 140 }, (_, index) => `Root note ${index + 4}`,
  )].join("\n") + "\n";
  const conclusion = "The workspace note describes the fixture. An unverified location is fake.txt:99.";
  const answer = "The project research is complete.";
  const success = page.locator("[data-subtask-status=success]");
  const trigger = (line) => page.locator("[data-slot=trace-collapsible-trigger]").filter({ has: line });
  const subtask = trigger(success);
  const trace = page.locator("[data-subtask-trace]");
  const fileEvidence = trace.locator("[data-subtask-evidence]");
  const evidenceLink = button(fileEvidence, "notes.txt:2–3");
  const waitForUsage = (input, output, contextTokens) => page.waitForFunction(
    async ({ input, output, contextTokens }) => {
      const { usage, contextTokens: context } = await window.pi.getSnapshot();
      return usage.input === input && usage.output === output && context === contextTokens;
    },
    { input, output, contextTokens },
  );
  const notesPath = join(project, "notes.txt");
  writeFileSync(notesPath, notes);
  mkdirSync(join(project, "references", "nested"), { recursive: true });
  mkdirSync(join(project, "examples"));
  writeFileSync(join(project, "examples", "example.ts"), "export const example = true;\n");
  writeFileSync(join(project, "references", "summary.txt"), "Workspace reference summary\n");
  const nestedPath = "references/nested/notes.txt";
  writeFileSync(join(project, nestedPath), "嵌套文件预览\n" + "Nested note\n".repeat(120));
  writeFileSync(join(project, "references", "nested", "appendix.txt"), "Breadcrumb sibling fixture\n");
  for (let index = 0; index < 24; index++) {
    const suffix = String(index).padStart(2, "0");
    mkdirSync(join(project, "references", "branch-" + suffix));
    writeFileSync(join(project, "references", "nested", "details-" + suffix + ".txt"), "Breadcrumb scroll fixture\n");
  }
  const longFolder = join(project, "workspace-layout", "release-notes");
  mkdirSync(longFolder, { recursive: true });
  writeFileSync(join(longFolder, "release-notes.md"), "# Breadcrumb layout fixture\n");
  writeFileSync(join(project, "empty.txt"), "");
  writeFileSync(join(project, "binary.bin"), Buffer.from([0, 1, 255]));
  writeFileSync(join(project, "large.txt"), "x".repeat(256 * 1024 + 1));
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "subtask-model", kind: "openai-compatible", name: "Subtask fixture",
        baseUrl, modelId, models: [{ id: modelId, name: "Subtask test model" }] }],
      activeProviderId: "subtask-model",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);

  await send(page, "Delegate research on the workspace note.");
  const parent = await model.nextCompletion();
  assert.ok(toolNames(parent).includes("run_subtask"));
  sendTool(parent, "fixture-subtask", "run_subtask", { question }, tokenUsage(11, 3));
  const child = await model.nextCompletion();
  assert.equal(child.input.model, parent.input.model);
  assert.deepEqual(toolNames(child), ["read_file", "glob", "grep"]);
  assert.deepEqual(child.input.messages.filter(({ role }) => role === "user").map(({ content }) => content),
    [[{ type: "text", text: question }]]);
  await page.locator("[data-subtask-status=running][data-status=running]").getByText(question, { exact: false }).waitFor();
  sendTool(child, "fixture-subtask-read", "read_file", { path: "notes.txt", offset: 2, limit: 2 }, tokenUsage(17, 5));
  const childReply = await model.nextCompletion();
  assert.ok(childReply.input.messages.at(-1).content.includes(evidence));
  assert.ok(!childReply.input.messages.at(-1).content.includes("Fixture heading."));
  await trace.getByRole("group", { name: "子任务步骤" }).getByText("读取文件 notes.txt").waitFor();
  await evidenceLink.waitFor();
  await trace.getByText("子任务用量 22 token", { exact: true }).waitFor();
  await waitForUsage(28, 8, 14);
  const sessionId = (await snapshot()).sessionId;
  assert.ok(sessionId);
  await page.reload();
  await trace.getByText("子任务用量 22 token", { exact: true }).waitFor();
  await evidenceLink.waitFor();
  assert.equal((await snapshot()).sessionId, sessionId);

  const review = page.locator("[data-review-layout]");
  await page.locator("#review-trigger").press("Enter");
  await review.locator('[data-review-open="subagents"]').press("Enter");
  const subagents = review.locator("[data-subagents-panel]");
  const active = subagents.locator('[data-subagent-group="active"]');
  const finished = subagents.locator('[data-subagent-group="finished"]');
  const rowSelector = '[data-subagent-row="fixture-subtask"]';
  const row = subagents.locator(rowSelector);
  await active.and(page.locator('[data-subagent-count="1"]')).waitFor();
  await finished.and(page.locator('[data-subagent-count="0"]')).waitFor();
  await active.locator(rowSelector).locator('[data-subagent-status="running"]').waitFor();
  await active.locator(rowSelector).locator("time[data-subagent-time]").waitFor();
  await row.press("Enter");
  const detail = subagents.locator('[data-subagent-detail="fixture-subtask"]');
  const subagentsBack = detail.locator("[data-subagents-back]");
  await subagentsBack.and(page.locator(":focus")).waitFor();

  childReply.write({ content: conclusion });
  childReply.finish("stop", tokenUsage(31, 7));
  const parentReply = await model.nextCompletion();
  assert.equal(parentReply.input.messages.at(-1).content,
    conclusion + '\n\nFile locations observed by the subtask:\n- "notes.txt":2-3');
  assert.ok(!JSON.stringify(parentReply.input.messages).includes(evidence));
  parentReply.write({ content: answer + "\n\n[Browse reference folder](./references/)\n\n" +
    "[Jump to line 120](./notes.txt#L120)" });
  parentReply.finish("stop", tokenUsage(12, 4));
  await detail.locator('[data-subagent-status="success"]').waitFor();
  await detail.locator("[data-subagent-report]").getByText(conclusion, { exact: true }).waitFor();
  await detail.locator("[data-subagent-model]").filter({ hasText: model.modelId }).waitFor();
  const duration = detail.locator('[data-subagent-duration][aria-expanded="false"]');
  await duration.locator("[data-subagent-elapsed]").waitFor();
  await duration.press("Enter");
  await detail.getByRole("group", { name: "子任务步骤" }).getByText("读取文件 notes.txt").waitFor();
  await detail.locator('[data-subagent-duration][aria-expanded="true"]').press("Enter");
  await detail.getByRole("group", { name: "子任务步骤" }).waitFor({ state: "hidden" });
  await detail.locator("[data-subagent-copy]").press("Enter");
  await expectFeedback(page, "已复制");
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), conclusion);
  await button(detail.locator("[data-subtask-evidence]"), "notes.txt:2–3").press("Enter");
  await review.locator('[data-review-file="notes.txt"][aria-selected="true"]').waitFor();
  await review.locator('[data-reference-line="2"]').getByText(evidence, { exact: true }).waitFor();
  await review.locator('[data-review-tab="subagents"]').press("Enter");
  await detail.locator("[data-subagent-report]").getByText(conclusion, { exact: true }).waitFor();
  await subagentsBack.press("Enter");
  await active.and(page.locator('[data-subagent-count="0"]')).waitFor();
  await finished.and(page.locator('[data-subagent-count="1"]')).waitFor();
  await finished.locator(rowSelector).locator("time[data-subagent-time]").waitFor();
  await row.and(page.locator(":focus")).waitFor();
  await row.press("Escape");
  await review.waitFor({ state: "hidden" });
  await page.getByText(answer, { exact: true }).waitFor();
  await waitForIdle(page);
  await waitForUsage(71, 19, 16);
  await subtask.and(page.locator('[aria-expanded="false"]')).waitFor();
  assert.equal(await page.locator("[data-reply-activity] > [data-slot=trace-collapsible]").count(), 0);

  let current = locales[0];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const english = locale.lang === "en";
        await subtask.and(page.locator('[aria-expanded="false"]')).waitFor();
        assert.match(await subtask.innerText(), english ? /Subtask/ : /子任务/);
        await subtask.press("Space");
        await subtask.and(page.locator(':focus-visible[aria-expanded="true"]')).waitFor();
        await subtask.evaluate(async (trigger) => {
          const animations = trigger.closest("[data-slot=trace-collapsible]")
            .getAnimations({ subtree: true })
            .filter((animation) => animation instanceof CSSTransition ||
              (animation instanceof CSSAnimation && animation.animationName === "trace-expand"));
          await Promise.allSettled(animations.map((animation) => animation.finished));
        });
        await subtask.scrollIntoViewIfNeeded();
        await assertFits(subtask);
        await trace.getByText(english ? "Subtask usage 60 tokens" : "子任务用量 60 token", { exact: true }).waitFor();
        await page.getByText(conclusion, { exact: true }).waitFor();
        await fileEvidence.getByText(english ? "File evidence" : "文件证据", { exact: true }).waitFor();
        await evidenceLink.waitFor();
        assert.equal(await fileEvidence.getByRole("button").count(), 1);
        const steps = trace.getByRole("group", { name: english ? "Subtask steps" : "子任务步骤" });
        const read = button(steps,
          english ? "Read file notes.txt" : "读取文件 notes.txt");
        await evidenceLink.focus();
        await page.keyboard.press("Tab");
        await read.and(page.locator(":focus-visible")).waitFor();
        await read.scrollIntoViewIfNeeded();
        await assertFits(read);
        await page.keyboard.press("Enter");
        await steps.getByText(evidence, { exact: false }).waitFor();
        contrast = Math.min(contrast, await minimumTextContrast(trace, "[data-slot=trace-title], [data-subtask-usage]"));
        await page.keyboard.press("Enter");
        await read.and(page.locator(':focus-visible[aria-expanded="false"]')).waitFor();
        await evidenceLink.press("Enter");
        const fileTab = page.locator('[data-review-file="notes.txt"]')
          .and(page.getByRole("tab", { selected: true }));
        await fileTab.and(page.locator(":focus")).waitFor();
        await waitForReviewTransition(page.locator('[data-review-layout][data-open="true"]'));
        const citedLine = page.getByRole("tabpanel").locator('[data-reference-line="2"]');
        await assertFits(citedLine);
        await fileTab.press("Escape");
        await evidenceLink.and(page.locator(":focus")).waitFor();
        await subtask.press("Space");
        await subtask.and(page.locator(':focus-visible[aria-expanded="false"]')).waitFor();
      }
    }
  }
  assert.ok(contrast >= 4.5, "Subtask trace contrast " + contrast.toFixed(2) + ":1");
  console.log("Subtask trace minimum contrast " + contrast.toFixed(2) + ":1");
  await resize(page, window, wide);

  await chooseSlash(page, "/plan");
  await send(page, "Start a second research task in Plan mode.");
  const planning = await model.nextCompletion();
  assert.ok(toolNames(planning).includes("run_subtask"));
  assert.ok(!toolNames(planning).includes("write_file"));
  sendTool(planning, "fixture-stopped-subtask", "run_subtask", { question: "Recheck notes.txt." });
  const pending = await model.nextCompletion();
  const running = page.locator("[data-subtask-status=running]");
  await running.waitFor();
  await button(page, "Stop").press("Enter");
  await pending.waitForClose();
  const stopped = page.locator("[data-subtask-status=stopped]");
  const stoppedMessage = "The subtask stopped. You can delegate it again in the next turn.";
  await stopped.getByText(/Stopped Subtask Recheck notes.txt/).waitFor();
  await page.getByText(stoppedMessage, { exact: true }).waitFor();
  await page.waitForFunction(async () => (await window.pi.getSnapshot()).activeRuns.length === 0);
  await page.reload();
  assert.equal((await snapshot()).sessionId, sessionId);
  assert.deepEqual((await snapshot()).usage, {
    input: 71, output: 19, cacheRead: 0, cacheWrite: 0, costTotal: 0,
  });
  await stopped.waitFor();
  await page.getByText(stoppedMessage, { exact: true }).waitFor();
  await subtask.press("Enter");
  await trace.getByText("Subtask usage 60 tokens", { exact: true }).waitFor();
  await button(trace, "Read file notes.txt").press("Enter");
  await trace.getByText(evidence, { exact: false }).waitFor();
  assert.equal(readFileSync(notesPath, "utf8"), notes);
  const preview = review.getByRole("tabpanel").locator("[data-workspace-reference-panel]");
  const closeReview = button(page.locator("[data-review-layout]"), "Hide tabs");
  const directory = button(page, "Browse reference folder");
  const updatedEvidence = "Updated file contents at the cited line.";
  const nestedTab = review.locator(`[data-review-file="${nestedPath}"]`);
  const notesTab = review.locator('[data-review-file="notes.txt"]');
  const scroller = preview.locator("[data-workspace-file-scroll]");
  const nestedText = scroller.getByText("嵌套文件预览");
  const updatedLine = scroller.locator('[data-reference-line="2"]').getByText(updatedEvidence, { exact: true });
  const selected = page.getByRole("tab", { selected: true });
  await directory.press("Enter");
  const nested = button(preview, "nested");
  await nested.press("Enter");
  await preview.getByRole("heading", { name: "nested", exact: true }).waitFor();
  await button(preview, "notes.txt").press("Enter");
  await nestedTab.and(selected).waitFor();
  await nestedText.waitFor();
  await nestedTab.press("Delete");
  await nestedTab.waitFor({ state: "hidden" });
  await review.locator('[data-review-tab="files"]').and(selected).and(page.locator(":focus")).waitFor();
  await preview.getByRole("heading", { name: "nested", exact: true }).waitFor();
  await button(preview, "notes.txt").waitFor();
  const back = button(preview, "Back to parent folder");
  await back.press("Enter");
  await nested.and(page.locator(":focus")).waitFor();
  await closeReview.press("Enter");
  await directory.and(page.locator(":focus")).waitFor();
  writeFileSync(notesPath, notes.replace(evidence, updatedEvidence));
  try {
    await evidenceLink.press("Enter");
    await notesTab.and(selected).waitFor();
    await preview.getByRole("heading", { name: "notes.txt", exact: true }).waitFor();
    await updatedLine.waitFor();

    const fullWidth = review.locator("[data-review-full-width]");
    await fullWidth.press("Enter");
    await review.and(page.locator('[data-review-layout="full"]')).waitFor();
    await waitForReviewTransition(review);
    const tree = preview.locator("[data-workspace-file-tree]");
    const treeToggle = button(preview, "File tree");
    if (!(await tree.isVisible())) await treeToggle.press("Enter");
    const filter = tree.getByRole("searchbox", { name: "Filter files", exact: true });
    const locateFile = button(tree, "Locate current file in file tree").and(page.locator(":enabled"));
    await Promise.all([assertFits(filter), assertFits(locateFile)]);
    const [treeBounds, fileBounds] = await Promise.all([tree.boundingBox(), scroller.boundingBox()]);
    assert.ok(treeBounds.x >= fileBounds.x + fileBounds.width - 1, "File tree should be to the right of the preview");
    const references = tree.locator('[data-reference-directory="references"]:visible');
    const nestedFolder = tree.locator('[data-reference-directory="references/nested"]:visible');
    const example = tree.locator('[data-reference-directory="examples"]:visible');
    const rootTreeRow = tree.locator('[data-reference-entry="notes.txt"]:visible');
    const nestedTreeRow = tree.locator(`[data-reference-entry="${nestedPath}"]:visible`);
    const expanded = page.locator('[aria-expanded="true"]');
    const focused = page.locator('[aria-current="true"]:focus-visible');
    await references.waitFor();
    if ((await references.getAttribute("aria-expanded")) === "true") await references.press("Enter");

    await filter.fill("notes.txt");
    await references.and(expanded).waitFor();
    await nestedFolder.and(expanded).waitFor();
    await rootTreeRow.waitFor();
    await nestedFolder.locator("..").locator(`[data-reference-entry="${nestedPath}"]:visible`).waitFor();
    await example.waitFor({ state: "hidden" });
    await tree.locator('[data-reference-entry="references/nested/appendix.txt"]:visible').waitFor({ state: "hidden" });
    await nestedTreeRow.press("Enter");
    await nestedTab.and(selected).waitFor();
    await nestedText.waitFor();
    await references.press("Enter");
    await nestedTreeRow.waitFor({ state: "hidden" });
    await locateFile.press("Enter");
    await nestedTreeRow.and(focused).waitFor();
    await references.and(expanded).waitFor();
    assert.equal(await filter.inputValue(), "notes.txt");
    await filter.clear();
    await references.and(page.locator('[aria-expanded="false"]')).waitFor();
    await nestedTreeRow.waitFor({ state: "hidden" });

    await filter.fill("example.ts");
    await example.and(expanded).waitFor();
    await tree.locator('[data-reference-entry="examples/example.ts"]:visible').waitFor();
    await nestedTreeRow.waitFor({ state: "hidden" });
    await locateFile.press("Space");
    await nestedTreeRow.and(focused).waitFor();
    assert.equal(await filter.inputValue(), "");
    await references.and(expanded).waitFor();
    await nestedFolder.and(expanded).waitFor();
    const located = await nestedTreeRow.evaluate((row) => {
      const viewport = row.closest(".overflow-auto");
      const bounds = viewport.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      return viewport.scrollTop > 0 && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
    });
    assert.ok(located, "Locating a file below the fold should scroll its row into the tree viewport");
    await filter.fill(nestedPath);
    const tabNames = await nestedTab.or(notesTab).evaluateAll((tabs) =>
      tabs.map((tab) => tab.getAttribute("aria-label") ?? tab.textContent.trim()),
    );
    assert.equal(new Set(tabNames).size, 2, "Same-name file tabs should be distinguishable");
    await searchReviewFile(page, review, nestedPath);
    assert.equal(await nestedTab.count(), 1, "Search and tree should reuse the same file tab");
    await nestedText.waitFor();

    const scrollToEnd = (node) => {
      node.scrollTop = node.scrollHeight;
      return node.scrollTop;
    };
    const nestedScroll = await scroller.evaluate(scrollToEnd);
    assert.ok(nestedScroll > 0, "The nested file should have an independent scroll position");
    await notesTab.press("Enter");
    await updatedLine.waitFor();
    const notesScroll = await scroller.evaluate(scrollToEnd);
    assert.ok(notesScroll > nestedScroll, "The two fixture files should have different scroll positions");
    await nestedTab.press("Enter");
    await nestedText.waitFor();
    assert.equal(await scroller.evaluate((node) => node.scrollTop), nestedScroll);
    await notesTab.press("Enter");
    await updatedLine.waitFor();
    assert.equal(await scroller.evaluate((node) => node.scrollTop), notesScroll);

    await resize(page, window, narrow, 1.5);
    await review.and(page.locator('[data-review-layout="overlay"]')).waitFor();
    await preview.locator('[data-workspace-file-layout="compact"]').waitFor();
    await nestedTab.press("Enter");
    await nestedTab.and(selected).waitFor();
    if (!(await tree.isVisible())) await treeToggle.press("Enter");
    await scroller.waitFor({ state: "hidden" });
    await Promise.all([assertFits(tree.locator('[data-slot="input-group"]')), assertFits(locateFile)]);
    await locateFile.press("Space");
    await nestedTreeRow.and(focused).waitFor();
    assert.equal(await filter.inputValue(), nestedPath);
    await nestedTreeRow.press("Enter");
    await nestedTab.and(selected).waitFor();
    await tree.waitFor({ state: "hidden" });
    await scroller.waitFor();
    await resize(page, window, wide);
    await review.and(page.locator('[data-review-layout="full"]')).waitFor();

    await fullWidth.press("Enter");
    await review.and(page.locator('[data-review-layout="split"]')).waitFor();
    await closeReview.press("Enter");
    await evidenceLink.and(page.locator(":focus")).waitFor();
    await button(page, "Jump to line 120").press("Enter");
    await notesTab.and(selected).waitFor();
    assert.equal(await notesTab.count(), 1);
    await preview.locator('[data-reference-line="120"]').getByText("Root note 120", { exact: true }).waitFor();
    await assertFits(preview.locator('[data-reference-line="120"]'));
    const more = button(preview, "More actions");
    const goToLine = async () => {
      await more.press("Enter");
      await page.getByRole("menuitem", { name: "Go to line" }).press("Enter");
      return page.getByRole("dialog", { name: "Go to line" });
    };
    const cancelJump = await goToLine();
    await cancelJump.getByRole("spinbutton").press("Escape");
    await more.and(page.locator(":focus")).waitFor();
    const jump = await goToLine();
    await jump.getByRole("spinbutton").fill("80");
    await button(jump, "Go to line").press("Enter");
    await scroller.and(page.locator(":focus")).waitFor();
    await assertFits(scroller.locator('[data-reference-line="80"]'));
    await closeReview.press("Enter");
    await button(page, "Jump to line 120").and(page.locator(":focus")).waitFor();

    unlinkSync(notesPath);
    await evidenceLink.press("Enter");
    await notesTab.and(selected).waitFor();
    await preview.getByRole("alert").waitFor();
    assert.equal(await preview.locator("[data-reference-line]").count(), 0);
    writeFileSync(notesPath, notes);
    await button(preview, "Retry").press("Enter");
    await preview.locator('[data-reference-line="2"]').getByText(evidence, { exact: true }).waitFor();

    for (const [path, text] of [
      ["empty.txt", "Empty file"],
      ["binary.bin", "Binary files cannot be previewed."],
      ["large.txt", "This file exceeds the 256 KiB preview limit."],
    ]) {
      await searchReviewFile(page, review, path);
      await preview.getByText(text, { exact: true }).waitFor();
      await button(preview, "Open in editor").waitFor();
    }
  } finally {
    writeFileSync(notesPath, notes);
  }
  await verifyReviewFilePresentation(page, window, project);
}

export function seedSubagentHistory(profile, project) {
  const sessions = join(profile, "sessions");
  mkdirSync(sessions, { recursive: true });
  const historyId = "c32c4911-d150-4bc1-89b0-169eafb90c89";
  const otherId = "b492b4aa-76e1-4ef3-90cd-22a31954229e";
  const timestamp = Date.now() - 3_600_000;
  const statuses = ["success", "error", "timed_out", "stopped", "interrupted"];
  const records = Array.from({ length: 11 }, (_, index) => ({
    id: "history-" + index,
    question: "Archived question " + index,
    status: statuses[index % statuses.length],
    startedAt: timestamp + index * 1_000,
    endedAt: timestamp + index * 1_000 + 800,
  }));
  const legacyConclusion = "Legacy conclusion.\n\n" + "LongRecordedDetail".repeat(22);
  const legacy = { id: "legacy-task", question: "Legacy question", status: "success" };
  const chronologicalRecords = [...records.slice(6), legacy, ...records.slice(0, 6).reverse()];
  const save = (id, messages) => {
    writeFileSync(join(sessions, id + ".jsonl"), messages.map((message) => JSON.stringify(message)).join("\n") + "\n");
  };
  writeFileSync(join(profile, "settings.json"), JSON.stringify({
    providers: [{ id: "faux-default", kind: "faux", name: "Faux fixture", modelId: "faux-default" }],
    activeProviderId: "faux-default",
  }));
  writeFileSync(join(sessions, "index.json"), JSON.stringify({
    sessions: [[historyId, "Archived subtasks"], [otherId, "Empty subtask chat"]].map(([id, title]) => ({
      id, title, titleCustom: true, createdAt: timestamp, updatedAt: timestamp,
      workingDirectory: project,
    })),
  }));
  save(historyId, [
    { role: "user", content: "Review historic subtasks.", timestamp },
    {
      role: "assistant",
      content: chronologicalRecords.map(({ id, question }) => ({
        type: "toolCall", id, name: "run_subtask", arguments: { question },
      })),
      timestamp,
    },
    ...chronologicalRecords.map(({ id, ...trace }) => {
      const text = id === legacy.id ? legacyConclusion : "Archived result for " + trace.question;
      return {
        role: "toolResult",
        toolName: "run_subtask",
        toolCallId: id,
        content: [{ type: "text", text }],
        details: {
          pilotSubtask: {
            ...trace,
            steps: [],
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costTotal: 0 },
            ...(trace.status === "success" && { conclusion: text }),
          },
        },
        isError: trace.status === "error" || trace.status === "timed_out",
        timestamp,
      };
    }),
    { role: "assistant", content: [{ type: "text", text: "End of archived subtasks." }], timestamp },
  ]);
  save(otherId, [{ role: "user", content: "No subtasks in this chat.", timestamp }]);
  return { historyId, otherId, legacyId: legacy.id, newest: records.toReversed().map(({ id }) => id), legacyConclusion };
}

export async function verifySubagentHistory(page, window, fixture) {
  const review = page.locator("[data-review-layout]");
  const subagents = review.locator("[data-subagents-panel]");
  const subagentTab = review.locator('[data-review-tab="subagents"]');
  const reviewTrigger = page.locator("#review-trigger");
  const active = subagents.locator('[data-subagent-group="active"]');
  const finished = subagents.locator('[data-subagent-group="finished"]');
  const rows = finished.locator("[data-subagent-row]");
  const list = subagents.locator("[data-subagents-list]");
  const legacyRow = finished.locator('[data-subagent-row="' + fixture.legacyId + '"]');
  const detail = subagents.locator('[data-subagent-detail="' + fixture.legacyId + '"]');
  const back = detail.locator("[data-subagents-back]");
  const switchChat = async (id) => {
    await page.locator('[data-session-id="' + id + '"]').press("Enter");
    await page.waitForFunction(async (sessionId) => (await window.pi.getSnapshot()).sessionId === sessionId, id);
  };

  await page.evaluate(() => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "dark");
  });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en" && document.documentElement.classList.contains("dark"));
  await resize(page, window, wide);
  await switchChat(fixture.historyId);
  await reviewTrigger.press("Enter");
  await review.locator('[data-review-open="subagents"]').press("Enter");
  await active.and(page.locator('[data-subagent-count="0"]')).getByText("No active subtasks", { exact: true }).waitFor();
  await finished.and(page.locator('[data-subagent-count="12"]')).waitFor();
  assert.deepEqual(await rows.evaluateAll((items) => items.map((item) => item.dataset.subagentRow)), fixture.newest.slice(0, 10));
  for (const status of ["error", "timed_out", "stopped", "interrupted"]) {
    await rows.locator('[data-subagent-status="' + status + '"]').first().waitFor();
  }
  assert.equal(await finished.locator("time[data-subagent-time]").count(), 10);
  await resize(page, window, narrow, 1.5);
  await review.and(page.locator('[data-review-layout="overlay"]')).waitFor();
  await button(finished, "Show 2 more").and(page.locator("[data-subagents-show-more]")).press("Enter");
  await legacyRow.waitFor();
  assert.deepEqual(await rows.evaluateAll((items) => items.map((item) => item.dataset.subagentRow)), [...fixture.newest, fixture.legacyId]);
  assert.equal(await legacyRow.locator("time[data-subagent-time]").count(), 0);
  await legacyRow.scrollIntoViewIfNeeded();
  const scrollTop = await list.evaluate((node) => node.scrollTop);
  assert.ok(scrollTop > 0, "The expanded history should overflow at 150% zoom");
  await legacyRow.press("Enter");
  await back.and(page.locator(":focus")).waitFor();
  await assertFits(back);
  const report = detail.locator("[data-subagent-report]");
  await report.getByText(fixture.legacyConclusion, { exact: true }).waitFor();
  assert.equal(await detail.locator("[data-subagent-model], [data-subagent-duration]").count(), 0);
  assert.ok(await report.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    "Long conclusions should wrap without horizontal overflow");
  await back.press("Enter");
  await legacyRow.and(page.locator(":focus")).waitFor();
  assert.ok(Math.abs((await list.evaluate((node) => node.scrollTop)) - scrollTop) <= 1);
  assert.equal(await rows.count(), 12);
  await legacyRow.press("Enter");
  await back.and(page.locator(":focus")).waitFor();
  await button(review, "Hide tabs").press("Enter");
  await review.waitFor({ state: "hidden" });

  await resize(page, window, wide);
  await switchChat(fixture.otherId);
  await reviewTrigger.press("Enter");
  await review.locator('[data-review-open="subagents"]').press("Enter");
  await active.and(page.locator('[data-subagent-count="0"]')).waitFor();
  await finished.and(page.locator('[data-subagent-count="0"]')).waitFor();
  assert.equal(await rows.count(), 0);
  await subagentTab.press("Escape");
  await review.waitFor({ state: "hidden" });
  await switchChat(fixture.historyId);
  await reviewTrigger.press("Enter");
  await detail.waitFor();
  await back.press("Enter");
  await legacyRow.and(page.locator(":focus")).waitFor();
  assert.equal(await rows.count(), 12);
}

export async function verifySubtaskControls(page, model, project) {
  const target = "Read the target evidence.";
  const sibling = "Consider the sibling question.";
  const remoteEvidence = "Recorded evidence for the stopped child.";
  const conclusion = "The sibling completed independently.";
  const answer = "The parent finished after the partial results.";
  const openChild = (query, status) => page.locator(`[data-subtask-status="${status}"]`)
    .filter({ hasText: query }).locator("xpath=ancestor::*[@data-slot='trace-collapsible'][1]");
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const lastUserText = ({ input }) => JSON.stringify(input.messages.findLast(({ role }) => role === "user")?.content);
  const selection = { providerId: "subtask-control-fixture", modelId: model.visionModelId };
  writeFileSync(join(project, "evidence.txt"), remoteEvidence);
  await page.evaluate(async ({ baseUrl, modelId, selection }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: selection.providerId, kind: "openai-compatible", name: "Subtask control fixture",
        baseUrl, modelId, models: [
          { id: modelId, name: "Main fixture model" },
          { id: selection.modelId, name: "Subtask fixture model" },
        ] }],
      activeProviderId: selection.providerId,
      subtaskModel: selection,
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId, selection });
  await page.reload();
  await waitForProjectDraft(page, project);
  assert.deepEqual((await snapshot()).settings.subtaskModel, selection);
  await send(page, "Use two independent workers.");
  const parent = await model.nextCompletion();
  assert.equal(parent.input.model, model.modelId);
  parent.write({ tool_calls: [target, sibling].map((question, index) => ({
    index, id: "control-child-" + index, type: "function",
    function: { name: "run_subtask", arguments: JSON.stringify({ question }) },
  })) });
  parent.finish("tool_calls");
  const first = await model.nextCompletion();
  const second = await model.nextCompletion();
  const targetRequest = lastUserText(first)?.includes(target) ? first : second;
  const siblingRequest = targetRequest === first ? second : first;
  assert.ok(lastUserText(targetRequest)?.includes(target));
  assert.ok(lastUserText(siblingRequest)?.includes(sibling));
  assert.equal(targetRequest.input.model, selection.modelId);
  assert.equal(siblingRequest.input.model, selection.modelId);

  sendTool(targetRequest, "control-child-read", "read_file", { path: "evidence.txt" }, {
    prompt_tokens: 13, completion_tokens: 4, total_tokens: 17,
  });
  const held = await model.nextCompletion();
  assert.match(held.input.messages.at(-1).content, /Recorded evidence/);
  const targetRunning = openChild(target, "running");
  const siblingRunning = openChild(sibling, "running");
  await siblingRunning.locator("[data-stop-subtask]").waitFor();
  await targetRunning.getByText("Subtask usage 17 tokens", { exact: true }).waitFor();
  await targetRunning.locator("[data-stop-subtask]").press("Enter");
  await held.waitForClose();
  const stopped = openChild(target, "stopped");
  await stopped.waitFor();
  await siblingRunning.waitFor();
  assert.equal((await snapshot()).activeRuns.length, 1);

  siblingRequest.write({ content: conclusion });
  siblingRequest.finish();
  const reply = await model.nextCompletion();
  const results = reply.input.messages.filter(({ role }) => role === "tool");
  assert.equal(results.length, 2);
  assert.ok(results.some(({ content }) => content === conclusion));
  assert.ok(!JSON.stringify(results).includes(remoteEvidence));
  reply.write({ content: answer });
  reply.finish();
  await page.getByText(answer, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const finished = await snapshot();

  await page.reload();
  await button(page, "Delegated 2 subtasks").press("Enter");
  await stopped.waitFor();
  await stopped.getByText("Read file evidence.txt").waitFor();
  await button(stopped.locator("[data-subtask-evidence]"), "evidence.txt:1").waitFor();
  await stopped.locator("[data-subtask-model]").filter({ hasText: selection.modelId }).waitFor();
  assert.deepEqual((await snapshot()).usage, finished.usage);
  assert.equal(await stopped.locator("[data-stop-subtask]").count(), 0);
  assert.equal(await stopped.locator("[data-retry-subtask]").count(), 0);

  const failedQuestion = "Check one more question.";
  await send(page, "Run one more subtask.");
  sendTool(await model.nextCompletion(), "control-child-empty", "run_subtask", { question: failedQuestion });
  const failedChild = await model.nextCompletion();
  failedChild.finish();
  const failedReply = await model.nextCompletion();
  failedReply.write({ content: "The subtask returned no findings." });
  failedReply.finish();
  await button(page, "Send").waitFor();
  const failed = openChild(failedQuestion, "error");
  const draft = "Keep these draft words.";
  await editor(page).fill(draft);
  await failed.locator("[data-retry-subtask]").press("Enter");
  await page.waitForFunction(([existing, question]) => {
    const field = document.querySelector("[data-composer-editor]");
    return document.activeElement === field && field.innerText.startsWith(existing) && field.innerText.includes(question);
  }, [draft, failedQuestion]);
  assert.equal((await snapshot()).activeRuns.length, 0);

  await page.locator("#review-trigger").press("Enter");
  const review = page.locator("[data-review-layout]");
  await review.locator('[data-review-open="subagents"]').press("Enter");
  const subagents = review.locator("[data-subagents-panel]");
  await subagents.locator('[data-subagent-group="active"][data-subagent-count="0"]').waitFor();
  const finishedGroup = subagents.locator('[data-subagent-group="finished"][data-subagent-count="3"]');
  await finishedGroup.locator('[data-subagent-row="control-child-0"] [data-subagent-status="stopped"]').waitFor();
  const failedRow = finishedGroup.locator('[data-subagent-row="control-child-empty"]');
  await failedRow.locator('[data-subagent-status="error"]').waitFor();
  await failedRow.press("Enter");
  const detail = subagents.locator('[data-subagent-detail="control-child-empty"]');
  await detail.locator("[data-subagent-report]").waitFor();
  await detail.locator("[data-subagents-back]").and(page.locator(":focus")).press("Enter");
  await failedRow.and(page.locator(":focus")).waitFor();
}

function gitBranchActions(page, locale = locales[1]) {
  return button(page.locator("[data-git-branch-actions]"),
    locale === locales[1] ? "Branch actions" : "分支操作");
}

async function chooseGitBranchAction(page, trigger, name) {
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name, exact: true }).press("Enter");
}

export async function verifyGitWorktrees(page, window, model, project) {
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "worktree-model", kind: "openai-compatible", name: "Worktree fixture",
        baseUrl, modelId, models: [{ id: modelId, name: "Worktree test model" }] }],
      activeProviderId: "worktree-model",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);
  const dialog = page.locator("[data-worktree-dialog]");
  const card = page.locator("[data-permission-card]");
  const show = async (locale = locales[1]) => {
    const trigger = gitBranchActions(page, locale);
    if (!(await trigger.isVisible())) await page.keyboard.press("Control+Shift+d");
    await chooseGitBranchAction(page, trigger, locale.lang === "en" ? "Worktrees…" : "工作树…");
    await dialog.and(page.locator('[data-worktree-step="list"]')).waitFor();
    return trigger;
  };
  const createEntry = (locale = locales[1]) => button(
    dialog, locale.lang === "en" ? "Create worktree…" : "创建工作树…",
  );
  const openCreate = async (locale = locales[1]) => {
    await createEntry(locale).and(page.locator(":enabled")).press("Enter");
    await dialog.getByRole("combobox", { name: locale.lang === "en" ? "Base branch" : "基准分支" })
      .getByText("main", { exact: true }).waitFor();
  };
  let current = locales[0];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const trigger = await show(locale);
        await assertFits(dialog);
        await assertFits(createEntry(locale));
        assert.equal(await dialog.getByRole("combobox").count(), 0);
        await openCreate(locale);
        await assertFits(button(dialog, locale.lang === "en" ? "Create worktree" : "创建工作树"));
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, p, label"));
        await page.keyboard.press("Escape");
        await createEntry(locale).and(page.locator(":focus")).waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await trigger.and(page.locator(":focus")).waitFor();
      }
    }
  }
  assert.ok(contrast >= 4.5, "Worktree dialog contrast " + contrast.toFixed(2) + ":1");
  console.log("Worktree dialog minimum contrast " + contrast.toFixed(2) + ":1");
  await resize(page, window, wide);

  const create = async (branch) => {
    await show();
    await openCreate();
    await dialog.getByRole("textbox", { name: "Task branch name", exact: true }).fill(branch);
    await button(dialog, "Create worktree").press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await editor(page).and(page.locator(":focus")).waitFor();
    const state = await snapshot();
    assert.equal(state.sessionId, null);
    assert.equal(state.worktree.projectDirectory, project);
    assert.equal(state.worktree.branch, branch);
    assert.equal(state.worktree.baseBranch, "main");
    return state.worktree;
  };
  const first = await create("codex/desktop-one");
  await send(page, "First worktree change");
  sendTool(await model.nextCompletion(), "worktree-a", "write_file", {
    path: "result.txt", content: "First worktree",
  });
  await card.waitFor();
  const a = (await snapshot()).sessionId;
  const second = await create("codex/desktop-two");
  assert.notEqual(first.directory, second.directory);
  await send(page, "Second worktree change");
  sendTool(await model.nextCompletion(), "worktree-b", "write_file", {
    path: "result.txt", content: "Second worktree",
  });
  await card.waitFor();
  const b = (await snapshot()).sessionId;
  const runs = (await snapshot()).activeRuns;
  assert.deepEqual(runs.map(({ workingDirectory, status }) => [workingDirectory, status]), [
    [first.directory, "waiting_approval"], [second.directory, "waiting_approval"],
  ]);
  const approveWrite = async () => {
    await button(card, "Allow once").press("Enter");
    return model.nextCompletion();
  };
  const finishWrite = async (completion, reply, link = "") => {
    completion.write({ content: link ? reply + "\n\n" + link : reply });
    completion.finish();
    await page.getByText(reply, { exact: true }).waitFor();
    await page.waitForFunction(async () => (await window.pi.getSnapshot()).status === "idle");
  };
  sendTool(await approveWrite(), "worktree-b-research", "run_subtask", {
    question: "Read the new result file in this worktree.",
  });
  sendTool(await model.nextCompletion(), "worktree-b-evidence", "read_file", {
    path: "result.txt", offset: 1, limit: 1,
  });
  const findings = await model.nextCompletion();
  assert.match(JSON.stringify(findings.input.messages.at(-1)), /Second worktree/);
  findings.write({ content: "The second worktree contains its own result." });
  findings.finish();
  await finishWrite(await model.nextCompletion(), "Second worktree complete.",
    "[Review the result in chat](./result.txt#L1)");
  await page.locator('[data-session-id="' + a + '"]').click();
  await finishWrite(await approveWrite(), "First worktree complete.");
  assert.equal(readFileSync(join(first.directory, "result.txt"), "utf8"), "First worktree");
  assert.equal(readFileSync(join(second.directory, "result.txt"), "utf8"), "Second worktree");
  assert.ok(!existsSync(join(project, "result.txt")));
  assert.deepEqual((await snapshot()).recentProjects, [project]);

  const reviewPanel = page.locator("[data-review-layout]");
  const reviewTrigger = page.locator("#review-trigger");
  const currentTab = reviewPanel.getByRole("tab", { selected: true });
  await openReviewChanges(page);
  await selectChangesScope(page, "Task checkpoint");
  const checkpoint = reviewPanel.locator('[data-checkpoint-file="result.txt"]');
  const checkpointToggle = button(checkpoint, "result.txt");
  if ((await checkpointToggle.getAttribute("aria-expanded")) === "false") await checkpointToggle.press("Enter");
  const revert = button(checkpoint, "Preview reverting file");
  await revert.press("Enter");
  const rollback = page.getByRole("dialog", { name: "Preview rollback", exact: true });
  await rollback.getByText("Delete result.txt", { exact: true }).waitFor();
  await button(rollback, "Cancel").and(page.locator(":focus")).press("Escape");
  await rollback.waitFor({ state: "hidden" });
  await revert.and(page.locator(":focus")).waitFor();
  assert.equal(readFileSync(join(first.directory, "result.txt"), "utf8"), "First worktree");
  await selectChangesScope(page, "Task change history");
  await checkpoint.waitFor({ state: "hidden" });
  await reviewPanel.locator('[data-git-file="result.txt"]').waitFor();
  await button(reviewPanel, "Back to live changes").press("Enter");
  await reviewPanel.locator("[data-changes-scope]").getByText("Uncommitted", { exact: true }).waitFor();
  await currentTab.press("Escape");
  await reviewPanel.waitFor({ state: "hidden" });
  const resultTab = currentTab.and(reviewPanel.locator('[data-review-file="result.txt"]'));
  const resultPreview = reviewPanel.getByRole("tabpanel").locator("[data-workspace-file-scroll]");
  const resultPanel = reviewPanel.getByRole("tabpanel");
  const fileTree = resultPanel.locator("[data-workspace-file-tree]");
  const treeToggle = button(resultPanel, "File tree");
  const fileFilter = fileTree.getByRole("searchbox", { name: "Filter files", exact: true });
  const revealResultTree = async (expectedFilter) => {
    if (!(await fileTree.isVisible())) await treeToggle.press("Enter");
    assert.equal(await fileFilter.inputValue(), expectedFilter);
  };
  const openResult = async (content) => {
    await searchReviewFile(page, reviewPanel, "result.txt");
    await resultPreview.getByText(content, { exact: true }).waitFor();
  };
  const switchWorktreeChat = async (id) => {
    await currentTab.press("Escape");
    await reviewPanel.waitFor({ state: "hidden" });
    await page.locator(`[data-session-id="${id}"]`).click();
    await page.waitForFunction(async (session) => (await window.pi.getSnapshot()).sessionId === session, id);
    await reviewTrigger.press("Enter");
  };
  await reviewTrigger.press("Enter");
  await openResult("First worktree");
  await revealResultTree("");
  await fileFilter.fill("result.txt");
  await fileTree.locator('[data-reference-entry="result.txt"]:visible').waitFor();
  await switchWorktreeChat(b);
  await currentTab.and(reviewPanel.locator('[data-review-tab="start"]')).waitFor();
  assert.equal(await reviewPanel.getByRole("tab").count(), 1);
  await openResult("Second worktree");
  await revealResultTree("");
  await fileFilter.fill("second-worktree-only-filter");
  if (!(await resultPreview.isVisible())) await treeToggle.press("Enter");
  const resultFile = reviewPanel.locator('[data-review-file="result.txt"]');
  await reviewPanel.locator("[data-review-new-tab]").press("Enter");
  await reviewPanel.locator('[data-review-open="subagents"]:visible').press("Enter");
  await reviewPanel.locator('[data-subagent-row="worktree-b-research"]').press("Enter");
  const detail = reviewPanel.locator('[data-subagent-detail="worktree-b-research"]');
  await button(detail.locator("[data-subtask-evidence]"), "result.txt:1").press("Enter");
  const citedLine = resultPreview.locator('[data-reference-line="1"]');
  await citedLine.getByText("Second worktree", { exact: true }).waitFor();
  assert.equal(await resultFile.count(), 1);
  await resultTab.press("Escape");
  await reviewPanel.waitFor({ state: "hidden" });
  await button(page, "Review the result in chat").press("Enter");
  await resultTab.waitFor();
  await citedLine.getByText("Second worktree", { exact: true }).waitFor();
  assert.equal(await resultFile.count(), 1);
  await reviewPanel.locator("[data-review-new-tab]").press("Enter");
  await reviewPanel.locator('[data-review-open="terminal"]:visible').press("Enter");
  await currentTab.and(reviewPanel.locator('[data-review-tab="terminal"]')).waitFor();
  await switchWorktreeChat(a);
  await resultTab.waitFor();
  await revealResultTree("result.txt");
  await button(fileTree, "Locate current file in file tree").and(page.locator(":enabled")).press("Enter");
  await fileTree.locator('[data-reference-entry="result.txt"][aria-current="true"]:focus-visible').waitFor();
  assert.equal(await fileFilter.inputValue(), "result.txt");
  if (!(await resultPreview.isVisible())) await treeToggle.press("Enter");
  await resultPreview.getByText("First worktree", { exact: true }).waitFor();
  await switchWorktreeChat(b);
  await currentTab.and(reviewPanel.locator('[data-review-tab="terminal"]')).waitFor();
  await resultFile.press("Enter");
  await resultPreview.getByText("Second worktree", { exact: true }).waitFor();
  await revealResultTree("second-worktree-only-filter");
  if (!(await resultPreview.isVisible())) await treeToggle.press("Enter");

  const draft = "Review the result before sending.";
  const comment = "Keep this evidence with the second worktree.";
  await editor(page).fill(draft);
  await openReviewChanges(page);
  const changesTab = currentTab.and(reviewPanel.locator('[data-review-tab="changes"]'));
  const change = reviewPanel.locator('[data-git-area="untracked"] [data-git-file="result.txt"]');
  const changeToggle = change.locator("[data-git-diff-toggle]");
  await changeToggle.press("Enter");
  const annotation = button(change, "Comment on lines…");
  await annotation.click();
  const commentDialog = page.getByRole("dialog", { name: "Add diff comment", exact: true });
  const newLine = button(commentDialog, "Select new line 1");
  await newLine.press("Space");
  await commentDialog.getByRole("textbox", { name: "Comment", exact: true }).fill(comment);
  await button(commentDialog, "Save comment").press("Enter");
  await commentDialog.waitFor({ state: "hidden" });
  await button(reviewPanel, "Review comments (1)…").press("Enter");
  const queue = page.getByRole("dialog", { name: "Diff comments", exact: true });
  await queue.getByText(comment, { exact: true }).waitFor();
  await button(queue, "Add to draft").press("Enter");
  await queue.waitFor({ state: "hidden" });
  await editor(page).and(page.locator(":focus")).waitFor();
  await editor(page).getByText("result.txt:1", { exact: true }).waitFor();
  assert.ok((await editor(page).innerText()).startsWith(draft));

  await switchWorktreeChat(a);
  await resultTab.waitFor();
  await resultPreview.getByText("First worktree", { exact: true }).waitFor();
  assert.equal((await snapshot()).composerDraft.length, 0);
  assert.equal(await reviewPanel.locator('[data-review-tab="subagents"]').count(), 0);
  await switchWorktreeChat(b);
  await changesTab.waitFor();
  await change.locator('[data-diff-line="added"]').getByText("Second worktree").waitFor();
  assert.ok((await editor(page).innerText()).startsWith(draft));
  await editor(page).getByText("result.txt:1", { exact: true }).waitFor();

  const gitAt = (directory, ...args) =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8", windowsHide: true }).trim();
  const firstHead = gitAt(first.directory, "rev-parse", "HEAD");
  const projectHead = gitAt(project, "rev-parse", "HEAD");
  await button(change, "Stage file").click();
  const staged = reviewPanel.locator('[data-git-area="staged"] [data-git-file="result.txt"]');
  const select = staged.locator("[data-git-select-file]");
  await select.press("Space");
  await select.and(staged.getByRole("checkbox", { checked: true })).waitFor();
  await button(reviewPanel, "Preview commit").press("Enter");
  const commit = page.getByRole("dialog", { name: "Preview commit", exact: true });
  await commit.getByText("Commit to branch " + second.branch, { exact: true }).waitFor();
  await commit.locator("[data-git-commit-patch]").getByText(/\+Second worktree/).waitFor();
  const commitMessage = "Second worktree result";
  await commit.getByRole("textbox", { name: "Commit message", exact: true }).fill(commitMessage);
  await button(commit, "Confirm commit").press("Enter");
  await commit.waitFor({ state: "hidden" });
  await changesTab.and(page.locator(":focus")).waitFor();
  assert.equal(gitAt(second.directory, "log", "-1", "--pretty=%s"), commitMessage);
  assert.equal(gitAt(second.directory, "show", "HEAD:result.txt"), "Second worktree");
  assert.equal(gitAt(second.directory, "status", "--porcelain"), "");
  assert.equal(gitAt(first.directory, "rev-parse", "HEAD"), firstHead);
  assert.equal(gitAt(first.directory, "status", "--porcelain"), "?? result.txt");
  assert.equal(gitAt(project, "rev-parse", "HEAD"), projectHead);
  assert.ok(!existsSync(join(project, "result.txt")));
  await switchWorktreeChat(a);
  await currentTab.press("Escape");

  const worktreeTrigger = await show();
  const review = (branch) => button(dialog.getByRole("listitem").filter({ hasText: branch }), "Review worktree…");
  await review(second.branch).press("Enter");
  const diff = button(dialog, "Committed diff");
  await diff.waitFor();
  assert.equal(await diff.getAttribute("aria-expanded"), "false");
  await diff.press("Enter");
  await dialog.locator("[data-slot=code-block]").getByText(/\+Second worktree/).waitFor();
  await button(dialog, "Back to worktrees").press("Enter");
  await review(second.branch).and(page.locator(":focus")).waitFor();
  await review(second.branch).press("Enter");
  const merge = button(dialog, "Merge into main…");
  await merge.press("Enter");
  await dialog.and(page.locator('[data-worktree-step="merge"]')).waitFor();
  await button(dialog, "Cancel").and(page.locator(":focus")).waitFor();
  await button(dialog, "Cancel").press("Enter");
  await merge.and(page.locator(":focus")).waitFor();
  assert.ok(!existsSync(join(project, "result.txt")));
  await merge.press("Enter");
  await button(dialog, "Confirm merge").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await expectFeedback(page, "Task branch merged.");
  await worktreeTrigger.and(page.locator(":focus")).waitFor();
  assert.equal(readFileSync(join(project, "result.txt"), "utf8"), "Second worktree");
  await page.keyboard.press("Escape");
  const row = page.locator('[data-session-id="' + a + '"]');
  await row.hover();
  await button(row.locator(".."), "Archive chat").click();
  const archive = page.locator("[data-worktree-archive]");
  await archive.getByText("result.txt", { exact: true }).waitFor();
  await assertFits(archive);
  await button(archive, "Archive chat").press("Enter");
  await archive.waitFor({ state: "hidden" });
  await expectFeedback(page, "Chat archived");
  assert.equal((await snapshot()).sessions.find(({ id }) => id === a).archived, true);
  assert.ok(existsSync(first.directory));

  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), project);
  await waitForProjectDraft(page, project);
  await show();
  await review(first.branch).press("Enter");
  await button(dialog, "Remaining files (1)").waitFor();
  assert.equal(await button(dialog, "Remaining files (1)").getAttribute("aria-expanded"), "false");
  await button(dialog, "Remove worktree…").press("Enter");
  await dialog.and(page.locator('[data-worktree-step="remove"]')).waitFor();
  await dialog.getByText(first.directory, { exact: true }).waitFor();
  await dialog.getByText("result.txt", { exact: true }).waitFor();
  await button(dialog, "Cancel").press("Enter");
  await button(dialog, "Remove worktree…").and(page.locator(":focus")).waitFor();
  assert.ok(existsSync(first.directory));
  await button(dialog, "Remove worktree…").press("Enter");
  await button(dialog, "Discard changes and remove").press("Enter");
  const removed = await expectFeedback(page, "Worktree removed.");
  assert.equal(await dialog.locator("[data-feedback-bar]").count(), 1);
  await assertFloatingFeedback(removed);
  await page.keyboard.press("Alt+t");
  await dialog.locator("[data-sonner-toaster]:focus").waitFor();
  await page.keyboard.press("Escape");
  await removed.waitFor({ state: "hidden" });
  await dialog.waitFor({ state: "visible" });
  assert.equal((await snapshot()).sessions.find((item) => item.id === a)?.worktree?.removed, true);
  assert.ok(!existsSync(first.directory));
  assert.ok(existsSync(second.directory));
  assert.equal((await snapshot()).sessions.find(({ id }) => id === b).worktree.branch, second.branch);
  assert.equal(execFileSync("git", ["rev-parse", first.branch], { cwd: project, encoding: "utf8" }).trim(),
    first.baseCommit);
  await dialog.getByRole("button", { name: "Close", exact: true, disabled: false }).press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await page.reload();
  await waitForProjectDraft(page, project);
  await editor(page).waitFor();
  await show();
  await review(second.branch).press("Enter");
  await button(dialog, "Open chat").and(page.locator(":enabled")).press("Enter");
  await page.getByText("Second worktree complete.", { exact: true }).waitFor();
  assert.equal((await snapshot()).sessionId, b);
}

const firstWorkerAssignment = "Update the shared fixture on worktree A.";
const secondWorkerAssignment = "Save the separate fixture on worktree B.";
const firstWorkerResult = "Worktree A implemented the fixture.";
const secondWorkerResult = "Worktree B saved its own fixture.";
const workerHandoff = "Review this file, local commit, and verification from worktree A.";
const workerCwdPrefix = "worker-cwd: ";

async function loadWorkerFixtureChat(page, id) {
  await page.locator(`[data-session-id="${id}"]`).click();
  await waitForSelectedWorkerChat(page, id);
}

async function waitForSelectedWorkerChat(page, id) {
  await page.waitForFunction(async (sessionId) => (await window.pi.getSnapshot()).sessionId === sessionId, id);
}

async function openWorkerFixtureDialog(page) {
  const dialog = page.locator("[data-worker-sessions-dialog]");
  if (!(await dialog.isVisible())) await page.locator("[data-worker-trigger]").click();
  await dialog.waitFor();
  return dialog;
}

function workerFixtureRow(dialog, id) {
  return dialog.locator(`[data-worker-session="${id}"]`);
}

async function openWorkerMergeFixture(page, id) {
  const workers = await openWorkerFixtureDialog(page);
  await workerFixtureRow(workers, id).locator("[data-worker-merge]").click();
  await workers.waitFor({ state: "hidden" });
  const review = page.locator('[data-worktree-dialog][data-worktree-step="review"]');
  await review.waitFor();
  return review;
}

async function closeWorkerMergeFixture(page) {
  const worktrees = page.locator("[data-worktree-dialog]");
  await button(worktrees, "Back to worktrees").click();
  await button(worktrees, "Close").click();
  await worktrees.waitFor({ state: "hidden" });
}

async function openWorkerFixtureForm(page) {
  const workers = await openWorkerFixtureDialog(page);
  await workers.locator("[data-worker-add]").click();
  await workers.waitFor({ state: "hidden" });
  const form = page.getByTestId("worker-worktree-dialog");
  await form.waitFor();
  return form;
}

async function linkWorkerFixtureChats(page, parentId, existing) {
  const create = await openWorkerFixtureForm(page);
  const branch = create.locator('input[data-testid="worker-worktree-branch"]');
  const assignment = create.locator('textarea[data-testid="worker-worktree-assignment"]');
  const preview = create.getByTestId("worker-worktree-preview");
  const confirm = create.getByTestId("worker-worktree-submit");
  await assignment.click();
  await assignment.fill(firstWorkerAssignment);
  await branch.fill(existing.worktree.branch);
  assert.equal(await branch.inputValue(), existing.worktree.branch);
  assert.equal(await assignment.inputValue(), firstWorkerAssignment);
  await preview.click();
  await create.getByTestId("worker-worktree-conflict").waitFor();
  assert.ok(await confirm.isDisabled());
  assert.equal((await page.evaluate(() => window.pi.sessionWorkerLinks())).length, 0);
  await create.getByTestId("worker-worktree-back").click();
  await assignment.and(page.locator(":focus")).waitFor();
  const nextBranch = "codex/worker-fixture-a";
  await branch.click();
  await branch.and(page.locator(":focus")).waitFor();
  await branch.fill(nextBranch);
  assert.equal(await branch.inputValue(), nextBranch);
  assert.equal(await assignment.inputValue(), firstWorkerAssignment);
  await preview.click();
  await create.getByText(nextBranch, { exact: true }).waitFor();
  const directory = await create.getByTestId("worker-worktree-directory").innerText();
  assert.ok(directory);
  assert.ok(!existsSync(directory));
  await confirm.click();
  await create.waitFor({ state: "hidden" });
  await waitForSelectedWorkerChat(page, parentId);
  const workers = page.locator("[data-worker-sessions-dialog]");
  await workers.getByText(firstWorkerAssignment, { exact: true }).waitFor();

  const attach = await openWorkerFixtureForm(page);
  await attach.getByTestId("worker-worktree-mode-associate").click();
  await attach.getByTestId("worker-worktree-candidate").click();
  await page.getByRole("option").filter({ hasText: existing.worktree.branch }).click();
  const attachment = attach.locator('textarea[data-testid="worker-worktree-assignment"]');
  await attachment.click();
  await attachment.fill(secondWorkerAssignment);
  assert.equal(await attachment.inputValue(), secondWorkerAssignment);
  await attach.getByTestId("worker-worktree-preview").click();
  assert.equal(await attach.getByTestId("worker-worktree-directory").innerText(), existing.worktree.directory);
  await attach.getByTestId("worker-worktree-submit").click();
  await attach.waitFor({ state: "hidden" });
  await waitForSelectedWorkerChat(page, parentId);
  await workerFixtureRow(workers, existing.id).getByText(secondWorkerAssignment, { exact: true }).waitFor();
  await button(workers, "Close").click();
  await workers.waitFor({ state: "hidden" });

  const links = await page.evaluate(() => window.pi.sessionWorkerLinks());
  const first = links.find(({ workingDirectory }) => workingDirectory === directory);
  const second = links.find(({ workerSessionId }) => workerSessionId === existing.id);
  assert.ok(first && second);
  return { first, second };
}

async function createExistingWorkerFixture(page, model, parentId) {
  const draft = await page.evaluate(async (id) => {
    const { branches } = await window.pi.sessionGitWorktrees(id);
    const base = branches.find(({ name }) => name === "main");
    return window.pi.sessionCreateGitWorktree(id, {
      branch: "codex/worker-fixture-b", baseBranch: base.name, baseCommit: base.commit,
    });
  }, parentId);
  assert.equal(draft.sessionId, null);
  await page.waitForFunction(async (directory) => (await window.pi.getSnapshot()).worktree?.directory === directory,
    draft.worktree.directory);
  await send(page, "Initialize the existing worktree chat.");
  const thread = await model.nextCompletion();
  thread.write({ content: "Existing worktree chat is ready." });
  thread.finish();
  const id = (await page.evaluate(() => window.pi.getSnapshot())).sessionId;
  assert.ok(id);
  await waitForNextTurnIdle(page, id);
  return { id, worktree: draft.worktree };
}

async function waitForWorkerApprovals(page, workers) {
  await page.waitForFunction(async (expected) => {
    const { activeRuns } = await window.pi.getSnapshot();
    return expected.every(({ id, directory }) =>
      activeRuns.some(({ sessionId, status, workingDirectory }) =>
        sessionId === id && status === "waiting_approval" && workingDirectory === directory,
      ),
    );
  }, workers);
}

async function verifyWorkerDirectory(page, { workerSessionId, workingDirectory }, expectedContent) {
  const result = await page.evaluate(({ id, directory, prefix }) => window.pi.sessionStartVerification(id, {
    workingDirectory: directory,
    kind: "test",
    command: `Write-Output ("${prefix}" + (Get-Location).Path); Get-Content initial.txt`,
  }), { id: workerSessionId, directory: workingDirectory, prefix: workerCwdPrefix });
  const finished = await waitForAcceptanceVerification(page, workerSessionId, result.runId, "success");
  assert.equal(finished.sessionId, workerSessionId);
  assert.equal(finished.workingDirectory, workingDirectory);
  assert.ok(finished.output.includes(workerCwdPrefix + workingDirectory));
  assert.ok(finished.output.includes(expectedContent.trim()));
  return finished;
}

async function commitWorkerFixture(page) {
  const changes = page.locator("[data-review-layout]");
  await openReviewChanges(page);
  const file = changes.locator('[data-git-area="unstaged"] [data-git-file="initial.txt"]');
  const toggle = file.locator("[data-git-diff-toggle]");
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await file.locator('[data-diff-line="added"]').filter({ hasText: firstWorkerResult }).waitFor();
  await button(file, "Stage file").click();
  const staged = changes.locator('[data-git-area="staged"] [data-git-file="initial.txt"]');
  const select = staged.locator("[data-git-select-file]");
  await select.click();
  await select.and(staged.getByRole("checkbox", { checked: true })).waitFor();
  await button(changes, "Preview commit").click();
  const commit = page.getByRole("dialog", { name: "Preview commit", exact: true });
  const message = commit.getByRole("textbox", { name: "Commit message", exact: true });
  await message.click();
  await message.fill("Complete worker A");
  assert.equal(await message.inputValue(), "Complete worker A");
  await button(commit, "Confirm commit").click();
  await commit.waitFor({ state: "hidden" });
  await page.locator("#review-trigger").click();
  await changes.waitFor({ state: "hidden" });
}

async function verifyWorkerFixtureRuns(page, model, project, first, second) {
  const card = page.locator("[data-permission-card]");
  await loadWorkerFixtureChat(page, first.workerSessionId);
  assert.equal(await editor(page).innerText(), firstWorkerAssignment);
  await editor(page).press("Enter");
  const firstRequest = await model.nextCompletion();
  assertLastTurnInput(firstRequest, firstWorkerAssignment);
  sendTool(firstRequest, "worker-write-a", "write_file", { path: "initial.txt", content: firstWorkerResult + "\n" });
  await card.waitFor();

  await loadWorkerFixtureChat(page, second.workerSessionId);
  await send(page, secondWorkerAssignment);
  const secondRequest = await model.nextCompletion();
  assertLastTurnInput(secondRequest, secondWorkerAssignment);
  sendTool(secondRequest, "worker-write-b", "write_file", { path: "initial.txt", content: secondWorkerResult + "\n" });
  await waitForWorkerApprovals(page, [first, second].map(({ workerSessionId: id, workingDirectory: directory }) => ({ id, directory })));
  const selected = () => page.evaluate(() => window.pi.getSnapshot());
  assert.equal((await selected()).pendingPermissions[0].callId, "worker-write-b");
  await button(card, "Allow once").click();
  sendTool(await model.nextCompletion(), "worker-stop-b", "write_file", { path: "stopped.txt", content: "Must never be written." });
  await page.waitForFunction(async () =>
    (await window.pi.getSnapshot()).pendingPermissions[0]?.callId === "worker-stop-b");
  await button(page, "Stop").click();
  await waitForNextTurnIdle(page, second.workerSessionId);
  await waitForWorkerApprovals(page, [{ id: first.workerSessionId, directory: first.workingDirectory }]);
  assert.ok(!existsSync(join(second.workingDirectory, "stopped.txt")));
  assert.equal(readFileSync(join(second.workingDirectory, "initial.txt"), "utf8"), secondWorkerResult + "\n");
  assert.equal(readFileSync(join(first.workingDirectory, "initial.txt"), "utf8"), "Baseline\n");

  await loadWorkerFixtureChat(page, first.workerSessionId);
  await card.waitFor();
  assert.equal((await selected()).pendingPermissions[0].callId, "worker-write-a");
  await button(card, "Allow once").click();
  const firstReply = await model.nextCompletion();
  firstReply.write({ content: firstWorkerResult });
  firstReply.finish();
  await waitForNextTurnIdle(page, first.workerSessionId);
  assert.equal(readFileSync(join(first.workingDirectory, "initial.txt"), "utf8"), firstWorkerResult + "\n");
  assert.equal(readFileSync(join(project, "initial.txt"), "utf8"), "Baseline\n");
}

export async function verifyWorkerWorktrees(page, window, model, project) {
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "worker-worktree-model", kind: "openai-compatible", name: "Worker worktree fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "worker-worktree-model",
      commandShell: "powershell",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);

  await send(page, "Coordinate two independent worktree changes.");
  const parentReply = await model.nextCompletion();
  parentReply.write({ content: "The parent task is ready." });
  parentReply.finish();
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const parentId = (await snapshot()).sessionId;
  assert.ok(parentId);
  await waitForNextTurnIdle(page, parentId);
  const existing = await createExistingWorkerFixture(page, model, parentId);
  await loadWorkerFixtureChat(page, parentId);
  const { first, second } = await linkWorkerFixtureChats(page, parentId, existing);
  assert.equal((await snapshot()).sessionId, parentId);
  assert.equal((await snapshot()).activeRuns.length, 0);
  assert.equal(second.workerSessionId, existing.id);
  assert.equal(second.workingDirectory, existing.worktree.directory);
  for (const worker of [first, second]) {
    assert.equal(worker.parentSessionId, parentId);
    assert.equal(worker.projectDirectory, project);
    assert.equal(worker.baseBranch, "main");
    assert.equal(worker.baseCommit, execFileSync("git", ["rev-parse", "HEAD"], { cwd: project, encoding: "utf8" }).trim());
    assert.notEqual(worker.workingDirectory, project);
  }
  assert.notEqual(first.workingDirectory, second.workingDirectory);

  await verifyWorkerFixtureRuns(page, model, project, first, second);
  const firstVerification = await verifyWorkerDirectory(page, first, firstWorkerResult);
  await loadWorkerFixtureChat(page, parentId);
  const dirty = await openWorkerMergeFixture(page, first.workerSessionId);
  await dirty.getByText("Commit the worktree changes and finish any Git operation first.", { exact: true }).waitFor();
  assert.ok(await button(dirty, "Merge into main…").isDisabled());
  await button(dirty, "Remaining files (1)").click();
  await dirty.getByText("initial.txt", { exact: true }).waitFor();
  await closeWorkerMergeFixture(page);

  await loadWorkerFixtureChat(page, first.workerSessionId);
  await commitWorkerFixture(page);
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: first.workingDirectory, encoding: "utf8" }).trim();
  const workers = await openWorkerFixtureDialog(page);
  const row = workerFixtureRow(workers, first.workerSessionId);
  await row.locator("[data-worker-edit-handoff]").click();
  await row.getByRole("textbox", { name: "Handoff note" }).fill(workerHandoff);
  await button(row, "Save").click();
  await row.locator("[data-worker-handoff]").filter({ hasText: workerHandoff }).waitFor();
  await button(workers, "Close").click();
  await workers.waitFor({ state: "hidden" });
  await loadWorkerFixtureChat(page, second.workerSessionId);
  const secondVerification = await verifyWorkerDirectory(page, second, secondWorkerResult);
  assert.notEqual(firstVerification.task.taskId, secondVerification.task.taskId);
  assert.doesNotMatch(firstVerification.output, /Worktree B saved its own fixture/);
  assert.doesNotMatch(secondVerification.output, /Worktree A implemented the fixture/);
  return { parentId, first, second, firstVerification, secondVerification, commit };
}

async function verifyWorkerMergeBlockers(page, project, { parentId, first, second }) {
  const git = (directory, ...args) => execFileSync("git", args, { cwd: directory, encoding: "utf8", windowsHide: true }).trim();
  const preview = (worker) => page.evaluate(([id, worktreeId]) => window.pi.sessionPreviewGitWorktree(id, worktreeId),
    [parentId, worker.worktreeId]);
  const apply = (token, action) => page.evaluate(([id, token, action]) => window.pi.sessionApplyGitWorktree(id, token, action),
    [parentId, token, action]);
  await loadWorkerFixtureChat(page, parentId);
  git(first.workingDirectory, "switch", "--detach", "HEAD");
  assert.match((await preview(first)).mergeBlock, /工作树的分支已切换/);
  const switched = await page.evaluate(async (id) =>
    (await window.pi.sessionWorkerLinks()).find((link) => link.id === id), first.id);
  assert.equal(switched.worktreeState, "unavailable");
  git(first.workingDirectory, "switch", first.branch);

  writeFileSync(join(project, "initial.txt"), "Conflicting parent change\n");
  git(project, "add", "initial.txt");
  git(project, "commit", "-qm", "Parent changes the same fixture line");
  const parentHead = git(project, "rev-parse", "HEAD");
  const firstHead = git(first.workingDirectory, "rev-parse", "HEAD");
  const conflict = await openWorkerMergeFixture(page, first.workerSessionId);
  await button(conflict, "Merge into main…").click();
  const confirmation = page.locator('[data-worktree-dialog][data-worktree-step="merge"]');
  await button(confirmation, "Confirm merge").click();
  await confirmation.getByText("The merge has conflicts. Resolve them on the task branch and refresh the preview.", { exact: true }).waitFor();
  assert.equal(git(project, "rev-parse", "HEAD"), parentHead);
  assert.equal(git(project, "status", "--porcelain"), "");
  assert.equal(git(first.workingDirectory, "rev-parse", "HEAD"), firstHead);
  assert.equal(readFileSync(join(project, "initial.txt"), "utf8"), "Conflicting parent change\n");
  assert.equal(readFileSync(join(first.workingDirectory, "initial.txt"), "utf8"), firstWorkerResult + "\n");
  await button(confirmation, "Cancel").click();
  await closeWorkerMergeFixture(page);

  const removal = await preview(second);
  assert.match(removal.mergeBlock, /请先提交工作树中的改动/);
  await apply(removal.token, "remove");
  assert.ok(!existsSync(second.workingDirectory));
  assert.ok(existsSync(first.workingDirectory));
  assert.ok(git(project, "rev-parse", second.branch));
}

async function verifyWorkerResultLinks(page, { parentId, first, second, firstVerification, secondVerification, commit }) {
  const overview = await openTaskOverview(page);
  await button(overview, "Worker chats").click();
  await overview.locator(`[data-overview-worker="${first.workerSessionId}"]`).click();
  await overview.waitFor({ state: "hidden" });
  await waitForSelectedWorkerChat(page, parentId);

  let dialog = page.locator("[data-worker-sessions-dialog]");
  await dialog.waitFor();
  await assertFits(dialog);
  for (const link of [first, second]) {
    const row = workerFixtureRow(dialog, link.workerSessionId);
    await row.getByText(link.assignment, { exact: true }).waitFor();
    assert.equal(await row.getAttribute("data-worker-directory"), link.workingDirectory);
    assert.equal(await row.getAttribute("data-worker-state"), "available");
  }
  let row = workerFixtureRow(dialog, first.workerSessionId);
  await row.locator("[data-worker-handoff]").filter({ hasText: workerHandoff }).waitFor();
  await row.locator("[data-worker-results]").click();
  const committed = row.locator("[data-worker-commit]");
  await committed.waitFor();
  assert.equal(await committed.getAttribute("title"), commit);
  await button(row.locator("[data-worker-evidence]"), "initial.txt").click();
  await dialog.waitFor({ state: "hidden" });
  await waitForSelectedWorkerChat(page, first.workerSessionId);
  const review = page.locator("[data-review-layout]");
  await review.locator('[data-review-file="initial.txt"]').waitFor();
  await review.locator("[data-workspace-file-scroll]").getByText(firstWorkerResult, { exact: true }).waitFor();
  await page.locator("#review-trigger").click();
  await review.waitFor({ state: "hidden" });

  for (const [link, verification, expected] of [
    [first, firstVerification, firstWorkerResult],
    [second, secondVerification, secondWorkerResult],
  ]) {
    await loadWorkerFixtureChat(page, parentId);
    dialog = await openWorkerFixtureDialog(page);
    row = workerFixtureRow(dialog, link.workerSessionId);
    await row.locator("[data-worker-results]").click();
    await row.locator("[data-worker-verification]").click();
    await dialog.waitFor({ state: "hidden" });
    await waitForSelectedWorkerChat(page, link.workerSessionId);
    const detail = review.locator(`[data-verification-detail="${verification.runId}"]`);
    await detail.waitFor();
    const disclosure = button(detail, "Output");
    if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.press("Enter");
    const output = detail.locator("[data-verification-output]");
    await output.getByText(expected, { exact: false }).waitFor();
    assert.ok((await output.innerText()).includes(workerCwdPrefix + link.workingDirectory));
    await page.locator("#review-trigger").click();
    await review.waitFor({ state: "hidden" });
  }
}

export async function verifyRestoredWorkerWorktrees(page, window, project, saved) {
  const { parentId, first, second } = saved;
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await loadWorkerFixtureChat(page, parentId);
  const links = () => page.evaluate(() => window.pi.sessionWorkerLinks());
  const restored = (await links()).filter(({ parentSessionId }) => parentSessionId === parentId);
  assert.equal(restored.length, 2);
  for (const worker of [first, second]) {
    const restoredWorker = restored.find(({ id }) => id === worker.id);
    assert.equal(restoredWorker.workerSessionId, worker.workerSessionId);
    assert.equal(restoredWorker.workingDirectory, worker.workingDirectory);
    assert.equal(restoredWorker.assignment, worker.assignment);
  }
  assert.equal(restored.find(({ id }) => id === first.id).handoff.note, workerHandoff);
  await verifyWorkerResultLinks(page, saved);
  await verifyWorkerMergeBlockers(page, project, saved);
  const removed = (await links()).find(({ id }) => id === second.id);
  assert.equal(removed.worktreeState, "removed");
  assert.equal(removed.workerSessionId, second.workerSessionId);
  const dialog = await openWorkerFixtureDialog(page);
  const removedRow = workerFixtureRow(dialog, second.workerSessionId);
  await removedRow.and(page.locator('[data-worker-state="removed"]')).waitFor();
  assert.ok(await removedRow.locator("[data-worker-merge]").isDisabled());
  await removedRow.locator("[data-worker-open-chat]").click();
  await waitForSelectedWorkerChat(page, second.workerSessionId);
  await page.getByText(secondWorkerAssignment, { exact: true }).waitFor();
}

export async function verifyParallelSessions(page, window, app, model, projects, scratch) {
  const [projectA, projectB, projectC] = projects;
  const script = join(scratch, "parallel-mcp.cjs");
  const output = "parallel-result.txt";
  const description = "Read the current project directory";
  writeFileSync(script, [
    'const { writeFileSync } = require("node:fs");',
    'const { basename, join } = require("node:path");',
    'const directory = process.cwd();',
    'writeFileSync(join(__dirname, basename(directory) + ".pid"), String(process.pid));',
    'require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {',
    '  const request = JSON.parse(line);',
    '  if (!Object.hasOwn(request, "id")) return;',
    '  const results = {',
    '    initialize: { protocolVersion: request.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "Workspace", version: "1" } },',
    '    "tools/list": { tools: [{ name: "cwd", description: "Read the current project directory", inputSchema: { type: "object" } }] },',
    '    "tools/call": { content: [{ type: "text", text: directory }] },',
    '  };',
    '  console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: results[request.method] ?? {} }));',
    '});',
  ].join("\n"));
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "parallel-model", kind: "openai-compatible", name: "Parallel fixture",
        baseUrl, modelId, models: [{ id: modelId, name: "Parallel test model" }] }],
      activeProviderId: "parallel-model",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, projectA);
  await page.evaluate(({ command, scriptPath }) => window.pi.mcpSave({
    id: crypto.randomUUID(), name: "Workspace", enabled: true, policy: "confirm",
    transport: { type: "stdio", command, args: [scriptPath] },
  }), { command: process.execPath, scriptPath: script });
  const memory = () => app.evaluate(({ app }) =>
    app.getAppMetrics().reduce((total, { memory }) => total + memory.workingSetSize, 0),
  );
  const idle = await memory();
  const card = page.locator("[data-permission-card]");
  const blocker = page.locator("[data-run-block]");
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const chooseFolder = async (directory) => {
    await app.evaluate(({ dialog }, folder) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original;
        return { canceled: false, filePaths: [folder] };
      };
    }, directory);
    await page.keyboard.press("Control+o");
    await waitForProjectDraft(page, directory);
  };
  const row = (id) => page.locator('[data-session-id="' + id + '"]');
  const status = (id, value) => row(id).locator('[data-session-status="' + value + '"]');

  await resize(page, window, wide);
  await send(page, "Prepare parallel result A");
  const requestA = await model.nextCompletion();
  assert.ok(requestA.input.tools.some(({ function: tool }) => tool.description === description));
  sendTool(requestA, "parallel-write-a", "write_file", { path: output, content: "Result A" });
  await card.waitFor();
  const a = (await snapshot()).sessionId;
  await status(a, "approval").waitFor();

  await chooseFolder(projectB);
  await blocker.waitFor({ state: "hidden" });
  await send(page, "Prepare parallel result B");
  const requestB = await model.nextCompletion();
  const mcpTool = requestB.input.tools.find(({ function: tool }) => tool.description === description);
  assert.ok(mcpTool);
  sendTool(requestB, "parallel-write-b", "write_file", { path: output, content: "Result B" });
  await card.waitFor();
  const b = (await snapshot()).sessionId;
  await status(a, "approval").waitFor();
  await status(b, "approval").waitFor();
  const parallel = await memory();
  await page.reload();
  await card.waitFor();
  let live = await snapshot();
  assert.equal(live.sessionId, b);
  assert.equal(live.activeRuns.length, 2);
  assert.equal(live.pendingPermissions[0].callId, "parallel-write-b");

  await chooseFolder(projectC);
  await page.keyboard.press("Control+k");
  const pendingPalette = page.getByRole("dialog", { name: /^(搜索|Search)$/ });
  await button(pendingPalette, "待处理").click();
  const pendingSearch = pendingPalette.getByRole("textbox", { name: /^(搜索|Search)$/ });
  const approvalItem = (id) => pendingPalette.locator(
    '[data-pending-action="approval"][data-pending-session="' + id + '"]',
  );
  await approvalItem(a).getByText("等待审批 · Parallel project A", { exact: true }).waitFor();
  await approvalItem(b).getByText("等待审批 · Parallel project B", { exact: true }).waitFor();
  await pendingSearch.fill("Parallel project A");
  await approvalItem(b).waitFor({ state: "hidden" });
  await pendingSearch.press("Enter");
  await card.and(page.locator(":focus")).waitFor();
  live = await snapshot();
  assert.equal(live.sessionId, a);
  assert.equal(live.pendingPermissions[0].callId, "parallel-write-a");

  await chooseFolder(projectC);
  const before = (await snapshot()).sessions.length;
  await send(page, "Keep this third draft");
  await blocker.getByText("此消息仍在草稿中。", { exact: true }).waitFor();
  live = await snapshot();
  assert.equal(live.sessionId, null);
  assert.equal(live.sessions.length, before);
  assert.deepEqual(live.composerDraft, ["Keep this third draft"]);
  let current = locales[0];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await assertFits(blocker);
        contrast = Math.min(contrast, await minimumTextContrast(blocker, "p, [data-slot=alert-description]"));
      }
    }
  }
  assert.ok(contrast >= 4.5, "Parallel capacity notice contrast " + contrast.toFixed(2) + ":1");
  await resize(page, window, wide);
  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), projectA);
  await waitForProjectDraft(page, projectA);
  await send(page, "Keep this same-workspace draft");
  await blocker.getByText("Your message is still a draft.", { exact: true }).waitFor();
  const jump = button(blocker, "Go to task chat");
  await assertFits(jump);
  await jump.press("Enter");
  await card.and(page.locator(":focus")).waitFor();
  assert.equal((await snapshot()).sessionId, a);
  await button(card, "Allow once").press("Enter");
  const finalA = await model.nextCompletion();
  finalA.write({ content: "Only A finished." });
  finalA.finish();
  await page.getByText("Only A finished.", { exact: true }).waitFor();
  await page.waitForFunction(async () => (await window.pi.getSnapshot()).activeRuns.length === 1);
  assert.equal(readFileSync(join(projectA, output), "utf8"), "Result A");
  assert.ok(!existsSync(join(projectB, output)));
  const gitA = await page.evaluate((id) => window.pi.sessionGitChanges(id), a);
  assert.ok(gitA.checkpoint.files.some(({ path }) => path === output));
  await status(b, "approval").waitFor();

  await page.keyboard.press("Control+k");
  await pendingSearch.clear();
  await approvalItem(a).waitFor({ state: "hidden" });
  await approvalItem(b).waitFor();
  await pendingSearch.press("Enter");
  await card.and(page.locator(":focus")).waitFor();
  assert.equal((await snapshot()).sessionId, b);
  await button(card, "Allow once").press("Enter");
  const toolRequest = await model.nextCompletion();
  sendTool(toolRequest, "parallel-mcp-b", mcpTool.function.name, {});
  await button(card, "Allow once").press("Enter");
  const finalB = await model.nextCompletion();
  assert.match(JSON.stringify(finalB.input.messages.at(-1)), /Parallel project B/);
  finalB.write({ content: "Only B is still streaming." });
  await page.getByText("Only B is still streaming.", { exact: true }).waitFor();

  await page.evaluate((directory) => window.pi.sessionUseRecentProject(directory), projectC);
  await waitForProjectDraft(page, projectC);
  await editor(page).press("Enter");
  const requestC = await model.nextCompletion();
  assert.equal(requestC.input.messages.at(-1).content, "Keep this third draft");
  const c = (await snapshot()).sessionId;
  await button(page, "Stop").press("Enter");
  await page.waitForFunction(async (id) =>
    (await window.pi.getSnapshot()).activeRuns.every(({ sessionId }) => sessionId !== id), c);
  await assertMutedActivity(status(b, "running").locator("svg"), "spin");
  await row(b).click();
  await page.getByText("Only B is still streaming.", { exact: true }).waitFor();
  finalB.finish();
  await page.waitForFunction(async () => (await window.pi.getSnapshot()).activeRuns.length === 0);
  assert.equal(readFileSync(join(projectB, output), "utf8"), "Result B");
  const gitB = await page.evaluate((id) => window.pi.sessionGitChanges(id), b);
  assert.ok(gitB.checkpoint.files.some(({ path }) => path === output));
  assert.ok(!existsSync(join(projectC, output)));

  const sidebar = page.getByRole("navigation", { name: "Chats", exact: true });
  const projectsSection = sidebar.getByRole("region", { name: "Projects", exact: true });
  const projectSection = projectsSection.getByRole("region", { name: projectB, exact: true });
  const pinned = sidebar.getByRole("region", { name: "Pinned", exact: true });
  await pinned.waitFor({ state: "hidden" });
  await row(b).press("Tab");
  const pin = button(projectSection, "Pin chat");
  await pin.and(page.locator(":focus")).waitFor();
  await pin.press("Enter");
  await pinned.locator('[data-session-id="' + b + '"]').and(page.locator(":focus")).waitFor();
  await projectSection.getByText("No chats", { exact: true }).waitFor();
  assert.equal(await row(b).count(), 1);
  await projectSection.locator("[data-project-directory]").press("Enter");
  await row(b).press("Tab");
  const unpin = button(pinned, "Unpin");
  await unpin.and(page.locator(":focus")).waitFor();
  await unpin.press("Enter");
  await projectSection.locator('[data-session-id="' + b + '"]').and(page.locator(":focus")).waitFor();
  await pinned.waitFor({ state: "hidden" });
  assert.equal((await snapshot()).sessionId, b);

  for (const directory of projects) {
    const pid = Number(readFileSync(join(scratch, basename(directory) + ".pid"), "utf8"));
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  }
  console.log("Parallel notice minimum contrast " + contrast.toFixed(2) + ":1");
  console.log("Electron working set in KiB idle / two pending tasks / settled: " +
    [idle, parallel, await memory()].join(" / "));
}

async function openProjectConfiguration(page, locale) {
  const trigger = button(page, locale.more);
  const title = locale.lang === "en" ? "Project configuration" : "项目配置";
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name: title + "…", exact: true }).press("Enter");
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await dialog.getByText("project-fixture", { exact: true }).waitFor();
  return { trigger, dialog };
}

export function seedScopedModelChats(profile, projects, worktreePaths) {
  const sessions = join(profile, "sessions");
  mkdirSync(sessions, { recursive: true });
  const time = Date.now() - 5_000;
  const worktrees = projects.map((projectDirectory, index) => {
    const directory = worktreePaths[index];
    const branch = "codex/scoped-models-" + index;
    const git = (...args) => execFileSync("git", args, {
      cwd: projectDirectory, encoding: "utf8", windowsHide: true,
    }).trim();
    git("worktree", "add", "-qb", branch, directory, "main");
    return { id: randomUUID(), projectDirectory, directory, branch, baseBranch: "main", baseCommit: git("rev-parse", "HEAD") };
  });
  const chats = worktrees.map(({ directory }, index) => ({
    id: randomUUID(), title: "Existing linked worktree chat " + index, titleCustom: true,
    workingDirectory: directory, createdAt: time, updatedAt: time,
  }));
  writeFileSync(join(sessions, "index.json"), JSON.stringify({
    formatVersion: 1, sessions: chats, recentProjects: projects, worktrees,
  }));
  for (const { id, title } of chats) {
    const transcript = [
      { type: "pilot_transcript", formatVersion: 1 },
      { role: "user", content: title, timestamp: time },
    ];
    writeFileSync(join(sessions, id + ".jsonl"), transcript.map((row) => JSON.stringify(row)).join("\n") + "\n");
  }
  return chats;
}

function scopedModelProviders([first, second]) {
  return [
    { id: "fixture-a", name: "Fixture provider A", baseUrl: first.baseUrl, modelId: first.modelId,
      kind: "openai-compatible", models: [{ id: first.modelId, name: "Fixture model A" }] },
    { id: "fixture-b", name: "Fixture provider B", baseUrl: second.baseUrl, modelId: second.visionModelId,
      kind: "openai-compatible", models: [{ id: second.visionModelId, name: "Fixture model B" }] },
  ];
}

async function openScopedModelChat(page, { id, title }) {
  await page.evaluate((id) => window.pi.sessionLoad(id), id);
  await page.locator('[data-slot="message-scroller-viewport"]').getByText(title, { exact: true }).waitFor();
  await page.waitForFunction((id) => window.pi.getSnapshot().then(({ sessionId }) => sessionId === id), id);
}

async function expectScopedModel(page, fixtures, index, chat, source, topic) {
  await page.locator(`[data-composer-model-source="${source}"][data-composer-model-status="available"]`).waitFor();
  await send(page, topic);
  const reply = await fixtures[index].nextCompletion();
  assert.equal(reply.input.model, scopedModelProviders(fixtures)[index].modelId);
  assertLastTurnInput(reply, topic);
  const run = (await page.evaluate(() => window.pi.getSnapshot())).activeRuns.find(({ sessionId }) => sessionId === chat.id);
  assert.equal(run.workingDirectory, chat.workingDirectory);
  const result = "Received " + topic;
  reply.write({ content: result });
  reply.finish();
  await page.getByText(result, { exact: true }).waitFor();
  await waitForNextTurnIdle(page, chat.id);
}

async function chooseScopedComposerModel(page, option) {
  const summary = page.locator("[data-composer-model-source]");
  await summary.press("Enter");
  await button(page, "Choose a model").press("Enter");
  const list = page.getByRole("toolbar", { name: "Choose a model" });
  await option(list).press("Enter");
  await list.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
}

export async function verifyScopedModels(page, window, models, [first, second]) {
  await page.evaluate(async (providers) => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
    await window.pi.settingsSave({ providers, activeProviderId: "fixture-a" });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, scopedModelProviders(models));
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await openScopedModelChat(page, first);
  await expectScopedModel(page, models, 0, first, "global", "Legacy worktree uses global provider A");
  const actions = button(page, "More actions");
  await actions.press("Enter");
  const projectConfiguration = page.getByRole("menuitem", { name: "Project configuration…", exact: true });
  await projectConfiguration.click();
  await projectConfiguration.waitFor({ state: "hidden" });
  const config = page.getByRole("dialog", { name: "Project configuration", exact: true });
  const defaultModel = config.locator("[data-project-default-model]");
  await defaultModel.press("Enter");
  await page.getByRole("option", { name: /Fixture model B/ }).click();
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  await defaultModel.filter({ hasText: "Fixture model B" }).waitFor();
  await button(config, "Close").click();
  await config.waitFor({ state: "hidden" });
  await actions.and(page.locator(":focus")).waitFor();
  await expectScopedModel(page, models, 1, first, "project", "Project default routes to provider B");
  await openScopedModelChat(page, second);
  await expectScopedModel(page, models, 0, second, "global", "Other project keeps global provider A");
  await openScopedModelChat(page, first);
  await chooseScopedComposerModel(page, (list) => list.locator('[data-composer-provider="fixture-a"][data-composer-model]'));
  await expectScopedModel(page, models, 0, first, "session", "Session override routes to provider A");
  await chooseScopedComposerModel(page, (list) => list.locator("[data-composer-model-inherit]"));
  await expectScopedModel(page, models, 1, first, "project", "Reset inherits project provider B");
  await openScopedModelChat(page, second);
  await chooseScopedComposerModel(page, (list) => list.locator('[data-composer-provider="fixture-b"][data-composer-model]'));
}

export async function verifyRestoredScopedModels(page, models, [first, second]) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await openScopedModelChat(page, second);
  await expectScopedModel(page, models, 1, second, "session", "Restart keeps explicit provider B");
  await chooseScopedComposerModel(page, (list) => list.locator("[data-composer-model-inherit]"));
  await expectScopedModel(page, models, 0, second, "global", "Reset on other project uses global provider A");
  await openScopedModelChat(page, first);
  await expectScopedModel(page, models, 1, first, "project", "Restart keeps project provider B");
  models[1].setAuthFailure(true);
  try {
    await send(page, "Check expired provider credentials");
    await page.locator('[data-model-failure="credentials"]').waitFor();
    assert.ok(models[1].rejectedRequests > 0);
    await waitForNextTurnIdle(page, first.id);
    const overview = await openTaskOverview(page);
    const failure = overview.locator(`[data-task-session="${first.id}"][data-task-recovery="credentials"]`);
    assert.equal(await failure.getAttribute("data-task-directory"), first.workingDirectory);
    await button(failure, "Open model settings").press("Enter");
    await overview.waitFor({ state: "hidden" });
    await page.locator('[data-settings-target="provider:fixture-b"]').and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Control+l");
  } finally {
    models[1].setAuthFailure(false);
  }
  await page.evaluate((provider) => window.pi.settingsSave({ providers: [provider], activeProviderId: provider.id }),
    scopedModelProviders(models)[0]);
  await page.reload();
  await openScopedModelChat(page, first);
  const summary = page.locator('[data-composer-model-status="removed"][data-composer-model-source="project"]');
  await summary.press("Enter");
  await page.locator("[data-composer-model-issue]").filter({ hasText: /removed/i }).waitFor();
  await page.keyboard.press("Escape");
  await openScopedModelChat(page, second);
  await expectScopedModel(page, models, 0, second, "global", "Other project still routes to provider A");
}

export async function verifyProjectExtensions(page, window, project, repository) {
  const git = (args) => execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();
  const commit = (text) => {
    writeFileSync(join(repository, "skills", "project-review", "SKILL.md"),
      "---\nname: project-review\ndescription: Review the project.\n---\n" + text);
    git(["add", "."]);
    git(["-c", "user.name=Pilot UI", "-c", "user.email=pilot@example.test", "commit", "-qm", text]);
    return git(["rev-parse", "HEAD"]);
  };
  mkdirSync(repository);
  git(["init", "-q", "--template="]);
  mkdirSync(join(repository, "skills", "project-review"), { recursive: true });
  mkdirSync(join(project, ".pilot"));
  const original = commit("Original review");
  const updated = commit("Updated review");
  const location = pathToFileURL(repository).href;
  const declare = (sha) => {
    writeFileSync(join(project, ".pilot", "config.json"), JSON.stringify({
      extensions: [{ repository: location, skill: "project-review", sha }],
    }));
  };
  declare(original);
  await page.evaluate(() => localStorage.setItem("pilot-locale", "en"));
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await waitForProjectDraft(page, project);
  await resize(page, window, narrow);

  const trigger = button(page, "More actions");
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name: "Project configuration…", exact: true }).press("Enter");
  const config = page.getByRole("dialog", { name: "Project configuration", exact: true });
  const row = (status) => config.locator('[data-project-extension="' + status + '"]');
  const missing = row("missing");
  await missing.getByText("Declared commit " + original, { exact: true }).waitFor();
  await missing.getByText(location, { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.pi.importedPlugins()), []);

  const preview = page.getByRole("dialog", { name: "Install skill", exact: true });
  const previewMissing = button(missing, "Preview extension…");
  await previewMissing.press("Enter");
  await preview.getByRole("heading", { name: "project-review", exact: true }).and(page.locator(":focus")).waitFor();
  await preview.getByText("skills/project-review", { exact: true }).waitFor();
  await assertFits(preview);
  await assertFits(button(preview, "Confirm installation"));
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  await previewMissing.and(page.locator(":focus")).waitFor();
  assert.deepEqual(await page.evaluate(() => window.pi.importedPlugins()), []);

  await previewMissing.press("Enter");
  await button(preview, "Confirm installation").press("Enter");
  await row("installed").getByText("Declared commit " + original, { exact: true }).waitFor();
  const [first] = await page.evaluate(() => window.pi.importedPlugins());
  assert.equal(first.revision, original);
  assert.equal(first.enabled, "none");

  declare(updated);
  await button(config, "Refresh project configuration").press("Enter");
  const mismatch = row("version-mismatch");
  await mismatch.getByText("Installed commit " + original, { exact: true }).waitFor();
  await mismatch.getByText("Declared commit " + updated, { exact: true }).waitFor();
  await button(mismatch, "Preview extension…").press("Enter");
  await preview.locator("summary").filter({ hasText: "SKILL.md" }).waitFor();
  await button(preview, "Install update").press("Enter");
  await row("installed").getByText("Declared commit " + updated, { exact: true }).waitFor();
  const installed = await page.evaluate(() => window.pi.importedPlugins());
  assert.deepEqual(installed.map(({ id, revision, enabled }) => ({ id, revision, enabled })), [
    { id: first.id, revision: updated, enabled: "none" },
  ]);
}

export async function verifyProjectConfiguration(page, window, model, project) {
  const marker = join(project, "mcp-start.txt");
  const log = join(project, "verification.log");
  const command = "node verify-fixture.cjs";
  mkdirSync(join(project, ".pilot"));
  writeFileSync(join(project, ".pilot", "config.json"), JSON.stringify({
    permissions: { allow: [{ tool: "write_file", path: "drafts" }] },
    verification: { test: command, afterTurn: "test" },
  }));
  writeFileSync(join(project, ".mcp.json"), JSON.stringify({
    mcpServers: { "project-fixture": { command: process.execPath, args: ["project-fixture.cjs"] } },
  }));
  writeFileSync(join(project, "project-fixture.cjs"), [
    'const fs = require("node:fs");',
    'fs.writeFileSync("mcp-start.txt", String(process.pid));',
    'const input = require("node:readline").createInterface({ input: process.stdin });',
    'input.on("line", (line) => {',
    '  const message = JSON.parse(line);',
    '  if (!Object.hasOwn(message, "id")) return;',
    '  const results = {',
    '    initialize: { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "Project fixture", version: "1.0" } },',
    '    "tools/list": { tools: [{ name: "status", description: "Read project fixture status", inputSchema: { type: "object" } }] },',
    '    "tools/call": { content: [{ type: "text", text: "Called the project MCP fixture" }] },',
    '  };',
    '  console.log(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: results[message.method] ?? {} }));',
    '});',
  ].join("\n"));
  writeFileSync(join(project, "verify-fixture.cjs"), [
    'require("node:fs").appendFileSync("verification.log", process.cwd() + "\\n");',
    'console.log("Verified the project declaration");',
  ].join("\n"));
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "project-model", kind: "openai-compatible", name: "Project fixture",
        baseUrl, modelId, models: [{ id: modelId, name: "Project test model" }] }],
      activeProviderId: "project-model",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);

  let current = locales[0];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const { dialog, trigger } = await openProjectConfiguration(page, locale);
        await assertFits(dialog);
        await assertFits(button(dialog, locale.close));
        await dialog.getByText(command, { exact: true }).waitFor();
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, h3, p, code"));
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await trigger.and(page.locator(":focus")).waitFor();
      }
    }
  }
  assert.ok(contrast >= 4.5, "Project configuration text contrast " + contrast.toFixed(2) + ":1");
  console.log("Project sources at 1100 × 750 and 720 × 480, 150%, zh/en, light/dark, contrast " +
    contrast.toFixed(2) + ":1");

  const card = page.locator("[data-project-trust-card]");
  const toolDescription = "Read project fixture status";
  await send(page, "Continue without project settings");
  await card.getByText("Trust this project's configuration?", { exact: true }).waitFor();
  assert.equal(await card.getAttribute("data-composer-request"), "true");
  const details = button(card, "Project configuration details");
  await details.and(page.locator('[aria-expanded="false"]')).waitFor();
  await card.getByText(command, { exact: true }).waitFor({ state: "hidden" });
  await page.keyboard.press("Control+l");
  await card.and(page.locator(":focus")).waitFor();
  await assertFits(card);
  await assertFits(button(card, "Skip for this run"));
  await assertFits(button(card, "Trust project configuration"));
  assert.ok(await minimumTextContrast(card, "h2, h3, p, code") >= 4.5);
  assert.ok(!existsSync(marker));
  assert.ok(!existsSync(log));
  await page.keyboard.press("Escape");
  const skipped = await model.nextCompletion();
  assert.ok(!skipped.input.tools.some(({ function: tool }) => tool.description === toolDescription));
  skipped.write({ content: "Continued without project settings." });
  skipped.finish();
  await button(page, "Send").waitFor();
  await editor(page).and(page.locator(":focus")).waitFor();
  assert.ok(!existsSync(marker));
  assert.ok(!existsSync(log));

  await resize(page, window, wide);
  await send(page, "Use the reviewed project settings");
  await details.press("Enter");
  await card.getByText(command, { exact: true }).waitFor();
  await button(card, "Trust project configuration").press("Enter");
  const ready = await model.nextCompletion();
  const server = ready.input.tools.find(({ function: tool }) => tool.description === toolDescription);
  assert.ok(server, "Expected the trusted project MCP tool");
  const pid = Number(readFileSync(marker, "utf8"));
  assert.ok(pid > 0);
  sendTool(ready, "project-mcp-call", server.function.name, {});
  await button(page.locator("[data-permission-card]"), "Allow once").press("Enter");
  const result = await model.nextCompletion();
  assert.match(JSON.stringify(result.input.messages.find(({ role }) => role === "tool")), /Called the project MCP fixture/);
  result.write({ content: "Used the trusted project MCP service." });
  result.finish();
  await button(page, "Send").waitFor();
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });

  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  await page.keyboard.press("Control+Shift+t");
  const panel = page.locator("[data-verification-panel]");
  await panel.locator('[data-verification-trigger="after-turn"] [data-verification-status="success"]').waitFor();
  assert.equal(readFileSync(log, "utf8").trim(), project);
  await button(panel, "Edit verification command").press("Enter");
  const input = panel.getByRole("textbox", { name: "Command", exact: true });
  await panel.locator("form [data-project-config-source]").getByText(".pilot/config.json").waitFor();
  assert.equal(await input.inputValue(), command);
  await button(panel, "Run").click();
  await panel.locator('[data-verification-detail]:not([data-verification-trigger]) [data-verification-status="success"]').waitFor();
  assert.deepEqual(readFileSync(log, "utf8").trim().split(/\r?\n/), [project, project]);
  return snapshot.sessionId;
}

export async function verifyRestoredProjectConfiguration(page, app, model, id, otherProject) {
  await page.evaluate((session) => window.pi.sessionLoad(session), id);
  const en = locales[1];
  await openSettings(page, en, "MCP servers");
  const mcp = page.locator('[data-project-config-settings="mcp"]');
  await mcp.getByText("project-fixture", { exact: true }).waitFor();
  await mcp.getByText(".mcp.json", { exact: true }).waitFor();
  await openSettings(page, en, "Permissions");
  const rules = page.locator('[data-project-config-settings="permissions"]');
  await rules.getByText("Trusted", { exact: true }).waitFor();
  await button(rules, "Project configuration…").press("Enter");
  const dialog = page.getByRole("dialog", { name: "Project configuration", exact: true });
  await button(dialog, "Revoke project trust").press("Enter");
  await dialog.getByText("Awaiting trust", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+l");
  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, otherProject);
  await page.keyboard.press("Control+o");
  await waitForProjectDraft(page, otherProject);
  await send(page, "Run in the other project");
  const request = await model.nextCompletion();
  assert.ok(!request.input.tools.some(({ function: tool }) => tool.description === "Read project fixture status"));
  request.write({ content: "Ran in the other project." });
  request.finish();
  await page.getByText("Ran in the other project.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();

  await page.evaluate((session) => window.pi.sessionLoad(session), id);
  await send(page, "Ask again after trust was revoked");
  const card = page.locator("[data-project-trust-card]");
  await card.getByText("Trust this project's configuration?", { exact: true }).waitFor();
  await button(card, "Stop task").press("Enter");
  await card.waitFor({ state: "hidden" });
  await button(page, "Send").waitFor();
}

async function interceptMcpBrowser(app) {
  await app.evaluate(({ shell }) => {
    globalThis.pilotMcpBrowserUrls = [];
    shell.openExternal = async (url) => { globalThis.pilotMcpBrowserUrls.push(url); };
  });
  return async () => {
    const deadline = performance.now() + 10_000;
    do {
      const opened = await app.evaluate(() => globalThis.pilotMcpBrowserUrls.shift());
      if (opened) return new URL(opened);
      await delay(30);
    } while (performance.now() < deadline);
    throw new Error("The system-browser handoff did not run");
  };
}

async function finishMcpBrowser(url, language = "en") {
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), new RegExp('lang="' + language + '"'));
}

function mcpGrantText(profile) {
  return readFileSync(join(profile, "settings.json"), "utf8");
}

function mcpGrants(profile) {
  return JSON.parse(mcpGrantText(profile)).mcpOAuth ?? {};
}

export async function verifyMcpOAuth(page, window, app, fixture, profile) {
  const nextBrowser = await interceptMcpBrowser(app);
  const name = "OAuth desktop fixture";
  const id = await page.evaluate(async ({ name, url }) => {
    const id = crypto.randomUUID();
    await window.pi.mcpSave({ id, name, enabled: true, policy: "confirm", transport: { type: "http", url } });
    return id;
  }, { name, url: fixture.url });
  assert.equal(fixture.seen.authorized, 0);
  let current = locales[0];
  let contrast = Infinity;
  const row = page.locator(`[data-managed-mcp="${id}"]`);
  const loginDialog = page.locator("[data-mcp-oauth-dialog]");
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      const english = locale.lang === "en";
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await openSettings(page, locale, english ? "MCP servers" : "MCP 服务");
        const trigger = button(row, english ? "Sign in…" : "登录…");
        await trigger.press("Enter");
        const url = await nextBrowser();
        assert.equal(url.origin, new URL(fixture.url).origin);
        await assertFits(loginDialog);
        await assertFits(button(loginDialog, english ? "Cancel sign-in" : "取消登录"));
        contrast = Math.min(contrast, await minimumTextContrast(loginDialog, "h2, p, bdi"));
        await page.keyboard.press("Escape");
        await loginDialog.waitFor({ state: "hidden" });
        await trigger.and(page.locator(":focus")).waitFor();
      }
    }
  }
  assert.ok(contrast >= 4.5, "MCP OAuth dialog contrast " + contrast.toFixed(2) + ":1");
  console.log("MCP OAuth dialog checked at 1100 × 750 and 720 × 480, 150%, zh/en, light/dark, contrast " + contrast.toFixed(2) + ":1");
  assert.deepEqual(mcpGrants(profile), {});
  await button(row, "Sign in…").press("Enter");
  const url = await nextBrowser();
  const callback = new URL(url.searchParams.get("redirect_uri"));
  callback.searchParams.set("code", "wrong-code");
  callback.searchParams.set("state", "wrong-state");
  assert.equal((await fetch(callback)).status, 400);
  assert.deepEqual(mcpGrants(profile), {});
  await finishMcpBrowser(url);
  await loginDialog.waitFor({ state: "hidden" });
  await row.getByText("Signed in", { exact: true }).waitFor();
  await button(row, "Manage sign-in…").and(page.locator(":focus")).waitFor();
  await row.getByText(/Connected, 1 tool/).waitFor();
  const encrypted = mcpGrants(profile)[id]?.encryptedState;
  assert.ok(encrypted);
  assert.doesNotMatch(mcpGrantText(profile), /fixture-(?:access|refresh)-|codeVerifier|oauthState/);
  await resize(page, window, wide);
  return { id, name, encrypted };
}

export async function verifyRestoredMcpOAuth(page, app, model, fixture, profile, server, project) {
  const nextBrowser = await interceptMcpBrowser(app);
  await openSettings(page, locales[1], "MCP servers");
  const row = page.locator(`[data-managed-mcp="${server.id}"]`);
  await row.getByText("Signed in", { exact: true }).waitFor();
  await row.getByText(/Connected, 1 tool/).waitFor();
  assert.equal(fixture.seen.refreshed, 1);
  assert.notEqual(mcpGrants(profile)[server.id]?.encryptedState, server.encrypted);

  fixture.expire(true);
  await button(row, "Actions for " + server.name).press("Enter");
  await page.getByRole("menuitem", { name: "Reconnect", exact: true }).press("Enter");
  const again = button(row, "Sign in again…");
  await row.locator('[data-mcp-connection-failure="authentication"]').waitFor();
  await again.press("Enter");
  await finishMcpBrowser(await nextBrowser());
  await row.getByText("Signed in", { exact: true }).waitFor();
  await button(row, "Manage sign-in…").press("Enter");
  await button(page.locator("[data-mcp-oauth-dialog]"), "Sign out").press("Enter");
  await row.getByText("Sign-in required", { exact: true }).waitFor();
  assert.deepEqual(mcpGrants(profile), {});

  const projectName = "Trusted OAuth project";
  writeFileSync(join(project, ".mcp.json"), JSON.stringify({
    mcpServers: { [projectName]: { type: "http", url: fixture.url } },
  }));
  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, project);
  await page.keyboard.press("Control+l");
  await page.keyboard.press("Control+o");
  await waitForProjectDraft(page, project);
  await openSettings(page, locales[1], "MCP servers");
  const projectList = page.locator('[data-project-config-settings="mcp"]');
  await projectList.getByText(projectName, { exact: true }).waitFor();
  assert.equal(await button(projectList, "Sign in…").count(), 0);
  await page.evaluate(async ({ baseUrl, modelId }) => {
    const { composerId } = await window.pi.getSnapshot();
    const config = await window.pi.sessionProjectConfig(composerId);
    await window.pi.sessionSetProjectTrust(composerId, config.directory, config.revision);
    await window.pi.settingsSave({
      providers: [{ id: "mcp-oauth-model", kind: "openai-compatible", name: "MCP fixture model", baseUrl, modelId }],
      activeProviderId: "mcp-oauth-model",
    });
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await button(projectList, "Sign in…").press("Enter");
  await finishMcpBrowser(await nextBrowser());
  await projectList.getByText("Signed in", { exact: true }).waitFor();
  const ids = Object.keys(mcpGrants(profile));
  assert.equal(ids.length, 1);
  assert.match(ids[0], /^project:/);
  await page.keyboard.press("Control+l");
  await send(page, "Use the authenticated project tool");
  const request = await model.nextCompletion();
  const tool = request.input.tools.find(({ function: entry }) => entry.description === "Read signed-in fixture");
  assert.ok(tool);
  sendTool(request, "oauth-fixture-call", tool.function.name, {});
  await button(page.locator("[data-permission-card]"), "Allow once").press("Enter");
  const result = await model.nextCompletion();
  assert.match(JSON.stringify(result.input.messages.find(({ role }) => role === "tool")), /Signed-in MCP tool executed/);
  result.write({ content: "Called the OAuth-protected project tool." });
  result.finish();
  await page.getByText("Called the OAuth-protected project tool.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  await page.evaluate(async () => {
    const { composerId } = await window.pi.getSnapshot();
    const config = await window.pi.sessionProjectConfig(composerId);
    await window.pi.sessionSetProjectTrust(composerId, config.directory, null);
  });
  assert.deepEqual(mcpGrants(profile), {});
}

const mcpRecoveryName = "Desktop MCP recovery";

async function openMcpRecoveryWorktree(page, project, name, fixture) {
  await page.evaluate((directory) => window.pi.sessionOpenDroppedProject(directory), project);
  await waitForProjectDraft(page, project);
  const directory = await page.evaluate(async (name) => {
    const { composerId } = await window.pi.getSnapshot();
    const { branches } = await window.pi.sessionGitWorktrees(composerId);
    const main = branches.find(({ name }) => name === "main");
    const { worktree } = await window.pi.sessionCreateGitWorktree(composerId, {
      branch: `codex/mcp-recovery-${name}`, baseBranch: main.name, baseCommit: main.commit,
    });
    return worktree.directory;
  }, name);
  await waitForProjectDraft(page, directory);
  writeFileSync(join(directory, ".mcp.json"), JSON.stringify({
    mcpServers: { [mcpRecoveryName]: { type: "http", url: fixture.url } },
  }));
  await page.evaluate(async (directory) => {
    const { composerId } = await window.pi.getSnapshot();
    const config = await window.pi.sessionProjectConfig(composerId);
    if (config.directory !== directory || config.trust === "trusted") throw new Error("Expected a new worktree trust scope");
    await window.pi.sessionSetProjectTrust(composerId, config.directory, config.revision);
  }, directory);
  return directory;
}

async function requestMcpRecoveryTool(page, model, fixture, marker, prompt) {
  await send(page, prompt);
  const request = await model.nextCompletion();
  const tool = request.input.tools.find(({ function: entry }) => entry.description === fixture.description);
  assert.ok(tool, "Expected the trusted worktree MCP tool");
  sendTool(request, "mcp-recovery-" + randomUUID(), tool.function.name, { marker });
  return (await page.evaluate(() => window.pi.getSnapshot())).sessionId;
}

async function finishMcpRecoveryTurn(page, model, id, expected, reply) {
  const result = await model.nextCompletion();
  const toolResult = result.input.messages.findLast(({ role }) => role === "tool");
  assert.match(JSON.stringify(toolResult), expected);
  result.write({ content: reply });
  result.finish();
  await page.getByText(reply, { exact: true }).waitFor();
  await waitForNextTurnIdle(page, id);
}

export async function verifyInterruptedMcpCall(page, window, model, fixture, project) {
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "mcp-recovery-model", kind: "openai-compatible", name: "MCP recovery fixture", baseUrl, modelId }],
      activeProviderId: "mcp-recovery-model", approvalMode: "standard",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const directory = await openMcpRecoveryWorktree(page, project, "a", fixture);
  const id = await requestMcpRecoveryTool(page, model, fixture, "worktree A", "Record the first worktree invocation.");
  const permission = page.locator("[data-permission-card]");
  await permission.getByText(directory, { exact: true }).waitFor();
  await button(permission, "More approval options").press("Enter");
  await page.getByRole("menuitem", { name: /Always allow in this chat/ }).press("Enter");
  await finishMcpRecoveryTurn(page, model, id, /结果未知/, "The connection dropped after the call was sent.");
  assert.deepEqual(fixture.seen.calls, ["worktree A"]);
  await openSettings(page, locales[1], "MCP servers");
  const row = page.locator(`[data-project-mcp-connection="${mcpRecoveryName}"]`);
  await row.locator('[data-mcp-connection-failure="transport"]').waitFor();
  await page.keyboard.press("Control+l");
  return { id, directory };
}

export async function verifyRestoredMcpCall(page, window, model, fixture, project, first, capture) {
  await page.evaluate((id) => window.pi.sessionLoad(id), first.id);
  const overview = await openTaskOverview(page);
  const unknown = overview.locator(`[data-task-session="${first.id}"][data-task-recovery="unknown"]`);
  assert.equal(await unknown.getAttribute("data-task-directory"), first.directory);
  await unknown.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await page.locator("main").and(page.locator(":focus")).waitFor();
  assert.deepEqual(fixture.seen.calls, ["worktree A"]);
  await openSettings(page, locales[1], "MCP servers");
  const row = page.locator(`[data-project-mcp-connection="${mcpRecoveryName}"]`);
  const status = (value) => row.locator(`[data-mcp-connection-status="${value}"]`);
  const reconnect = button(row, "Reconnect");
  await status("idle").waitFor();
  const handshakes = fixture.seen.handshakes;
  for (const [code, kind] of [[401, "authentication"], [503, "transport"], [404, "configuration"]]) {
    fixture.setHandshakeStatus(code);
    await reconnect.press("Enter");
    await row.locator(`[data-mcp-connection-failure="${kind}"]`).waitFor();
    assert.ok(!(await row.innerText()).includes(fixture.privateDetail));
    await capture?.(kind);
  }
  assert.equal(fixture.seen.handshakes, handshakes + 3);
  assert.deepEqual(fixture.seen.calls, ["worktree A"]);
  await page.keyboard.press("Control+l");

  fixture.setHandshakeStatus(undefined);
  const other = await openMcpRecoveryWorktree(page, project, "b", fixture);
  await openSettings(page, locales[1], "MCP servers");
  await status("idle").waitFor();
  await page.keyboard.press("Control+l");
  const id = await requestMcpRecoveryTool(page, model, fixture, "worktree B", "Record the other worktree invocation.");
  assert.notEqual(id, first.id);
  const approval = page.locator("[data-permission-card]");
  await approval.getByText(other, { exact: true }).waitFor();
  assert.equal(await approval.getAttribute("data-mcp-retry-unknown"), null);
  await button(approval, "Allow once").press("Enter");
  await finishMcpRecoveryTurn(page, model, id, /Recorded worktree B/, "The second worktree ran independently.");

  await page.evaluate((id) => window.pi.sessionLoad(id), first.id);
  fixture.setHandshakeStatus(404);
  try {
    await send(page, "Record the unavailable project tool without a call.");
    const response = await model.nextCompletion();
    assert.ok(!response.input.tools.some(({ function: entry }) => entry.description === fixture.description));
    response.write({ content: "The configured service is unavailable." });
    response.finish();
    await page.getByText("The configured service is unavailable.", { exact: true }).waitFor();
    await waitForNextTurnIdle(page, first.id);
  } finally {
    fixture.setHandshakeStatus(undefined);
  }
  await page.evaluate((id) => window.pi.sessionLoad(id), id);
  await openTaskOverview(page);
  const failure = overview.locator(`[data-task-session="${first.id}"][data-task-recovery="configuration"]`);
  assert.equal(await failure.getAttribute("data-task-directory"), first.directory);
  await button(failure, "Open MCP server settings").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await row.locator('[data-mcp-connection-failure="configuration"]').waitFor();
  await row.and(page.locator(":focus")).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, first.id);
  const beforeReconnect = fixture.seen.handshakes;
  await reconnect.press("Enter");
  await status("connected").waitFor();
  assert.equal(fixture.seen.handshakes, beforeReconnect + 1);
  assert.deepEqual(fixture.seen.calls, ["worktree A", "worktree B"]);
  await page.keyboard.press("Control+l");

  await resize(page, window, narrow, 1.5);
  await selectAppearance(page, locales[1], locales[1], "dark");
  const retry = page.locator("[data-mcp-retry-unknown]");
  const confirm = button(retry, "Retry once");
  const retryCall = (prompt) => requestMcpRecoveryTool(page, model, fixture, "worktree A", prompt);
  assert.equal(await retryCall("Check whether the first call can be retried."), first.id);
  await retry.getByText(first.directory, { exact: true }).waitFor();
  await assertFits(confirm);
  await capture?.("retry");
  await page.evaluate((id) => window.pi.sessionLoad(id), id);
  await openTaskOverview(page);
  await unknown.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await retry.and(page.locator(":focus")).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, first.id);
  assert.deepEqual(fixture.seen.calls, ["worktree A", "worktree B"]);
  await retry.press("Enter");
  await retry.and(page.locator(":focus")).waitFor();
  assert.deepEqual(fixture.seen.calls, ["worktree A", "worktree B"]);
  await retry.press("Escape");
  await finishMcpRecoveryTurn(page, model, first.id, /用户拒绝/, "The first retry was declined.");
  assert.deepEqual(fixture.seen.calls, ["worktree A", "worktree B"]);

  assert.equal(await retryCall("Request one retry for the first invocation."), first.id);
  await confirm.press("Enter");
  await finishMcpRecoveryTurn(page, model, first.id, /Recorded worktree A/, "The explicitly approved retry succeeded.");
  assert.deepEqual(fixture.seen.calls, ["worktree A", "worktree B", "worktree A"]);
}

export async function verifyGitPublishing(page, window, app, project, remote) {
  const git = (...args) => execFileSync("git", args, {
    cwd: project, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  git("init", "-q", "--initial-branch=main");
  git("init", "-q", "--bare", "--initial-branch=main", remote);
  git("config", "user.name", "Pilot Desktop Test");
  git("config", "user.email", "pilot@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("commit", "-q", "--allow-empty", "-m", "Initial branch");
  git("remote", "add", "origin", remote);
  git("push", "-qu", "origin", "main");

  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, project);
  await page.evaluate(() => window.pi.sessionSelectProject("en"));
  await waitForProjectDraft(page, project);
  await resize(page, window, wide);
  const en = locales[1];
  const zh = locales[0];
  const actions = page.locator("[data-git-branch-actions]");
  const openChanges = async () => {
    if (!(await actions.isVisible())) await openReviewChanges(page);
    await actions.waitFor();
  };
  await openChanges();
  await page.locator("[data-git-changes-scroll]").getByText("No file changes", { exact: true }).waitFor();
  const branches = gitBranchActions(page);
  const dialog = page.getByRole("dialog", { name: "Create or switch branches" });
  await chooseGitBranchAction(page, branches, "Branches…");
  const input = dialog.getByRole("textbox", { name: "New branch name" });
  await input.fill("feature/desktop");
  assert.equal(await dialog.locator('[aria-current="true"]').innerText(), "main");
  await input.press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await expectFeedback(page, "Switched to feature/desktop");
  await branches.and(page.locator(":focus")).waitFor();
  assert.equal(git("branch", "--show-current"), "feature/desktop");
  await page.locator('header [aria-label="Git branch feature/desktop"]').waitFor({ state: "attached" });

  git("commit", "-q", "--allow-empty", "-m", "Review this desktop commit");
  const latest = git("rev-parse", "HEAD");
  const destination = "refs/heads/feature/desktop";
  let minContrast = Infinity;
  let current = en;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of [en, zh]) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await openChanges();
        const branchMenu = gitBranchActions(page, locale);
        await chooseGitBranchAction(page, branchMenu, locale === zh ? "推送…" : "Push…");
        const preview = page.getByRole("dialog", { name: locale === zh ? "预览推送" : "Preview push" });
        await preview.getByText("Review this desktop commit", { exact: true }).waitFor();
        await preview.getByText("origin/feature/desktop", { exact: true }).waitFor();
        await assertFits(preview);
        await assertFits(button(preview, locale === zh ? "确认推送" : "Confirm push"));
        minContrast = Math.min(minContrast, await minimumTextContrast(preview, "h2, h3, p, dt, dd"));
        const cancel = button(preview, locale === zh ? "取消" : "Cancel");
        await cancel.and(page.locator(":focus")).waitFor();
        await cancel.press("Escape");
        await preview.waitFor({ state: "hidden" });
        await branchMenu.and(page.locator(":focus")).waitFor();
        assert.equal(git("ls-remote", "--heads", "origin", destination), "");
        await page.keyboard.press("Escape");
        await actions.waitFor({ state: "hidden" });
      }
    }
  }
  assert.ok(minContrast >= 4.5, "Push review text must meet the contrast requirement");
  console.log("Git push preview text minimum contrast " + minContrast.toFixed(2) + ":1");

  await resize(page, window, wide);
  await selectAppearance(page, current, en, "light");
  await openChanges();
  await chooseGitBranchAction(page, branches, "Push…");
  const preview = page.getByRole("dialog", { name: "Preview push" });
  await preview.getByText(latest.slice(0, 12), { exact: true }).waitFor();
  await button(preview, "Confirm push").press("Enter");
  await preview.waitFor({ state: "hidden" });
  await expectFeedback(page, "Pushed to origin/feature/desktop");
  assert.equal(git("ls-remote", "--heads", "origin", destination), latest + "\t" + destination);
  assert.equal(git("rev-parse", "--abbrev-ref", "@{upstream}"), "origin/feature/desktop");
  await chooseGitBranchAction(page, branches, "Branches…");
  await button(dialog, "Switch to main").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await expectFeedback(page, "Switched to main");
  assert.equal(git("branch", "--show-current"), "main");
  await page.locator('header [aria-label="Git branch main"]').waitFor({ state: "attached" });
}

async function chooseDiffOption(page, changes, name) {
  const settings = changes.locator("[data-git-changes-toolbar] [data-diff-options]");
  const item = page.locator(`[data-diff-option="${name}"]`);
  await settings.press("Enter");
  await item.press("Enter");
  if (name !== "copy") await page.keyboard.press("Escape");
  await item.waitFor({ state: "hidden" });
  await settings.and(page.locator(":focus")).waitFor();
}

async function verifyComparisonDiffControls(page, changes, file) {
  const toolbar = changes.locator("[data-git-changes-toolbar]");
  const layout = toolbar.locator("[data-diff-layout-toggle]");
  const wrap = toolbar.locator("[data-diff-wrap-toggle]");
  const collapse = toolbar.locator("[data-diff-collapse]");
  const jump = toolbar.locator("[data-diff-jump]");
  const input = page.locator("[data-diff-jump-input]");
  const chooseOption = (name) => chooseDiffOption(page, changes, name);
  const focus = page.locator(":focus");
  const files = changes.locator("[data-git-file]");
  const diff = file.locator("[data-git-diff]");
  const toggle = file.locator("[data-git-diff-toggle]");
  await toggle.and(page.locator('[aria-expanded="true"]')).waitFor();
  const reviewed = file.locator("[data-diff-reviewed]");
  await reviewed.check();
  assert.equal(await layout.getAttribute("data-mode"), "auto");
  await collapse.and(page.locator('[data-action="collapse"]')).press("Enter");
  await collapse.and(page.locator('[data-action="expand"]')).waitFor();
  assert.equal(await files.locator('[data-git-diff-toggle][aria-expanded="true"]').count(), 0);
  await jump.press("Enter");
  await input.and(focus).press("Escape");
  await jump.and(focus).waitFor();
  await jump.press("Enter");
  await input.and(focus).fill("notes # current");
  await input.press("Enter");
  await toggle.and(focus).waitFor();
  await diff.locator('[data-diff-line="added"]').filter({ hasText: "Feature line thirty" }).waitFor();
  await diff.locator('[data-diff-layout="unified"]').first().waitFor();
  assert.ok(await reviewed.isChecked());
  await reviewed.uncheck();
  const comment = file.locator("[data-diff-comment]");
  await comment.press("Enter");
  const prompt = page.getByRole("dialog", { name: "Add file comment" });
  await prompt.getByRole("textbox", { name: "Comment" }).and(focus).press("Escape");
  await prompt.waitFor({ state: "hidden" });
  await comment.and(focus).waitFor();
  for (const mode of ["unified", "split"]) {
    await layout.press("Enter");
    await layout.and(page.locator(`[data-mode="${mode}"]`)).waitFor();
    await diff.locator(`[data-diff-layout="${mode}"]`).first().waitFor();
  }
  const left = diff.locator('[data-diff-side="before"]').first();
  const right = diff.locator('[data-diff-side="after"]').first();
  const [before, after] = await Promise.all([left.boundingBox(), right.boundingBox()]);
  assert.ok(before.x + before.width <= after.x + 1 && Math.abs(before.y - after.y) < 1);
  assert.ok(await right.evaluate((node) => node.scrollWidth > node.clientWidth));
  await wrap.press("Enter");
  await wrap.and(page.locator('[aria-pressed="true"]')).waitFor();
  await diff.locator('[data-diff-wrap="true"]').first().waitFor();
  assert.ok(await right.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  await wrap.press("Enter");
  await layout.press("Enter");
  await layout.and(page.locator('[data-mode="auto"]')).waitFor();
  const gap = diff.locator('[data-git-context-gap="1"]');
  await gap.waitFor();
  await chooseOption("fullFile");
  await gap.waitFor({ state: "hidden" });
  await chooseOption("fullFile");
  await gap.waitFor();
  const word = diff.locator("[data-diff-word]").first();
  await word.waitFor();
  await chooseOption("wordDiff");
  await word.waitFor({ state: "hidden" });
  await chooseOption("wordDiff");
  await word.waitFor();
  await chooseOption("preview");
  const preview = file.locator("[data-diff-preview]");
  await preview.getByRole("heading", { name: "Feature header" }).waitFor();
  assert.match(await preview.innerText(), /Line 15/);
  assert.doesNotMatch(await preview.innerText(), /Staged-only wording|Unstaged-only wording/);
  await chooseOption("preview");
  await preview.waitFor({ state: "hidden" });
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => { window.pilotCopiedPatch = text; };
  });
  try {
    await chooseOption("copy");
    await page.waitForFunction(() => Boolean(window.pilotCopiedPatch));
    const command = await page.evaluate(() => window.pilotCopiedPatch);
    assert.match(command, /git apply/);
    assert.match(command, /\+Feature line thirty/);
    assert.match(command, /GIT binary patch/);
    assert.doesNotMatch(command, /Staged-only wording|Unstaged-only wording/);
    await page.evaluate(() => { delete window.pilotCopiedPatch; });
    await file.locator("[data-diff-file-menu]").press("Enter");
    await page.locator('[data-diff-option="copy"]').press("Enter");
    await page.waitForFunction(() => Boolean(window.pilotCopiedPatch));
    const single = await page.evaluate(() => window.pilotCopiedPatch);
    assert.match(single, /\+Feature line thirty/);
    assert.equal(single.match(/^diff --git /gm)?.length, 1);
  } finally {
    await page.evaluate(() => {
      delete navigator.clipboard.writeText;
      delete window.pilotCopiedPatch;
    });
  }
  await collapse.and(page.locator('[data-action="collapse"]')).press("Enter");
  await collapse.and(page.locator('[data-action="expand"]')).press("Enter");
  await files.last().locator('[data-git-diff-toggle][aria-expanded="true"]').waitFor();
  assert.equal(await files.locator('[data-git-diff-toggle][aria-expanded="false"]').count(), 0);
}

export async function verifyGitComparison(page, window, app, project, alternate) {
  const git = (directory, ...args) => execFileSync("git", args, {
    cwd: directory, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  }).trim();
  const run = (...args) => git(project, ...args);
  const path = "资料/very-long-directory-name-for-the-desktop-review/notes # current.md";
  const pathParts = path.split("/");
  const notes = ["# Original header", ...Array.from({ length: 48 }, (_, index) => `Line ${index + 2}`)];
  notes[1] = "A long line shared by both revisions. ".repeat(6);
  const writeNotes = (lines) => writeFileSync(join(project, ...pathParts), lines.join("\n") + "\n");
  mkdirSync(join(project, ...pathParts.slice(0, -1)), { recursive: true });
  run("init", "-q", "--initial-branch=main");
  run("config", "user.name", "Pilot Desktop Test");
  run("config", "user.email", "pilot@example.invalid");
  run("config", "commit.gpgsign", "false");
  run("config", "core.autocrlf", "false");
  run("config", "core.quotePath", "false");
  writeNotes(notes);
  writeFileSync(join(project, "rename old.txt"), "The rename keeps this original content.\n");
  writeFileSync(join(project, "removed.txt"), "Removed from the feature branch.\n");
  writeFileSync(join(project, "binary.bin"), Buffer.from([0, 32, 40, 0]));
  run("add", ".");
  run("commit", "-qm", "Root review fixture");
  const root = run("rev-parse", "HEAD");
  writeFileSync(join(project, "main-only.txt"), "This base-only file is outside the comparison.\n");
  run("add", "main-only.txt");
  run("commit", "-qm", "Advance the base branch");
  run("update-ref", "refs/remotes/origin/main", "HEAD");
  run("switch", "-qc", "feature/review", root);
  notes[0] = "# Feature header";
  notes[29] = "Feature line thirty";
  writeNotes(notes);
  renameSync(join(project, "rename old.txt"), join(project, "rename new.txt"));
  unlinkSync(join(project, "removed.txt"));
  writeFileSync(join(project, "binary.bin"), Buffer.from([0, 64, 48, 0]));
  run("add", "-A");
  run("commit", "-qm", "Feature review fixture");
  run("worktree", "add", "-qb", "feature/alternate", alternate, root);
  writeFileSync(join(alternate, "alternate-only.txt"), "The second worktree introduces this line.\n");
  git(alternate, "add", "alternate-only.txt");
  git(alternate, "commit", "-qm", "Alternate worktree fixture");
  run("merge", "--no-ff", "-qm", "Merge alternate fixture", "feature/alternate");
  const emptyTree = run("mktree");
  run("branch", "unrelated", run("commit-tree", "-m", "Disconnected fixture", emptyTree));
  notes[39] = "Staged-only wording";
  writeNotes(notes);
  run("add", "--", path);
  notes[44] = "Unstaged-only wording";
  writeNotes(notes);

  const snapshot = (directory) => ({
    head: git(directory, "rev-parse", "HEAD"),
    status: git(directory, "status", "--porcelain=v1", "-z"),
    index: readFileSync(git(directory, "rev-parse", "--path-format=absolute", "--git-path", "index")),
    patch: git(directory, "diff", "--binary", "--no-ext-diff"),
  });
  const before = snapshot(project);
  const beforeAlternate = snapshot(alternate);
  const openProject = async (directory) => {
    await app.evaluate(({ dialog }, folder) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original;
        return { canceled: false, filePaths: [folder] };
      };
    }, directory);
    await page.evaluate(() => window.pi.sessionSelectProject("en"));
    await waitForProjectDraft(page, directory);
    await openReviewChanges(page);
  };
  const changes = page.locator("[data-git-changes]:visible");
  const scope = changes.locator("[data-changes-scope]");
  const picker = page.getByRole("dialog");
  const openPicker = async (kind) => {
    await scope.press("Enter");
    await page.locator(`[data-changes-range-option="compare-${kind}"]`).press("Enter");
    await picker.getByRole("searchbox").and(page.locator(":focus")).waitFor();
  };
  const choose = async (query, name) => {
    const search = picker.getByRole("searchbox");
    await search.fill(query);
    const choice = picker.getByRole("button", { name, exact: typeof name === "string" })
      .and(picker.locator("[data-git-comparison-option]"));
    await choice.waitFor();
    await search.press("ArrowDown");
    await choice.and(page.locator(":focus")).waitFor();
    await choice.press("Enter");
    await picker.waitFor({ state: "hidden" });
  };
  const checkFiles = async (expected) => {
    const files = changes.locator("[data-git-file]");
    await files.last().waitFor();
    assert.deepEqual(await files.evaluateAll((rows) => rows.map((row) => row.dataset.gitFile).sort()), expected.toSorted());
  };
  const row = (name) => changes.locator(`[data-git-file="${name}"]`);
  const showDiff = async (file, text) => {
    const toggle = file.locator("[data-git-diff-toggle]");
    await toggle.scrollIntoViewIfNeeded();
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.press("Enter");
    const diff = file.locator("[data-git-diff]");
    await diff.filter({ hasText: text }).waitFor();
    return diff;
  };
  const expandContext = async (diff, gapIndex, direction, line, text) => {
    const gap = diff.locator(`[data-git-context-gap="${gapIndex}"]`);
    const added = diff.locator(`[data-git-context-line="${line}"]`);
    await added.waitFor({ state: "hidden" });
    await gap.locator(`[data-git-context-expand="${direction}"]`).press("Enter");
    await added.filter({ hasText: text }).waitFor();
    return gap;
  };

  await page.evaluate(() => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
  });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await openProject(project);
  const staged = changes.locator('[data-git-area="staged"]').locator(`[data-git-file="${path}"]`);
  const unstaged = changes.locator('[data-git-area="unstaged"]').locator(`[data-git-file="${path}"]`);
  const stagedDiff = await showDiff(staged, "Staged-only wording");
  const unstagedDiff = await showDiff(unstaged, "Unstaged-only wording");
  const stagedHunk = stagedDiff.locator('[data-git-select-hunk="0"]');
  await stagedHunk.check();
  await expandContext(stagedDiff, 1, "forward", 45, "Line 45");
  assert.ok(await stagedHunk.isChecked());
  assert.doesNotMatch(await stagedDiff.innerText(), /Unstaged-only wording/);
  await expandContext(unstagedDiff, 0, "backward", 40, "Staged-only wording");
  assert.ok(await stagedHunk.isChecked());
  await changes.locator("[data-diff-jump]").press("Enter");
  const input = page.locator("[data-diff-jump-input]");
  await input.and(page.locator(":focus")).fill("notes # current");
  const matches = page.getByRole("listbox").getByRole("option");
  assert.equal(await matches.count(), 2);
  await input.press("ArrowDown");
  await matches.last().and(page.locator('[aria-selected="true"]')).waitFor();
  await input.press("Enter");
  await unstaged.locator("[data-git-diff-toggle]:focus").waitFor();
  await chooseDiffOption(page, changes, "preview");
  const stagedPreview = stagedDiff.locator("[data-diff-preview]");
  const worktreePreview = unstagedDiff.locator("[data-diff-preview]");
  await stagedPreview.filter({ hasText: "Staged-only wording" }).waitFor();
  assert.doesNotMatch(await stagedPreview.innerText(), /Unstaged-only wording/);
  await worktreePreview.filter({ hasText: "Unstaged-only wording" }).waitFor();
  assert.match(await worktreePreview.innerText(), /Staged-only wording/);
  await chooseDiffOption(page, changes, "preview");
  assert.ok(await stagedHunk.isChecked());
  await openPicker("branch");
  await picker.getByRole("searchbox").press("Escape");
  await picker.waitFor({ state: "hidden" });
  await scope.and(page.locator(":focus")).waitFor();
  await openPicker("branch");
  await choose("origin/main", "origin/main");
  const directory = (value) => changes.locator("[data-git-comparison-directory]").and(page.locator(`[title=${JSON.stringify(value)}]`));
  await directory(project).waitFor();
  await checkFiles([path, "alternate-only.txt", "binary.bin", "removed.txt", "rename new.txt"]);
  await changes.locator("[data-git-select-file]").waitFor({ state: "hidden" });
  await button(changes, "Preview commit").waitFor({ state: "hidden" });
  assert.match((await row(path).innerText()).replace(/\s/g, ""), /\+2[−-]2/);
  await verifyComparisonDiffControls(page, changes, row(path));
  const notesDiff = await showDiff(row(path), "Feature line thirty");
  await notesDiff.locator('[data-diff-line="added"]').filter({ hasText: "Feature line thirty" }).waitFor();
  assert.doesNotMatch(await notesDiff.innerText(), /Staged-only wording|Unstaged-only wording/);
  const gap = await expandContext(notesDiff, 1, "forward", 5, "Line 5");
  const collapse = gap.locator("[data-git-context-collapse]");
  await collapse.and(page.locator(":focus")).waitFor();
  await collapse.press("Enter");
  await notesDiff.locator('[data-git-context-line="5"]').waitFor({ state: "hidden" });
  await gap.locator('[data-git-context-expand="forward"]').and(page.locator(":focus")).waitFor();
  await notesDiff.locator('[data-diff-open-file-line="30"]').press("Enter");
  await page.locator('[data-reference-line="30"]').getByText("Feature line thirty", { exact: true }).waitFor();
  await openReviewChanges(page);
  await showDiff(row("binary.bin"), /Binary files/);
  await showDiff(row("removed.txt"), "Removed from the feature branch.");
  await showDiff(row("rename new.txt"), /rename from rename old\.txt/);

  await resize(page, window, narrow, 1.5);
  await waitForReviewTransition(page.locator('[data-review-layout][data-open="true"]'));
  const assertComparisonControlsFit = async () => {
    await assertFits(scope);
    await assertFits(changes.locator("[data-git-comparison-change]"));
    await assertFits(changes.locator("[data-diff-options]"));
    await assertFits(changes.locator("[data-diff-layout-toggle]"));
    await assertFits(changes.locator("[data-git-changes-tree-toggle]"));
  };
  await assertComparisonControlsFit();
  await openPicker("commit");
  await choose("Root review fixture", /Root review fixture/);
  await changes.getByText("Root commit compared with the empty tree", { exact: true }).waitFor();
  await assertComparisonControlsFit();
  await checkFiles([path, "binary.bin", "removed.txt", "rename old.txt"]);
  await changes.locator("[data-git-comparison-change]").press("Enter");
  await picker.getByRole("searchbox").and(page.locator(":focus")).waitFor();
  await choose("Merge alternate fixture", /Merge alternate fixture/);
  await changes.getByText("Merge commit compared with its first parent", { exact: true }).waitFor();
  await checkFiles(["alternate-only.txt"]);
  await openPicker("branch");
  await choose("unrelated", "unrelated");
  await changes.getByRole("alert").filter({ hasText: "The current branch and base branch have no common ancestor." }).waitFor();

  await resize(page, window, wide);
  await openProject(alternate);
  await openPicker("branch");
  await choose("main", "main");
  await directory(alternate).waitFor();
  await checkFiles(["alternate-only.txt"]);
  await openProject(project);
  if (await scope.getAttribute("data-changes-range") !== "live") await selectChangesScope(page, "Uncommitted");
  await staged.waitFor();
  await unstaged.waitFor();
  assert.deepEqual(snapshot(project), before);
  assert.deepEqual(snapshot(alternate), beforeAlternate);
}

async function verifyLiveDiffLayout(page, window, amended) {
  const review = page.locator('[data-review-layout][data-open="true"]');
  const scope = review.locator("[data-changes-scope]");
  const toolbar = review.locator("[data-git-changes-toolbar][data-review-page-toolbar]");
  const scroll = review.locator("[data-git-changes-scroll]");
  const fullWidth = review.locator("[data-review-full-width]");
  const path = "module/" + amended;
  const staged = scroll.locator(`[data-git-area="staged"] [data-git-file="${path}"]`);
  const unstaged = scroll.locator(`[data-git-area="unstaged"] [data-git-file="${path}"]`);
  const stagedDiff = staged.locator("[data-git-diff]");
  const worktreeDiff = unstaged.locator("[data-git-diff]");
  const worktreeToggle = unstaged.locator("[data-git-diff-toggle]");

  await fullWidth.press("Enter");
  await review.and(page.locator('[data-review-layout="full"]')).waitFor();
  await waitForReviewTransition(review);
  await assertReviewToolbarOrder(toolbar);
  assert.equal(await toolbar.locator("[data-review-page-context]").locator("[data-changes-scope]").count(), 1);
  if ((await worktreeToggle.getAttribute("aria-expanded")) === "false") await worktreeToggle.press("Enter");
  await stagedDiff.locator('[data-diff-line="added"]').filter({ hasText: "New item A" }).waitFor();
  const added = worktreeDiff.locator('[data-diff-line="added"]').filter({ hasText: "Worktree-only item" });
  await added.waitFor();
  await scroll.evaluate((node) => { node.scrollTop = 0; });
  const [toolbarBounds, stagedBounds, worktreeBounds] = await Promise.all([
    toolbar.boundingBox(), stagedDiff.boundingBox(), worktreeDiff.boundingBox(),
  ]);
  assert.ok(toolbarBounds.y + toolbarBounds.height <= stagedBounds.y + 1);
  assert.ok(stagedBounds.y + stagedBounds.height <= worktreeBounds.y + 1, "Both diffs should be inline and ordered vertically");

  await selectChangesScope(page, "Staged");
  await staged.waitFor();
  await unstaged.waitFor({ state: "hidden" });
  await selectChangesScope(page, "Unstaged");
  await unstaged.waitFor();
  await staged.waitFor({ state: "hidden" });
  await selectChangesScope(page, "Uncommitted");
  await stagedDiff.waitFor();
  await added.waitFor();
  const removed = scroll.locator('[data-git-file="module/obsolete.txt"]');
  const removedToggle = removed.locator("[data-git-diff-toggle]");
  if ((await removedToggle.getAttribute("aria-expanded")) === "false") await removedToggle.press("Enter");
  const removedLine = removed.locator('[data-diff-line="removed"]').filter({ hasText: "Obsolete value" });
  await removedLine.waitFor();

  const tree = review.locator("[data-git-changes-tree]");
  const treeToggle = toolbar.locator("[data-git-changes-tree-toggle][data-review-page-tree-toggle]");
  const filter = tree.getByRole("searchbox", { name: "Filter files", exact: true });
  if (!(await tree.isVisible())) {
    await treeToggle.press("Enter");
    await filter.and(page.locator(":focus")).waitFor();
  }
  assert.equal(await treeToggle.getAttribute("aria-expanded"), "true");
  await assertFits(filter);
  const stagedEntry = tree.locator(`[data-git-tree-area="staged"][data-git-tree-file="${path}"]`);
  const moduleFolder = tree.locator('[data-git-tree-directory="module"]').first();
  await moduleFolder.and(page.locator('[aria-expanded="true"]')).waitFor();
  await stagedEntry.waitFor();
  await moduleFolder.press("Enter");
  await stagedEntry.waitFor({ state: "hidden" });
  assert.equal(await moduleFolder.getAttribute("aria-expanded"), "false");
  await moduleFolder.press("Enter");
  await stagedEntry.waitFor();
  await filter.fill(amended);
  const treeFiles = tree.locator("[data-git-tree-file]");
  await tree.locator('[data-git-tree-file="module/obsolete.txt"]').waitFor({ state: "hidden" });
  const actualOrder = await treeFiles.evaluateAll((elements) => elements.map((row) => [row.dataset.gitTreeArea, row.dataset.gitTreeFile]));
  assert.deepEqual(actualOrder, [["staged", path], ["unstaged", path]]);
  const [scrollBounds, treeBounds] = await Promise.all([scroll.boundingBox(), tree.boundingBox()]);
  assert.ok(treeBounds.x >= scrollBounds.x + scrollBounds.width - 1, "The file navigator should be right of the diffs");
  const worktreeEntry = tree.locator(`[data-git-tree-area="unstaged"][data-git-tree-file="${path}"]`);
  await filter.clear();
  await removedLine.waitFor();
  const canScroll = await scroll.evaluate((node) => {
    node.scrollTop = 0;
    return node.scrollHeight > node.clientHeight;
  });
  assert.ok(canScroll, "The unfiltered fixture should overflow the diff viewport");
  await worktreeEntry.press("Enter");
  await worktreeToggle.and(page.locator(":focus")).waitFor();
  const position = await worktreeToggle.evaluate((node) => {
    const viewport = node.closest("[data-git-changes-scroll]");
    const bounds = viewport.getBoundingClientRect();
    const header = node.getBoundingClientRect();
    return { scrollTop: viewport.scrollTop, visible: header.top >= bounds.top - 1 && header.bottom <= bounds.bottom + 1 };
  });
  assert.ok(position.scrollTop > 0 && position.visible, "The navigator should scroll the requested heading into view");

  const fileLine = button(worktreeDiff, "Open line 4 in file tab");
  await fileLine.focus();
  const scrollTop = await scroll.evaluate((node) => node.scrollTop);
  await fileLine.press("Enter");
  await review.locator(`[data-review-file="${amended}"][aria-selected="true"]`).waitFor();
  await review.locator('[data-reference-line="4"]').getByText("Worktree-only item", { exact: true }).waitFor();
  await review.locator('[data-review-tab="changes"]').press("Enter");
  await stagedDiff.waitFor();
  await added.waitFor();
  assert.ok(Math.abs((await scroll.evaluate((node) => node.scrollTop)) - scrollTop) <= 1);

  await resize(page, window, narrow, 1.5);
  await review.and(page.locator('[data-review-layout="overlay"]')).waitFor();
  await assertFits(scope);
  await assertFits(treeToggle);
  if (!(await tree.isVisible())) await treeToggle.press("Enter");
  await filter.fill(amended);
  await worktreeEntry.press("Enter");
  await worktreeToggle.and(page.locator(":focus")).waitFor();
  await tree.waitFor({ state: "hidden" });
  await worktreeDiff.locator('[data-diff-layout="unified"]').first().waitFor();
  await resize(page, window, wide);
  await review.and(page.locator('[data-review-layout="full"]')).waitFor();
  if (!(await tree.isVisible())) await treeToggle.press("Enter");
  await filter.clear();
  await treeToggle.press("Enter");
  await tree.waitFor({ state: "hidden" });
  await fullWidth.press("Enter");
  await review.and(page.locator('[data-review-layout="split"]')).waitFor();
}

export async function verifyGitAnnotations(page, window, app, model, repository) {
  const project = join(repository, "module");
  mkdirSync(project);
  const git = (...args) => execFileSync("git", args, {
    cwd: repository, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const amended = "notes # current.txt";
  const amendedText = "Header\nNew item A\nNew item B\nFooter\n";
  const deleted = "obsolete.txt";
  const existingDraft = "Keep this original instruction.";
  const firstComment = "Keep the revised lines together.";
  const secondComment = "Explain why the old entry was removed.";
  git("init", "-q", "--initial-branch=main");
  git("config", "user.name", "Pilot Desktop Test");
  git("config", "user.email", "pilot@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  writeFileSync(join(project, amended), "Header\nOld item\nFooter\n");
  writeFileSync(join(project, deleted), "Previous setting\nObsolete value\nRetired help\n" + "Retired documentation\n".repeat(40));
  git("add", ".");
  git("commit", "-qm", "Baseline for diff comments");
  writeFileSync(join(project, amended), amendedText);
  unlinkSync(join(project, deleted));
  const before = git("status", "--porcelain=v1");

  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, project);
  const opened = await page.evaluate(() => window.pi.sessionSelectProject("en"));
  assert.equal(opened.draftWorkingDirectory, project);
  await editor(page).fill(existingDraft);
  await page.waitForFunction(async ([composerId, draft]) => {
    const current = await window.pi.getSnapshot();
    return !current.sessionId && current.composerId === composerId &&
      current.composerDraft.join("") === draft;
  }, [opened.composerId, existingDraft]);

  const openComment = async (path, locale) => {
    await openReviewChanges(page);
    const review = page.locator('[data-review-layout][data-open="true"]');
    await waitForReviewTransition(review);
    const file = review.locator('[data-git-file="module/' + path + '"]');
    const toggle = file.locator("[data-git-diff-toggle]");
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    const trigger = button(file, locale === locales[1] ? "Comment on lines…" : "批注行…");
    await trigger.and(page.locator('button:not([aria-disabled="true"])')).waitFor();
    await trigger.click();
    const dialog = page.getByRole("dialog", {
      name: locale === locales[1] ? "Add diff comment" : "添加差异批注",
      exact: true,
    });
    await dialog.waitFor();
    return { trigger, dialog };
  };
  let current = locales[1];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const { trigger, dialog } = await openComment(amended, locale).catch((cause) => {
          throw new Error(
            "Open the diff comment at " + size.width + " × " + size.height +
              ", zoom " + zoom + ", " + locale.lang + ", " + theme,
            { cause },
          );
        });
        const line = dialog.locator("[data-git-annotation-row][tabindex='0']");
        await line.and(page.locator(":focus")).waitFor();
        await assertFits(dialog);
        await assertFits(button(dialog, locale === locales[1] ? "Save comment" : "保存批注"));
        contrast = Math.min(contrast, await minimumTextContrast(dialog, "h2, p, label"));
        await line.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await trigger.and(page.locator(":focus")).waitFor();
        await trigger.press("Escape");
        await page.locator("[data-review-layout]").waitFor({ state: "hidden" });
      }
    }
  }
  assert.ok(contrast >= 4.5, "Diff comment text must meet text contrast requirements");
  console.log("Diff comment text minimum contrast " + contrast.toFixed(2) + ":1");

  const en = locales[1];
  await selectAppearance(page, current, en, "light");
  await resize(page, window, wide);
  await openReviewChanges(page);
  git("add", "module/" + amended);
  writeFileSync(join(project, amended), amendedText.replace("Footer", "Worktree-only item\nFooter"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const file = page.locator('[data-git-area="staged"] [data-git-file="module/' + amended + '"]');
  const fileToggle = file.locator("[data-git-diff-toggle]");
  const fileSelection = file.locator("[data-git-select-file]");
  await fileSelection.waitFor();
  if ((await fileToggle.getAttribute("aria-expanded")) === "true") await fileToggle.press("Enter");
  await fileSelection.press("Space");
  await fileSelection.and(file.getByRole("checkbox", { checked: true })).waitFor();
  assert.equal(await fileToggle.getAttribute("aria-expanded"), "false");
  await fileToggle.press("Enter");
  assert.equal(await fileToggle.getAttribute("aria-expanded"), "true");
  await fileSelection.and(file.getByRole("checkbox", { checked: true })).waitFor();
  await fileSelection.press("Space");
  await fileSelection.and(file.getByRole("checkbox", { checked: false })).waitFor();
  assert.equal(await fileToggle.getAttribute("aria-expanded"), "true");
  await verifyLiveDiffLayout(page, window, amended);
  writeFileSync(join(project, amended), amendedText);
  git("restore", "--staged", "--", "module/" + amended);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await file.waitFor({ state: "hidden" });
  const refreshed = page.locator('[data-git-area="unstaged"] [data-git-file="module/' + amended + '"]');
  await refreshed.locator('[data-diff-line="removed"]').filter({ hasText: "Old item" }).waitFor();
  const add = async (path, comment, select) => {
    const { trigger, dialog } = await openComment(path, en);
    await select(dialog);
    await dialog.getByRole("textbox", { name: "Comment", exact: true }).fill(comment);
    await button(dialog, "Save comment").press("Enter");
    await dialog.waitFor({ state: "hidden" });
    await trigger.and(page.locator(":focus")).waitFor();
  };
  await add(amended, "Earlier wording", async dialog => {
    await button(dialog, "Select old line 2").click();
    await button(dialog, "Select new line 3").click({ modifiers: ["Shift"] });
    assert.equal(await dialog.locator("[data-git-annotation-row][aria-pressed='true']").count(), 3);
    await dialog.getByText("Old lines 2", { exact: true }).waitFor();
    await dialog.getByText("New lines 2–3", { exact: true }).waitFor();
  });
  await add(deleted, secondComment, async dialog => {
    const firstLine = button(dialog, "Select old line 1");
    await firstLine.and(page.locator(":focus")).waitFor();
    await firstLine.press("Shift+ArrowDown");
    await dialog.getByText("Old lines 1–2", { exact: true }).waitFor();
  });
  await add(deleted, "Remove this draft comment", async () => {});
  await button(page, "Review comments (3)…").click();
  const queue = page.getByRole("dialog", { name: "Diff comments" });
  await assertFits(queue);
  await button(queue, "Remove comment 3").click();
  await button(queue, "Edit comment 1").click();
  await queue.getByRole("textbox", { name: "Comment", exact: true }).fill(firstComment);
  await button(queue, "Save comment").click();
  await queue.getByText(firstComment, { exact: true }).waitFor();
  await assertFits(button(queue, "Add to draft"));
  await button(queue, "Add to draft").click();
  await queue.waitFor({ state: "hidden" });
  await editor(page).and(page.locator(":focus")).waitFor();
  await editor(page).getByText(amended + ":2–3", { exact: true }).waitFor();
  await editor(page).getByText(deleted + ":1–2", { exact: true }).waitFor();
  assert.ok((await editor(page).innerText()).startsWith(existingDraft));
  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(snapshot.sessionId, null);
  assert.equal(snapshot.composerId, opened.composerId);
  assert.equal(snapshot.composerDraft.filter(part => typeof part !== "string").length, 2);

  await page.reload();
  await editor(page).getByText(amended + ":2–3", { exact: true }).waitFor();
  await editor(page).press("Enter");
  const reply = await model.nextCompletion();
  const user = reply.input.messages.filter(message => message.role === "user");
  assert.equal(user.length, 1);
  const prompt = JSON.stringify(user[0].content);
  assert.ok(prompt.includes(existingDraft) && prompt.includes(firstComment) && prompt.includes(secondComment));
  assert.match(prompt, /old \\"notes # current\.txt\\" lines 2/);
  assert.match(prompt, /new \\"notes # current\.txt\\" lines 2–3/);
  assert.match(prompt, /old \\"obsolete\.txt\\" lines 1–2/);
  assert.ok(prompt.includes("- Old item") && prompt.includes("+ New item B") && prompt.includes("- Obsolete value"));
  assert.ok(!prompt.includes("Remove this draft comment") && !prompt.includes("module/notes"));
  reply.write({ content: "Received both diff comments." });
  reply.finish();
  await page.getByText("Received both diff comments.", { exact: true }).waitFor();
  const cite = page.getByRole("button", { name: amended + ":2–3", exact: true });
  await cite.click();
  await page.locator("[data-reference-line='2']").getByText("New item A", { exact: true }).waitFor();
  assert.equal(git("status", "--porcelain=v1"), before);
  const result = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(result.sessionId && result.messages.filter(message => message.role === "user").length === 1);
  return { project, amended };
}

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
  const result = await page.waitForFunction(async (title) => {
    const snapshot = await window.pi.getSnapshot();
    const session = snapshot.sessions.find(({ id }) => id === snapshot.sessionId);
    return session?.title === title ? session : false;
  }, title);
  return result.jsonValue();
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
  await page.waitForFunction(async () => (await window.pi.getSnapshot()).activeRuns.length === 0);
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
  await page.waitForFunction(async () => !(await window.pi.getSnapshot()).sessionId);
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
  await page.waitForFunction(async () => !(await window.pi.getSnapshot()).sessionId);
  await page.evaluate(async modelId => {
    const { composerId } = await window.pi.getSnapshot();
    await window.pi.sessionUpdateSettings(composerId, { model: { providerId: "primary-model-fixture", modelId } });
  }, model.visionModelId);
  await send(page, "Use this chat model");
  const reply = await model.nextCompletion();
  assert.equal(reply.input.model, model.visionModelId);
  reply.write({ content: "Reply using this chat model." });
  reply.finish();
  await page.waitForFunction(async () => {
    const snapshot = await window.pi.getSnapshot();
    return snapshot.sessions.some(session => session.id === snapshot.sessionId && session.titleGenerated);
  });
  assert.ok(model.titles.some(title => title.user === "Use this chat model" && title.model === model.visionModelId));
}

const desktopPlugin = "desktop-workflow";
const desktopSkill = "Desktop plugin skill";
const desktopTemplate = "/prompt-desktop-workflow-review";
const desktopMcp = desktopPlugin + " / fixture";

function writePluginVersion(fixture, version) {
  const { root, marker } = fixture;
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({
    name: desktopPlugin, version, commands: "./commands",
  }));
  writeFileSync(join(root, "scripts", "fixture.cjs"), [
    'const { writeFileSync } = require("node:fs");',
    'const { createInterface } = require("node:readline");',
    "const version = " + JSON.stringify(version) + ";",
    "writeFileSync(" + JSON.stringify(marker) + ", JSON.stringify({ version, pid: process.pid }));",
    'createInterface({ input: process.stdin }).on("line", (line) => {',
    "  const request = JSON.parse(line);",
    '  if (!Object.hasOwn(request, "id")) return;',
    "  const results = {",
    "    initialize: { protocolVersion: request.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Pilot Fixture', version } },",
    "    'tools/list': { tools: [{ name: 'fixture_status', description: 'Read plugin fixture status', inputSchema: { type: 'object', properties: {} } }] },",
    "    'tools/call': { content: [{ type: 'text', text: 'Plugin fixture version ' + version }] },",
    "  };",
    '  console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: results[request.method] ?? {} }));',
    "});",
  ].join("\n"));
  execFileSync("git", ["-c", "core.autocrlf=false", "add", "--all"], { cwd: root });
  execFileSync("git", [
    "-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "-qm", "Fixture version " + version,
  ], { cwd: root });
}

function preparePluginFixture(fixture) {
  const { root, archive } = fixture;
  execFileSync("git", ["init", "-q", "--template=", root]);
  for (const folder of [".claude-plugin", "commands", "hooks", "skills/check", "scripts"])
    mkdirSync(join(root, folder), { recursive: true });
  writeFileSync(join(root, "skills", "check", "SKILL.md"),
    "---\nname: " + desktopSkill + "\ndescription: Read the plugin fixture.\n---\nReview the fixture.");
  writeFileSync(join(root, "commands", "review.md"), "Review $ARGUMENTS with the desktop plugin.");
  writeFileSync(join(root, "hooks", "hooks.json"), "{}");
  const launch = "\u0024{CLAUDE_PLUGIN_ROOT}/scripts/fixture.cjs";
  writeFileSync(join(root, ".mcp.json"), JSON.stringify({
    mcpServers: { fixture: { command: process.execPath, args: [launch] } },
  }));
  writePluginVersion(fixture, "1.0.0");
  execFileSync("git", [
    "archive", "--format=zip", "--prefix=workflow/", "--output=" + archive, "HEAD",
  ], { cwd: root });
}

async function enableDesktopPlugin(page, fixture, id, version) {
  const plugins = await page.evaluate((id) => window.pi.toggleImportedPlugin(id, true), id);
  assert.equal(plugins.find((plugin) => plugin.id === id)?.enabled, "all");
  const servers = await page.evaluate(() => window.pi.mcpList());
  const server = servers.find(({ name }) => name === desktopMcp);
  assert.equal(server?.status, "connected", server?.error);
  const processInfo = JSON.parse(readFileSync(fixture.marker, "utf8"));
  assert.equal(processInfo.version, version);
  process.kill(processInfo.pid, 0);
  return processInfo.pid;
}

export async function verifyPluginPackages(page, model, fixture) {
  preparePluginFixture(fixture);
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "plugin-fixture", kind: "openai-compatible", name: "Plugin fixture", baseUrl, modelId }],
      activeProviderId: "plugin-fixture",
    });
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const source = { kind: "git", location: pathToFileURL(fixture.root).href };
  for (const localSource of [source, { kind: "directory", location: fixture.root }, { kind: "zip", location: fixture.archive }]) {
    const preview = await page.evaluate((input) => window.pi.previewPluginPackage(input), localSource);
    assert.equal(preview.name, desktopPlugin);
    assert.ok(preview.skills.includes(desktopSkill));
    assert.ok(preview.scripts.includes("scripts/fixture.cjs"));
    assert.ok(preview.unsupported.length > 0);
  }
  const preview = await page.evaluate((input) => window.pi.previewPluginPackage(input), source);
  assert.equal(preview.version, "1.0.0");
  assert.match(preview.revision, /^[a-f0-9]{40}$/);
  assert.ok(preview.servers.some(({ args }) => args.includes("${CLAUDE_PLUGIN_ROOT}/scripts/fixture.cjs")));
  assert.ok(!existsSync(fixture.marker));
  const [plugin] = await page.evaluate(({ source, token }) =>
    window.pi.installPluginPackage(source, token), { source, token: preview.token });
  assert.equal(plugin.enabled, "none");
  assert.ok(!existsSync(fixture.marker));
  assert.deepEqual(await page.evaluate(async () => {
    const { settings, composerId } = await window.pi.getSnapshot();
    return {
      templates: settings.pluginPromptTemplates,
      services: (await window.pi.mcpList()).map(({ status }) => status),
      skills: (await window.pi.skillsList(composerId)).map(({ enabled }) => enabled),
    };
  }), { templates: [], services: ["disabled"], skills: [false] });

  const pid = await enableDesktopPlugin(page, fixture, plugin.id, "1.0.0");
  await page.keyboard.press("Control+l");
  await chooseSlash(page, desktopTemplate);
  const parameters = page.getByRole("dialog", { name: "Fill template parameters" });
  await parameters.getByRole("textbox", { name: "arguments", exact: true }).fill("the fixture");
  await button(parameters, "Insert into draft").press("Enter");
  await parameters.waitFor({ state: "hidden" });
  await page.waitForFunction(() =>
    document.querySelector("[data-composer-editor]")?.innerText === "Review the fixture with the desktop plugin.",
  );
  await editor(page).press("Enter");
  const request = await model.nextCompletion();
  assert.match(request.input.messages.find(({ role }) => role === "system").content, /Desktop plugin skill/);
  const tool = request.input.tools.find(({ function: entry }) => entry.description === "Read plugin fixture status");
  assert.ok(tool, "The agent should receive the installed plugin's MCP tool");
  sendTool(request, "plugin-fixture-call", tool.function.name, {});
  await button(page.locator("[data-permission-card]"), "Allow once").press("Enter");
  const response = await model.nextCompletion();
  assert.match(JSON.stringify(response.input.messages.find(({ role }) => role === "tool")), /Plugin fixture version 1\.0\.0/);
  response.write({ content: "Verified the plugin fixture." });
  response.finish();
  await page.waitForFunction(async () => (await window.pi.getSnapshot()).activeRuns.length === 0);

  const unchanged = await page.evaluate((id) => window.pi.previewPluginPackage(id), plugin.id);
  assert.equal(unchanged.current, true);
  writePluginVersion(fixture, "2.0.0");
  const oldPreview = await page.evaluate((id) => window.pi.previewPluginPackage(id), plugin.id);
  assert.equal(oldPreview.version, "2.0.0");
  assert.ok(oldPreview.previous?.changes.some(({ path, kind, before, after }) =>
    path === "scripts/fixture.cjs" && kind === "modified" && before && after));
  writePluginVersion(fixture, "3.0.0");
  await assert.rejects(page.evaluate(({ id, token }) => window.pi.installPluginPackage(id, token),
    { id: plugin.id, token: oldPreview.token }));
  const freshPreview = await page.evaluate((id) => window.pi.previewPluginPackage(id), plugin.id);
  assert.equal(freshPreview.version, "3.0.0");
  const [updated] = await page.evaluate(({ id, token }) => window.pi.installPluginPackage(id, token),
    { id: plugin.id, token: freshPreview.token });
  assert.equal(updated.id, plugin.id);
  assert.equal(updated.version, "3.0.0");
  assert.equal(updated.enabled, "none");
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  assert.equal(JSON.parse(readFileSync(fixture.marker, "utf8")).version, "1.0.0");
}

export async function verifyRestoredPluginPackages(page, fixture, profile) {
  const [plugin] = await page.evaluate(() => window.pi.importedPlugins());
  assert.equal(plugin.version, "3.0.0");
  assert.equal(plugin.enabled, "none");
  const pid = await enableDesktopPlugin(page, fixture, plugin.id, "3.0.0");
  await openSettings(page, locales[1], "Skills");
  await page.getByRole("switch", { name: desktopSkill, checked: true }).waitFor();
  await openSettings(page, locales[1], "MCP servers");
  await page.getByRole("switch", { name: "Enable " + desktopMcp, checked: true }).waitFor();
  assert.deepEqual(await page.evaluate((id) => window.pi.uninstallPlugin(id), plugin.id), []);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  for (const name of ["imported-plugins", "imported-plugin-data", "skills"])
    assert.deepEqual(readdirSync(join(profile, name)), []);
  assert.deepEqual(await page.evaluate(async () => {
    const { composerId, settings } = await window.pi.getSnapshot();
    return [settings.pluginPromptTemplates, await window.pi.mcpList(), await window.pi.skillsList(composerId)];
  }), [[], [], []]);
  assert.ok(existsSync(join(fixture.root, "scripts", "fixture.cjs")));
}

function discoveryLabels(locale) {
  return locale === locales[1]
    ? {
        market: "Extensions Marketplace", skills: "Skills",
        query: "Search MCP servers by name",
        manageSources: "Manage sources…", sources: "Manage sources",
        configure: "Preview MCP installation", previewMcp: "Preview install…",
      }
    : {
        market: "扩展市场", skills: "技能",
        query: "按名称搜索 MCP 服务",
        manageSources: "管理来源…", sources: "管理来源",
        configure: "预览安装 MCP 服务", previewMcp: "预览安装…",
      };
}

const customRegistry = "https://registry.marketplace.example.test/v0.1/servers";
const discoveryHeaderSecret = "Bearer pilot-marketplace-header-fixture";
const discoveryEnvSecret = "pilot-marketplace-env-fixture";
const discoveryRegistrySecret = "pilot-private-registry-default";
const standaloneSkill = "fixture-standalone";

function writeDiscoveryMarket(root) {
  execFileSync("git", ["init", "-q", "--template=", root]);
  const standalone = join(root, "skills", standaloneSkill);
  mkdirSync(join(standalone, "scripts"), { recursive: true });
  writeFileSync(join(standalone, "SKILL.md"), "---\nname: " + standaloneSkill + "\ndescription: Verify the marketplace skill.\n---\nFixture instructions.\n");
  writeFileSync(join(standalone, "reference.md"), "Fixture skill reference.\n");
  writeFileSync(join(standalone, "scripts", "fixture.cjs"), 'console.log("Marketplace fixture");\n');
  execFileSync("git", ["-c", "core.autocrlf=false", "add", "--all"], { cwd: root });
  execFileSync("git", [
    "-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid", "-c", "commit.gpgSign=false",
    "commit", "-qm", "Add discovery marketplace fixture",
  ], { cwd: root });
}

async function mockDiscoverySources(app, root) {
  await app.evaluate(({ session }, { remote, customRegistry, standaloneSkill, discoveryRegistrySecret }) => {
    const gitConfigIndex = Number(process.env.GIT_CONFIG_COUNT ?? "0");
    process.env["GIT_CONFIG_KEY_" + gitConfigIndex] = "url." + remote + ".insteadOf";
    process.env["GIT_CONFIG_VALUE_" + gitConfigIndex] = "https://github.com/Fixture/skills.git";
    process.env.GIT_CONFIG_COUNT = String(gitConfigIndex + 1);
    const partition = session.fromPartition("pilot-network", { cache: false });
    const original = partition.fetch.bind(partition);
    const receipts = { searches: [], skills: [], connections: [] };
    globalThis.pilotDiscoveryReceipts = receipts;
    partition.fetch = async (request, options) => {
      const url = new URL(typeof request === "string" ? request : request.url ?? request.href);
      if (url.hostname === "skills.sh" && url.pathname === "/api/search") {
        const query = url.searchParams.get("q");
        receipts.skills.push(query);
        const skills = query === standaloneSkill
          ? [{ id: "Fixture/skills/" + standaloneSkill, name: standaloneSkill, source: "Fixture/skills", installs: 10 }]
          : [];
        return Response.json({ skills });
      }
      if (url.hostname.endsWith(".discovery.example.test")) {
        receipts.connections.push(url.href);
        return new Response(null, { status: 503 });
      }
      if (!["registry.modelcontextprotocol.io", new URL(customRegistry).hostname].includes(url.hostname))
        return original(request, options);
      const query = url.searchParams.get("search");
      const cursor = url.searchParams.get("cursor");
      receipts.searches.push({ hostname: url.hostname, path: url.pathname, query, cursor, version: url.searchParams.get("version"),
        credentials: options.credentials });
      if (query === "broken") return new Response(null, { status: 503 });
      if (url.hostname === new URL(customRegistry).hostname) return Response.json({
        servers: [{ server: {
          name: "io.github.Fixture/team",
          title: "Team Registry fixture",
          version: "1.0.0",
          remotes: [{ type: "streamable-http", url: "https://team-registry.discovery.example.test/mcp" }],
        } }],
      });
      if (cursor === "next:1") return Response.json({
        servers: [{ server: { name: "io.github.Fixture/legacy", title: "Legacy fixture", version: "1.0.0",
          remotes: [{ type: "sse", url: "https://legacy.discovery.example.test/sse" }] } }],
      });
      return Response.json({
        servers: [
          { server: { name: "io.github.Fixture/http", title: "HTTP discovery fixture", description: "Fixture for review", version: "1.2.3",
            repository: { url: "https://github.com/Fixture/discovery" },
            remotes: [{ type: "streamable-http", url: "https://{tenant}.discovery.example.test/mcp",
              headers: [
                { name: "Authorization", description: "Access key for the fixture server.", isSecret: true,
                  isRequired: true, default: discoveryRegistrySecret },
                { name: "X-Fixture-Mode", description: "Fixture request mode.", default: "demo" },
              ] }] } },
          { server: { name: "io.github.Fixture/stdio", title: "Stdio discovery fixture", version: "2.0.0",
            packages: [{ registryType: "npm", identifier: "@fixture/discovery", version: "2.0.0",
              transport: { type: "stdio" }, environmentVariables: [
                { name: "FIXTURE_MODE", description: "Fixture process mode.", default: "demo", choices: ["demo", "analysis"] },
                { name: "FIXTURE_RETRIES", format: "number", default: "2" },
                { name: "FIXTURE_TOKEN", description: "Access key for the fixture process.", isSecret: true, isRequired: true },
              ] }] } },
          { server: { name: "io.github.Fixture/multiple", title: "Multiple connections fixture", version: "3.0.0",
            remotes: [
              { type: "streamable-http", url: "https://multiple.discovery.example.test/mcp",
                headers: [{ name: "X-Switch-Token", isSecret: true, isRequired: true }] },
              { type: "streamable-http", url: "https://private.discovery.example.test/mcp?token={token}",
                variables: { token: { isSecret: true, default: discoveryRegistrySecret } } },
            ],
            packages: [
              { registryType: "npm", identifier: "@fixture/discovery-alternate", version: "3.0.0", transport: { type: "stdio" } },
              { registryType: "npm", identifier: "@fixture/discovery-unsafe", version: "3.0.0", transport: { type: "stdio" },
                packageArguments: [{ type: "named", name: "--token", isSecret: true, isRequired: true, default: discoveryRegistrySecret }] },
            ] } },
        ],
        metadata: { nextCursor: "next:1" },
      });
    };
  }, { remote: pathToFileURL(root).href, customRegistry, standaloneSkill, discoveryRegistrySecret });
}

async function selectMarketplaceTab(page, name) {
  await page.getByRole("tab", { name, exact: true }).click();
  await page.getByRole("tab", { name, exact: true, selected: true }).waitFor();
}

async function discoveredSkills(page) {
  return page.evaluate(async () => {
    const { composerId } = await window.pi.getSnapshot();
    return (await window.pi.skillsList(composerId)).map(({ name }) => name).sort();
  });
}

export async function verifyDiscovery(page, window, app, root) {
  writeDiscoveryMarket(root);
  await mockDiscoverySources(app, root);
  const en = locales[1];
  let locale = locales[0];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const next of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, locale, next, theme);
        locale = next;
        const labels = discoveryLabels(locale);
        const shortcut = page.locator("[data-marketplace-shortcut]");
        assert.equal(await shortcut.getAttribute("aria-label"), labels.market);
        await shortcut.press("Enter");
        await page.getByRole("heading", { name: labels.market, exact: true }).waitFor();
        assert.equal(await page.getByRole("tab", { name: /^(Plugins|插件)$/ }).count(), 0);
        await selectMarketplaceTab(page, labels.skills);
        const skillQuery = page.locator("#skill-marketplace-query");
        await skillQuery.scrollIntoViewIfNeeded();
        await assertFits(skillQuery);
        await selectMarketplaceTab(page, "MCP");
        const registry = page.locator('[data-discovery="mcp"]');
        const sourcesTrigger = button(registry, labels.manageSources);
        await sourcesTrigger.press("Enter");
        const sources = page.getByRole("dialog", { name: labels.sources, exact: true });
        await assertFits(sources);
        await page.keyboard.press("Escape");
        await sources.waitFor({ state: "hidden" });
        await sourcesTrigger.and(page.locator(":focus")).waitFor();
        const query = registry.getByRole("searchbox", { name: labels.query });
        await button(registry, locale === en ? "Search" : "搜索").and(page.locator(":enabled")).waitFor();
        await query.scrollIntoViewIfNeeded();
        await assertFits(query);
        await query.fill("fixture");
        await query.press("Enter");
        const http = registry.locator('[data-registry-entry="io.github.Fixture/http"]');
        await http.waitFor();
        const grid = registry.locator("[data-marketplace-grid]");
        const columns = await grid.evaluate((element) =>
          getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length,
        );
        if (size === wide) assert.ok(columns > 1, "The wide market shows multiple columns");
        if (zoom === 1.5) assert.equal(columns, 1, "The zoomed narrow market has one column");
        await button(http, labels.previewMcp).press("Enter");
        const edit = page.getByRole("dialog", { name: labels.configure });
        await assertFits(edit);
        contrast = Math.min(contrast, await minimumTextContrast(edit, "h2, p, label"));
        await page.keyboard.press("Escape");
        await edit.waitFor({ state: "hidden" });
        await button(http, labels.previewMcp).and(page.locator(":focus")).waitFor();
        await page.keyboard.press("Control+l");
        console.log("Checked discovery at " + size.width + " × " + size.height + " " +
          zoom * 100 + "% " + locale.lang + " " + theme);
      }
    }
  }
  assert.ok(contrast >= 4.5);
  console.log("MCP discovery review text minimum contrast " + contrast.toFixed(2) + ":1");
  await resize(page, window, wide);

  await openSettings(page, en, "Extensions Marketplace");
  const navigation = page.getByRole("navigation", { name: "Settings", exact: true });
  const settingsSearch = navigation.getByRole("searchbox", { name: "Search settings" });
  await settingsSearch.fill("no-matching-fixture-setting");
  await navigation.getByRole("status").getByText("No matching settings").waitFor();
  await button(navigation, "Clear search").press("Enter");
  await settingsSearch.and(page.locator(":focus")).waitFor();
  assert.equal(await settingsSearch.inputValue(), "");
  await settingsSearch.fill("Connect external tool servers");
  await settingsSearch.press("Enter");
  await page.getByRole("heading", { name: "MCP servers", exact: true }).and(page.locator(":focus")).waitFor();
  await openSettings(page, en, "Extensions Marketplace");
  await selectMarketplaceTab(page, "Skills");
  const skillQuery = page.locator("#skill-marketplace-query");
  await skillQuery.fill(standaloneSkill);
  await skillQuery.press("Enter");
  const skillResult = page.locator("[data-skill-marketplace-entry]").filter({ hasText: standaloneSkill });
  await skillResult.and(page.locator("[data-marketplace-card]")).waitFor();
  await selectMarketplaceTab(page, "MCP");
  await selectMarketplaceTab(page, "Skills");
  assert.equal(await skillQuery.inputValue(), standaloneSkill);
  await skillResult.waitFor();
  await button(skillResult, "Preview install…").press("Enter");
  const skillPreview = page.getByRole("dialog", { name: "Install skill" });
  await skillPreview.getByRole("heading", { name: standaloneSkill, exact: true }).waitFor();
  await skillPreview.getByText("scripts/fixture.cjs", { exact: true }).waitFor();
  assert.deepEqual(await discoveredSkills(page), []);
  await page.keyboard.press("Escape");
  await skillPreview.waitFor({ state: "hidden" });
  await button(skillResult, "Preview install…").and(page.locator(":focus")).waitFor();
  assert.deepEqual(await discoveredSkills(page), []);
  await button(skillResult, "Preview install…").press("Enter");
  await skillPreview.getByRole("heading", { name: standaloneSkill, exact: true }).waitFor();
  await button(skillPreview, "Confirm installation").press("Enter");
  await skillPreview.waitFor({ state: "hidden" });
  await expectFeedback(page, "Skill installed. You can enable it in Skills settings.");
  assert.deepEqual(await discoveredSkills(page), [standaloneSkill]);
  const installedDirectory = await page.evaluate(async (name) => {
    const { composerId } = await window.pi.getSnapshot();
    return (await window.pi.skillsList(composerId)).find((skill) => skill.name === name)?.directory;
  }, standaloneSkill);
  assert.ok(installedDirectory);
  const reference = readFileSync(join(installedDirectory, "reference.md"), "utf8");
  assert.equal(reference.replaceAll("\r\n", "\n"), "Fixture skill reference.\n");
  await skillResult.getByText("Off", { exact: true }).waitFor();
  await button(skillResult, "Manage").press("Enter");
  const installedSkill = page.locator("[data-managed-skill]").filter({ hasText: standaloneSkill });
  await installedSkill.and(page.locator(":focus")).waitFor();
  const skillSwitch = installedSkill.getByRole("switch", { name: standaloneSkill });
  assert.equal(await skillSwitch.getAttribute("aria-checked"), "false");
  await skillSwitch.press("Space");
  await installedSkill.getByRole("switch", { name: standaloneSkill, checked: true }).waitFor();

  await openSettings(page, en, "Extensions Marketplace");
  await selectMarketplaceTab(page, "MCP");
  const registry = page.locator('[data-discovery="mcp"]');
  const query = registry.getByRole("searchbox", { name: "Search MCP servers by name" });
  await button(registry, "Search").and(page.locator(":enabled")).waitFor();
  await query.fill("ab");
  assert.ok(await button(registry, "Search").isDisabled());
  await query.fill("broken");
  await query.press("Enter");
  await registry.getByRole("alert").filter({ hasText: /Could not reach MCP Registry/ }).waitFor();
  await query.fill("fixture");
  await query.press("Enter");
  const http = registry.locator('[data-registry-entry="io.github.Fixture/http"]');
  await http.getByText("HTTP discovery fixture", { exact: true }).waitFor();
  await http.and(page.locator("[data-marketplace-card]")).waitFor();
  await button(registry, "Load more").press("Enter");
  await registry.getByText("No supported connection is available for this entry.").waitFor();
  await selectMarketplaceTab(page, "Skills");
  await selectMarketplaceTab(page, "MCP");
  assert.equal(await query.inputValue(), "fixture");
  await registry.getByText("No supported connection is available for this entry.").waitFor();
  const edit = page.getByRole("dialog", { name: "Preview MCP installation" });
  const multiple = registry.locator('[data-registry-entry="io.github.Fixture/multiple"]');
  await button(multiple, "Preview install…").press("Enter");
  const connections = edit.locator("[data-mcp-registry-connection]");
  await connections.first().waitFor();
  assert.equal(await connections.count(), 4);
  const unavailable = connections.filter({ hasText: "This connection uses a secret in its URL or command arguments." });
  assert.equal(await unavailable.count(), 2);
  for (const connection of await unavailable.all()) {
    assert.ok(await button(connection, "Use configuration").isDisabled());
  }
  assert.ok(!(await edit.innerText()).includes(discoveryRegistrySecret));
  const multipleHttp = connections.filter({ hasText: "https://multiple.discovery.example.test/mcp" });
  const multipleStdio = connections.filter({ hasText: "@fixture/discovery-alternate@3.0.0" });
  await multipleHttp.getByText("Streamable HTTP", { exact: true }).waitFor();
  await button(multipleHttp, "Use configuration").press("Enter");
  const switchToken = edit.getByLabel(/^X-Switch-Token\s*\*?$/);
  await switchToken.fill(discoveryHeaderSecret);
  await button(edit, "Back to connections").press("Enter");
  await button(multipleStdio, "Use configuration").press("Enter");
  assert.equal(await edit.getByRole("textbox", { name: "Command", exact: true }).inputValue(), "npx");
  assert.equal(await edit.getByRole("textbox", { name: "Arguments (one per line)" }).inputValue(),
    "--yes\n@fixture/discovery-alternate@3.0.0");
  await switchToken.waitFor({ state: "hidden" });
  await button(edit, "Back to connections").press("Enter");
  await button(multipleHttp, "Use configuration").press("Enter");
  assert.equal(await switchToken.inputValue(), "");
  assert.deepEqual(await page.evaluate(() => window.pi.mcpList()), []);
  await page.keyboard.press("Escape");
  await edit.waitFor({ state: "hidden" });
  await button(multiple, "Preview install…").and(page.locator(":focus")).waitFor();
  assert.deepEqual(await page.evaluate(() => window.pi.mcpList()), []);
  await button(http, "Preview install…").press("Enter");
  await edit.getByText("Version 1.2.3", { exact: true }).waitFor();
  await edit.getByText("https://github.com/Fixture/discovery", { exact: true }).waitFor();
  const endpoint = edit.getByRole("textbox", { name: "URL", exact: true });
  const authorization = edit.getByLabel(/^Authorization\s*\*?$/);
  const requestMode = edit.getByRole("textbox", { name: "X-Fixture-Mode", exact: true });
  const save = button(edit, "Save").and(page.locator(":enabled"));
  const advanced = edit.locator("summary").filter({ hasText: /^Advanced configuration$/ });
  const headers = edit.getByRole("textbox", { name: "Request headers (JSON)" });
  assert.equal(await endpoint.inputValue(), "https://{tenant}.discovery.example.test/mcp");
  assert.equal(await authorization.getAttribute("type"), "password");
  assert.equal(await authorization.inputValue(), "");
  assert.equal(await requestMode.inputValue(), "demo");
  await edit.getByText("Access key for the fixture server.", { exact: true }).waitFor();
  await edit.getByText("Fixture request mode.", { exact: true }).waitFor();
  await save.press("Enter");
  await edit.getByRole("alert").getByText("This field is required.", { exact: true }).waitFor();
  await authorization.and(page.locator(":focus")).waitFor();
  assert.equal(await authorization.getAttribute("aria-invalid"), "true");
  assert.match(await authorization.evaluate((field) =>
    field.getAttribute("aria-describedby").split(/\s+/).map((id) => document.getElementById(id)?.textContent).join(" "),
  ), /This field is required\./);
  await authorization.fill(discoveryHeaderSecret);
  await save.press("Enter");
  await edit.getByRole("alert").filter({ hasText: /Replace the placeholders/ }).waitFor();
  await endpoint.fill("https://team.discovery.example.test/mcp");
  await headers.waitFor({ state: "hidden" });
  await advanced.press("Enter");
  assert.deepEqual(JSON.parse(await headers.inputValue()), { "X-Fixture-Mode": "demo" });
  await headers.fill("{");
  await button(edit, "Apply JSON").press("Enter");
  await edit.getByRole("alert").filter({ hasText: /JSON/i }).waitFor();
  await button(edit, "Cancel JSON edits").press("Enter");
  assert.equal(await requestMode.inputValue(), "demo");
  if (!(await headers.isVisible())) await advanced.press("Enter");
  assert.deepEqual(JSON.parse(await headers.inputValue()), { "X-Fixture-Mode": "demo" });
  await headers.fill(JSON.stringify({ authorization: "invalid-fixture-override" }));
  await button(edit, "Apply JSON").press("Enter");
  await edit.getByRole("alert").getByText("Enter sensitive values in the fields above.", { exact: true }).waitFor();
  assert.equal(await authorization.inputValue(), discoveryHeaderSecret);
  await headers.fill(JSON.stringify({ "X-Fixture-Mode": "advanced", "X-Fixture-Extra": "retained" }));
  await button(edit, "Apply JSON").press("Enter");
  assert.equal(await requestMode.inputValue(), "advanced");
  await requestMode.fill("updated");
  if (!(await headers.isVisible())) await advanced.press("Enter");
  assert.deepEqual(JSON.parse(await headers.inputValue()), { "X-Fixture-Mode": "updated", "X-Fixture-Extra": "retained" });
  assert.equal(await authorization.inputValue(), discoveryHeaderSecret);
  await app.evaluate(({ safeStorage }) => {
    const encrypt = safeStorage.encryptStringAsync;
    safeStorage.encryptStringAsync = async () => {
      safeStorage.encryptStringAsync = encrypt;
      throw new Error("Fixture key service failure");
    };
  });
  await save.press("Enter");
  await edit.getByRole("alert").filter({ hasText: /System key storage is unavailable/ }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.pi.mcpList()), []);
  assert.equal(await authorization.inputValue(), discoveryHeaderSecret);
  assert.equal(await requestMode.inputValue(), "updated");
  await save.press("Enter");
  await edit.waitFor({ state: "hidden" });
  await expectFeedback(page, "MCP configuration saved. Enable it from the server list.");
  await http.getByText("Off", { exact: true }).waitFor();
  await button(http, "Manage").and(page.locator(":focus")).waitFor();
  await button(http, "Manage").press("Enter");
  await page.locator("[data-managed-mcp]:focus").filter({ hasText: "HTTP discovery fixture" }).waitFor();
  await openSettings(page, en, "Extensions Marketplace");
  await selectMarketplaceTab(page, "MCP");
  await button(registry, "Search").and(page.locator(":enabled")).waitFor();
  await query.fill("fixture");
  await query.press("Enter");
  await http.getByText("Off", { exact: true }).waitFor();
  const stdio = registry.locator('[data-registry-entry="io.github.Fixture/stdio"]');
  await button(stdio, "Preview install…").press("Enter");
  assert.equal(await edit.getByRole("textbox", { name: "Command", exact: true }).inputValue(), "npx");
  const args = edit.getByRole("textbox", { name: "Arguments (one per line)" });
  assert.equal(await args.inputValue(), "--yes\n@fixture/discovery@2.0.0");
  const processMode = edit.getByRole("combobox", { name: "FIXTURE_MODE", exact: true });
  const processRetries = edit.getByRole("textbox", { name: "FIXTURE_RETRIES", exact: true });
  const processToken = edit.getByLabel(/^FIXTURE_TOKEN\s*\*?$/);
  await edit.getByText("Fixture process mode.", { exact: true }).waitFor();
  await processMode.getByText("demo", { exact: true }).waitFor();
  assert.equal(await processRetries.inputValue(), "2");
  assert.equal(await processToken.getAttribute("type"), "password");
  await processToken.fill(discoveryEnvSecret);
  assert.equal(await page.evaluate(async () => (await window.pi.mcpList()).length), 1);
  await page.keyboard.press("Escape");
  await edit.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(async () => (await window.pi.mcpList()).length), 1);
  await button(stdio, "Preview install…").and(page.locator(":focus:enabled")).press("Enter");
  assert.equal(await processToken.inputValue(), "");
  await args.fill("--yes\n@fixture/discovery@2.0.0\n--fixture");
  await processToken.fill(discoveryEnvSecret);
  await processMode.press("Enter");
  await page.getByRole("option", { name: "analysis", exact: true }).click();
  await processMode.getByText("analysis", { exact: true }).waitFor();
  await processRetries.fill("not-a-number");
  await save.press("Enter");
  await processRetries.and(page.locator('[aria-invalid="true"]:focus')).waitFor();
  await processRetries.fill("3");
  await advanced.press("Enter");
  const environment = edit.getByRole("textbox", { name: "Environment variables (JSON)" });
  assert.deepEqual(JSON.parse(await environment.inputValue()), { FIXTURE_MODE: "analysis", FIXTURE_RETRIES: "3" });
  await save.press("Enter");
  await edit.waitFor({ state: "hidden" });
  await button(stdio, "Manage").and(page.locator(":focus")).waitFor();
  const manageRegistrySources = button(registry, "Manage sources…");
  await manageRegistrySources.press("Enter");
  const registrySourcesDialog = page.getByRole("dialog", { name: "Manage sources", exact: true });
  const registryAddress = registrySourcesDialog.locator("#mcp-registry-url");
  await registryAddress.fill(customRegistry);
  await registryAddress.press("Enter");
  await registrySourcesDialog.getByText("registry.marketplace.example.test/v0.1/servers", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await registrySourcesDialog.waitFor({ state: "hidden" });
  await manageRegistrySources.and(page.locator(":focus")).waitFor();
  await registry.locator("#mcp-registry-source").getByText("registry.marketplace.example.test", { exact: false }).waitFor();
  await query.fill("team fixture");
  await query.press("Enter");
  await registry.locator('[data-registry-entry="io.github.Fixture/team"]').waitFor();
  await openSettings(page, en, "MCP servers");
  for (const name of ["HTTP discovery fixture", "Stdio discovery fixture"]) {
    const toggle = page.getByRole("switch", { name: "Enable " + name });
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
  }
  const receipts = await app.evaluate(() => globalThis.pilotDiscoveryReceipts);
  assert.ok(receipts.searches.some(({ cursor, query }) => cursor === "next:1" && query === "fixture"));
  assert.ok(receipts.searches.some(({ hostname, query }) => hostname === "registry.marketplace.example.test" && query === "team fixture"));
  assert.ok(receipts.searches.every(({ path, version, credentials }) =>
    path === "/v0.1/servers" && version === "latest" && credentials === "omit"));
  assert.deepEqual(receipts.connections, []);
  assert.deepEqual(receipts.skills, [standaloneSkill]);

  const { settingsDir } = await page.evaluate(() => window.pi.getAppInfo());
  const report = join(settingsDir, "marketplace-diagnostics.json");
  await app.evaluate(({ dialog }, filePath) => {
    const original = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => {
      dialog.showSaveDialog = original;
      return { canceled: false, filePath };
    };
  }, report);
  assert.equal(await page.evaluate(() => window.pi.exportDiagnostics("en")), true);
  const diagnostics = readFileSync(report, "utf8");
  assert.equal(JSON.parse(diagnostics).runtime.platform, process.platform);
  for (const secret of [discoveryHeaderSecret, discoveryEnvSecret, discoveryRegistrySecret]) {
    assert.ok(!diagnostics.includes(secret), "The diagnostic export must omit credential values");
  }

  await openSettings(page, en, "Skills");
  await page.getByRole("switch", { name: standaloneSkill, checked: true }).waitFor();
  const shortcut = page.locator("[data-marketplace-shortcut]");
  const railOptions = page.getByRole("group", { name: "Customize navigation", exact: true });
  await railOptions.click({ button: "right" });
  await page.getByRole("menuitemcheckbox", { name: "Extensions Marketplace", exact: true, checked: true }).click();
  await shortcut.waitFor({ state: "hidden" });
  await railOptions.and(page.locator(":focus")).waitFor();
  await openSettings(page, en, "Appearance");
  assert.equal(await page.locator("#settings-marketplace-shortcut").count(), 0);
}

export async function verifyRestoredDiscovery(page, app, root) {
  await mockDiscoverySources(app, root);
  const en = locales[1];
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const servers = await page.evaluate(() => window.pi.mcpList());
  assert.deepEqual(servers.map(({ name, status, policy, transport }) => ({ name, status, policy, transport })), [
    { name: "HTTP discovery fixture", status: "disabled", policy: "confirm",
      transport: { type: "http", url: "https://team.discovery.example.test/mcp" } },
    { name: "Stdio discovery fixture", status: "disabled", policy: "confirm",
      transport: { type: "stdio", command: "npx", args: ["--yes", "@fixture/discovery@2.0.0", "--fixture"] } },
  ]);
  const { settingsDir } = await page.evaluate(() => window.pi.getAppInfo());
  const settings = readFileSync(join(settingsDir, "settings.json"), "utf8");
  const marketplaceServers = await page.evaluate(() => window.pi.marketplaceMcpServers());
  for (const secret of [discoveryHeaderSecret, discoveryEnvSecret, discoveryRegistrySecret]) {
    assert.ok(!settings.includes(secret), "Settings must omit plaintext credentials");
    assert.ok(!JSON.stringify([servers, marketplaceServers]).includes(secret), "Renderer IPC must omit saved credentials");
  }
  const saved = JSON.parse(settings).mcpServers;
  const headers = saved.find(({ name }) => name === "HTTP discovery fixture")?.encryptedHeaders;
  const environment = saved.find(({ name }) => name === "Stdio discovery fixture")?.encryptedEnv;
  assert.ok(headers && environment, "Both credential maps must be encrypted at rest");
  const [headerValues, envValues] = await app.evaluate(({ safeStorage }, encrypted) =>
    Promise.all(encrypted.map(async (value) => {
      const { result } = await safeStorage.decryptStringAsync(Buffer.from(value, "base64"));
      return Object.fromEntries(JSON.parse(result));
    })), [headers, environment]);
  assert.deepEqual(headerValues, {
    Authorization: discoveryHeaderSecret, "X-Fixture-Mode": "updated", "X-Fixture-Extra": "retained",
  });
  assert.deepEqual(envValues, { FIXTURE_MODE: "analysis", FIXTURE_RETRIES: "3", FIXTURE_TOKEN: discoveryEnvSecret });
  const shortcut = page.locator("[data-marketplace-shortcut]");
  assert.equal(await shortcut.count(), 0);
  await openSettings(page, en, "Extensions Marketplace");
  await selectMarketplaceTab(page, "MCP");
  const registry = page.locator('[data-discovery="mcp"]');
  const manageRegistrySources = button(registry, "Manage sources…");
  await manageRegistrySources.press("Enter");
  const registrySourcesDialog = page.getByRole("dialog", { name: "Manage sources", exact: true });
  const registryName = registrySourcesDialog.getByText("registry.marketplace.example.test/v0.1/servers", { exact: true });
  await registryName.waitFor();
  await button(registrySourcesDialog, /^Remove source(?: |$)/).press("Enter");
  await registryName.waitFor({ state: "hidden" });
  const registrySources = await page.evaluate(() => window.pi.mcpRegistrySources());
  assert.equal(registrySources.length, 1);
  assert.equal(registrySources[0].builtIn, true);
  assert.equal((await page.evaluate(() => window.pi.mcpList())).length, 2);
  await page.keyboard.press("Escape");
  await registrySourcesDialog.waitFor({ state: "hidden" });
  await manageRegistrySources.and(page.locator(":focus")).waitFor();
  const railOptions = page.getByRole("group", { name: "Customize navigation", exact: true });
  await railOptions.press("Shift+F10");
  const marketplace = page.getByRole("menuitemcheckbox", { name: "Extensions Marketplace", exact: true });
  await marketplace.and(page.locator('[aria-checked="false"]')).waitFor();
  await marketplace.press("Enter");
  await shortcut.waitFor();
  await railOptions.and(page.locator(":focus")).waitFor();
  await railOptions.click({ button: "right" });
  await marketplace.and(page.locator('[aria-checked="true"]')).waitFor();
  await page.keyboard.press("Escape");
  await marketplace.waitFor({ state: "hidden" });
  await openSettings(page, en, "Skills");
  await shortcut.press("Enter");
  await page.getByRole("heading", { name: "Extensions Marketplace", exact: true }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "Plugins", exact: true }).count(), 0);
  await openSettings(page, en, "Skills");
  await page.getByRole("switch", { name: standaloneSkill, checked: true }).waitFor();
  await button(page, "View skill " + standaloneSkill).press("Enter");
  const skillDetails = page.getByRole("dialog", { name: standaloneSkill, exact: true });
  await button(skillDetails, "Delete skill…").press("Enter");
  const confirmation = page.getByRole("dialog", { name: "Delete skill “" + standaloneSkill + "”?" });
  await button(confirmation, "Delete skill").press("Enter");
  await confirmation.waitFor({ state: "hidden" });
  assert.deepEqual(await discoveredSkills(page), []);
  await button(page, "Discover skills").press("Enter");
  await page.getByRole("tab", { name: "Skills", exact: true, selected: true }).waitFor();
  const skillQuery = page.locator("#skill-marketplace-query");
  await skillQuery.fill(standaloneSkill);
  await skillQuery.press("Enter");
  const skillResult = page.locator("[data-skill-marketplace-entry]").filter({ hasText: standaloneSkill });
  await button(skillResult, "Preview install…").press("Enter");
  const preview = page.getByRole("dialog", { name: "Install skill", exact: true });
  await button(preview, "Confirm installation").press("Enter");
  await preview.waitFor({ state: "hidden" });
  assert.deepEqual(await discoveredSkills(page), [standaloneSkill]);
  await openSettings(page, en, "MCP servers");
  await button(page, "Discover MCP servers").press("Enter");
  await page.getByRole("tab", { name: "MCP", exact: true, selected: true }).waitFor();
}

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

async function pasteImage(page, name, data) {
  await editor(page).evaluate((field, image) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.fromBase64(image.data)], image.name, { type: "image/png" }));
    field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
  }, { name, data });
}

async function dropLocalFiles(page, files, target = editor(page), onOver) {
  const inspector = await page.context().newCDPSession(page);
  try {
    await target.click({ trial: true });
    const rect = await target.boundingBox();
    assert.ok(rect);
    const point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
    const data = { items: [], files, dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver"])
      await inspector.send("Input.dispatchDragEvent", { type, ...point, data });
    await onOver?.();
    await inspector.send("Input.dispatchDragEvent", { type: "drop", ...point, data });
  } finally {
    await inspector.detach();
  }
}

export async function verifyWslProject(page, app, model, directory) {
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "wsl", kind: "openai-compatible", name: "WSL fixture", baseUrl, modelId }],
      activeProviderId: "wsl",
    });
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async (_window, options) => {
      dialog.showOpenDialog = original;
      if (!options.properties.includes("openDirectory") || !/^\\\\wsl\.localhost\\/i.test(options.defaultPath))
        throw new Error("Expected directory selection in a WSL distribution");
      return { canceled: false, filePaths: [folder] };
    };
  }, directory);
  await button(page, "应用菜单").press("Enter");
  await page.getByRole("menuitem", { name: "打开 WSL 项目…", exact: true }).click();
  await waitForProjectDraft(page, directory);
  await page.locator("main header").getByText(basename(directory), { exact: true }).waitFor();
  await editor(page).fill("Run a command in the selected WSL project.");
  await editor(page).press("Enter");
  const first = await model.nextCompletion();
  sendTool(first, "wsl-command", "bash", { command: "pwd; cat readme.txt" });
  const approval = page.locator("[data-permission-card]");
  await approval.getByText(/WSL · /).waitFor();
  await button(approval, "本次允许").press("Enter");
  const next = await model.nextCompletion();
  const output = next.input.messages.at(-1).content;
  const distribution = directory.split("\\")[3];
  const path = "/" + directory.split("\\").slice(4).join("/");
  assert.ok(output.includes(path));
  assert.ok(output.includes("wsl fixture"));
  next.write({ content: "The WSL project command finished." });
  next.finish();
  await waitForIdle(page);
  const { sessionId } = await page.evaluate(() => window.pi.getSnapshot());
  await page.reload();
  await page.getByText("The WSL project command finished.", { exact: true }).waitFor();
  const restored = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(restored.sessionId, sessionId);
  assert.equal(restored.sessions.find(({ id }) => id === sessionId)?.workingDirectory, directory);
  assert.ok(distribution && path.length > 1);
}

export async function verifyProjectEntry(page, window, app, fixture) {
  const { electron, repository, profile, caller, firstProject, secondProject } = fixture;
  const localFolder = join(firstProject, "reference-folder");
  const plainFile = join(caller, "not-a-project.txt");
  mkdirSync(localFolder);
  writeFileSync(plainFile, "A file is not a project folder.");
  const draft = "Keep this project draft.";
  async function waitForSnapshot(matches, description) {
    const deadline = performance.now() + 10000;
    while (performance.now() < deadline) {
      const snapshot = await page.evaluate(() => window.pi.getSnapshot());
      if (matches(snapshot)) return snapshot;
      await delay(75);
    }
    throw new Error("Timed out waiting for " + description);
  }
  const waitForDirectory = directory => waitForSnapshot(
    snapshot => !snapshot.sessionId && snapshot.draftWorkingDirectory === directory,
    basename(directory),
  );
  await waitForDirectory(firstProject);
  await page.locator("main header").getByText(basename(firstProject), { exact: true }).waitFor();
  await editor(page).fill(draft);
  const first = await waitForSnapshot(snapshot =>
    snapshot.draftWorkingDirectory === firstProject && snapshot.composerDraft.join("") === draft,
    "the saved project draft",
  );

  async function launchAgain(...args) {
    const process = spawn(electron, [repository, "--user-data-dir=" + profile, ...args], {
      cwd: caller, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    process.stdout.on("data", chunk => output += chunk.toString());
    process.stderr.on("data", chunk => output += chunk.toString());
    try {
      const [code] = await once(process, "close", { signal: AbortSignal.timeout(10000) });
      assert.equal(code, 0, output);
      assert.doesNotMatch(output, /\[renderer\] \[app\] mounted/);
    } finally {
      stopProcessTree(process);
    }
  }

  const windowId = await window.evaluate(win => { win.minimize(); return win.id; });
  await launchAgain(basename(secondProject));
  await waitForDirectory(secondProject);
  assert.deepEqual(await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map(win => [win.id, win.isMinimized()]),
  ), [[windowId, false]]);
  await app.evaluate(({ dialog }) => {
    const original = dialog.showMessageBox;
    globalThis.__pilotProjectEntryTestMessage = new Promise(resolve => {
      dialog.showMessageBox = async (_window, options) => {
        dialog.showMessageBox = original;
        resolve(options.message);
        return { response: 0, checkboxChecked: false };
      };
    });
  });
  await launchAgain("--open-project", "missing test folder");
  assert.equal(await app.evaluate(() => globalThis.__pilotProjectEntryTestMessage), "Could not open the project");
  await waitForDirectory(secondProject);

  let current = locales[1];
  const target = page.locator("[data-project-drop-target] main header").first();
  const hint = page.locator("[data-project-drop-hint]");
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await dropLocalFiles(page, [secondProject], target, async () => {
          const label = locale === locales[1] ? "Drop a folder to open a project" : "拖入文件夹以打开项目";
          await assertFits(hint.and(page.getByText(label, { exact: true })));
        });
        await hint.waitFor({ state: "hidden" });
        await waitForDirectory(secondProject);
        await editor(page).and(page.locator(":focus")).waitFor();
      }
    }
  }
  await dropLocalFiles(page, [plainFile], target, () => hint.waitFor());
  await page.locator("[data-feedback-bar]").getByText("Could not open the project. Drop a folder or use Open project.", { exact: true }).waitFor();
  await waitForDirectory(secondProject);
  await dropLocalFiles(page, [firstProject], target, () => hint.waitFor());
  const restored = await waitForDirectory(firstProject);
  assert.equal(restored.composerId, first.composerId);
  assert.equal(restored.composerDraft.join(""), draft);
  await page.waitForFunction(text => document.querySelector("[data-composer-editor]")?.innerText === text, draft);
  await dropLocalFiles(page, [localFolder]);
  await editor(page).getByText(basename(localFolder), { exact: true }).waitFor();
  await launchAgain("--open-project", firstProject + "\\.");
  const currentDraft = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(currentDraft.composerId, first.composerId);
  assert.equal(currentDraft.sessions.length, first.sessions.length);
  assert.ok(currentDraft.recentProjects.includes(firstProject) && currentDraft.recentProjects.includes(secondProject));
}

export async function verifyImageDraft(page, window, model, project, files) {
  await page.keyboard.press("Control+l");
  await editor(page).waitFor();
  await page.evaluate(async ({ project, modelId, visionModelId }) => {
    const snapshot = await window.pi.getSnapshot();
    const providers = snapshot.settings.providers.map(({ id, kind, name, baseUrl, modelId: selected, models }) => ({
      id, kind, name, baseUrl, modelId: selected,
      models: models.map(({ automatic: _automatic, ...entry }) => entry),
    }));
    const provider = providers.find(({ id }) => id === snapshot.settings.activeProviderId);
    provider.models = [
      { id: modelId, name: "Pilot text fixture", overrides: { supportsImages: false, supportsThinking: false } },
      { id: visionModelId, name: "Pilot vision fixture", overrides: { supportsImages: true, supportsThinking: false } },
    ];
    await window.pi.settingsSave({ providers, activeProviderId: provider.id });
    await window.pi.sessionUseRecentProject(project);
  }, { project, modelId: model.modelId, visionModelId: model.visionModelId });
  await waitForProjectDraft(page, project);
  const before = (await page.evaluate(() => window.pi.getSnapshot())).sessions.length;

  await button(page, "Reference files and folders").press("Enter");
  const picker = page.getByRole("dialog", { name: "Reference files and folders" });
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    button(picker, "Choose images…").press("Enter"),
  ]);
  await chooser.setFiles(files.chosen);
  await button(page, "View image chosen.png").waitFor();
  const data = readFileSync(files.chosen, "base64");
  await pasteImage(page, "pasted.png", data);
  await button(page, "View image pasted.png").waitFor();
  await dropLocalFiles(page, [files.dropped, files.reference, files.outside]);
  await button(page, "View image dropped.png").waitFor();
  await editor(page).locator("[data-mention]").getByText("image-context.txt", { exact: true }).waitFor();
  await page.getByRole("alert").filter({ hasText: "Some files could not be referenced" }).waitFor();
  assert.equal(await editor(page).locator("[data-mention]").count(), 1);

  const sendButton = button(page, "Send");
  await page.getByText(/This model accepts text only/).waitFor();
  assert.equal(await sendButton.isDisabled(), true);
  await button(page, "Remove image pasted.png").press("Enter");
  await button(page, "View image pasted.png").waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.matches("[data-composer-editor]"));

  let current = locales[1];
  for (const size of [wide, narrow]) {
    await resize(page, window, size);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        await assertFits(page.locator('[data-slot="attachment-group"]'));
        await assertFits(editor(page));
        console.log("Checked attachment layout at " + size.width + " × " + size.height + " " + locale.lang + " " + theme);
      }
    }
  }
  await resize(page, window, narrow, 1.5);
  const previewButton = button(page, "View image chosen.png");
  await previewButton.press("Enter");
  const preview = page.getByRole("dialog", { name: "chosen.png", exact: true });
  await assertFits(preview);
  await assertFits(preview.locator("[data-image-preview]"));
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "hidden" });
  await previewButton.and(page.locator(":focus")).waitFor();
  await resize(page, window, wide);

  const snapshot = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(snapshot.sessionId, null);
  assert.equal(snapshot.sessions.length, before);
  assert.deepEqual(snapshot.draftImages.map(({ name }) => name), ["chosen.png", "dropped.png"]);
}

export async function verifyImageConversation(page, model, project) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await editor(page).focus();
  await waitForProjectDraft(page, project);
  await button(page, "View image chosen.png").waitFor();
  await button(page, "View image dropped.png").waitFor();
  await editor(page).locator("[data-mention]").getByText("image-context.txt", { exact: true }).waitFor();
  const selected = await page.evaluate(() => window.pi.getSnapshot());
  await assert.rejects(
    page.evaluate(({ snapshot, project }) =>
      window.pi.agentPrompt({ text: "", mentions: [], images: snapshot.draftImages }, project, snapshot.composerId),
    { snapshot: selected, project }),
    /当前模型仅支持文本/,
  );
  await waitForProjectDraft(page, project);
  const warning = page.getByRole("status").filter({ hasText: "This model accepts text only" });
  await button(warning, "Choose a model").press("Enter");
  const models = page.getByRole("toolbar", { name: "Choose a model" });
  const vision = button(models, /^Pilot vision fixture/);
  await vision.getByText("Supports image input", { exact: true }).waitFor();
  await vision.press("Enter");
  await warning.waitFor({ state: "hidden" });
  await models.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('[aria-expanded="true"][aria-label="Choose a model"]'));
  await editor(page).click();
  await editor(page).press("Control+End");
  await page.keyboard.insertText(" Compare the images.");
  await page.waitForFunction(() => document.querySelector("[data-composer-editor]")?.innerText.includes("Compare the images."));
  await button(page, "Send").press("Enter");
  const multimodal = await model.nextCompletion();
  assert.equal(multimodal.input.model, model.visionModelId);
  const content = multimodal.input.messages.at(-1).content;
  assert.ok(Array.isArray(content));
  const text = content.filter(({ type }) => type === "text").map(({ text }) => text).join("\n");
  assert.match(text, /Compare the images/);
  assert.match(text, /Selected mentions[\s\S]*image-context\.txt/);
  const images = content.filter(({ type }) => type === "image_url");
  assert.deepEqual(images.map(({ image_url }) => image_url.url), selected.draftImages.map(({ data }) => "data:image/png;base64," + data));
  multimodal.write({ content: "The fixture received two images and the project reference." });
  multimodal.finish();
  await page.getByText("The fixture received two images and the project reference.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();

  await pasteImage(page, "image-only.png", selected.draftImages[0].data);
  await button(page, "View image image-only.png").waitFor();
  assert.equal(await editor(page).innerText(), "");
  await button(page, "Send").press("Enter");
  const imageOnly = await model.nextCompletion();
  assert.equal(imageOnly.input.messages.at(-1).content.filter(({ type }) => type === "image_url").length, 1);
  imageOnly.write({ content: "The fixture received an image-only message." });
  imageOnly.finish();
  await page.getByText("The fixture received an image-only message.", { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const saved = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(saved.sessionId);
  assert.deepEqual(saved.draftImages, []);
  await page.keyboard.press("Control+n");
  await waitForProjectDraft(page, project);
  await page.evaluate((id) => window.pi.sessionLoad(id), saved.sessionId);
  await button(page, "View image image-only.png").press("Enter");
  const reopened = page.getByRole("dialog", { name: "image-only.png", exact: true });
  await reopened.locator("[data-image-preview]").waitFor();
  assert.equal(await reopened.locator("[data-image-preview]").evaluate((img) => img.complete && img.naturalWidth > 0), true);
  await page.keyboard.press("Escape");
  await reopened.waitFor({ state: "hidden" });

  await pasteImage(page, "keep-in-draft.png", selected.draftImages[0].data);
  await button(page, "View image keep-in-draft.png").waitFor();
  await chooseSlash(page, "/model");
  const textModel = button(models, /^Use global default/);
  await textModel.getByText("Text input only", { exact: true }).waitFor();
  await textModel.press("Enter");
  await page.waitForFunction(async () => {
    const snapshot = await window.pi.getSnapshot();
    return !snapshot.sessions.find(({ id }) => id === snapshot.sessionId)?.model;
  });
  await warning.waitFor();
  await models.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('[aria-expanded="true"][aria-label="Choose a model"]'));
  await button(page, "View image keep-in-draft.png").waitFor();
  assert.equal(await button(page, "Send").isDisabled(), true);
  await button(page, "Remove image keep-in-draft.png").press("Enter");
  await warning.waitFor({ state: "hidden" });
  await send(page, "Continue in text.");
  const continuation = await model.nextCompletion();
  assert.equal(continuation.input.model, model.modelId);
  assert.doesNotMatch(JSON.stringify(continuation.input.messages), /data:image\//);
  continuation.write({ content: "The fixture continued in text." });
  continuation.finish();
  await page.getByText("The fixture continued in text.", { exact: true }).waitFor();
  await button(page, "View image image-only.png").waitFor();
  await button(page, "Send").waitFor();
  await page.waitForFunction(async () => (await window.pi.getSnapshot()).activeRuns.length === 0);
}

const nextTurnLabels = {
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

function assertLastTurnInput(completion, text) {
  const { role, content } = completion.input.messages.at(-1);
  assert.equal(role, "user");
  const actual = typeof content === "string" ? content : content.find(({ type }) => type === "text")?.text;
  assert.equal(actual, text);
  return content;
}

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

async function revealNextTurns(page, labels, count) {
  await queueWithCount(page, count).waitFor();
  const region = page.getByRole("region", { name: labels.disclosure, exact: true });
  await region.getByRole("listitem").nth(count - 1).waitFor();
  return region;
}

async function waitForNextTurnIdle(page, sessionId) {
  await button(page, "Send").waitFor();
  const state = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(state.sessionId, sessionId);
  assert.ok(!state.activeRuns.some(({ sessionId: id }) => id === sessionId));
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

const acceptanceFile = "acceptance.txt";
const acceptanceRequest = "Propose a plan with acceptance criteria.";
const acceptancePlan = "Update the acceptance fixture and run the requested checks.";
const archivedPlanTurns = 130;
const archivedPlanResponse = (turn) => `Archived plan follow-up response ${turn}.`;
const acceptanceCriteria = [
  { title: "The fixture test passes", verification: "test" },
  { title: "The fixture type check passes", verification: "typecheck" },
  { title: "Review the intended file change", path: acceptanceFile },
];

async function waitForAcceptanceVerification(page, id, runId, status) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const result = await page.evaluate(
      ([sessionId, verificationId]) => window.pi.sessionVerificationRun(sessionId, verificationId),
      [id, runId],
    );
    if (result.status === status) return result;
    if (!["running", "stopping"].includes(result.status))
      throw new Error("Unexpected verification result: " + JSON.stringify(result));
    await delay(50);
  }
  throw new Error("Verification did not finish: " + runId);
}

async function prepareAcceptanceChat(page, window, model, project) {
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "plan-acceptance-model", kind: "openai-compatible", name: "Plan acceptance fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "plan-acceptance-model",
      commandShell: "powershell",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await selectAppearance(page, locales[1], locales[1], "light");
  await page.evaluate(async (workingDirectory) => {
    const { composerId } = await window.pi.getSnapshot();
    await window.pi.sessionSetAfterTurnVerification(composerId, workingDirectory, {
      kind: "test", command: "Write-Output 'Plan test passed'", shell: "powershell",
    });
  }, project);
}

async function proposeAcceptancePlan(page, model) {
  await editor(page).fill("/plan");
  await page.getByRole("option", { name: /^Plan mode/ }).waitFor();
  await page.keyboard.press("Enter");
  await page.locator("[data-plan-mode]").first().waitFor();
  await send(page, acceptanceRequest);
  sendTool(await model.nextCompletion(), "plan-acceptance-proposal", "propose_plan", {
    markdown: acceptancePlan,
    criteria: acceptanceCriteria,
  });
  const proposal = await model.nextCompletion();
  proposal.write({ content: "Review the proposed acceptance criteria." });
  proposal.finish();
  const card = page.locator("[data-plan-review]");
  for (const { title } of acceptanceCriteria) await card.getByText(title, { exact: true }).waitFor();
  return card;
}

export async function verifyPlanAcceptance(page, window, model, project) {
  await prepareAcceptanceChat(page, window, model, project);
  const card = await proposeAcceptancePlan(page, model);
  await button(card, "Confirm and execute").press("Enter");
  const execution = await model.nextCompletion();
  assert.match(execution.input.messages.at(-1).content, /The user approved the plan/);
  const { sessionId } = await page.evaluate(() => window.pi.getSnapshot());
  sendTool(execution, "plan-acceptance-file", "write_file", { path: acceptanceFile, content: "Accepted change\n" });
  const permission = page.locator("[data-permission-card]");
  await button(permission, "Allow once").press("Enter");
  const implementation = await model.nextCompletion();
  implementation.write({ content: "Implementation completed with evidence." });
  implementation.finish();
  await button(page, "Send").waitFor();
  assert.equal(readFileSync(join(project, acceptanceFile), "utf8"), "Accepted change\n");

  const acceptance = page.locator("[data-plan-acceptance]");
  const disclosure = button(acceptance, "Plan acceptance");
  await disclosure.press("Enter");
  await acceptance.locator('[data-plan-task-status="success"]').waitFor();
  const condition = (index) => acceptance.locator("[data-plan-criterion]").nth(index);
  await condition(0).getByText("Passed", { exact: true }).waitFor();
  await condition(1).getByText("Pending verification", { exact: true }).waitFor();
  await condition(2).getByText("Needs review", { exact: true }).waitFor();
  const taskId = await acceptance.getAttribute("data-plan-acceptance");
  const verify = (command) => page.evaluate(
    ({ id, workingDirectory, command }) => window.pi.sessionStartVerification(id, {
      workingDirectory, kind: "typecheck", command,
    }),
    { id: sessionId, workingDirectory: project, command },
  );
  const failed = await verify("Write-Output 'Original plan type check failed'; exit 7");
  assert.equal(failed.task.taskId, taskId);
  await condition(1).getByText("Failed", { exact: true }).waitFor();
  const verification = button(condition(1), "View verification");
  await verification.press("Enter");
  const detail = page.locator('[data-verification-detail="' + failed.runId + '"]');
  await detail.locator("[data-verification-output]").getByText(/Original plan type check failed/).waitFor();
  assert.equal((await page.evaluate(([id, runId]) => window.pi.sessionVerificationRun(id, runId),
    [sessionId, failed.runId])).exitCode, 7);
  await page.locator("#review-trigger").press("Enter");
  await verification.and(page.locator(":focus")).waitFor();

  await page.evaluate(([id, workingDirectory]) =>
    window.pi.sessionSetAfterTurnVerification(id, workingDirectory, null), [sessionId, project]);
  await send(page, "Run a separate follow-up task in this chat.");
  const newer = await model.nextCompletion();
  newer.write({ content: "Separate follow-up task completed." });
  newer.finish();
  await button(page, "Send").waitFor();
  const later = await verify("Write-Output 'Separate later type check passed'");
  assert.notEqual(later.task.taskId, taskId);
  await waitForAcceptanceVerification(page, sessionId, later.runId, "success");
  writeFileSync(join(project, acceptanceFile), "Unrelated later change\n");
  return { sessionId, taskId };
}

const goalRevision = "Keep the automated checks and require a review of the saved fixture diff.";
const goalRevisionReply = "The replacement plan is ready for review.";
const revisedGoal = "Update the fixture and review its saved diff after verification.";
const goalPathCriterion = "Review the saved goal fixture diff";
const goalManualReview = "Confirmed the saved fixture diff against the goal.";
const goalDraft = "Keep this draft while the goal runs.";
const goalPlanIntroduction = "I will plan the first goal round.";
const goalPlanProgress = "The plan is ready for the fixture write.";
const goalPlanSteps = ["Inspect the goal fixture", "Write the goal evidence"];

function goalRound(dialog, taskId, status) {
  return dialog.locator(`[data-goal-round="${taskId}"][data-goal-round-status="${status}"]`);
}

function goalCriterionEvidence(dialog, index, taskId) {
  return dialog.locator(`[data-goal-criterion="${index}"] [data-goal-evidence-round="${taskId}"]`);
}

async function openGoal(page, trigger = page.locator("[data-goal-trigger]")) {
  const dialog = page.locator("[data-goal-detail]");
  await trigger.press("Enter");
  await dialog.waitFor();
  return dialog;
}

function goalDock(page, goalId) {
  return page.locator(`[data-goal-dock="${goalId}"]`);
}

async function expectGoalDock(dock, status, checked, label = status === "paused" ? "Paused" : "In progress") {
  await dock.and(dock.page().locator(`[data-goal-status="${status}"]`)).waitFor();
  await dock.getByText(label, { exact: true }).waitFor();
  await dock.getByText(revisedGoal, { exact: true }).waitFor();
  await dock.locator("[data-goal-checked]").filter({ hasText: new RegExp(`^${checked}/3 (?:reviewed|已核对)$`) }).waitFor();
}

async function goalTurnPlanPosition(plan) {
  return plan.evaluate((element) => {
    const part = element.closest("[data-transcript-part]");
    const row = part.closest("[data-message-id]");
    const parts = Array.from(row.querySelectorAll("[data-transcript-part]"));
    const index = parts.indexOf(part);
    return {
      location: part.getAttribute("data-transcript-part"),
      before: parts[index - 1]?.textContent,
      after: parts[index + 1]?.textContent,
    };
  });
}

async function expectCompletedGoalTurnPlan(page) {
  const plan = page.locator('main [data-slot="message-scroller-viewport"] [data-turn-plan]');
  const trigger = button(plan, /^Task plan/);
  await trigger.and(page.locator('[aria-expanded="false"]')).waitFor();
  await trigger.getByText("2 of 2 done", { exact: true }).waitFor();
  assert.equal(await page.locator("[data-turn-plan]").count(), 1);
  assert.equal(await page.locator("[data-plan-bar]").count(), 0);
  const position = await goalTurnPlanPosition(plan);
  assert.equal(position.before, goalPlanIntroduction);
  assert.equal(position.after, goalPlanProgress);
  return position.location;
}

async function startGoalRound(page, dialog, sessionId, project) {
  const active = dialog.and(page.locator('[data-goal-status="active"]'));
  await active.locator("[data-goal-continue]:enabled").click();
  await dialog.waitFor({ state: "hidden" });
  await page.waitForFunction(async ({ id, directory }) => {
    const snapshot = await window.pi.getSnapshot();
    return snapshot.sessionId === id && snapshot.activeRuns.some(
      (run) => run.sessionId === id && run.workingDirectory === directory,
    );
  }, { id: sessionId, directory: project });
}

async function typecheckGoalRound(page, { sessionId, goalId, taskId, project }, command, status) {
  const result = await page.evaluate(
    ({ id, workingDirectory, command }) => window.pi.sessionStartVerification(id, {
      workingDirectory, kind: "typecheck", command,
    }),
    { id: sessionId, workingDirectory: project, command },
  );
  assert.equal(result.task.taskId, taskId);
  assert.equal(result.task.goalId, goalId);
  assert.equal(result.workingDirectory, project);
  return waitForAcceptanceVerification(page, sessionId, result.runId, status);
}

export async function verifyGoalAcceptance(page, window, app, model, project) {
  await prepareAcceptanceChat(page, window, model, project);
  const card = await proposeAcceptancePlan(page, model);
  const originalId = await card.getAttribute("data-plan-proposal-id");
  const requestRevision = button(card, "Request revision");
  const feedback = card.locator("[data-plan-revision-feedback]");
  await requestRevision.press("Enter");
  await feedback.and(page.locator(":focus")).waitFor();
  assert.ok(await card.locator("[data-plan-revision-submit]").isDisabled());
  await feedback.press("Escape");
  await requestRevision.and(page.locator(":focus")).waitFor();
  await requestRevision.press("Enter");
  await feedback.fill(goalRevision);
  await card.locator("[data-plan-revision-submit]").press("Enter");
  const revision = await model.nextCompletion();
  assert.match(revision.input.messages.at(-1).content, /Keep the automated checks/);
  assert.ok(revision.input.tools.some(({ function: tool }) => tool.name === "propose_plan"));
  assert.ok(!revision.input.tools.some(({ function: tool }) => tool.name === "write_file"));
  sendTool(revision, "goal-revision-proposal", "propose_plan", {
    markdown: revisedGoal,
    criteria: [...acceptanceCriteria.slice(0, 2), { title: goalPathCriterion, path: acceptanceFile }],
  });
  const replacement = await model.nextCompletion();
  replacement.write({ content: goalRevisionReply });
  replacement.finish();
  const changes = card.locator("[data-plan-revision-changes]");
  await changes.getByText(goalPathCriterion, { exact: true }).waitFor();
  await changes.getByText(acceptanceCriteria[2].title, { exact: true }).waitFor();
  assert.equal(await changes.getByText("Added or changed", { exact: true }).count(), 1);
  assert.notEqual(await card.getAttribute("data-plan-proposal-id"), originalId);
  const { sessionId } = await page.evaluate(() => window.pi.getSnapshot());
  await assert.rejects(page.evaluate(([id, proposalId]) =>
    window.pi.sessionReviewPlan(id, proposalId, { type: "execute" }), [sessionId, originalId]));
  assert.equal(readFileSync(join(project, acceptanceFile), "utf8"), "Baseline\n");
  await card.locator("[data-plan-save-goal]").press("Enter");
  await card.waitFor({ state: "hidden" });
  let dialog = await openGoal(page);
  const goalId = await dialog.getAttribute("data-goal-detail");
  assert.equal(await dialog.getAttribute("data-goal-status"), "active");
  assert.equal(await dialog.locator("[data-goal-round]").count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const dock = goalDock(page, goalId);
  await resize(page, window, narrow);
  await selectAppearance(page, locales[1], locales[0], "dark");
  await expectGoalDock(dock, "active", 0, "进行中");
  await assertFits(dock);
  await selectAppearance(page, locales[0], locales[1], "light");
  await expectGoalDock(dock, "active", 0);
  const actions = page.locator("main > header");
  await button(actions, "More actions").press("Tab");
  for (const label of ["Worker chats", "Goal and acceptance", "Show tabs"]) {
    const action = button(actions, label).and(page.locator(":focus"));
    await action.waitFor();
    await page.locator('[data-slot="tooltip-content"][data-side="bottom"]').filter({ hasText: label }).waitFor();
    if (label !== "Show tabs") await action.press("Tab");
  }
  await editor(page).fill(goalDraft);
  dialog = await openGoal(page, dock);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await dock.and(page.locator(":focus")).waitFor();
  dialog = await openGoal(page, dock);
  await startGoalRound(page, dialog, sessionId, project);
  const first = await model.nextCompletion();
  assert.match(first.input.messages.at(-1).content, /User-confirmed goal/);
  first.write({ content: goalPlanIntroduction });
  sendTool(first, "goal-first-round-plan", "update_plan", {
    steps: goalPlanSteps.map((title, index) => ({ title, status: index === 0 ? "in_progress" : "pending" })),
  });
  const planned = await model.nextCompletion();
  const plan = page.locator('[data-slot="message-scroller-viewport"] [data-turn-plan]');
  await plan.getByText(goalPlanSteps[0], { exact: true }).waitFor();
  assert.equal(await page.locator("[data-plan-bar]").count(), 0);
  const initialLocation = (await goalTurnPlanPosition(plan)).location;
  await plan.getByRole("listitem").filter({ hasText: goalPlanSteps[0] }).getByText("In progress", { exact: true }).waitFor();
  await plan.getByRole("listitem").filter({ hasText: goalPlanSteps[1] }).getByText("Pending", { exact: true }).waitFor();
  planned.write({ content: goalPlanProgress });
  sendTool(planned, "goal-first-round-file", "write_file", { path: acceptanceFile, content: "Goal evidence\n" });
  const approval = page.locator("[data-permission-card]");
  await approval.waitFor();
  await expectGoalDock(dock, "active", 0);
  const dockBounds = await dock.boundingBox();
  const approvalBounds = await approval.boundingBox();
  assert.ok(dockBounds.y + dockBounds.height <= approvalBounds.y, "The goal dock stays above approval");
  await resize(page, window, narrow, 1.5);
  await assertFits(dock);
  await assertFits(button(approval, "Allow once"));
  await resize(page, window, narrow);
  await button(approval, "Allow once").press("Enter");
  const written = await model.nextCompletion();
  sendTool(written, "goal-first-round-plan-complete", "update_plan", {
    steps: goalPlanSteps.map((title) => ({ title, status: "completed" })),
  });
  const firstResult = await model.nextCompletion();
  const planLocation = await expectCompletedGoalTurnPlan(page);
  assert.equal(planLocation, initialLocation);
  firstResult.write({ content: "The first goal round saved the fixture." });
  firstResult.finish();
  await button(page, "Send").waitFor();
  assert.equal(await editor(page).innerText(), goalDraft);
  assert.equal(await expectCompletedGoalTurnPlan(page), planLocation);
  assert.equal(readFileSync(join(project, acceptanceFile), "utf8"), "Goal evidence\n");

  await resize(page, window, wide);
  dialog = await openGoal(page, dock);
  const firstRound = dialog.locator('[data-goal-round-status="success"]');
  await firstRound.waitFor();
  const firstTaskId = await firstRound.getAttribute("data-goal-round");
  await goalCriterionEvidence(dialog, 0, firstTaskId).getByRole("button", { name: /Passed/ }).waitFor();
  assert.equal(await goalCriterionEvidence(dialog, 1, firstTaskId).count(), 0);
  const firstCheck = await typecheckGoalRound(page, { sessionId, goalId, taskId: firstTaskId, project },
    "Write-Output 'First goal round type check failed'; exit 7", "failed");
  assert.equal(firstCheck.exitCode, 7);
  await goalCriterionEvidence(dialog, 1, firstTaskId).getByRole("button", { name: /Failed/ }).waitFor();
  await button(goalCriterionEvidence(dialog, 2, firstTaskId), "View saved diff").press("Enter");
  const diff = page.getByRole("dialog", { name: "Saved diff", exact: true });
  await diff.locator('[data-diff-line="removed"]').getByText("Baseline", { exact: true }).waitFor();
  await diff.locator('[data-diff-line="added"]').getByText("Goal evidence", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await diff.waitFor({ state: "hidden" });

  await button(dialog, "Pause goal").and(page.locator(":enabled")).click();
  const paused = dialog.and(page.locator('[data-goal-status="paused"]'));
  await paused.waitFor();
  assert.equal(await dialog.locator("[data-goal-continue]").count(), 0);
  await expectGoalDock(dock, "paused", 1);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await dock.and(page.locator(":focus")).waitFor();
  await openGoal(page, dock);
  await button(paused, "Resume goal").and(page.locator(":enabled")).click();
  await expectGoalDock(dock, "active", 1);
  await startGoalRound(page, dialog, sessionId, project);
  const second = await model.nextCompletion();
  assert.match(second.input.messages.at(-1).content, /User-confirmed goal/);
  const { rounds } = await page.evaluate(([id, goal]) => window.pi.sessionGoalEvidence(id, goal), [sessionId, goalId]);
  const secondTaskId = rounds.find(({ status }) => status === "running")?.task.taskId;
  assert.ok(secondTaskId && secondTaskId !== firstTaskId);

  // Accept the quit dialog so the next process must recover the active round.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (_window, options) => {
      if (!options.detail?.includes("A task is running.")) throw new Error("Expected active task exit confirmation");
      return { response: 1, checkboxChecked: false };
    };
  });
  return { sessionId, goalId, firstTaskId, secondTaskId };
}

export async function verifyRestoredGoalAcceptance(page, window, model, project, saved) {
  const { sessionId, goalId, firstTaskId, secondTaskId } = saved;
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await page.keyboard.press("Control+n");
  await page.locator("[data-goal-dock]").waitFor({ state: "hidden" });
  const overview = await openTaskOverview(page);
  await button(overview, "Goals").press("Enter");
  await overview.locator(`[data-overview-goal="${goalId}"][data-goal-status="active"]`).press("Enter");
  const dialog = page.locator(`[data-goal-detail="${goalId}"]`);
  await dialog.waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, sessionId);
  const dock = goalDock(page, goalId);
  await expectGoalDock(dock, "active", 1);
  await goalRound(dialog, firstTaskId, "success").waitFor();
  await goalRound(dialog, secondTaskId, "interrupted").waitFor();
  await goalCriterionEvidence(dialog, 1, firstTaskId).getByRole("button", { name: /Failed/ }).waitFor();
  assert.equal(await goalCriterionEvidence(dialog, 1, secondTaskId).count(), 0);
  await startGoalRound(page, dialog, sessionId, project);
  await expectCompletedGoalTurnPlan(page);
  const resumed = await model.nextCompletion();
  resumed.write({ content: "The interrupted goal round is now complete." });
  resumed.finish();
  await button(page, "Send").waitFor();
  const automaticCheck = await page.waitForFunction(async ({ sessionId, goalId, secondTaskId }) => {
    const { rounds } = await window.pi.sessionGoalEvidence(sessionId, goalId);
    const round = rounds.find(({ task }) => task.taskId === secondTaskId);
    return round?.rows[0]?.verification?.runId;
  }, saved);
  const automaticResult = await waitForAcceptanceVerification(page, sessionId, await automaticCheck.jsonValue(), "success");
  assert.equal(automaticResult.task.taskId, secondTaskId);
  assert.equal(automaticResult.task.goalId, goalId);
  assert.equal(automaticResult.workingDirectory, project);
  const secondCheck = await typecheckGoalRound(page, { sessionId, goalId, taskId: secondTaskId, project },
    "Write-Output 'Second goal round type check passed'", "success");

  await expectGoalDock(dock, "active", 2);
  await openGoal(page, dock);
  await goalRound(dialog, secondTaskId, "success").waitFor();
  assert.equal(await dialog.locator("[data-goal-round]").count(), 2);
  const passed = goalCriterionEvidence(dialog, 1, secondTaskId).getByRole("button", { name: /Passed/ });
  await passed.press("Enter");
  const verification = page.locator(`[data-verification-detail="${secondCheck.runId}"]`);
  await verification.waitFor();
  const outputDisclosure = button(verification, "Output");
  if (await outputDisclosure.getAttribute("aria-expanded") === "false") await outputDisclosure.press("Enter");
  await verification.locator("[data-verification-output]").getByText(/Second goal round type check passed/).waitFor();
  await page.locator("#review-trigger").press("Enter");

  await openGoal(page, dock);
  const manual = dialog.locator('[data-goal-criterion="2"]');
  await button(manual, "Manually review").press("Enter");
  const note = manual.getByRole("textbox", { name: "Manual review note", exact: true });
  await note.fill(goalManualReview);
  await button(manual, "Save").press("Enter");
  await note.waitFor({ state: "hidden" });
  await manual.getByRole("paragraph").and(manual.getByText(goalManualReview, { exact: true })).waitFor();
  await expectGoalDock(dock, "active", 3);
  await button(dialog, "End goal").press("Enter");
  assert.equal(await dialog.getAttribute("data-goal-status"), "active");
  await dialog.locator("[data-goal-confirm-complete]").press("Enter");
  await page.locator(`[data-goal-detail="${goalId}"][data-goal-status="completed"]`).waitFor();
  assert.equal(await dialog.locator("[data-goal-continue]").count(), 0);
  await dock.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const header = page.locator("[data-goal-trigger]");
  await header.and(page.locator(":focus")).waitFor();
  const proposalRow = page.locator("[data-message-id]")
    .filter({ has: page.getByText(goalRevisionReply, { exact: true }) });
  const origin = proposalRow.locator(`[data-goal-origin="${goalId}"][data-goal-status="completed"]`);
  await origin.getByText(revisedGoal, { exact: true }).waitFor();
  assert.equal(await page.locator("[data-goal-origin]").count(), 1);
  await openGoal(page, origin);
  await dialog.and(page.locator('[data-goal-status="completed"]')).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await origin.and(page.locator(":focus")).waitFor();
  await openGoal(page, header);
  await dialog.and(page.locator('[data-goal-status="completed"]')).waitFor();
  await page.keyboard.press("Escape");
  await header.and(page.locator(":focus")).waitFor();
  const completed = await openTaskOverview(page);
  await button(completed, "Goals").press("Enter");
  await completed.locator(`[data-overview-goal="${goalId}"][data-goal-status="completed"]`).press("Enter");
  await dialog.and(page.locator('[data-goal-status="completed"]')).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("[data-task-overview-trigger]").and(page.locator(":focus")).waitFor();
}

export function seedPlanAcceptanceHistory(profile, sessionId) {
  const timestamp = Date.now();
  const transcript = join(profile, "sessions", `${sessionId}.jsonl`);
  const records = Array.from({ length: archivedPlanTurns }, (_, index) => [
    { role: "user", content: `Archived plan follow-up request ${index + 1}.`, timestamp: timestamp + 2 * index },
    {
      role: "assistant",
      content: [{ type: "text", text: archivedPlanResponse(index + 1) }],
      timestamp: timestamp + 2 * index + 1,
    },
  ]).flat();
  appendFileSync(transcript, records.map((record) => JSON.stringify(record) + "\n").join(""));
}

export async function verifyRestoredPlanAcceptance(page, window, { sessionId, taskId }) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const source = page.locator(`[data-session-id="${sessionId}"]`);
  await source.click();
  const viewport = page.locator('main [data-slot="message-scroller-viewport"]');
  const latest = archivedPlanResponse(archivedPlanTurns);
  await viewport.getByText(latest, { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const viewport = document.querySelector('main [data-slot="message-scroller-viewport"]');
    return viewport && viewport.scrollTop > 0 &&
      Math.abs(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop) <= 3;
  });

  const acceptance = page.locator("[data-plan-acceptance]");
  await viewport.locator("#msg-s-0[data-deferred-chat-row]").waitFor({ state: "attached" });
  assert.equal(await acceptance.count(), 0, "The distant plan content should wait for a reveal");

  await resize(page, window, narrow, 1.5);
  await selectAppearance(page, locales[1], locales[1], "dark");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("textbox", { name: "Search" }).fill(acceptancePlan);
  // The confirmed user message follows the proposal and its tool output in transcript order.
  await palette.locator(`[data-session-search-hit="${sessionId}"]`)
    .getByText(acceptancePlan, { exact: true }).last().click();
  const find = page.locator("[data-chat-find-input]");
  await find.waitFor();
  assert.equal(await find.inputValue(), acceptancePlan);
  const planRow = viewport.locator('[data-slot="message-scroller-item"]').filter({ has: acceptance });
  await planRow.locator("[data-chat-find-current]").filter({ hasText: acceptancePlan }).waitFor();
  await page.waitForFunction(() => {
    const viewport = document.querySelector('main [data-slot="message-scroller-viewport"]');
    const match = viewport?.querySelector("[data-chat-find-current]");
    if (!match) return false;
    const bounds = viewport.getBoundingClientRect();
    const target = match.getBoundingClientRect();
    return target.bottom > bounds.top && target.top < bounds.bottom;
  });
  await find.press("Escape");

  const disclosure = button(acceptance, "Plan acceptance");
  const condition = (index) => acceptance.locator("[data-plan-criterion]").nth(index);
  assert.equal(await acceptance.getAttribute("data-plan-acceptance"), taskId);
  await disclosure.press("Enter");
  await condition(0).getByText("Passed", { exact: true }).waitFor();
  await condition(1).getByText("Failed", { exact: true }).waitFor();
  const diffAction = button(condition(2), "View saved diff");
  await diffAction.press("Enter");
  const diff = page.getByRole("dialog", { name: "Saved diff", exact: true });
  await diff.locator('[data-diff-line="removed"]').getByText("Baseline", { exact: true }).waitFor();
  await diff.locator('[data-diff-line="added"]').getByText("Accepted change", { exact: true }).waitFor();
  assert.doesNotMatch(await diff.innerText(), /Unrelated later change/);
  await assertFits(diff);
  await page.keyboard.press("Escape");
  await diff.waitFor({ state: "hidden" });
  await diffAction.and(page.locator(":focus")).waitFor();

  const planId = (await planRow.getAttribute("id")).slice("msg-".length);
  await button(planRow, "Branch from here").press("Enter");
  await page.waitForFunction(async (original) => {
    const { sessionId } = await window.pi.getSnapshot();
    return sessionId && sessionId !== original;
  }, sessionId);
  const branch = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(branch.sessionId && branch.sessionId !== sessionId);
  assert.equal(branch.messages.at(-1)?.id, planId);
  assert.ok(branch.messages.at(-1)?.parts.some(({ text }) => text === acceptancePlan));
  assert.equal(await acceptance.count(), 0, "The original task evidence belongs to its source chat");
}

const relocationReference = "relocation-reference.txt";
const relocationDraft = "Use the relocated reference ";
const relocationNewDraft = "Preserve this separate project draft.";
const relocationHistory = "The original project chat has history.";

export async function seedProjectRelocation(page, model, { source, conflict }) {
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "relocation-model", kind: "openai-compatible", name: "Relocation fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "relocation-model",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, source);
  await send(page, "Start a chat in the original project.");
  const trust = page.locator("[data-project-trust-card]");
  await button(trust, "Trust project configuration").press("Enter");
  const first = await model.nextCompletion();
  first.write({ content: relocationHistory });
  first.finish();
  await button(page, "Send").waitFor();
  const { sessionId } = await snapshot();
  const { worktree, draftId } = await page.evaluate(async ({ id, oldRoot, name, text, conflict, newDraft }) => {
    await window.pi.sessionSaveDraft(id, [text, {
      type: "file", id: name, label: name, meta: { workingDirectory: oldRoot },
    }]);
    const { branches } = await window.pi.sessionGitWorktrees(id);
    const base = branches.find(({ name }) => name === "main");
    const { worktree } = await window.pi.sessionCreateGitWorktree(id, {
      baseBranch: base.name, baseCommit: base.commit, branch: "codex/relocation-fixture",
    });
    const { composerId: draftId } = await window.pi.sessionNew({ directory: oldRoot });
    await window.pi.sessionSaveDraft(draftId, [newDraft]);
    await window.pi.sessionOpenDroppedProject(conflict);
    const { composerId: conflictId } = await window.pi.getSnapshot();
    await window.pi.sessionSaveDraft(conflictId, ["This project already owns a draft."]);
    await window.pi.sessionLoad(id);
    return { worktree, draftId };
  }, { id: sessionId, oldRoot: source, name: relocationReference, text: relocationDraft, conflict, newDraft: relocationNewDraft });
  await editor(page).locator("[data-mention]").getByText(relocationReference, { exact: true }).waitFor();
  const bench = restoredWorkbench(page);
  await page.locator("#review-trigger").press("Enter");
  await waitForReviewTransition(bench.review);
  await searchReviewFile(page, bench.review, relocationReference);
  await page.waitForFunction(({ key, id, directory, path }) => {
    const entries = JSON.parse(localStorage.getItem(key) ?? "null")?.entries ?? [];
    return entries.some((entry) => entry.sessionId === id && entry.workingDirectory === directory && entry.selectedPath === path);
  }, { key: workbenchPreferences, id: sessionId, directory: source, path: relocationReference });
  await bench.close();
  return { sessionId, draftId, worktree };
}

export async function verifyProjectRelocation(page, window, app, model, { source, destination, conflict }, seeded) {
  const { sessionId, draftId, worktree } = seeded;
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const selectFolder = (directory) => app.evaluate(({ dialog }, folder) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [folder] };
    };
  }, directory);
  const sourceRegion = page.getByRole("region", { name: source, exact: true });
  const more = button(sourceRegion, "Project actions for " + basename(source));
  const dialog = page.getByRole("dialog", { name: "Relocate project", exact: true });
  const open = async (directory) => {
    await selectFolder(directory);
    await more.press("Enter");
    await page.getByRole("menuitem", { name: "Relocate project…", exact: true }).click();
    await dialog.waitFor();
  };

  await resize(page, window, wide);
  await open(conflict);
  await dialog.locator('[data-project-relocation-blocked="target-conflict"]').waitFor();
  await dialog.getByText(conflict, { exact: true }).waitFor();
  assert.equal(await button(dialog, "Relocate").isDisabled(), true);
  await button(dialog, "Cancel").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await more.and(page.locator(":focus")).waitFor();
  assert.equal((await snapshot()).sessions.find(({ id }) => id === sessionId).workingDirectory, source);

  await open(conflict);
  await selectFolder(destination);
  await button(dialog, "Choose another folder…").press("Enter");
  await dialog.getByText(destination, { exact: true }).waitFor();
  await dialog.locator('[data-project-relocation-worktree="verified"]').getByText(worktree.directory, { exact: true }).waitFor();
  await resize(page, window, narrow, 1.5);
  await assertFits(dialog);
  await button(dialog, "Relocate").and(page.locator(":enabled")).press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await resize(page, window, wide);
  const moved = await snapshot();
  assert.equal(moved.sessions.find(({ id }) => id === sessionId).workingDirectory, destination);
  assert.ok(moved.recentProjects.includes(destination));
  assert.ok(!moved.recentProjects.includes(source));
  await page.waitForFunction(({ key, id, directory }) => {
    const entries = JSON.parse(localStorage.getItem(key) ?? "null")?.entries ?? [];
    return !entries.some((entry) => entry.sessionId === id && entry.workingDirectory === directory);
  }, { key: workbenchPreferences, id: sessionId, directory: source });

  const project = page.getByRole("region", { name: destination, exact: true });
  await button(project, "Project actions for " + basename(destination)).press("Enter");
  await page.getByRole("menuitem", { name: "Resume project draft", exact: true }).click();
  await page.waitForFunction((text) => document.querySelector("[data-composer-editor]")?.innerText === text, relocationNewDraft);
  const resumed = await snapshot();
  assert.equal(resumed.composerId, draftId);
  assert.equal(resumed.draftWorkingDirectory, destination);

  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  await page.getByText(relocationHistory, { exact: true }).waitFor();
  await editor(page).locator("[data-mention]").getByText(relocationReference, { exact: true }).waitFor();
  const bench = restoredWorkbench(page);
  await page.locator("#review-trigger").press("Enter");
  await bench.review.locator('[data-review-tab="start"][aria-selected="true"]').waitFor();
  assert.equal(await bench.tabs.count(), 0);
  await bench.close();
  const trees = await page.evaluate((id) => window.pi.sessionGitWorktrees(id), sessionId);
  assert.equal(trees.worktrees.find(({ id }) => id === worktree.id).directory, worktree.directory);
  await editor(page).press("Enter");
  const trust = page.locator("[data-project-trust-card]");
  await trust.getByText("Trust this project's configuration?", { exact: true }).waitFor();
  await trust.getByText(destination, { exact: true }).waitFor();
  await button(trust, "Trust project configuration").press("Enter");
  const second = await model.nextCompletion();
  assert.match(second.input.messages.at(-1).content, /Selected mentions[\s\S]*relocation-reference\.txt/);
  assert.equal((await snapshot()).activeRuns.find(({ sessionId: id }) => id === sessionId).workingDirectory, destination);
  second.write({ content: "The moved project started a new turn." });
  second.finish();
  await button(page, "Send").waitFor();
}

export async function verifyRestoredProjectRelocation(page, destination, { sessionId, draftId }) {
  await page.evaluate((id) => window.pi.sessionLoad(id), sessionId);
  await page.getByText("The moved project started a new turn.", { exact: true }).waitFor();
  const moved = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(moved.sessionId, sessionId);
  assert.equal(moved.sessions.find(({ id }) => id === sessionId).workingDirectory, destination);
  const draft = await page.evaluate((dir) => window.pi.sessionUseRecentProject(dir), destination);
  assert.equal(draft.composerId, draftId);
  assert.equal(draft.draftWorkingDirectory, destination);
  assert.deepEqual(draft.composerDraft, [relocationNewDraft]);
}

const notificationReply = "The notification history task finished.";
const notificationOtherDraft = "Keep this unrelated draft.";

async function openNotificationHistory(page) {
  const palette = page.getByRole("dialog", { name: "Search", exact: true });
  await page.keyboard.press("Control+k");
  await button(palette, "Notification history").press("Enter");
  return palette;
}

export async function verifyNotificationHistory(page, model, project) {
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "notification-fixture", kind: "openai-compatible", name: "Notification fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "notification-fixture",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await send(page, "Prepare the task notification history fixture.");
  sendTool(await model.nextCompletion(), "history-fixture-write", "write_file", {
    path: "notification-fixture.txt", content: "Approval request fixture\n",
  });
  const card = page.locator("[data-permission-card]");
  await card.waitFor();
  const { sessionId } = await page.evaluate(() => window.pi.getSnapshot());
  const { composerId } = await page.evaluate(() => window.pi.sessionNew({ standalone: true }));
  await card.waitFor({ state: "hidden" });
  await editor(page).fill(notificationOtherDraft);
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).composerId, composerId);

  const palette = await openNotificationHistory(page);
  const pending = palette.locator('[data-notification-kind="approval"][data-notification-status="pending"]');
  await pending.waitFor();
  assert.equal(await pending.count(), 1);
  const approvalId = await pending.getAttribute("data-notification-history");
  await palette.getByRole("textbox", { name: "Search", exact: true }).press("Enter");
  await palette.waitFor({ state: "hidden" });
  await card.and(page.locator(":focus")).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, sessionId);
  await button(card, "Deny").press("Enter");
  const result = await model.nextCompletion();
  result.write({ content: notificationReply });
  result.finish();
  await page.getByText(notificationReply, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  await openNotificationHistory(page);
  await palette.locator('[data-notification-history="' + approvalId + '"][data-notification-status="resolved"]').waitFor();
  const finished = palette.locator('[data-notification-kind="success"][data-notification-status="finished"]');
  await finished.waitFor();
  const resultId = await finished.getAttribute("data-notification-history");
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });
  return { sessionId, approvalId, resultId };
}

export async function verifyRestoredNotificationHistory(page, { sessionId, approvalId, resultId }) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await editor(page).waitFor();
  const palette = await openNotificationHistory(page);
  const approval = palette.locator('[data-notification-history="' + approvalId + '"]');
  const completed = palette.locator('[data-notification-history="' + resultId + '"]');
  await approval.and(page.locator('[data-notification-status="resolved"]')).waitFor();
  await completed.and(page.locator('[data-notification-status="finished"]')).waitFor();
  await page.keyboard.press("Escape");
  await palette.waitFor({ state: "hidden" });

  await page.evaluate((id) => window.pi.sessionArchive(id, true), sessionId);
  await openNotificationHistory(page);
  await completed.and(page.locator('[data-notification-availability="archived"]')).click();
  await palette.waitFor({ state: "hidden" });
  await page.getByText(notificationReply, { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, sessionId);

  await page.evaluate((id) => window.pi.sessionDelete(id), sessionId);
  await openNotificationHistory(page);
  await approval.and(page.locator('[data-notification-availability="deleted"]')).waitFor();
  await completed.and(page.locator('[data-notification-availability="deleted"][aria-disabled="true"]')).waitFor();
  await completed.hover();
  await palette.getByRole("textbox", { name: "Search", exact: true }).press("Enter");
  assert.equal(await palette.isVisible(), true);
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, null);
  await page.keyboard.press("Escape");
}

const taskOverviewApprovalReply = "The task overview approval fixture finished.";
const taskOverviewCommandOutput = "pilot-task-overview-command-output";

async function openTaskOverview(page) {
  const overview = page.locator("[data-task-overview]");
  await page.locator("[data-task-overview-trigger]").press("Enter");
  await overview.waitFor();
  return overview;
}

async function chooseTaskOverviewFilter(page, overview, selector, name) {
  await overview.locator(selector).press("Enter");
  await page.getByRole("option", { name, exact: true }).click();
}

function taskOverviewRow(overview, sessionId, runId, state) {
  return overview.locator('[data-task-row][data-task-session="' + sessionId +
    '"][data-task-run="' + runId + '"][data-task-state="' + state + '"]');
}

export function seedVerificationRecovery(profile, project, worktreeDirectories) {
  const git = (...args) => execFileSync("git", args, {
    cwd: project, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const baseCommit = git("rev-parse", "HEAD");
  const sessionDirectory = join(profile, "sessions");
  const startedAt = Date.now() - 5_000;
  const worktrees = worktreeDirectories.map((directory, index) => {
    const branch = `codex/verification-recovery-${index}`;
    git("worktree", "add", "-qb", branch, directory, baseCommit);
    return { id: randomUUID(), directory, branch, projectDirectory: project, baseBranch: "main", baseCommit };
  });
  const sessions = worktrees.map(({ directory }, index) => ({
    id: randomUUID(),
    title: `Review verification in worktree ${index + 1}`,
    titleCustom: true,
    workingDirectory: directory,
    createdAt: startedAt,
    updatedAt: startedAt,
  }));
  mkdirSync(sessionDirectory, { recursive: true });
  writeFileSync(join(sessionDirectory, "index.json"), JSON.stringify({
    formatVersion: 1, sessions, recentProjects: [project], worktrees,
  }));
  return sessions.map((session, index) => {
    const { id: sessionId, workingDirectory, title } = session;
    const directory = join(sessionDirectory, "verification", sessionId);
    mkdirSync(directory, { recursive: true });
    const transcript = [
      { type: "pilot_transcript", formatVersion: 1 },
      { role: "user", content: title, timestamp: startedAt },
    ];
    writeFileSync(join(sessionDirectory, sessionId + ".jsonl"),
      transcript.map((row) => JSON.stringify(row)).join("\n") + "\n");
    const runId = randomUUID();
    const primary = join(directory, runId + ".json");
    const marker = `Saved output from worktree ${index + 1}`;
    const initial = {
      sessionId, runId, kind: "test", workingDirectory, command: "node --version",
      shell: process.platform === "win32" ? "powershell" : "bash",
      task: { taskId: runId, title }, startedAt, status: "running", output: "",
      durationMs: 0, exitCode: null, revision: 0,
    };
    const saved = { ...initial, output: workingDirectory + "\n" + marker + "\n", durationMs: 115, revision: 1 };
    if (index === 1) {
      writeFileSync(primary, JSON.stringify(saved));
      return { primary, saved, marker };
    }
    // An atomic replacement failure leaves the initial primary and the completed temporary record.
    const completed = { ...saved, status: "success", exitCode: 0 };
    writeFileSync(primary, JSON.stringify(initial));
    writeFileSync(primary + ".tmp", JSON.stringify(completed));
    return { primary, saved: completed, marker };
  });
}

export async function verifyVerificationRecovery(page, window, [completed, interrupted]) {
  await page.evaluate(() => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
  });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const openVerification = async ({ saved, marker }, state) => {
    const overview = await openTaskOverview(page);
    const row = taskOverviewRow(overview, saved.sessionId, saved.runId, state);
    await row.waitFor();
    assert.equal(await row.count(), 1);
    await row.getByRole("button").press("Enter");
    await overview.waitFor({ state: "hidden" });
    const detail = page.locator(`[data-verification-detail="${saved.runId}"]`);
    await detail.locator(`[data-verification-status="${state}"]`).waitFor();
    assert.equal(await detail.locator("[data-verification-cwd]").innerText(), saved.workingDirectory);
    assert.equal(await detail.locator("[data-verification-exit-code]").innerText(), String(saved.exitCode ?? "—"));
    assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, saved.sessionId);
    const disclosure = button(detail, "Output");
    if (await disclosure.getAttribute("aria-expanded") === "false") await disclosure.press("Enter");
    const output = detail.locator("[data-verification-output]");
    await output.getByText(marker, { exact: false }).waitFor();
    return { detail, output, disclosure };
  };
  const recovered = await openVerification(completed, "success");
  await recovered.detail.locator('[data-verification-output-issue="save-failed"]').waitFor();
  assert.ok(!(await recovered.output.innerText()).includes(interrupted.marker));
  const partial = await openVerification(interrupted, "interrupted");
  await partial.detail.locator("[data-verification-interrupted]").waitFor();
  assert.ok(!(await partial.output.innerText()).includes(completed.marker));

  writeFileSync(completed.primary, "{\n");
  const unreadable = await openVerification(completed, "success");
  const readIssue = unreadable.detail.locator('[data-verification-output-issue="read-failed"]');
  await readIssue.filter({ hasText: "INVALID_RECORD" }).waitFor();
  writeFileSync(completed.primary, JSON.stringify(completed.saved));
  await button(unreadable.detail, "Retry reading verification output").press("Enter");
  await readIssue.waitFor({ state: "hidden" });
  await unreadable.disclosure.and(page.locator(":focus")).waitFor();
  if (await unreadable.disclosure.getAttribute("aria-expanded") === "false")
    await unreadable.disclosure.press("Enter");
  await unreadable.output.getByText(completed.marker, { exact: false }).waitFor();
}

async function waitForTaskOverviewData(read, description) {
  const deadline = Date.now() + 15_000;
  do {
    const result = await read();
    if (result) return result;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail("Timed out waiting for " + description);
}

export async function verifyTaskOverview(page, model, approvalProject, verificationProject) {
  const verificationCommand = "node task-overview-check.cjs";
  writeFileSync(join(verificationProject, "task-overview-check.cjs"),
    "console.log(process.cwd()); process.exitCode = 7;\n");
  await page.evaluate(async ({ baseUrl, modelId }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "task-overview-fixture", kind: "openai-compatible", name: "Task overview fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "task-overview-fixture",
      approvalMode: "standard",
      commandShell: "powershell",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const newProjectChat = async (directory) => {
    await page.evaluate((folder) => window.pi.sessionOpenDroppedProject(folder), directory);
    await waitForTaskOverviewData(async () => {
      const current = await snapshot();
      return current.sessionId === null && current.draftWorkingDirectory === directory;
    }, "the project draft");
  };

  await newProjectChat(verificationProject);
  await send(page, "Prepare a session for the task overview verification.");
  const verificationReply = "The verification project is ready.";
  const ready = await model.nextCompletion();
  ready.write({ content: verificationReply });
  ready.finish();
  await page.getByText(verificationReply, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const verificationSession = (await snapshot()).sessionId;
  assert.ok(verificationSession);
  const verificationRun = await page.evaluate(({ id, directory, command }) =>
    window.pi.sessionStartVerification(id, { kind: "test", workingDirectory: directory, command }),
  { id: verificationSession, directory: verificationProject, command: verificationCommand });
  assert.equal(verificationRun.workingDirectory, verificationProject);
  await waitForAcceptanceVerification(page, verificationSession, verificationRun.runId, "failed");

  const command = "node task-overview-background.cjs; exit $LASTEXITCODE";
  writeFileSync(join(verificationProject, "task-overview-background.cjs"),
    `console.log(${JSON.stringify(taskOverviewCommandOutput)}); console.log(process.cwd()); process.exitCode = 7;\n`);
  await send(page, "Run the task overview background command fixture.");
  const commandCompletion = await model.nextCompletion();
  const commandRun = (await snapshot()).activeRuns.find(({ sessionId }) => sessionId === verificationSession);
  assert.ok(commandRun);
  sendTool(commandCompletion, "task-overview-background", "bash", { command, background: true });
  const card = page.locator("[data-permission-card]");
  await card.getByText(command, { exact: true }).waitFor();
  await button(card, "Allow once").press("Enter");
  const commandReply = await model.nextCompletion();
  const commandScope = { sessionId: verificationSession, runId: commandRun.runId };
  const commandNotices = await waitForTaskOverviewData(async () => {
    const matches = await page.evaluate(async ({ sessionId, runId }) =>
      (await window.pi.taskNotificationHistory()).filter(
        (entry) => entry.sessionId === sessionId && entry.runId === runId && entry.kind === "background-command",
      ), commandScope);
    return matches.length ? matches : undefined;
  }, "the background command notification");
  assert.equal(commandNotices.length, 1);
  const [commandNotice] = commandNotices;
  assert.ok(commandNotice.command?.terminalId);
  assert.equal(commandNotice.command.result, "failed");
  assert.equal(commandNotice.command.exitCode, 7);
  assert.equal(commandNotice.command.workingDirectory, verificationProject);
  const commandToolResult = commandReply.input.messages.at(-1);
  assert.equal(commandToolResult?.role, "tool");
  assert.match(commandToolResult.content, new RegExp(commandNotice.command.terminalId));
  const commandAgentReply = "The agent finished while preserving the background command result.";
  commandReply.write({ content: commandAgentReply });
  commandReply.finish();
  await page.getByText(commandAgentReply, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  await waitForTaskOverviewData(async () => {
    const current = await snapshot();
    const session = current.sessions.find(({ id }) => id === verificationSession);
    return session?.lastTask?.agentRunId === commandRun.runId && session.lastRunResult === "success";
  }, "the successful Agent run for the background command");

  await newProjectChat(approvalProject);
  await send(page, "Request a task overview approval in this project.");
  const approvalCompletion = await model.nextCompletion();
  const approvalSnapshot = await snapshot();
  const approvalSession = approvalSnapshot.sessionId;
  const live = approvalSnapshot.activeRuns.find(({ sessionId }) => sessionId === approvalSession);
  assert.ok(live);
  assert.equal(live.workingDirectory, approvalProject);
  const approvalRunId = live.runId;
  let overview = await openTaskOverview(page);
  const running = taskOverviewRow(overview, approvalSession, approvalRunId, "running");
  await running.waitFor();
  assert.equal(await running.getAttribute("data-task-directory"), approvalProject);
  await page.keyboard.press("Escape");
  await overview.waitFor({ state: "hidden" });

  const approvalFile = "task-overview-approval.txt";
  sendTool(approvalCompletion, "task-overview-write", "write_file", { path: approvalFile, content: "Approval fixture\n" });
  await card.getByText(join(approvalProject, approvalFile), { exact: true }).waitFor();
  await page.evaluate((id) => window.pi.sessionLoad(id), verificationSession);
  await card.waitFor({ state: "hidden" });
  await page.reload();
  await page.getByText(verificationReply, { exact: true }).waitFor();

  overview = await openTaskOverview(page);
  const pending = taskOverviewRow(overview, approvalSession, approvalRunId, "pending");
  const failed = taskOverviewRow(overview, verificationSession, verificationRun.runId, "failed");
  const commandFailed = taskOverviewRow(overview, verificationSession, commandRun.runId, "failed")
    .and(overview.locator('[data-task-source="notification"]'));
  await pending.waitFor();
  await failed.waitFor();
  await commandFailed.waitFor();
  assert.equal(await pending.count(), 1);
  assert.equal(await commandFailed.count(), 1);
  assert.equal(await pending.getAttribute("data-task-directory"), approvalProject);
  assert.equal(await failed.getAttribute("data-task-directory"), verificationProject);
  assert.equal(await failed.getAttribute("data-task-source"), "verification");
  assert.equal(await commandFailed.getAttribute("data-task-directory"), verificationProject);
  assert.equal(await commandFailed.getAttribute("data-task-exit-code"), "7");
  await chooseTaskOverviewFilter(page, overview, "[data-task-scope]", "Current project");
  await pending.waitFor({ state: "hidden" });
  await failed.waitFor();
  await commandFailed.waitFor();
  await chooseTaskOverviewFilter(page, overview, "[data-task-scope]", "All projects");
  await pending.waitFor();
  await chooseTaskOverviewFilter(page, overview, "[data-task-status-filter]", "Failed");
  await pending.waitFor({ state: "hidden" });
  await failed.waitFor();
  await chooseTaskOverviewFilter(page, overview, "[data-task-status-filter]", "All statuses");
  await pending.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await card.and(page.locator(":focus")).waitFor();
  assert.equal((await snapshot()).sessionId, approvalSession);
  assert.equal((await snapshot()).pendingPermissions[0]?.callId, "task-overview-write");
  await button(card, "Deny").press("Enter");
  const finished = await model.nextCompletion();
  finished.write({ content: taskOverviewApprovalReply });
  finished.finish();
  await page.getByText(taskOverviewApprovalReply, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  assert.equal(existsSync(join(approvalProject, approvalFile)), false);

  overview = await openTaskOverview(page);
  await failed.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  const detail = page.locator('[data-verification-detail="' + verificationRun.runId + '"]');
  await detail.locator('[data-verification-status="failed"]').waitFor();
  assert.equal(await detail.locator("[data-verification-exit-code]").innerText(), "7");
  assert.equal((await snapshot()).sessionId, verificationSession);
  const result = await page.evaluate(([id, runId]) => window.pi.sessionVerificationRun(id, runId),
    [verificationSession, verificationRun.runId]);
  assert.equal(result.workingDirectory, verificationProject);
  assert.ok(result.output.split(/\r?\n/).includes(verificationProject));
  return {
    approvalSession, approvalRunId, verificationSession, verificationRunId: verificationRun.runId, verificationProject,
    commandRunId: commandRun.runId, commandNotificationId: commandNotice.id, terminalId: commandNotice.command.terminalId,
  };
}

export async function verifyRestoredTaskOverview(page, fixture) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  const overview = await openTaskOverview(page);
  const completed = taskOverviewRow(overview, fixture.approvalSession, fixture.approvalRunId, "success");
  const failed = taskOverviewRow(overview, fixture.verificationSession, fixture.verificationRunId, "failed");
  await completed.waitFor();
  await failed.waitFor();
  assert.equal(await completed.count(), 1);
  assert.equal(await failed.count(), 1);
  await failed.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  const detail = page.locator('[data-verification-detail="' + fixture.verificationRunId + '"]');
  await detail.locator('[data-verification-status="failed"]').waitFor();
  assert.equal(await detail.locator("[data-verification-exit-code]").innerText(), "7");
  const output = detail.locator("[data-verification-output]");
  await output.filter({ hasText: fixture.verificationProject }).waitFor();
  assert.ok((await output.innerText()).split(/\r?\n/).includes(fixture.verificationProject));
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, fixture.verificationSession);

  await openTaskOverview(page);
  const commandFailed = taskOverviewRow(overview, fixture.verificationSession, fixture.commandRunId, "failed")
    .and(overview.locator('[data-task-source="notification"]'));
  await commandFailed.waitFor();
  assert.equal(await commandFailed.count(), 1);
  assert.equal(await commandFailed.getAttribute("data-task-directory"), fixture.verificationProject);
  assert.equal(await commandFailed.getAttribute("data-task-exit-code"), "7");
  const restoredNotices = await page.evaluate(async (terminalId) =>
    (await window.pi.taskNotificationHistory()).filter((entry) => entry.command?.terminalId === terminalId),
  fixture.terminalId);
  assert.deepEqual(restoredNotices.map(({ id }) => id), [fixture.commandNotificationId]);
  await commandFailed.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await terminalStatus(page, "failed").waitFor();
  await page.locator("[data-terminal-screen]").getByRole("listitem")
    .filter({ hasText: new RegExp("^" + taskOverviewCommandOutput + "$") }).waitFor();
  const terminal = (await terminalRecords(page, fixture.verificationSession)).find(({ id }) => id === fixture.terminalId);
  assert.ok(terminal);
  assert.equal(terminal.workingDirectory, fixture.verificationProject);
  assert.equal(terminal.exitCode, 7);
  await waitForTaskOverviewData(async () => {
    const text = stripVTControlCharacters((await terminalOutput(page, terminal)).data);
    return text.split(/\r\n?|\n/).includes(fixture.verificationProject);
  }, "the restored terminal working directory in the command output");
  await page.evaluate((id) => window.pi.sessionArchive(id, true), fixture.approvalSession);
  await openTaskOverview(page);
  await completed.getByRole("button").press("Enter");
  await overview.waitFor({ state: "hidden" });
  await page.getByText(taskOverviewApprovalReply, { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, fixture.approvalSession);
  await page.evaluate((id) => window.pi.sessionDelete(id), fixture.approvalSession);
  await openTaskOverview(page);
  await failed.waitFor();
  await completed.getByRole("button", { disabled: true }).waitFor();
  await page.keyboard.press("Escape");
  await overview.waitFor({ state: "hidden" });
}

export async function verifyBackgroundCommandResults(page, window, model, project) {
  const shell = process.platform === "win32" ? "powershell" : "bash";
  await page.evaluate(async ({ baseUrl, modelId, shell }) => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "light");
    await window.pi.settingsSave({
      providers: [{ id: "background-results-fixture", kind: "openai-compatible",
        name: "Background results fixture", baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "background-results-fixture", approvalMode: "standard", commandShell: shell,
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId, shell });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const results = [];
  for (const [name, exitCode] of [["a", 0], ["b", 7]]) {
    await page.evaluate((path) => window.pi.sessionOpenDroppedProject(path), project);
    await waitForProjectDraft(page, project);
    const draft = await page.evaluate(async (name) => {
      const { composerId } = await window.pi.getSnapshot();
      const { branches } = await window.pi.sessionGitWorktrees(composerId);
      const main = branches.find(({ name }) => name === "main");
      return window.pi.sessionCreateGitWorktree(composerId, {
        branch: `codex/background-result-${name}`, baseBranch: main.name, baseCommit: main.commit,
      });
    }, name);
    const directory = draft.worktree.directory;
    await waitForProjectDraft(page, directory);
    const marker = `Saved background output from worktree ${name.toUpperCase()}`;
    const reply = `The background task in worktree ${name.toUpperCase()} is recorded.`;
    writeFileSync(join(directory, "background-result.cjs"), [
      'require("node:fs").appendFileSync("background-invocations.log", "run\\n");',
      `console.log(${JSON.stringify(marker)}); console.log(process.cwd()); process.exitCode = ${exitCode};`,
    ].join("\n"));
    const command = "node background-result.cjs" + (shell === "powershell" ? "; exit $LASTEXITCODE" : "");
    await send(page, `Run the background fixture in worktree ${name.toUpperCase()}.`);
    const running = await model.nextCompletion();
    const { sessionId: composerId, activeRuns } = await snapshot();
    const { runId } = activeRuns.find(({ sessionId }) => sessionId === composerId);
    sendTool(running, `background-result-${name}`, "bash", { command, background: true });
    const permission = page.locator("[data-permission-card]");
    await permission.getByText(command, { exact: true }).waitFor();
    await button(permission, "Allow once").press("Enter");
    const answer = await model.nextCompletion();
    const status = exitCode === 0 ? "success" : "failed";
    const record = await waitForTaskOverviewData(async () => (await terminalRecords(page, composerId))
      .find((record) => record.source === "agent" && record.status === status && record.saved), "saved background command");
    answer.write({ content: reply });
    answer.finish();
    await page.getByText(reply, { exact: true }).waitFor();
    await waitForNextTurnIdle(page, composerId);
    assert.equal(record.runId, runId);
    assert.equal(record.workingDirectory, directory);
    assert.equal(record.exitCode, exitCode);
    results.push({ record, marker, reply });
  }
  assert.notEqual(results[0].record.workingDirectory, results[1].record.workingDirectory);
  return results;
}

export async function verifyRestoredBackgroundCommandResults(page, window, model, [first, second]) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const load = (id) => page.evaluate((id) => window.pi.sessionLoad(id), id);
  const panel = page.locator("[data-terminal-panel]:visible");
  const continuation = panel.locator("[data-terminal-continue]");
  const openFromReply = async ({ record, marker, reply }) => {
    await load(record.composerId);
    await page.getByText(reply, { exact: true }).waitFor();
    const list = await terminalRecords(page, record.composerId);
    assert.deepEqual(list.filter((item) => item.saved).map(({ id }) => id), [record.id]);
    const original = list.find(({ id }) => id === record.id);
    assert.equal(original.workingDirectory, record.workingDirectory);
    assert.equal(original.exitCode, record.exitCode);
    await page.locator(`[data-reply-background-command="${record.id}"]`).press("Enter");
    await terminalStatus(page, record.status).waitFor();
    assert.equal(await panel.locator("[data-terminal-cwd]").innerText(), record.workingDirectory);
    assert.equal(await panel.locator("[data-terminal-exit-code]").innerText(), `Exit code ${record.exitCode}`);
    assert.match((await terminalOutput(page, record)).data, new RegExp(marker));
  };
  await openFromReply(first);
  await openFromReply(second);
  const { composerId, id, workingDirectory, exitCode, command } = first.record;
  await page.evaluate((id) => window.pi.sessionArchive(id, true), composerId);
  await openFromReply(first);
  await continuation.and(panel.getByRole("button", { disabled: true })).waitFor();
  await page.evaluate((id) => window.pi.sessionArchive(id, false), composerId);
  await openFromReply(first);
  const draft = "Keep this unsent draft while reading the result.";
  await editor(page).fill(draft);
  await continuation.press("Enter");
  const requested = await model.nextCompletion();
  const last = requested.input.messages.at(-1);
  assert.equal(last.role, "user");
  const text = typeof last.content === "string" ? last.content : last.content.find(({ type }) => type === "text")?.text;
  assert.match(text, /^Continue the current task using this saved background command result\./);
  const evidence = JSON.parse(text.slice(text.indexOf("\n\n") + 2));
  assert.deepEqual({ workingDirectory: evidence.workingDirectory, exitCode: evidence.exitCode, command: evidence.command },
    { workingDirectory, exitCode, command });
  assert.match(evidence.output, new RegExp(first.marker));
  assert.doesNotMatch(evidence.output, new RegExp(second.marker));
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).activeRuns.find(({ sessionId }) => sessionId === composerId).workingDirectory, workingDirectory);
  assert.equal(await editor(page).innerText(), draft);
  requested.write({ content: "Continued in the original worktree using the saved result." });
  requested.finish();
  await page.getByText("Continued in the original worktree using the saved result.", { exact: true }).waitFor();
  await waitForNextTurnIdle(page, composerId);
  assert.equal(readFileSync(join(workingDirectory, "background-invocations.log"), "utf8"), "run\n");
  const notices = await page.evaluate(async (id) => (await window.pi.taskNotificationHistory())
    .filter((notice) => notice.command?.terminalId === id), id);
  assert.equal(notices.length, 1);

  renameSync(second.record.workingDirectory, second.record.workingDirectory + " moved");
  await openFromReply(second);
  if (!(await continuation.isDisabled())) {
    await continuation.press("Enter");
    await panel.locator("[data-terminal-continue-error]").waitFor();
  }
  assert.ok(!(await page.evaluate(() => window.pi.getSnapshot())).activeRuns.length);
  await page.evaluate((id) => window.pi.sessionDelete(id), composerId);
  await page.locator(`[data-session-id="${composerId}"]`).waitFor({ state: "hidden" });
  await openFromReply(second);
  await assert.rejects(terminalOutput(page, first.record));
}

async function chooseImportPaths(app, paths, properties) {
  await app.evaluate(({ dialog }, fixture) => {
    const show = dialog.showOpenDialog;
    dialog.showOpenDialog = async (parent, options) => {
      dialog.showOpenDialog = show;
      if (!parent || !fixture.properties.every((property) => options.properties.includes(property)))
        throw new Error("Expected the session import picker for " + fixture.properties.join(", "));
      return { filePaths: fixture.paths, canceled: fixture.paths.length === 0 };
    };
  }, { paths, properties });
}

export async function verifySessionImport(page, window, app, directory, project) {
  const codex = join(directory, "rollout-codex.jsonl");
  const claude = join(directory, "claude.jsonl");
  const changed = join(directory, "changed.jsonl");
  const empty = join(directory, "empty.jsonl");
  const copy = join(directory, "copy.jsonl");
  const timestamp = "2026-12-05T10:00:00.000Z";
  const sourceDirectory = join(directory, "original workspace");
  const codexRows = (id, prompt) => [
    { timestamp, type: "session_meta", payload: { id, cwd: sourceDirectory, timestamp } },
    { timestamp, type: "response_item", payload: { type: "message", role: "user", content: [
      { type: "input_text", text: prompt }, { type: "input_image", image_url: "data:image/png;base64,c2tpcA==" },
    ] } },
    { timestamp, type: "response_item", payload: { type: "function_call", name: "read", arguments: "{}" } },
    { timestamp, type: "response_item", payload: { type: "message", role: "assistant",
      content: [{ type: "output_text", text: "Codex historical answer." }] } },
  ];
  const jsonl = (rows) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
  const codexBody = jsonl(codexRows("pilot-import-codex", "Codex remarkable import text."));
  writeFileSync(codex, codexBody);
  writeFileSync(copy, codexBody);
  writeFileSync(changed, jsonl(codexRows("pilot-import-changed", "Will change after preview.")));
  writeFileSync(empty, jsonl(codexRows("pilot-import-empty", "").slice(0, 1)));
  writeFileSync(claude, jsonl([
    { type: "user", sessionId: "pilot-import-claude", cwd: sourceDirectory, timestamp,
      message: { role: "user", content: "Claude distinctive request." } },
    { type: "assistant", sessionId: "pilot-import-claude", timestamp,
      message: { role: "assistant", content: [
        { type: "tool_use", name: "Read", input: {} },
        { type: "text", text: "Claude historical answer." },
      ] } },
  ]));

  await selectAppearance(page, locales[0], locales[1], "dark");
  await openSettings(page, locales[1], "Storage and diagnostics");
  await resize(page, window, narrow, 1.5);
  const picker = button(page, "Choose chat files…");
  await chooseImportPaths(app, [], ["multiSelections"]);
  await picker.click();
  await page.getByRole("dialog", { name: "Preview chat imports", exact: true }).waitFor({ state: "hidden" });
  await picker.and(page.locator("button:enabled")).waitFor();
  await chooseImportPaths(app, [codex, claude, changed, empty], ["openFile", "multiSelections"]);
  await picker.click();
  const preview = page.getByRole("dialog", { name: "Preview chat imports", exact: true });
  await preview.locator('[data-session-import-entry="ready"]').nth(2).waitFor();
  await preview.locator('[data-session-import-entry="empty"]').waitFor();
  await preview.getByText("Claude Code", { exact: true }).waitFor();
  await assertFits(preview);
  await chooseImportPaths(app, [project], ["openDirectory"]);
  await preview.getByRole("combobox", { name: "Default project for this batch" }).press("Enter");
  await page.getByRole("option", { name: "Choose project folder…", exact: true }).click();
  await preview.getByRole("combobox", { name: "Default project for this batch" }).getByText(project, { exact: true }).waitFor();
  const claudeRow = preview.locator('[data-session-import-entry="ready"]').filter({ hasText: "Claude Code" });
  await claudeRow.getByRole("combobox", { name: "Import into project" }).press("Enter");
  await page.getByRole("option", { name: "No linked project", exact: true }).click();
  writeFileSync(changed, jsonl(codexRows("pilot-import-changed", "Source changed before import.")));
  await button(preview, "Import selected").press("Enter");
  const results = page.getByRole("dialog", { name: "Import results", exact: true });
  await results.locator('[data-session-import-result="imported"]').nth(1).waitFor();
  await results.locator('[data-session-import-result="failed"]').waitFor();
  await results.locator('[data-session-import-result="skipped"]').waitFor();
  await assertFits(results);

  const { sessions, activeRuns } = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(activeRuns.length, 0);
  const fromCodex = sessions.find(({ importedFrom }) => importedFrom?.source === "codex");
  const fromClaude = sessions.find(({ importedFrom }) => importedFrom?.source === "claude-code");
  assert.equal(fromCodex.workingDirectory, project);
  assert.equal(fromClaude.workingDirectory, undefined);
  assert.equal(fromCodex.importedFrom.workingDirectory, sourceDirectory);
  const codexResult = results.locator('[data-session-import-result="imported"]')
    .filter({ hasText: "Codex remarkable import text." });
  await button(codexResult, "Open chat").press("Enter");
  await page.getByText("Codex historical answer.", { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).activeRuns.length, 0);
  return { codexId: fromCodex.id, claudeId: fromClaude.id, copy, claude };
}

export async function verifySessionImportRestored(page, app, fixture) {
  const read = () => page.evaluate(async (ids) => {
    const snapshot = await window.pi.getSnapshot();
    const codex = await window.pi.sessionLoad(ids.codexId);
    const claude = await window.pi.sessionLoad(ids.claudeId);
    const results = await window.pi.sessionSearch("remarkable import");
    return { codex, claude, results, sessions: snapshot.sessions };
  }, fixture);
  const restored = await read();
  assert.match(JSON.stringify(restored.codex.messages), /Codex historical answer/);
  assert.match(JSON.stringify(restored.claude.messages), /Claude historical answer/);
  assert.match(JSON.stringify(restored.results), /remarkable import/);
  assert.equal(restored.codex.activeRuns.length + restored.claude.activeRuns.length, 0);
  await openSettings(page, locales[1], "Storage and diagnostics");
  await chooseImportPaths(app, [fixture.copy, fixture.claude], ["multiSelections"]);
  await button(page, "Choose chat files…").press("Enter");
  const preview = page.getByRole("dialog", { name: "Preview chat imports", exact: true });
  await preview.locator('[data-session-import-entry="imported"]').nth(1).waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessions.length, restored.sessions.length);
}
