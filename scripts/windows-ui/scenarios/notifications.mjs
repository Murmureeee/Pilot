// @env node
import assert from "node:assert/strict";
import { button, editor, send, sendTool, waitForProjectDraft } from "./helpers.mjs";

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
