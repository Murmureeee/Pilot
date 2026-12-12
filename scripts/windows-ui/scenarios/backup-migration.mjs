// @env node
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { seedBackupProfile } from "./backup.mjs";
import {
  assertFits,
  button,
  chooseBackup,
  confirmBackupRestart,
  expectFeedback,
  feedback,
  locales,
  openSettings,
  resize,
  selectAppearance,
  wide,
} from "./helpers.mjs";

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
