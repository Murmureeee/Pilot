// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertLastTurnInput,
  button,
  openTaskOverview,
  resize,
  send,
  waitForNextTurnIdle,
  wide,
} from "./helpers.mjs";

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
  await waitForDesktopState(() => page.evaluate((id) => window.pi.getSnapshot().then(({ sessionId }) => sessionId === id), id));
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
