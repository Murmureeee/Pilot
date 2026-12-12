// @env node
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const wide = { width: 1100, height: 750 };
export const narrow = { width: 720, height: 480 };
export const streamPrompt = "Desktop stream scene";
export const firstChunk = "The first part is visible";
export const approvalReply = "The desktop file approvals are complete.";
export const draft = "Keep this draft while approval is pending.";
export const approvedFile = "approved.txt";
export const planPrompt = "Plan a change to a desktop fixture file.";
export const templateName = "audit-note";
export const locales = [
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

export function button(scope, name) {
  return scope.getByRole("button", { name, exact: typeof name === "string" });
}

export function editor(page) {
  return page.locator("[data-composer-editor]");
}

export function feedback(page) {
  return page.locator("[data-feedback-bar] [data-sonner-toast][data-visible=true][data-removed=false]");
}

export async function expectFeedback(page, title, type = "success") {
  const notice = feedback(page).filter({ has: page.getByText(title, { exact: typeof title === "string" }) });
  await notice.and(page.locator('[data-type="' + type + '"]')).waitFor();
  assert.equal(await feedback(page).count(), 1, "Only one feedback notice should be visible");
  return notice;
}

export async function assertMutedActivity(locator, animation) {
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

export async function assertFloatingFeedback(notice, heading) {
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

export async function resize(page, window, { width, height }, zoom = 1) {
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

export async function waitForReviewTransition(review) {
  await review.evaluate(async (panel) => {
    const transitions = panel.getAnimations().filter((animation) => animation instanceof CSSTransition);
    await Promise.allSettled(transitions.map((animation) => animation.finished));
  });
}

export async function assertFits(locator) {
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

export async function assertReviewToolbarOrder(toolbar) {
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

export async function send(page, text) {
  await editor(page).fill(text);
  await page.keyboard.press("Enter");
}

export async function waitForIdle(page) {
  await editor(page).waitFor();
  await button(page, "发送").waitFor();
}

export async function openSettings(page, locale, section) {
  await button(page, locale.settings).click();
  const navigation = page.getByRole("navigation", { name: locale.settings, exact: true });
  await navigation.getByRole("searchbox").fill("");
  await button(navigation, section).click();
  await page.getByRole("heading", { name: section, exact: true }).and(page.locator(":focus")).waitFor();
}

export async function selectAppearance(page, current, locale, theme, focusTarget = "[data-composer-editor]") {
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

export async function assertFocusedSetting(page, key) {
  const control = page.locator(`[data-settings-target="${key}"]`).and(page.locator(":focus"));
  await control.waitFor();
  await waitForReviewTransition(page.locator(".workbench-sidebar-slot"));
  await assertFits(control);
}

export const conversationDisplayViewport = 'main [data-slot="message-scroller-viewport"]';

export async function waitForConversationLayout(page) {
  await page.waitForFunction((selector) => {
    const scroller = document.querySelector(selector);
    if (!scroller) return false;
    const sidebar = document.querySelector(".workbench-sidebar-slot");
    return [...scroller.getAnimations({ subtree: true }), ...(sidebar?.getAnimations() ?? [])]
      .every((animation) => animation.playState !== "running" ||
        !Number.isFinite(animation.effect?.getComputedTiming().endTime));
  }, conversationDisplayViewport);
}

export async function chooseBackup(app, kind, path, extension = "pilot-backup") {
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

export async function confirmBackupRestart(page, app, profile) {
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

export async function openReviewChanges(page) {
  const changes = page.locator('[data-review-tab="changes"]');
  if (await changes.isVisible()) {
    if ((await changes.getAttribute("aria-selected")) !== "true") await changes.press("Enter");
  } else {
    await page.keyboard.press("Control+Shift+d");
  }
  await changes.and(page.locator('[aria-selected="true"]')).waitFor();
}

export async function selectChangesScope(page, name) {
  const scope = page.locator('[data-changes-scope]:visible');
  await scope.press("Enter");
  await page.getByRole("option", { name, exact: true }).and(page.locator("[data-changes-range-option]")).press("Enter");
  await scope.filter({ hasText: name }).waitFor();
}

export function sendTool(completion, id, name, args, usage) {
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

export function terminalRecords(page, composerId) {
  return page.evaluate((id) => window.pi.sessionTerminals(id), composerId);
}

export function terminalOutput(page, record) {
  return page.evaluate(
    ({ composerId, id }) => window.pi.sessionTerminalOutput(composerId, id),
    { composerId: record.composerId, id: record.id },
  );
}

export function terminalStatus(page, status) {
  return page.locator('[data-terminal-panel] [data-terminal-status="' + status + '"]');
}

export function minimumTextContrast(container, selector) {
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

export async function choosePalette(page, query, name, category = /^(All|全部)$/) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: /^(Search|搜索|搜尋)$/ });
  await button(palette, category).click();
  const search = palette.getByRole("textbox");
  await search.fill(query);
  await palette.getByRole("option", { name, selected: true }).waitFor();
  await search.press("Enter");
  await palette.waitFor({ state: "hidden" });
}

export async function chooseSlash(page, command) {
  const composer = editor(page);
  await composer.fill(command);
  await composer.press("End");
  await page
    .getByRole("option", { selected: true })
    .getByText(command, { exact: true })
    .waitFor();
  await composer.press("Enter");
}

export async function waitForProjectDraft(page, directory) {
  await page.waitForFunction(async (project) => {
    const snapshot = await window.pi.getSnapshot();
    return !snapshot.sessionId && snapshot.draftWorkingDirectory === project;
  }, directory);
}

export async function searchReviewFile(page, review, path, iconId) {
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

export function gitBranchActions(page, locale = locales[1]) {
  return button(page.locator("[data-git-branch-actions]"),
    locale === locales[1] ? "Branch actions" : "分支操作");
}

export async function chooseGitBranchAction(page, trigger, name) {
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name, exact: true }).press("Enter");
}

export async function pasteImage(page, name, data) {
  await editor(page).evaluate((field, image) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.fromBase64(image.data)], image.name, { type: "image/png" }));
    field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
  }, { name, data });
}

export async function dropLocalFiles(page, files, target = editor(page), onOver) {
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

export function assertLastTurnInput(completion, text) {
  const { role, content } = completion.input.messages.at(-1);
  assert.equal(role, "user");
  const actual = typeof content === "string" ? content : content.find(({ type }) => type === "text")?.text;
  assert.equal(actual, text);
  return content;
}

export async function waitForNextTurnIdle(page, sessionId) {
  await button(page, "Send").waitFor();
  const state = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(state.sessionId, sessionId);
  assert.ok(!state.activeRuns.some(({ sessionId: id }) => id === sessionId));
}

export async function waitForAcceptanceVerification(page, id, runId, status) {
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

export async function openTaskOverview(page) {
  const overview = page.locator("[data-task-overview]");
  await page.locator("[data-task-overview-trigger]").press("Enter");
  await overview.waitFor();
  return overview;
}

export async function waitForTaskOverviewData(read, description) {
  const deadline = Date.now() + 15_000;
  do {
    const result = await read();
    if (result) return result;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail("Timed out waiting for " + description);
}
