// @env node
import { waitForDesktopState } from "../runner.mts";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertFits,
  button,
  editor,
  locales,
  narrow,
  openTaskOverview,
  resize,
  selectAppearance,
  send,
  sendTool,
  waitForAcceptanceVerification,
  waitForProjectDraft,
  wide,
} from "./helpers.mjs";

const acceptanceFile = "acceptance.txt";
const commandShell = process.platform === "win32" ? "powershell" : "bash";
const acceptanceRequest = "Propose a plan with acceptance criteria.";
const acceptancePlan = "Update the acceptance fixture and run the requested checks.";
const archivedPlanTurns = 130;
const archivedPlanResponse = (turn) => `Archived plan follow-up response ${turn}.`;
const acceptanceCriteria = [
  { title: "The fixture test passes", verification: "test" },
  { title: "The fixture type check passes", verification: "typecheck" },
  { title: "Review the intended file change", path: acceptanceFile },
];

async function prepareAcceptanceChat(page, window, model, project) {
  await page.evaluate(async ({ baseUrl, modelId, commandShell }) => {
    localStorage.setItem("pilot-locale", "en");
    await window.pi.settingsSave({
      providers: [{ id: "plan-acceptance-model", kind: "openai-compatible", name: "Plan acceptance fixture",
        baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
      activeProviderId: "plan-acceptance-model",
      commandShell,
    });
    await window.pi.settingsSetNotificationsEnabled(false);
  }, { baseUrl: model.baseUrl, modelId: model.modelId, commandShell });
  await page.reload();
  await waitForProjectDraft(page, project);
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await selectAppearance(page, locales[1], locales[1], "light");
  await page.evaluate(async ({ workingDirectory, shell }) => {
    const { composerId } = await window.pi.getSnapshot();
    await window.pi.sessionSetAfterTurnVerification(composerId, workingDirectory, {
      kind: "test", command: "echo 'Plan test passed'", shell,
    });
  }, { workingDirectory: project, shell: commandShell });
}

async function proposeAcceptancePlan(page, model) {
  await editor(page).fill("/plan");
  await page.getByRole("option", { name: /^Plan mode/ }).waitFor();
  await page.keyboard.press("Enter");
  await page.locator("[data-plan-mode]").first().waitFor();
  await send(page, acceptanceRequest);
  sendTool(await model.nextCompletion(), "plan-acceptance-proposal", "propose_plan", {
    markdown: acceptancePlan,
    criteria: acceptanceCriteria,
  });
  const proposal = await model.nextCompletion();
  proposal.write({ content: "Review the proposed acceptance criteria." });
  proposal.finish();
  const card = page.locator("[data-plan-review]");
  for (const { title } of acceptanceCriteria) await card.getByText(title, { exact: true }).waitFor();
  return card;
}

export async function verifyPlanAcceptance(page, window, model, project) {
  await prepareAcceptanceChat(page, window, model, project);
  const card = await proposeAcceptancePlan(page, model);
  await button(card, "Confirm and execute").press("Enter");
  const execution = await model.nextCompletion();
  assert.match(execution.input.messages.at(-1).content, /The user approved the plan/);
  const { sessionId } = await page.evaluate(() => window.pi.getSnapshot());
  sendTool(execution, "plan-acceptance-file", "write_file", { path: acceptanceFile, content: "Accepted change\n" });
  const permission = page.locator("[data-permission-card]");
  await button(permission, "Allow once").press("Enter");
  const implementation = await model.nextCompletion();
  implementation.write({ content: "Implementation completed with evidence." });
  implementation.finish();
  await button(page, "Send").waitFor();
  assert.equal(readFileSync(join(project, acceptanceFile), "utf8"), "Accepted change\n");

  const acceptance = page.locator("[data-plan-acceptance]");
  const disclosure = button(acceptance, "Plan acceptance");
  await disclosure.press("Enter");
  await acceptance.locator('[data-plan-task-status="success"]').waitFor();
  const condition = (index) => acceptance.locator("[data-plan-criterion]").nth(index);
  await condition(0).getByText("Passed", { exact: true }).waitFor();
  await condition(1).getByText("Pending verification", { exact: true }).waitFor();
  await condition(2).getByText("Needs review", { exact: true }).waitFor();
  const taskId = await acceptance.getAttribute("data-plan-acceptance");
  const verify = (command) => page.evaluate(
    ({ id, workingDirectory, command }) => window.pi.sessionStartVerification(id, {
      workingDirectory, kind: "typecheck", command,
    }),
    { id: sessionId, workingDirectory: project, command },
  );
  const failed = await verify("echo 'Original plan type check failed'; exit 7");
  assert.equal(failed.task.taskId, taskId);
  await condition(1).getByText("Failed", { exact: true }).waitFor();
  const verification = button(condition(1), "View verification");
  await verification.press("Enter");
  const detail = page.locator('[data-verification-detail="' + failed.runId + '"]');
  await detail.locator("[data-verification-output]").getByText(/Original plan type check failed/).waitFor();
  assert.equal((await page.evaluate(([id, runId]) => window.pi.sessionVerificationRun(id, runId),
    [sessionId, failed.runId])).exitCode, 7);
  await page.locator("#review-trigger").press("Enter");
  await verification.and(page.locator(":focus")).waitFor();

  await page.evaluate(([id, workingDirectory]) =>
    window.pi.sessionSetAfterTurnVerification(id, workingDirectory, null), [sessionId, project]);
  await send(page, "Run a separate follow-up task in this chat.");
  const newer = await model.nextCompletion();
  newer.write({ content: "Separate follow-up task completed." });
  newer.finish();
  await button(page, "Send").waitFor();
  const later = await verify("echo 'Separate later type check passed'");
  assert.notEqual(later.task.taskId, taskId);
  await waitForAcceptanceVerification(page, sessionId, later.runId, "success");
  writeFileSync(join(project, acceptanceFile), "Unrelated later change\n");
  return { sessionId, taskId };
}

const goalRevision = "Keep the automated checks and require a review of the saved fixture diff.";
const goalRevisionReply = "The replacement plan is ready for review.";
const revisedGoal = "Update the fixture and review its saved diff after verification.";
const goalPathCriterion = "Review the saved goal fixture diff";
const goalManualReview = "Confirmed the saved fixture diff against the goal.";
const goalDraft = "Keep this draft while the goal runs.";
const goalPlanIntroduction = "I will plan the first goal round.";
const goalPlanProgress = "The plan is ready for the fixture write.";
const goalPlanSteps = ["Inspect the goal fixture", "Write the goal evidence"];

function goalRound(dialog, taskId, status) {
  return dialog.locator(`[data-goal-round="${taskId}"][data-goal-round-status="${status}"]`);
}

function goalCriterionEvidence(dialog, index, taskId) {
  return dialog.locator(`[data-goal-criterion="${index}"] [data-goal-evidence-round="${taskId}"]`);
}

async function openGoal(page, trigger = page.locator("[data-goal-trigger]")) {
  const dialog = page.locator("[data-goal-detail]");
  await trigger.press("Enter");
  await dialog.waitFor();
  return dialog;
}

async function verifyGoalHandoff(dialog, project, checked, copied, failFirst = false) {
  const page = dialog.page();
  const trigger = dialog.locator("[data-goal-handoff]");
  const handoff = page.locator("[data-goal-handoff-dialog]");
  const field = handoff.locator("textarea");
  const copy = handoff.locator("[data-copy-handoff]");
  const open = async () => {
    await trigger.and(page.locator(":enabled")).press("Enter");
    await field.and(page.locator(":focus")).waitFor();
    return field.inputValue();
  };
  const expectClosed = async () => {
    await handoff.waitFor({ state: "hidden" });
    await trigger.and(page.locator(":focus")).waitFor();
  };

  const clipboard = await page.evaluateHandle((rejectFirst) => {
    const target = navigator.clipboard;
    const original = Object.getOwnPropertyDescriptor(target, "writeText");
    const attempts = [];
    target.writeText = async (text) => {
      attempts.push(text);
      if (rejectFirst && attempts.length === 1) throw new Error("Clipboard unavailable");
    };
    return {
      attempts,
      restore() {
        if (original) Object.defineProperty(target, "writeText", original);
        else delete target.writeText;
      },
    };
  }, failFirst);
  try {
    const initial = await open();
    const titles = [acceptanceCriteria[0].title, acceptanceCriteria[1].title, goalPathCriterion];
    for (const expected of [revisedGoal, ...titles, checked + "/3"])
      assert.ok(initial.includes(expected), "Missing from handoff: " + expected);
    assert.equal(initial.match(/^- \[x\] /gm)?.length ?? 0, checked);
    assert.equal(initial.match(/^- \[ \] /gm)?.length ?? 0, 3 - checked);
    for (const privateText of [project, project.replaceAll("\\", "/"), goalManualReview, goalDraft, "First goal round type check failed"])
      assert.ok(!initial.includes(privateText), "Unexpected private content in handoff");
    await assertFits(handoff);
    await assertFits(field);
    await assertFits(copy);
    await field.fill("  \n  ");
    await copy.and(page.locator(":disabled")).waitFor();
    assert.equal(await clipboard.evaluate(({ attempts }) => attempts.length), 0);
    const edited = "  " + initial + "\n\nNext step: review the result.  ";
    await field.fill(edited);
    if (failFirst) {
      await copy.and(page.locator(":enabled")).press("Enter");
      await handoff.getByRole("alert").filter({ hasText: /\S/ }).waitFor();
      assert.equal(await field.inputValue(), edited);
    }
    await copy.and(page.locator(":enabled")).press("Enter");
    await handoff.getByRole("status").filter({ hasText: copied }).waitFor();
    await handoff.getByRole("alert").filter({ hasText: /\S/ }).waitFor({ state: "hidden" });
    await page.keyboard.press("Escape");
    await expectClosed();
    // Each new handoff has its own creation time.
    const withoutTimestamp = (text) => text.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/, "");
    assert.equal(withoutTimestamp(await open()), withoutTimestamp(initial));
    await handoff.getByRole("status").filter({ hasText: copied }).waitFor({ state: "hidden" });
    await button(handoff.locator('[data-slot="dialog-footer"]'), /^(关闭|關閉|Close)$/).press("Enter");
    await expectClosed();
    assert.deepEqual(await clipboard.evaluate(({ attempts }) => attempts), failFirst ? [edited, edited] : [edited]);
  } finally {
    await clipboard.evaluate((mock) => mock.restore());
    await clipboard.dispose();
  }
}

function goalDock(page, goalId) {
  return page.locator(`[data-goal-dock="${goalId}"]`);
}

async function expectGoalDock(dock, status, checked, label = status === "paused" ? "Paused" : "In progress") {
  await dock.and(dock.page().locator(`[data-goal-status="${status}"]`)).waitFor();
  await dock.getByText(label, { exact: true }).waitFor();
  await dock.getByText(revisedGoal, { exact: true }).waitFor();
  await dock.locator("[data-goal-checked]").filter({ hasText: new RegExp(`^${checked}/3 (?:reviewed|已核对)$`) }).waitFor();
}

async function goalTurnPlanPosition(plan) {
  return plan.evaluate((element) => {
    const part = element.closest("[data-transcript-part]");
    const row = part.closest("[data-message-id]");
    const parts = Array.from(row.querySelectorAll("[data-transcript-part]"));
    const index = parts.indexOf(part);
    return {
      location: part.getAttribute("data-transcript-part"),
      before: parts[index - 1]?.textContent,
      after: parts[index + 1]?.textContent,
    };
  });
}

async function expectCompletedGoalTurnPlan(page) {
  const plan = page.locator('main [data-slot="message-scroller-viewport"] [data-turn-plan]');
  const trigger = button(plan, /^Task plan/);
  await trigger.and(page.locator('[aria-expanded="false"]')).waitFor();
  await trigger.getByText("2 of 2 done", { exact: true }).waitFor();
  assert.equal(await page.locator("[data-turn-plan]").count(), 1);
  assert.equal(await page.locator("[data-plan-bar]").count(), 0);
  const position = await goalTurnPlanPosition(plan);
  assert.equal(position.before, goalPlanIntroduction);
  assert.equal(position.after, goalPlanProgress);
  return position.location;
}

async function startGoalRound(page, dialog, sessionId, project) {
  const active = dialog.and(page.locator('[data-goal-status="active"]'));
  await active.locator("[data-goal-continue]:enabled").click();
  await dialog.waitFor({ state: "hidden" });
  await waitForDesktopState(() => page.evaluate(async ({ id, directory }) => {
    const snapshot = await window.pi.getSnapshot();
    return snapshot.sessionId === id && snapshot.activeRuns.some(
      (run) => run.sessionId === id && run.workingDirectory === directory,
    );
  }, { id: sessionId, directory: project }));
}

async function typecheckGoalRound(page, { sessionId, goalId, taskId, project }, command, status) {
  const result = await page.evaluate(
    ({ id, workingDirectory, command }) => window.pi.sessionStartVerification(id, {
      workingDirectory, kind: "typecheck", command,
    }),
    { id: sessionId, workingDirectory: project, command },
  );
  assert.equal(result.task.taskId, taskId);
  assert.equal(result.task.goalId, goalId);
  assert.equal(result.workingDirectory, project);
  return waitForAcceptanceVerification(page, sessionId, result.runId, status);
}

export async function verifyGoalAcceptance(page, window, app, model, project) {
  await prepareAcceptanceChat(page, window, model, project);
  const card = await proposeAcceptancePlan(page, model);
  const originalId = await card.getAttribute("data-plan-proposal-id");
  const requestRevision = button(card, "Request revision");
  const feedback = card.locator("[data-plan-revision-feedback]");
  await requestRevision.press("Enter");
  await feedback.and(page.locator(":focus")).waitFor();
  assert.ok(await card.locator("[data-plan-revision-submit]").isDisabled());
  await feedback.press("Escape");
  await requestRevision.and(page.locator(":focus")).waitFor();
  await requestRevision.press("Enter");
  await feedback.fill(goalRevision);
  await card.locator("[data-plan-revision-submit]").press("Enter");
  const revision = await model.nextCompletion();
  assert.match(revision.input.messages.at(-1).content, /Keep the automated checks/);
  assert.ok(revision.input.tools.some(({ function: tool }) => tool.name === "propose_plan"));
  assert.ok(!revision.input.tools.some(({ function: tool }) => tool.name === "write_file"));
  sendTool(revision, "goal-revision-proposal", "propose_plan", {
    markdown: revisedGoal,
    criteria: [...acceptanceCriteria.slice(0, 2), { title: goalPathCriterion, path: acceptanceFile }],
  });
  const replacement = await model.nextCompletion();
  replacement.write({ content: goalRevisionReply });
  replacement.finish();
  const changes = card.locator("[data-plan-revision-changes]");
  await changes.getByText(goalPathCriterion, { exact: true }).waitFor();
  await changes.getByText(acceptanceCriteria[2].title, { exact: true }).waitFor();
  assert.equal(await changes.getByText("Added or changed", { exact: true }).count(), 1);
  assert.notEqual(await card.getAttribute("data-plan-proposal-id"), originalId);
  const { sessionId } = await page.evaluate(() => window.pi.getSnapshot());
  await assert.rejects(page.evaluate(([id, proposalId]) =>
    window.pi.sessionReviewPlan(id, proposalId, { type: "execute" }), [sessionId, originalId]));
  assert.equal(readFileSync(join(project, acceptanceFile), "utf8"), "Baseline\n");
  await card.locator("[data-plan-save-goal]").press("Enter");
  await card.waitFor({ state: "hidden" });
  let dialog = await openGoal(page);
  const goalId = await dialog.getAttribute("data-goal-detail");
  assert.equal(await dialog.getAttribute("data-goal-status"), "active");
  assert.equal(await dialog.locator("[data-goal-round]").count(), 0);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const dock = goalDock(page, goalId);
  await resize(page, window, narrow);
  await selectAppearance(page, locales[1], locales[0], "dark");
  await expectGoalDock(dock, "active", 0, "进行中");
  await assertFits(dock);
  const traditional = { ...locales[0], lang: "zh-TW", name: "繁體中文", settings: "設定", appearance: "外觀", theme: "主題" };
  await resize(page, window, narrow, 1.5);
  for (const [locale, copied] of [[locales[0], "已复制"], [traditional, "已複製"]]) {
    if (locale === traditional) await selectAppearance(page, locales[0], traditional, "light");
    await openGoal(page, dock);
    await dialog.getByText(/0\/3/).waitFor();
    await verifyGoalHandoff(dialog, project, 0, copied);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await dock.and(page.locator(":focus")).waitFor();
  }
  await resize(page, window, narrow);
  await selectAppearance(page, traditional, locales[1], "light");
  await expectGoalDock(dock, "active", 0);
  const actions = page.locator("main > header");
  await button(actions, "More actions").press("Tab");
  for (const label of ["Worker chats", "Goal and acceptance", "Show tabs"]) {
    const action = button(actions, label).and(page.locator(":focus"));
    await action.waitFor();
    await page.locator('[data-slot="tooltip-content"][data-side="bottom"]').filter({ hasText: label }).waitFor();
    if (label !== "Show tabs") await action.press("Tab");
  }
  await editor(page).fill(goalDraft);
  dialog = await openGoal(page, dock);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await dock.and(page.locator(":focus")).waitFor();
  dialog = await openGoal(page, dock);
  await startGoalRound(page, dialog, sessionId, project);
  const first = await model.nextCompletion();
  assert.match(first.input.messages.at(-1).content, /User-confirmed goal/);
  first.write({ content: goalPlanIntroduction });
  sendTool(first, "goal-first-round-plan", "update_plan", {
    steps: goalPlanSteps.map((title, index) => ({ title, status: index === 0 ? "in_progress" : "pending" })),
  });
  const planned = await model.nextCompletion();
  const plan = page.locator('[data-slot="message-scroller-viewport"] [data-turn-plan]');
  await plan.getByText(goalPlanSteps[0], { exact: true }).waitFor();
  assert.equal(await page.locator("[data-plan-bar]").count(), 0);
  const initialLocation = (await goalTurnPlanPosition(plan)).location;
  await plan.getByRole("listitem").filter({ hasText: goalPlanSteps[0] }).getByText("In progress", { exact: true }).waitFor();
  await plan.getByRole("listitem").filter({ hasText: goalPlanSteps[1] }).getByText("Pending", { exact: true }).waitFor();
  planned.write({ content: goalPlanProgress });
  sendTool(planned, "goal-first-round-file", "write_file", { path: acceptanceFile, content: "Goal evidence\n" });
  const approval = page.locator("[data-permission-card]");
  await approval.waitFor();
  await expectGoalDock(dock, "active", 0);
  const dockBounds = await dock.boundingBox();
  const approvalBounds = await approval.boundingBox();
  assert.ok(dockBounds.y + dockBounds.height <= approvalBounds.y, "The goal dock stays above approval");
  await resize(page, window, narrow, 1.5);
  await assertFits(dock);
  await assertFits(button(approval, "Allow once"));
  await resize(page, window, narrow);
  await button(approval, "Allow once").press("Enter");
  const written = await model.nextCompletion();
  sendTool(written, "goal-first-round-plan-complete", "update_plan", {
    steps: goalPlanSteps.map((title) => ({ title, status: "completed" })),
  });
  const firstResult = await model.nextCompletion();
  const planLocation = await expectCompletedGoalTurnPlan(page);
  assert.equal(planLocation, initialLocation);
  firstResult.write({ content: "The first goal round saved the fixture." });
  firstResult.finish();
  await button(page, "Send").waitFor();
  assert.equal(await editor(page).innerText(), goalDraft);
  assert.equal(await expectCompletedGoalTurnPlan(page), planLocation);
  assert.equal(readFileSync(join(project, acceptanceFile), "utf8"), "Goal evidence\n");

  await resize(page, window, wide);
  dialog = await openGoal(page, dock);
  const firstRound = dialog.locator('[data-goal-round-status="success"]');
  await firstRound.waitFor();
  const firstTaskId = await firstRound.getAttribute("data-goal-round");
  await goalCriterionEvidence(dialog, 0, firstTaskId).getByRole("button", { name: /Passed/ }).waitFor();
  assert.equal(await goalCriterionEvidence(dialog, 1, firstTaskId).count(), 0);
  const firstCheck = await typecheckGoalRound(page, { sessionId, goalId, taskId: firstTaskId, project },
    "Write-Output 'First goal round type check failed'; exit 7", "failed");
  assert.equal(firstCheck.exitCode, 7);
  await goalCriterionEvidence(dialog, 1, firstTaskId).getByRole("button", { name: /Failed/ }).waitFor();
  await button(goalCriterionEvidence(dialog, 2, firstTaskId), "View saved diff").press("Enter");
  const diff = page.getByRole("dialog", { name: "Saved diff", exact: true });
  await diff.locator('[data-diff-line="removed"]').getByText("Baseline", { exact: true }).waitFor();
  await diff.locator('[data-diff-line="added"]').getByText("Goal evidence", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await diff.waitFor({ state: "hidden" });

  await button(dialog, "Pause goal").and(page.locator(":enabled")).click();
  const paused = dialog.and(page.locator('[data-goal-status="paused"]'));
  await paused.waitFor();
  assert.equal(await dialog.locator("[data-goal-continue]").count(), 0);
  await expectGoalDock(dock, "paused", 1);
  await verifyGoalHandoff(paused, project, 1, "Copied", true);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await dock.and(page.locator(":focus")).waitFor();
  await openGoal(page, dock);
  await button(paused, "Resume goal").and(page.locator(":enabled")).click();
  await expectGoalDock(dock, "active", 1);
  await startGoalRound(page, dialog, sessionId, project);
  const second = await model.nextCompletion();
  assert.match(second.input.messages.at(-1).content, /User-confirmed goal/);
  const { rounds } = await page.evaluate(([id, goal]) => window.pi.sessionGoalEvidence(id, goal), [sessionId, goalId]);
  const secondTaskId = rounds.find(({ status }) => status === "running")?.task.taskId;
  assert.ok(secondTaskId && secondTaskId !== firstTaskId);

  // Accept the quit dialog so the next process must recover the active round.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (_window, options) => {
      if (!options.detail?.includes("A task is running.")) throw new Error("Expected active task exit confirmation");
      return { response: 1, checkboxChecked: false };
    };
  });
  return { sessionId, goalId, firstTaskId, secondTaskId };
}

