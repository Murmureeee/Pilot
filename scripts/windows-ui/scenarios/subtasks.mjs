// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { verifyReviewFilePresentation } from "./file-preview.mjs";
import {
  assertFits,
  button,
  chooseSlash,
  editor,
  expectFeedback,
  locales,
  minimumTextContrast,
  narrow,
  resize,
  searchReviewFile,
  selectAppearance,
  send,
  sendTool,
  waitForIdle,
  waitForProjectDraft,
  waitForReviewTransition,
  wide,
} from "./helpers.mjs";

export async function verifySubtasks(page, window, app, model, project) {
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const tokenUsage = (input, output) => ({
    prompt_tokens: input,
    completion_tokens: output,
    total_tokens: input + output,
  });
  const toolNames = ({ input }) => input.tools.map(({ function: tool }) => tool.name);
  const question = "What does notes.txt say?";
  const evidence = "Private trace fixture details.";
  const notes = ["Fixture heading.", evidence, "Fixture context.", ...Array.from(
    { length: 140 }, (_, index) => `Root note ${index + 4}`,
  )].join("\n") + "\n";
  const conclusion = "The workspace note describes the fixture. An unverified location is fake.txt:99.";
  const answer = "The project research is complete.";
  const success = page.locator("[data-subtask-status=success]");
  const trigger = (line) => page.locator("[data-slot=trace-collapsible-trigger]").filter({ has: line });
  const subtask = trigger(success);
  const trace = page.locator("[data-subtask-trace]");
  const fileEvidence = trace.locator("[data-subtask-evidence]");
  const evidenceLink = button(fileEvidence, "notes.txt:2–3");
  const waitForUsage = (input, output, contextTokens) => waitForDesktopState(() => page.evaluate(
    async ({ input, output, contextTokens }) => {
      const { usage, contextTokens: context } = await window.pi.getSnapshot();
      return usage.input === input && usage.output === output && context === contextTokens;
    },
    { input, output, contextTokens },
  ));
  const notesPath = join(project, "notes.txt");
  writeFileSync(notesPath, notes);
  mkdirSync(join(project, "references", "nested"), { recursive: true });
  mkdirSync(join(project, "examples"));
  writeFileSync(join(project, "examples", "example.ts"), "export const example = true;\n");
  writeFileSync(join(project, "references", "summary.txt"), "Workspace reference summary\n");
  const nestedPath = "references/nested/notes.txt";
  writeFileSync(join(project, nestedPath), "嵌套文件预览\n" + "Nested note\n".repeat(120));
  writeFileSync(join(project, "references", "nested", "appendix.txt"), "Breadcrumb sibling fixture\n");
  for (let index = 0; index < 24; index++) {
    const suffix = String(index).padStart(2, "0");
    mkdirSync(join(project, "references", "branch-" + suffix));
    writeFileSync(join(project, "references", "nested", "details-" + suffix + ".txt"), "Breadcrumb scroll fixture\n");
  }
  const longFolder = join(project, "workspace-layout", "release-notes");
  mkdirSync(longFolder, { recursive: true });
  writeFileSync(join(longFolder, "release-notes.md"), "# Breadcrumb layout fixture\n");
  writeFileSync(join(project, "empty.txt"), "");
  writeFileSync(join(project, "binary.bin"), Buffer.from([0, 1, 255]));
  writeFileSync(join(project, "large.txt"), "x".repeat(256 * 1024 + 1));
  await page.evaluate(async ({ baseUrl, modelId }) => {
    await window.pi.settingsSave({
      providers: [{ id: "subtask-model", kind: "openai-compatible", name: "Subtask fixture",
        baseUrl, modelId, models: [{ id: modelId, name: "Subtask test model" }] }],
      activeProviderId: "subtask-model",
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId });
  await page.reload();
  await waitForProjectDraft(page, project);

  await send(page, "Delegate research on the workspace note.");
  const parent = await model.nextCompletion();
  assert.ok(toolNames(parent).includes("run_subtask"));
  sendTool(parent, "fixture-subtask", "run_subtask", { question }, tokenUsage(11, 3));
  const child = await model.nextCompletion();
  assert.equal(child.input.model, parent.input.model);
  assert.deepEqual(toolNames(child), ["read_file", "glob", "grep"]);
  assert.deepEqual(child.input.messages.filter(({ role }) => role === "user").map(({ content }) => content),
    [[{ type: "text", text: question }]]);
  await page.locator("[data-subtask-status=running][data-status=running]").getByText(question, { exact: false }).waitFor();
  sendTool(child, "fixture-subtask-read", "read_file", { path: "notes.txt", offset: 2, limit: 2 }, tokenUsage(17, 5));
  const childReply = await model.nextCompletion();
  assert.ok(childReply.input.messages.at(-1).content.includes(evidence));
  assert.ok(!childReply.input.messages.at(-1).content.includes("Fixture heading."));
  await trace.getByRole("group", { name: "子任务步骤" }).getByText("读取文件 notes.txt").waitFor();
  await evidenceLink.waitFor();
  await trace.getByText("子任务用量 22 token", { exact: true }).waitFor();
  await waitForUsage(28, 8, 14);
  const sessionId = (await snapshot()).sessionId;
  assert.ok(sessionId);
  await page.reload();
  await trace.getByText("子任务用量 22 token", { exact: true }).waitFor();
  await evidenceLink.waitFor();
  assert.equal((await snapshot()).sessionId, sessionId);

  const review = page.locator("[data-review-layout]");
  await page.locator("#review-trigger").press("Enter");
  await review.locator('[data-review-open="subagents"]').press("Enter");
  const subagents = review.locator("[data-subagents-panel]");
  const active = subagents.locator('[data-subagent-group="active"]');
  const finished = subagents.locator('[data-subagent-group="finished"]');
  const rowSelector = '[data-subagent-row="fixture-subtask"]';
  const row = subagents.locator(rowSelector);
  await active.and(page.locator('[data-subagent-count="1"]')).waitFor();
  await finished.and(page.locator('[data-subagent-count="0"]')).waitFor();
  await active.locator(rowSelector).locator('[data-subagent-status="running"]').waitFor();
  await active.locator(rowSelector).locator("time[data-subagent-time]").waitFor();
  await row.press("Enter");
  const detail = subagents.locator('[data-subagent-detail="fixture-subtask"]');
  const subagentsBack = detail.locator("[data-subagents-back]");
  await subagentsBack.and(page.locator(":focus")).waitFor();

  childReply.write({ content: conclusion });
  childReply.finish("stop", tokenUsage(31, 7));
  const parentReply = await model.nextCompletion();
  assert.equal(parentReply.input.messages.at(-1).content,
    conclusion + '\n\nFile locations observed by the subtask:\n- "notes.txt":2-3');
  assert.ok(!JSON.stringify(parentReply.input.messages).includes(evidence));
  parentReply.write({ content: answer + "\n\n[Browse reference folder](./references/)\n\n" +
    "[Jump to line 120](./notes.txt#L120)" });
  parentReply.finish("stop", tokenUsage(12, 4));
  await detail.locator('[data-subagent-status="success"]').waitFor();
  await detail.locator("[data-subagent-report]").getByText(conclusion, { exact: true }).waitFor();
  await detail.locator("[data-subagent-model]").filter({ hasText: model.modelId }).waitFor();
  const duration = detail.locator('[data-subagent-duration][aria-expanded="false"]');
  await duration.locator("[data-subagent-elapsed]").waitFor();
  await duration.press("Enter");
  await detail.getByRole("group", { name: "子任务步骤" }).getByText("读取文件 notes.txt").waitFor();
  await detail.locator('[data-subagent-duration][aria-expanded="true"]').press("Enter");
  await detail.getByRole("group", { name: "子任务步骤" }).waitFor({ state: "hidden" });
  await detail.locator("[data-subagent-copy]").press("Enter");
  await expectFeedback(page, "已复制");
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), conclusion);
  await button(detail.locator("[data-subtask-evidence]"), "notes.txt:2–3").press("Enter");
  await review.locator('[data-review-file="notes.txt"][aria-selected="true"]').waitFor();
  await review.locator('[data-reference-line="2"]').getByText(evidence, { exact: true }).waitFor();
  await review.locator('[data-review-tab="subagents"]').press("Enter");
  await detail.locator("[data-subagent-report]").getByText(conclusion, { exact: true }).waitFor();
  await subagentsBack.press("Enter");
  await active.and(page.locator('[data-subagent-count="0"]')).waitFor();
  await finished.and(page.locator('[data-subagent-count="1"]')).waitFor();
  await finished.locator(rowSelector).locator("time[data-subagent-time]").waitFor();
  await row.and(page.locator(":focus")).waitFor();
  await row.press("Escape");
  await review.waitFor({ state: "hidden" });
  await page.getByText(answer, { exact: true }).waitFor();
  await waitForIdle(page);
  await waitForUsage(71, 19, 16);
  await subtask.and(page.locator('[aria-expanded="false"]')).waitFor();
  assert.equal(await page.locator("[data-reply-activity] > [data-slot=trace-collapsible]").count(), 0);

  let current = locales[0];
  let contrast = Infinity;
  for (const [size, zoom] of [[wide, 1], [narrow, 1], [narrow, 1.5]]) {
    await resize(page, window, size, zoom);
    for (const locale of locales) {
      for (const theme of ["light", "dark"]) {
        await selectAppearance(page, current, locale, theme);
        current = locale;
        const english = locale.lang === "en";
        await subtask.and(page.locator('[aria-expanded="false"]')).waitFor();
        assert.match(await subtask.innerText(), english ? /Subtask/ : /子任务/);
        await subtask.press("Space");
        await subtask.and(page.locator(':focus-visible[aria-expanded="true"]')).waitFor();
        await subtask.evaluate(async (trigger) => {
          const animations = trigger.closest("[data-slot=trace-collapsible]")
            .getAnimations({ subtree: true })
            .filter((animation) => animation instanceof CSSTransition ||
              (animation instanceof CSSAnimation && animation.animationName === "trace-expand"));
          await Promise.allSettled(animations.map((animation) => animation.finished));
        });
        await subtask.scrollIntoViewIfNeeded();
        await assertFits(subtask);
        await trace.getByText(english ? "Subtask usage 60 tokens" : "子任务用量 60 token", { exact: true }).waitFor();
        await page.getByText(conclusion, { exact: true }).waitFor();
        await fileEvidence.getByText(english ? "File evidence" : "文件证据", { exact: true }).waitFor();
        await evidenceLink.waitFor();
        assert.equal(await fileEvidence.getByRole("button").count(), 1);
        const steps = trace.getByRole("group", { name: english ? "Subtask steps" : "子任务步骤" });
        const read = button(steps,
          english ? "Read file notes.txt" : "读取文件 notes.txt");
        await evidenceLink.focus();
        await page.keyboard.press("Tab");
        await read.and(page.locator(":focus-visible")).waitFor();
        await read.scrollIntoViewIfNeeded();
        await assertFits(read);
        await page.keyboard.press("Enter");
        await steps.getByText(evidence, { exact: false }).waitFor();
        contrast = Math.min(contrast, await minimumTextContrast(trace, "[data-slot=trace-title], [data-subtask-usage]"));
        await page.keyboard.press("Enter");
        await read.and(page.locator(':focus-visible[aria-expanded="false"]')).waitFor();
        await evidenceLink.press("Enter");
        const fileTab = page.locator('[data-review-file="notes.txt"]')
          .and(page.getByRole("tab", { selected: true }));
        await fileTab.and(page.locator(":focus")).waitFor();
        await waitForReviewTransition(page.locator('[data-review-layout][data-open="true"]'));
        const citedLine = page.getByRole("tabpanel").locator('[data-reference-line="2"]');
        await assertFits(citedLine);
        await fileTab.press("Escape");
        await evidenceLink.and(page.locator(":focus")).waitFor();
        await subtask.press("Space");
        await subtask.and(page.locator(':focus-visible[aria-expanded="false"]')).waitFor();
      }
    }
  }
  assert.ok(contrast >= 4.5, "Subtask trace contrast " + contrast.toFixed(2) + ":1");
  console.log("Subtask trace minimum contrast " + contrast.toFixed(2) + ":1");
  await resize(page, window, wide);

  await chooseSlash(page, "/plan");
  await send(page, "Start a second research task in Plan mode.");
  const planning = await model.nextCompletion();
  assert.ok(toolNames(planning).includes("run_subtask"));
  assert.ok(!toolNames(planning).includes("write_file"));
  sendTool(planning, "fixture-stopped-subtask", "run_subtask", { question: "Recheck notes.txt." });
  const pending = await model.nextCompletion();
  const running = page.locator("[data-subtask-status=running]");
  await running.waitFor();
  await button(page, "Stop").press("Enter");
  await pending.waitForClose();
  const stopped = page.locator("[data-subtask-status=stopped]");
  const stoppedMessage = "The subtask stopped. You can delegate it again in the next turn.";
  await stopped.getByText(/Stopped Subtask Recheck notes.txt/).waitFor();
  await page.getByText(stoppedMessage, { exact: true }).waitFor();
  await waitForDesktopState(() => page.evaluate(async () => (await window.pi.getSnapshot()).activeRuns.length === 0));
  await page.reload();
  assert.equal((await snapshot()).sessionId, sessionId);
  assert.deepEqual((await snapshot()).usage, {
    input: 71, output: 19, cacheRead: 0, cacheWrite: 0, costTotal: 0,
  });
  await stopped.waitFor();
  await page.getByText(stoppedMessage, { exact: true }).waitFor();
  await subtask.press("Enter");
  await trace.getByText("Subtask usage 60 tokens", { exact: true }).waitFor();
  await button(trace, "Read file notes.txt").press("Enter");
  await trace.getByText(evidence, { exact: false }).waitFor();
  assert.equal(readFileSync(notesPath, "utf8"), notes);
  const preview = review.getByRole("tabpanel").locator("[data-workspace-reference-panel]");
  const closeReview = button(page.locator("[data-review-layout]"), "Hide tabs");
  const directory = button(page, "Browse reference folder");
  const updatedEvidence = "Updated file contents at the cited line.";
  const nestedTab = review.locator(`[data-review-file="${nestedPath}"]`);
  const notesTab = review.locator('[data-review-file="notes.txt"]');
  const scroller = preview.locator("[data-workspace-file-scroll]");
  const nestedText = scroller.getByText("嵌套文件预览");
  const updatedLine = scroller.locator('[data-reference-line="2"]').getByText(updatedEvidence, { exact: true });
  const selected = page.getByRole("tab", { selected: true });
  await directory.press("Enter");
  const nested = button(preview, "nested");
  await nested.press("Enter");
  await preview.getByRole("heading", { name: "nested", exact: true }).waitFor();
  await button(preview, "notes.txt").press("Enter");
  await nestedTab.and(selected).waitFor();
  await nestedText.waitFor();
  await nestedTab.press("Delete");
  await nestedTab.waitFor({ state: "hidden" });
  await review.locator('[data-review-tab="files"]').and(selected).and(page.locator(":focus")).waitFor();
  await preview.getByRole("heading", { name: "nested", exact: true }).waitFor();
  await button(preview, "notes.txt").waitFor();
  const back = button(preview, "Back to parent folder");
  await back.press("Enter");
  await nested.and(page.locator(":focus")).waitFor();
  await closeReview.press("Enter");
  await directory.and(page.locator(":focus")).waitFor();
  writeFileSync(notesPath, notes.replace(evidence, updatedEvidence));
  try {
    await evidenceLink.press("Enter");
    await notesTab.and(selected).waitFor();
    await preview.getByRole("heading", { name: "notes.txt", exact: true }).waitFor();
    await updatedLine.waitFor();

    const fullWidth = review.locator("[data-review-full-width]");
    await fullWidth.press("Enter");
    await review.and(page.locator('[data-review-layout="full"]')).waitFor();
    await waitForReviewTransition(review);
    const tree = preview.locator("[data-workspace-file-tree]");
    const treeToggle = button(preview, "File tree");
    if (!(await tree.isVisible())) await treeToggle.press("Enter");
    const filter = tree.getByRole("searchbox", { name: "Filter files", exact: true });
    const locateFile = button(tree, "Locate current file in file tree").and(page.locator(":enabled"));
    await Promise.all([assertFits(filter), assertFits(locateFile)]);
    const [treeBounds, fileBounds] = await Promise.all([tree.boundingBox(), scroller.boundingBox()]);
    assert.ok(treeBounds.x >= fileBounds.x + fileBounds.width - 1, "File tree should be to the right of the preview");
    const references = tree.locator('[data-reference-directory="references"]:visible');
    const nestedFolder = tree.locator('[data-reference-directory="references/nested"]:visible');
    const example = tree.locator('[data-reference-directory="examples"]:visible');
    const rootTreeRow = tree.locator('[data-reference-entry="notes.txt"]:visible');
    const nestedTreeRow = tree.locator(`[data-reference-entry="${nestedPath}"]:visible`);
    const expanded = page.locator('[aria-expanded="true"]');
    const focused = page.locator('[aria-current="true"]:focus-visible');
    await references.waitFor();
    if ((await references.getAttribute("aria-expanded")) === "true") await references.press("Enter");

    await filter.fill("notes.txt");
    await references.and(expanded).waitFor();
    await nestedFolder.and(expanded).waitFor();
    await rootTreeRow.waitFor();
    await nestedFolder.locator("..").locator(`[data-reference-entry="${nestedPath}"]:visible`).waitFor();
    await example.waitFor({ state: "hidden" });
    await tree.locator('[data-reference-entry="references/nested/appendix.txt"]:visible').waitFor({ state: "hidden" });
    await nestedTreeRow.press("Enter");
    await nestedTab.and(selected).waitFor();
    await nestedText.waitFor();
    await references.press("Enter");
    await nestedTreeRow.waitFor({ state: "hidden" });
    await locateFile.press("Enter");
    await nestedTreeRow.and(focused).waitFor();
    await references.and(expanded).waitFor();
    assert.equal(await filter.inputValue(), "notes.txt");
    await filter.clear();
    await references.and(page.locator('[aria-expanded="false"]')).waitFor();
    await nestedTreeRow.waitFor({ state: "hidden" });

    await filter.fill("example.ts");
    await example.and(expanded).waitFor();
    await tree.locator('[data-reference-entry="examples/example.ts"]:visible').waitFor();
    await nestedTreeRow.waitFor({ state: "hidden" });
    await locateFile.press("Space");
    await nestedTreeRow.and(focused).waitFor();
    assert.equal(await filter.inputValue(), "");
    await references.and(expanded).waitFor();
    await nestedFolder.and(expanded).waitFor();
    const located = await nestedTreeRow.evaluate((row) => {
      const viewport = row.closest(".overflow-auto");
      const bounds = viewport.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      return viewport.scrollTop > 0 && rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
    });
    assert.ok(located, "Locating a file below the fold should scroll its row into the tree viewport");
    await filter.fill(nestedPath);
    const tabNames = await nestedTab.or(notesTab).evaluateAll((tabs) =>
      tabs.map((tab) => tab.getAttribute("aria-label") ?? tab.textContent.trim()),
    );
    assert.equal(new Set(tabNames).size, 2, "Same-name file tabs should be distinguishable");
    await searchReviewFile(page, review, nestedPath);
    assert.equal(await nestedTab.count(), 1, "Search and tree should reuse the same file tab");
    await nestedText.waitFor();

    const scrollToEnd = (node) => {
      node.scrollTop = node.scrollHeight;
      return node.scrollTop;
    };
    const nestedScroll = await scroller.evaluate(scrollToEnd);
    assert.ok(nestedScroll > 0, "The nested file should have an independent scroll position");
    await notesTab.press("Enter");
    await updatedLine.waitFor();
    const notesScroll = await scroller.evaluate(scrollToEnd);
    assert.ok(notesScroll > nestedScroll, "The two fixture files should have different scroll positions");
    await nestedTab.press("Enter");
    await nestedText.waitFor();
    assert.equal(await scroller.evaluate((node) => node.scrollTop), nestedScroll);
    await notesTab.press("Enter");
    await updatedLine.waitFor();
    assert.equal(await scroller.evaluate((node) => node.scrollTop), notesScroll);

    await resize(page, window, narrow, 1.5);
    await review.and(page.locator('[data-review-layout="overlay"]')).waitFor();
    await preview.locator('[data-workspace-file-layout="compact"]').waitFor();
    await nestedTab.press("Enter");
    await nestedTab.and(selected).waitFor();
    if (!(await tree.isVisible())) await treeToggle.press("Enter");
    await scroller.waitFor({ state: "hidden" });
    await Promise.all([assertFits(tree.locator('[data-slot="input-group"]')), assertFits(locateFile)]);
    await locateFile.press("Space");
    await nestedTreeRow.and(focused).waitFor();
    assert.equal(await filter.inputValue(), nestedPath);
    await nestedTreeRow.press("Enter");
    await nestedTab.and(selected).waitFor();
    await tree.waitFor({ state: "hidden" });
    await scroller.waitFor();
    await resize(page, window, wide);
    await review.and(page.locator('[data-review-layout="full"]')).waitFor();

    await fullWidth.press("Enter");
    await review.and(page.locator('[data-review-layout="split"]')).waitFor();
    await closeReview.press("Enter");
    await evidenceLink.and(page.locator(":focus")).waitFor();
    await button(page, "Jump to line 120").press("Enter");
    await notesTab.and(selected).waitFor();
    assert.equal(await notesTab.count(), 1);
    await preview.locator('[data-reference-line="120"]').getByText("Root note 120", { exact: true }).waitFor();
    await assertFits(preview.locator('[data-reference-line="120"]'));
    const more = button(preview, "More actions");
    const goToLine = async () => {
      await more.press("Enter");
      await page.getByRole("menuitem", { name: "Go to line" }).press("Enter");
      return page.getByRole("dialog", { name: "Go to line" });
    };
    const cancelJump = await goToLine();
    await cancelJump.getByRole("spinbutton").press("Escape");
    await more.and(page.locator(":focus")).waitFor();
    const jump = await goToLine();
    await jump.getByRole("spinbutton").fill("80");
    await button(jump, "Go to line").press("Enter");
    await scroller.and(page.locator(":focus")).waitFor();
    await assertFits(scroller.locator('[data-reference-line="80"]'));
    await closeReview.press("Enter");
    await button(page, "Jump to line 120").and(page.locator(":focus")).waitFor();

    unlinkSync(notesPath);
    await evidenceLink.press("Enter");
    await notesTab.and(selected).waitFor();
    await preview.getByRole("alert").waitFor();
    assert.equal(await preview.locator("[data-reference-line]").count(), 0);
    writeFileSync(notesPath, notes);
    await button(preview, "Retry").press("Enter");
    await preview.locator('[data-reference-line="2"]').getByText(evidence, { exact: true }).waitFor();

    for (const [path, text] of [
      ["empty.txt", "Empty file"],
      ["binary.bin", "Binary files cannot be previewed."],
      ["large.txt", "This file exceeds the 256 KiB preview limit."],
    ]) {
      await searchReviewFile(page, review, path);
      await preview.getByText(text, { exact: true }).waitFor();
      await button(preview, "Open in editor").waitFor();
    }
  } finally {
    writeFileSync(notesPath, notes);
  }
  await verifyReviewFilePresentation(page, window, project);
}

