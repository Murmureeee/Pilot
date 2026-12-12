// @env node
import { waitForDesktopState } from "./runner.mts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const thinkingModel = "Scheduled thinking fixture";
const staleModel = "定时任务的模型已不可用。请编辑任务并重新选择模型。";

function button(scope, name) {
  return scope.getByRole("button", { name, exact: true });
}

async function waitForRun(page, trigger, status, timeout = 15_000) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    const [task] = await page.evaluate(() => window.pi.scheduledTasksList());
    const latest = task?.runs[0];
    if (latest?.trigger === trigger && latest.status === status) return;
    if (latest?.trigger === trigger && ["failed", "missed", "interrupted"].includes(latest.status))
      throw new Error("Unexpected scheduled run result " + JSON.stringify(latest));
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${trigger} execution to become ${status}`);
}

async function openTasks(page) {
  await button(page, "设置").click();
  await button(page.getByRole("navigation", { name: "设置", exact: true }), "定时任务").press("Enter");
  // Section navigation moves focus to the heading on the next animation frame.
  await page.getByRole("heading", { name: "定时任务", exact: true }).and(page.locator(":focus")).waitFor();
}

async function chooseTaskAction(page, title, action) {
  const row = page.locator("[data-scheduled-task]").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  const trigger = button(row, title + " 的操作");
  const enabledTrigger = trigger.and(page.locator(":enabled"));
  await enabledTrigger.focus();
  await enabledTrigger.and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: title + " 的操作", exact: true });
  await menu.waitFor();
  await menu.getByRole("menuitem", { name: action, exact: true })
    .and(page.locator(':not([aria-disabled="true"]):not([data-disabled])'))
    .press("Enter");
  return trigger;
}

async function verifyScheduledOverview(page, model, task) {
  const manual = task.runs.find(({ trigger }) => trigger === "manual");
  await page.evaluate((id) => window.pi.sessionLoad(id), manual.sessionId);
  await page.getByText("Manual scheduled chat result.", { exact: true }).waitFor();

  const otherDirectory = join(dirname(task.directory), "other-schedule-project");
  mkdirSync(otherDirectory);
  const otherTitle = "Schedule for another project";
  const other = await page.evaluate(async ({ directory, title }) => {
    const start = new Date(Date.now() + 3_600_000).toISOString().slice(0, 16);
    const tasks = await window.pi.scheduledTasksSave({
      title,
      directory,
      prompt: "Summarize this other project.",
      frequency: "once",
      start,
      timeZone: "UTC",
      paused: true,
    });
    return tasks.find((entry) => entry.title === title).id;
  }, { directory: otherDirectory, title: otherTitle });
  try {
    await page.locator("[data-task-overview-trigger]").press("Enter");
    const overview = page.locator("[data-task-overview]");
    await overview.waitFor();
    await button(overview, "定时任务").press("Enter");
    const row = overview.locator(`[data-scheduled-task="${task.id}"]`);
    const otherRow = overview.locator(`[data-scheduled-task="${other}"]`);
    await row.waitFor();
    await otherRow.waitFor();
    const scope = overview.locator("[data-task-scope]");
    await scope.press("Enter");
    await page.getByRole("option", { name: "当前项目", exact: true }).click();
    await otherRow.waitFor({ state: "hidden" });
    await row.waitFor();

    await button(row, "暂停").press("Enter");
    await row.getByText("一次性 · 已暂停", { exact: true }).waitFor();
    await button(row, "恢复调度").and(page.locator(":enabled")).press("Enter");
    await button(row, "暂停").and(page.locator(":enabled")).waitFor();

    const run = button(row, "立即运行");
    await run.and(page.locator(":enabled")).press("Enter");
    const execution = await model.nextCompletion();
    assert.equal(execution.input.model, model.visionModelId);
    assert.equal(execution.input.reasoning_effort, "high");
    assert.deepEqual(execution.input.tools.map(({ function: tool }) => tool.name).sort(), ["glob", "grep", "read_file"]);
    await run.and(page.locator(":disabled")).waitFor();
    await row.locator("span").and(row.getByText("运行中", { exact: true })).waitFor();
    execution.write({ content: "Scheduled overview manual result." });
    execution.finish();
    await waitForRun(page, "manual", "success");

    const scheduled = task.runs.find(({ trigger }) => trigger === "schedule");
    await button(overview, "任务记录").press("Enter");
    const activity = overview.locator(`[data-task-source="schedule"][data-task-run="${scheduled.id}"]`);
    await activity.getByRole("button").press("Enter");
    const exactRun = overview.locator(`details[open] [data-scheduled-run="${scheduled.id}"]`);
    await exactRun.and(page.locator(":focus")).waitFor();
    await exactRun.getByText("定时执行", { exact: false }).waitFor();
    await button(exactRun, "打开会话").press("Enter");
    await overview.waitFor({ state: "hidden" });
    await waitForDesktopState(() => page.evaluate(async (id) => (await window.pi.getSnapshot()).sessionId === id, scheduled.sessionId));
    await page.getByText("On-time scheduled chat result.", { exact: true }).waitFor();
  } finally {
    await page.evaluate((id) => window.pi.scheduledTasksDelete(id), other);
  }
}

export async function verifyScheduledTasks(page, app, model, directory) {
  await page.evaluate(({ baseUrl, modelId, explicitModelId, thinkingModel }) => window.pi.settingsSave({
    providers: [{ id: "schedule", kind: "openai-compatible", name: "Schedule fixture", baseUrl, modelId,
      models: [{ id: modelId, name: "Schedule default fixture" }, {
        id: explicitModelId, name: thinkingModel,
        supportsThinking: true, thinkingLevels: ["off", "medium", "high"],
      }] }],
    activeProviderId: "schedule", approvalMode: "full-access",
    thinkingLevel: "medium", thinkingLevels: ["off", "medium", "high"],
  }), { baseUrl: model.baseUrl, modelId: model.modelId, explicitModelId: model.visionModelId, thinkingModel });
  await page.evaluate(() => window.pi.settingsSetNotificationsEnabled(false));
  // Direct settings IPC does not refresh the renderer's existing model catalog.
  await page.reload();
  await openTasks(page);
  const create = button(page, "创建任务…");
  await create.and(page.locator(":enabled")).waitFor();
  await create.press("Enter");
  const dialog = page.getByRole("dialog", { name: "创建定时任务" });
  await dialog.getByLabel("任务名称").fill("Check project on schedule");
  await dialog.getByLabel("任务提示词").fill("Summarize the workspace.");
  await app.evaluate(({ dialog: nativeDialog }, folder) => {
    const previous = nativeDialog.showOpenDialog;
    nativeDialog.showOpenDialog = async () => {
      nativeDialog.showOpenDialog = previous;
      return { canceled: false, filePaths: [folder] };
    };
  }, directory);
  await button(dialog, "选择目录…").press("Enter");
  await dialog.getByText(directory, { exact: true }).waitFor();
  await dialog.getByRole("combobox", { name: "模型", exact: true })
    .and(page.locator(":enabled"))
    .press("Enter");
  await page.getByRole("option", { name: /^Scheduled thinking fixture/ }).click();
  await dialog.getByRole("combobox", { name: "思考强度", exact: true }).press("Enter");
  await page.getByRole("option", { name: "高", exact: true }).click();
  const at = (Math.floor(Date.now() / 60_000) + 5) * 60_000;
  await dialog.getByLabel("开始时间").fill(new Date(at).toISOString().slice(0, 16));
  await dialog.getByLabel("时区").fill("UTC");
  await dialog.getByText(/^下次执行 /).waitFor();
  await button(dialog, "保存").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  await create.and(page.locator(":focus")).waitFor();

  const tasks = () => page.evaluate(() => window.pi.scheduledTasksList());
  const [{ id }] = await tasks();
  const selection = { providerId: "schedule", modelId: model.visionModelId };
  assert.deepEqual((await tasks())[0].model, selection);
  assert.equal((await tasks())[0].thinkingLevel, "high");
  assert.equal((await tasks())[0].nextAt, at);
  const snapshotBefore = await page.evaluate(() => window.pi.getSnapshot());
  await button(page, "立即运行").press("Enter");
  const manual = await model.nextCompletion();
  assert.equal(manual.input.model, model.visionModelId);
  assert.equal(manual.input.reasoning_effort, "high");
  assert.deepEqual(manual.input.tools.map(({ function: tool }) => tool.name).sort(), ["glob", "grep", "read_file"]);
  await assert.rejects(page.evaluate((id) => window.pi.scheduledTasksRun(id), id), /正在运行/);
  manual.write({ content: "Manual scheduled chat result." });
  manual.finish();
  await page.getByText("执行记录", { exact: true }).press("Enter");
  await page.locator("[data-scheduled-task] ol").getByText("已完成", { exact: true }).waitFor();
  const snapshotAfter = await page.evaluate(() => window.pi.getSnapshot());
  assert.equal(snapshotAfter.sessionId, snapshotBefore.sessionId);
  assert.equal(snapshotAfter.composerId, snapshotBefore.composerId);

  assert.deepEqual((await tasks())[0].runs.map(({ trigger }) => trigger), ["manual"]);
  // Keep the real scheduler interval running and move only the test app's wall clock.
  await app.evaluate((_, due) => {
    process.getBuiltinModule("node:test").mock.timers.enable({ apis: ["Date"], now: due });
  }, at);
  try {
    await waitForRun(page, "schedule", "running");
    const scheduled = await model.nextCompletion();
    assert.equal(scheduled.input.model, manual.input.model);
    assert.equal(scheduled.input.reasoning_effort, manual.input.reasoning_effort);
    scheduled.write({ content: "On-time scheduled chat result." });
    scheduled.finish();
    await waitForRun(page, "schedule", "success");
  } finally {
    await app.evaluate(() => process.getBuiltinModule("node:test").mock.timers.reset());
  }
  const task = (await tasks())[0];
  assert.equal(task.nextAt, null);
  assert.equal(task.runs[0].at, at);
  assert.deepEqual(task.runs.map(({ status, trigger }) => [status, trigger]), [["success", "schedule"], ["success", "manual"]]);
  assert.notEqual(task.runs[0].sessionId, task.runs[1].sessionId);
  const scheduledEntry = page.locator("[data-scheduled-task] ol > li").filter({ hasText: "定时执行" });
  await button(scheduledEntry, "打开会话").press("Enter");
  await page.getByText("On-time scheduled chat result.", { exact: true }).waitFor();
  await verifyScheduledOverview(page, model, task);

  await openTasks(page);
  const title = "Check project on schedule";
  const more = await chooseTaskAction(page, title, "暂停");
  await more.and(page.locator(":enabled")).waitFor();
  assert.equal((await tasks())[0].paused, true);
  await chooseTaskAction(page, title, "恢复调度");
  await more.and(page.locator(":enabled")).waitFor();
  assert.equal((await tasks())[0].paused, false);
  await chooseTaskAction(page, title, "编辑…");
  const edit = page.getByRole("dialog", { name: "编辑定时任务" });
  await edit.getByLabel("任务名称").fill("Check project again");
  await button(edit, "保存").press("Enter");
  await page.getByRole("heading", { name: "Check project again" }).waitFor();
  await button(page, "Check project again 的操作").and(page.locator(":focus")).waitFor();
}

export function seedScheduleRecovery(profile) {
  const store = join(profile, "scheduled-tasks.json");
  const saved = JSON.parse(readFileSync(store, "utf8"));
  const task = saved.tasks[0];
  task.nextAt = (Math.floor(Date.now() / 60_000) - 1) * 60_000;
  task.start = new Date(task.nextAt).toISOString().slice(0, 16);
  task.runs.unshift({ id: randomUUID(), at: Date.now() - 120_000, trigger: "manual", status: "running", sessionId: randomUUID() });
  writeFileSync(store, JSON.stringify(saved));
}

export async function verifyRecoveredSchedules(page, model) {
  await openTasks(page);
  const [restored] = await page.evaluate(() => window.pi.scheduledTasksList());
  assert.deepEqual(restored.model, { providerId: "schedule", modelId: model.visionModelId });
  assert.equal(restored.thinkingLevel, "high");
  await page.getByText("执行记录", { exact: true }).press("Enter");
  const history = page.locator("[data-scheduled-task] ol");
  await history.getByText("已错过", { exact: true }).waitFor();
  await history.getByText("已中断", { exact: true }).waitFor();
  await button(page, "重跑").first().press("Enter");
  const rerun = await model.nextCompletion();
  assert.equal(rerun.input.model, model.visionModelId);
  assert.equal(rerun.input.reasoning_effort, "high");
  rerun.write({ content: "Recovered scheduled chat result." });
  rerun.finish();
  await waitForRun(page, "retry", "success");
  const currentSettings = await page.evaluate(({ baseUrl, modelId }) => window.pi.settingsSave({
    providers: [{ id: "schedule", kind: "openai-compatible", name: "Schedule fixture", baseUrl, modelId,
      models: [{ id: modelId, name: "Schedule default fixture" }] }],
    activeProviderId: "schedule",
  }), { baseUrl: model.baseUrl, modelId: model.modelId });
  assert.ok(!currentSettings.providers[0].models.some(({ id }) => id === model.visionModelId));
  await page.reload();
  await openTasks(page);
  await chooseTaskAction(page, "Check project again", "编辑…");
  const edit = page.getByRole("dialog", { name: "编辑定时任务" });
  await edit.getByText(staleModel, { exact: true }).and(edit.getByRole("alert")).waitFor();
  const modelField = edit.getByRole("combobox", { name: "模型", exact: true });
  assert.equal(await modelField.getAttribute("aria-invalid"), "true");
  assert.equal(await modelField.innerText(), model.visionModelId);
  await button(edit, "取消").press("Enter");
  await edit.waitFor({ state: "hidden" });
  await button(page, "立即运行").press("Enter");
  await waitForRun(page, "manual", "failed");
  await page.getByText("执行记录", { exact: true }).press("Enter");
  await history.getByText(staleModel, { exact: true }).waitFor();
  const [unavailable] = await page.evaluate(() => window.pi.scheduledTasksList());
  assert.equal(unavailable.runs[0].error, staleModel);
  assert.deepEqual(unavailable.model, restored.model);
  const more = await chooseTaskAction(page, "Check project again", "删除…");
  const dialog = page.getByRole("dialog", { name: "删除定时任务？" });
  await button(dialog, "取消").press("Enter");
  await more.and(page.locator(":focus")).waitFor();
  await chooseTaskAction(page, "Check project again", "删除…");
  await button(dialog, "删除").press("Enter");
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.pi.scheduledTasksList()), []);
  await button(page, "创建任务…").and(page.locator(":focus")).waitFor();
}
