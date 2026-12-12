// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  approvedFile,
  assertFloatingFeedback,
  button,
  expectFeedback,
  feedback,
  locales,
  narrow,
  openSettings,
  planPrompt,
  resize,
  selectAppearance,
  send,
  sendTool,
  waitForProjectDraft,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

const shellSearch = 'Write-Output "PilotFindCommand"';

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

  await find.waitFor({ state: "hidden" });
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
  await trigger.focus();
  assert.equal(await trigger.evaluate(async (element) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return document.activeElement === element;
  }), true, "Closing find must not reclaim focus from the menu trigger");
  await trigger.press("Enter");
  await exportItem.press("Enter");
  await exportItem.waitFor({ state: "hidden" });
  await page.waitForFunction((element) => document.activeElement === element, await trigger.elementHandle());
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
  await waitForDesktopState(() => page.evaluate(async (id) =>
    (await window.pi.getSnapshot()).sessions.some((session) => session.id === id && session.archived), sessionId));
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
  await waitForDesktopState(() => page.evaluate(async (id) =>
    (await window.pi.getSnapshot()).sessions.some((session) => session.id === id && !session.archived), sessionId));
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