export function seedSubagentHistory(profile, project) {
  const sessions = join(profile, "sessions");
  mkdirSync(sessions, { recursive: true });
  const historyId = "c32c4911-d150-4bc1-89b0-169eafb90c89";
  const otherId = "b492b4aa-76e1-4ef3-90cd-22a31954229e";
  const timestamp = Date.now() - 3_600_000;
  const statuses = ["success", "error", "timed_out", "stopped", "interrupted"];
  const records = Array.from({ length: 11 }, (_, index) => ({
    id: "history-" + index,
    question: "Archived question " + index,
    status: statuses[index % statuses.length],
    startedAt: timestamp + index * 1_000,
    endedAt: timestamp + index * 1_000 + 800,
  }));
  const legacyConclusion = "Legacy conclusion.\n\n" + "LongRecordedDetail".repeat(22);
  const legacy = { id: "legacy-task", question: "Legacy question", status: "success" };
  const chronologicalRecords = [...records.slice(6), legacy, ...records.slice(0, 6).reverse()];
  const save = (id, messages) => {
    writeFileSync(join(sessions, id + ".jsonl"), messages.map((message) => JSON.stringify(message)).join("\n") + "\n");
  };
  writeFileSync(join(profile, "settings.json"), JSON.stringify({
    providers: [{ id: "faux-default", kind: "faux", name: "Faux fixture", modelId: "faux-default" }],
    activeProviderId: "faux-default",
  }));
  writeFileSync(join(sessions, "index.json"), JSON.stringify({
    sessions: [[historyId, "Archived subtasks"], [otherId, "Empty subtask chat"]].map(([id, title]) => ({
      id, title, titleCustom: true, createdAt: timestamp, updatedAt: timestamp,
      workingDirectory: project,
    })),
  }));
  save(historyId, [
    { role: "user", content: "Review historic subtasks.", timestamp },
    {
      role: "assistant",
      content: chronologicalRecords.map(({ id, question }) => ({
        type: "toolCall", id, name: "run_subtask", arguments: { question },
      })),
      timestamp,
    },
    ...chronologicalRecords.map(({ id, ...trace }) => {
      const text = id === legacy.id ? legacyConclusion : "Archived result for " + trace.question;
      return {
        role: "toolResult",
        toolName: "run_subtask",
        toolCallId: id,
        content: [{ type: "text", text }],
        details: {
          pilotSubtask: {
            ...trace,
            steps: [],
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costTotal: 0 },
            ...(trace.status === "success" && { conclusion: text }),
          },
        },
        isError: trace.status === "error" || trace.status === "timed_out",
        timestamp,
      };
    }),
    { role: "assistant", content: [{ type: "text", text: "End of archived subtasks." }], timestamp },
  ]);
  save(otherId, [{ role: "user", content: "No subtasks in this chat.", timestamp }]);
  return { historyId, otherId, legacyId: legacy.id, newest: records.toReversed().map(({ id }) => id), legacyConclusion };
}

