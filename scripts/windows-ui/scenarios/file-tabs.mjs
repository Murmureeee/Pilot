// @env node
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  assertFits,
  button,
  editor,
  feedback,
  locales,
  narrow,
  resize,
  searchReviewFile,
  waitForProjectDraft,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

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

export const workbenchPreferences = "pilot-workbench-preferences";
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

export function restoredWorkbench(page) {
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