export async function verifyRestoredGoalAcceptance(page, window, model, project, saved) {
  const { sessionId, goalId, firstTaskId, secondTaskId } = saved;
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  await page.keyboard.press("Control+n");
  await page.locator("[data-goal-dock]").waitFor({ state: "hidden" });
  const overview = await openTaskOverview(page);
  await button(overview, "Goals").press("Enter");
  await overview.locator(`[data-overview-goal="${goalId}"][data-goal-status="active"]`).press("Enter");
  const dialog = page.locator(`[data-goal-detail="${goalId}"]`);
  await dialog.waitFor();
  assert.equal((await page.evaluate(() => window.pi.getSnapshot())).sessionId, sessionId);
  const dock = goalDock(page, goalId);
  await expectGoalDock(dock, "active", 1);
  await goalRound(dialog, firstTaskId, "success").waitFor();
  await goalRound(dialog, secondTaskId, "interrupted").waitFor();
  await goalCriterionEvidence(dialog, 1, firstTaskId).getByRole("button", { name: /Failed/ }).waitFor();
  assert.equal(await goalCriterionEvidence(dialog, 1, secondTaskId).count(), 0);
  await startGoalRound(page, dialog, sessionId, project);
  await expectCompletedGoalTurnPlan(page);
  const resumed = await model.nextCompletion();
  resumed.write({ content: "The interrupted goal round is now complete." });
  resumed.finish();
  await button(page, "Send").waitFor();
  const automaticCheck = await waitForDesktopState(() => page.evaluate(async ({ sessionId, goalId, secondTaskId }) => {
    const { rounds } = await window.pi.sessionGoalEvidence(sessionId, goalId);
    const round = rounds.find(({ task }) => task.taskId === secondTaskId);
    return round?.rows[0]?.verification?.runId;
  }, saved));
  const automaticResult = await waitForAcceptanceVerification(page, sessionId, automaticCheck, "success");
  assert.equal(automaticResult.task.taskId, secondTaskId);
  assert.equal(automaticResult.task.goalId, goalId);
  assert.equal(automaticResult.workingDirectory, project);
  const secondCheck = await typecheckGoalRound(page, { sessionId, goalId, taskId: secondTaskId, project },
    "Write-Output 'Second goal round type check passed'", "success");

  await expectGoalDock(dock, "active", 2);
  await openGoal(page, dock);
  await goalRound(dialog, secondTaskId, "success").waitFor();
  assert.equal(await dialog.locator("[data-goal-round]").count(), 2);
  const passed = goalCriterionEvidence(dialog, 1, secondTaskId).getByRole("button", { name: /Passed/ });
  await passed.press("Enter");
  const verification = page.locator(`[data-verification-detail="${secondCheck.runId}"]`);
  await verification.waitFor();
  const outputDisclosure = button(verification, "Output");
  if (await outputDisclosure.getAttribute("aria-expanded") === "false") await outputDisclosure.press("Enter");
  await verification.locator("[data-verification-output]").getByText(/Second goal round type check passed/).waitFor();
  await page.locator("#review-trigger").press("Enter");

  await openGoal(page, dock);
  const manual = dialog.locator('[data-goal-criterion="2"]');
  await button(manual, "Manually review").press("Enter");
  const note = manual.getByRole("textbox", { name: "Manual review note", exact: true });
  await note.fill(goalManualReview);
  await button(manual, "Save").press("Enter");
  await note.waitFor({ state: "hidden" });
  await manual.getByRole("paragraph").and(manual.getByText(goalManualReview, { exact: true })).waitFor();
  await expectGoalDock(dock, "active", 3);
  await button(dialog, "End goal").press("Enter");
  assert.equal(await dialog.getAttribute("data-goal-status"), "active");
  await dialog.locator("[data-goal-confirm-complete]").press("Enter");
  await page.locator(`[data-goal-detail="${goalId}"][data-goal-status="completed"]`).waitFor();
  assert.equal(await dialog.locator("[data-goal-continue]").count(), 0);
  await dock.waitFor({ state: "hidden" });
  await verifyGoalHandoff(dialog, project, 3, "Copied");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  const header = page.locator("[data-goal-trigger]");
  await header.and(page.locator(":focus")).waitFor();
  const proposalRow = page.locator("[data-message-id]")
    .filter({ has: page.getByText(goalRevisionReply, { exact: true }) });
  const origin = proposalRow.locator(`[data-goal-origin="${goalId}"][data-goal-status="completed"]`);
  await origin.getByText(revisedGoal, { exact: true }).waitFor();
  assert.equal(await page.locator("[data-goal-origin]").count(), 1);
  await openGoal(page, origin);
  await dialog.and(page.locator('[data-goal-status="completed"]')).waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await origin.and(page.locator(":focus")).waitFor();
  await openGoal(page, header);
  await dialog.and(page.locator('[data-goal-status="completed"]')).waitFor();
  await page.keyboard.press("Escape");
  await header.and(page.locator(":focus")).waitFor();
  const completed = await openTaskOverview(page);
  await button(completed, "Goals").press("Enter");
  await completed.locator(`[data-overview-goal="${goalId}"][data-goal-status="completed"]`).press("Enter");
  await dialog.and(page.locator('[data-goal-status="completed"]')).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("[data-task-overview-trigger]").and(page.locator(":focus")).waitFor();
}