export async function verifySubagentHistory(page, window, fixture) {
  const review = page.locator("[data-review-layout]");
  const subagents = review.locator("[data-subagents-panel]");
  const subagentTab = review.locator('[data-review-tab="subagents"]');
  const reviewTrigger = page.locator("#review-trigger");
  const active = subagents.locator('[data-subagent-group="active"]');
  const finished = subagents.locator('[data-subagent-group="finished"]');
  const rows = finished.locator("[data-subagent-row]");
  const list = subagents.locator("[data-subagents-list]");
  const legacyRow = finished.locator('[data-subagent-row="' + fixture.legacyId + '"]');
  const detail = subagents.locator('[data-subagent-detail="' + fixture.legacyId + '"]');
  const back = detail.locator("[data-subagents-back]");
  const switchChat = async (id) => {
    const row = page.locator('[data-session-id="' + id + '"]');
    await row.press("Enter");
    await waitForDesktopState(() => page.evaluate(async (sessionId) => (await window.pi.getSnapshot()).sessionId === sessionId, id));
    await row.and(page.locator('[aria-current="page"]')).waitFor();
    const text = id === fixture.historyId ? "End of archived subtasks." : "No subtasks in this chat.";
    await page.locator("main").getByText(text, { exact: true }).waitFor();
  };
  const showReview = async () => {
    await reviewTrigger.and(page.locator('[aria-expanded="false"]')).press("Enter");
    await reviewTrigger.and(page.locator('[aria-expanded="true"]')).waitFor();
  };

  await page.evaluate(() => {
    localStorage.setItem("pilot-locale", "en");
    localStorage.setItem("pilot-theme", "dark");
  });
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en" && document.documentElement.classList.contains("dark"));
  await resize(page, window, wide);
  await switchChat(fixture.historyId);
  await showReview();
  await review.locator('[data-review-open="subagents"]').press("Enter");
  await active.and(page.locator('[data-subagent-count="0"]')).getByText("No active subtasks", { exact: true }).waitFor();
  await finished.and(page.locator('[data-subagent-count="12"]')).waitFor();
  assert.deepEqual(await rows.evaluateAll((items) => items.map((item) => item.dataset.subagentRow)), fixture.newest.slice(0, 10));
  for (const status of ["error", "timed_out", "stopped", "interrupted"]) {
    await rows.locator('[data-subagent-status="' + status + '"]').first().waitFor();
  }
  assert.equal(await finished.locator("time[data-subagent-time]").count(), 10);
  await resize(page, window, narrow, 1.5);
  await review.and(page.locator('[data-review-layout="overlay"]')).waitFor();
  await button(finished, "Show 2 more").and(page.locator("[data-subagents-show-more]")).press("Enter");
  await legacyRow.waitFor();
  assert.deepEqual(await rows.evaluateAll((items) => items.map((item) => item.dataset.subagentRow)), [...fixture.newest, fixture.legacyId]);
  assert.equal(await legacyRow.locator("time[data-subagent-time]").count(), 0);
  await legacyRow.scrollIntoViewIfNeeded();
  const scrollTop = await list.evaluate((node) => node.scrollTop);
  assert.ok(scrollTop > 0, "The expanded history should overflow at 150% zoom");
  await legacyRow.press("Enter");
  await back.and(page.locator(":focus")).waitFor();
  await assertFits(back);
  const report = detail.locator("[data-subagent-report]");
  await report.getByText(fixture.legacyConclusion, { exact: true }).waitFor();
  assert.equal(await detail.locator("[data-subagent-model], [data-subagent-duration]").count(), 0);
  assert.ok(await report.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    "Long conclusions should wrap without horizontal overflow");
  await back.press("Enter");
  await legacyRow.and(page.locator(":focus")).waitFor();
  assert.ok(Math.abs((await list.evaluate((node) => node.scrollTop)) - scrollTop) <= 1);
  assert.equal(await rows.count(), 12);
  await legacyRow.press("Enter");
  await back.and(page.locator(":focus")).waitFor();
  await button(review, "Hide tabs").press("Enter");
  await review.waitFor({ state: "hidden" });
  await reviewTrigger.and(page.locator(":focus")).waitFor();

  await resize(page, window, wide);
  await switchChat(fixture.otherId);
  await showReview();
  await review.locator('[data-review-open="subagents"]').press("Enter");
  await active.and(page.locator('[data-subagent-count="0"]')).waitFor();
  await finished.and(page.locator('[data-subagent-count="0"]')).waitFor();
  assert.equal(await rows.count(), 0);
  await subagentTab.press("Escape");
  await review.waitFor({ state: "hidden" });
  await reviewTrigger.and(page.locator(":focus")).waitFor();
  await switchChat(fixture.historyId);
  await showReview();
  await detail.waitFor();
  await back.press("Enter");
  await legacyRow.and(page.locator(":focus")).waitFor();
  assert.equal(await rows.count(), 12);
}

