// @env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  button,
  locales,
  narrow,
  openSettings,
  openTaskOverview,
  resize,
  selectAppearance,
  send,
  sendTool,
  waitForNextTurnIdle,
  waitForProjectDraft,
  wide,
} from "./helpers.mjs";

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