export function seedPlanAcceptanceHistory(profile, sessionId) {
  const timestamp = Date.now();
  const transcript = join(profile, "sessions", `${sessionId}.jsonl`);
  const records = Array.from({ length: archivedPlanTurns }, (_, index) => [
    { role: "user", content: `Archived plan follow-up request ${index + 1}.`, timestamp: timestamp + 2 * index },
    {
      role: "assistant",
      content: [{ type: "text", text: archivedPlanResponse(index + 1) }],
      timestamp: timestamp + 2 * index + 1,
    },
  ]).flat();
  appendFileSync(transcript, records.map((record) => JSON.stringify(record) + "\n").join(""));
}

export async function verifyRestoredPlanAcceptance(page, window, { sessionId, taskId }) {
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await resize(page, window, wide);
  const source = page.locator(`[data-session-id="${sessionId}"]`);
  await source.click();
  const viewport = page.locator('main [data-slot="message-scroller-viewport"]');
  const latest = archivedPlanResponse(archivedPlanTurns);
  await viewport.getByText(latest, { exact: true }).waitFor();
  await page.waitForFunction(() => {
    const viewport = document.querySelector('main [data-slot="message-scroller-viewport"]');
    return viewport && viewport.scrollTop > 0 &&
      Math.abs(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop) <= 3;
  });

  const acceptance = page.locator("[data-plan-acceptance]");
  await viewport.locator("#msg-s-0[data-deferred-chat-row]").waitFor({ state: "attached" });
  const timeline = viewport.locator('[data-slot="message-scroller-content"]');
  assert.equal(await timeline.locator(":scope > [data-chat-history]").count(), 1);
  assert.equal(await timeline.locator(":scope > [data-message-id]").count(), 24);
  const anchors = await timeline.locator("[data-message-id]").count();
  assert.ok(anchors >= archivedPlanTurns * 2);
  assert.equal(await acceptance.count(), 0, "The distant plan content should wait for a reveal");

  await resize(page, window, narrow, 1.5);
  await selectAppearance(page, locales[1], locales[1], "dark");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("textbox", { name: "Search" }).fill(acceptancePlan);
  // The confirmed user message follows the proposal and its tool output in transcript order.
  await palette.locator(`[data-session-search-hit="${sessionId}"]`)
    .getByText(acceptancePlan, { exact: true }).last().click();
  const find = page.locator("[data-chat-find-input]");
  await find.waitFor();
  assert.equal(await find.inputValue(), acceptancePlan);
  const planRow = viewport.locator('[data-slot="message-scroller-item"]').filter({ has: acceptance });
  await planRow.locator("[data-chat-find-current]").filter({ hasText: acceptancePlan }).waitFor();
  await page.waitForFunction(() => {
    const viewport = document.querySelector('main [data-slot="message-scroller-viewport"]');
    const match = viewport?.querySelector("[data-chat-find-current]");
    if (!match) return false;
    const bounds = viewport.getBoundingClientRect();
    const target = match.getBoundingClientRect();
    return target.bottom > bounds.top && target.top < bounds.bottom;
  });
  await find.press("Escape");

  const historicalPlan = timeline.locator("[data-chat-history]").locator("[data-plan-acceptance]");
  await historicalPlan.waitFor();
  await viewport.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await page.waitForFunction(() => {
    const viewport = document.querySelector('main [data-slot="message-scroller-viewport"]');
    return viewport && Math.abs(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop) <= 3;
  });
  assert.equal(await timeline.locator("[data-message-id]").count(), anchors);
  assert.equal(await historicalPlan.count(), 1, "Reading the tail must keep the search target mounted");
  await historicalPlan.scrollIntoViewIfNeeded();
  const disclosure = button(acceptance, "Plan acceptance");
  const condition = (index) => acceptance.locator("[data-plan-criterion]").nth(index);
  assert.equal(await acceptance.getAttribute("data-plan-acceptance"), taskId);
  await disclosure.press("Enter");
  await condition(0).getByText("Passed", { exact: true }).waitFor();
  await condition(1).getByText("Failed", { exact: true }).waitFor();
  const diffAction = button(condition(2), "View saved diff");
  await diffAction.press("Enter");
  const diff = page.getByRole("dialog", { name: "Saved diff", exact: true });
  await diff.locator('[data-diff-line="removed"]').getByText("Baseline", { exact: true }).waitFor();
  await diff.locator('[data-diff-line="added"]').getByText("Accepted change", { exact: true }).waitFor();
  assert.doesNotMatch(await diff.innerText(), /Unrelated later change/);
  await assertFits(diff);
  await page.keyboard.press("Escape");
  await diff.waitFor({ state: "hidden" });
  await diffAction.and(page.locator(":focus")).waitFor();

  const planId = (await planRow.getAttribute("id")).slice("msg-".length);
  await button(planRow, "Branch from here").press("Enter");
  await waitForDesktopState(() => page.evaluate(async (original) => {
    const { sessionId } = await window.pi.getSnapshot();
    return sessionId && sessionId !== original;
  }, sessionId));
  const branch = await page.evaluate(() => window.pi.getSnapshot());
  assert.ok(branch.sessionId && branch.sessionId !== sessionId);
  assert.equal(branch.messages.at(-1)?.id, planId);
  assert.ok(branch.messages.at(-1)?.parts.some(({ text }) => text === acceptancePlan));
  assert.equal(await acceptance.count(), 0, "The original task evidence belongs to its source chat");
}