export async function verifySubtaskControls(page, model, project) {
  const target = "Read the target evidence.";
  const sibling = "Consider the sibling question.";
  const remoteEvidence = "Recorded evidence for the stopped child.";
  const conclusion = "The sibling completed independently.";
  const answer = "The parent finished after the partial results.";
  const openChild = (query, status) => page.locator(`[data-subtask-status="${status}"]`)
    .filter({ hasText: query }).locator("xpath=ancestor::*[@data-slot='trace-collapsible'][1]");
  const snapshot = () => page.evaluate(() => window.pi.getSnapshot());
  const lastUserText = ({ input }) => JSON.stringify(input.messages.findLast(({ role }) => role === "user")?.content);
  const selection = { providerId: "subtask-control-fixture", modelId: model.visionModelId };
  writeFileSync(join(project, "evidence.txt"), remoteEvidence);
  await page.evaluate(async ({ baseUrl, modelId, selection }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: selection.providerId, kind: "openai-compatible", name: "Subtask control fixture",
        baseUrl, modelId, models: [
          { id: modelId, name: "Main fixture model" },
          { id: selection.modelId, name: "Subtask fixture model" },
        ] }],
      activeProviderId: selection.providerId,
      subtaskModel: selection,
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId, selection });
  await page.reload();
  await waitForProjectDraft(page, project);
  assert.deepEqual((await snapshot()).settings.subtaskModel, selection);
  await send(page, "Use two independent workers.");
  const parent = await model.nextCompletion();
  assert.equal(parent.input.model, model.modelId);
  parent.write({ tool_calls: [target, sibling].map((question, index) => ({
    index, id: "control-child-" + index, type: "function",
    function: { name: "run_subtask", arguments: JSON.stringify({ question }) },
  })) });
  parent.finish("tool_calls");
  const first = await model.nextCompletion();
  const second = await model.nextCompletion();
  const targetRequest = lastUserText(first)?.includes(target) ? first : second;
  const siblingRequest = targetRequest === first ? second : first;
  assert.ok(lastUserText(targetRequest)?.includes(target));
  assert.ok(lastUserText(siblingRequest)?.includes(sibling));
  assert.equal(targetRequest.input.model, selection.modelId);
  assert.equal(siblingRequest.input.model, selection.modelId);

  sendTool(targetRequest, "control-child-read", "read_file", { path: "evidence.txt" }, {
    prompt_tokens: 13, completion_tokens: 4, total_tokens: 17,
  });
  const held = await model.nextCompletion();
  assert.match(held.input.messages.at(-1).content, /Recorded evidence/);
  const targetRunning = openChild(target, "running");
  const siblingRunning = openChild(sibling, "running");
  await siblingRunning.locator("[data-stop-subtask]").waitFor();
  await targetRunning.getByText("Subtask usage 17 tokens", { exact: true }).waitFor();
  await targetRunning.locator("[data-stop-subtask]").press("Enter");
  await held.waitForClose();
  const stopped = openChild(target, "stopped");
  await stopped.waitFor();
  await siblingRunning.waitFor();
  assert.equal((await snapshot()).activeRuns.length, 1);

  siblingRequest.write({ content: conclusion });
  siblingRequest.finish();
  const reply = await model.nextCompletion();
  const results = reply.input.messages.filter(({ role }) => role === "tool");
  assert.equal(results.length, 2);
  assert.ok(results.some(({ content }) => content === conclusion));
  assert.ok(!JSON.stringify(results).includes(remoteEvidence));
  reply.write({ content: answer });
  reply.finish();
  await page.getByText(answer, { exact: true }).waitFor();
  await button(page, "Send").waitFor();
  const finished = await snapshot();

  await page.reload();
  const summary = button(page, "Delegated 2 subtasks Interrupted: 1");
  await summary.getByText("Delegated 2 subtasks", { exact: true }).waitFor();
  await summary.getByText("Interrupted: 1", { exact: true }).waitFor();
  await summary.press("Enter");
  await stopped.waitFor();
  await stopped.getByText("Read file evidence.txt").waitFor();
  await button(stopped.locator("[data-subtask-evidence]"), "evidence.txt:1").waitFor();
  await stopped.locator("[data-subtask-model]").filter({ hasText: selection.modelId }).waitFor();
  assert.deepEqual((await snapshot()).usage, finished.usage);
  assert.equal(await stopped.locator("[data-stop-subtask]").count(), 0);
  assert.equal(await stopped.locator("[data-retry-subtask]").count(), 0);

  const failedQuestion = "Check one more question.";
  await send(page, "Run one more subtask.");
  sendTool(await model.nextCompletion(), "control-child-empty", "run_subtask", { question: failedQuestion });
  const failedChild = await model.nextCompletion();
  failedChild.finish();
  const failedReply = await model.nextCompletion();
  failedReply.write({ content: "The subtask returned no findings." });
  failedReply.finish();
  await button(page, "Send").waitFor();
  const failed = openChild(failedQuestion, "error");
  const draft = "Keep these draft words.";
  await editor(page).fill(draft);
  await failed.locator("[data-retry-subtask]").press("Enter");
  await page.waitForFunction(([existing, question]) => {
    const field = document.querySelector("[data-composer-editor]");
    return document.activeElement === field && field.innerText.startsWith(existing) && field.innerText.includes(question);
  }, [draft, failedQuestion]);
  assert.equal((await snapshot()).activeRuns.length, 0);

  await page.locator("#review-trigger").press("Enter");
  const review = page.locator("[data-review-layout]");
  await review.locator('[data-review-open="subagents"]').press("Enter");
  const subagents = review.locator("[data-subagents-panel]");
  await subagents.locator('[data-subagent-group="active"][data-subagent-count="0"]').waitFor();
  const finishedGroup = subagents.locator('[data-subagent-group="finished"][data-subagent-count="3"]');
  await finishedGroup.locator('[data-subagent-row="control-child-0"] [data-subagent-status="stopped"]').waitFor();
  const failedRow = finishedGroup.locator('[data-subagent-row="control-child-empty"]');
  await failedRow.locator('[data-subagent-status="error"]').waitFor();
  await failedRow.press("Enter");
  const detail = subagents.locator('[data-subagent-detail="control-child-empty"]');
  await detail.locator("[data-subagent-report]").waitFor();
  await detail.locator("[data-subagents-back]").and(page.locator(":focus")).press("Enter");
  await failedRow.and(page.locator(":focus")).waitFor();
}
