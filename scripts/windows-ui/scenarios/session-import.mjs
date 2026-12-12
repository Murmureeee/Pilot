// @env node
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  button,
  locales,
  narrow,
  openSettings,
  resize,
  selectAppearance,
} from "./helpers.mjs";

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
    await window.pi.sessionLoad(ids.codexId);
    const codex = await window.pi.getSnapshot();
    await window.pi.sessionLoad(ids.claudeId);
    const claude = await window.pi.getSnapshot();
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
