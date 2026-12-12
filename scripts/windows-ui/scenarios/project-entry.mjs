// @env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { stopProcessTree } from "../../windows-process.mjs";
import {
  assertFits,
  button,
  dropLocalFiles,
  editor,
  locales,
  narrow,
  resize,
  selectAppearance,
  sendTool,
  waitForIdle,
  waitForProjectDraft,
  wide,
} from "./helpers.mjs";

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
