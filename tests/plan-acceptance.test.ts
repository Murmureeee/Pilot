// @env node
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { planAcceptanceDiff, planAcceptanceEvidence } from "../src/main/agent-host/plan-acceptance";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { VerificationManager } from "../src/main/verification";
import { VerificationHistory } from "../src/main/verification/history";
import { getCommandShell } from "../src/main/workspace/shell";
import type { PlanCriterion, Snapshot, VerificationResult } from "../src/shared/contract";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

interface PlanFixture extends AsyncDisposable {
  host: AgentHost;
  project: string;
  verificationDirectory: string;
  releaseExecution(): void;
  reopen(): { host: AgentHost; store: SessionStore };
}

function planFixture(
  replies: ReturnType<typeof fauxAssistantMessage>[] = [],
  holdExecution = false,
): PlanFixture {
  const profile = mkdtempDisposableSync(join(tmpdir(), "pilot-plan-acceptance-"));
  const root = realpathSync(profile.path);
  const project = join(root, "project");
  mkdirSync(project);
  const sessionDirectory = join(root, "sessions");
  const verificationDirectory = join(sessionDirectory, "verification");
  const settings: Settings = {
    providers: [{ id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" }],
    activeProviderId: "faux",
    approvalMode: "full-access",
  };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage([fauxToolCall("propose_plan", { markdown: "Review the draft." })]),
    fauxAssistantMessage([fauxText("Plan ready.")]),
    ...replies,
    fauxAssistantMessage([fauxText("Plan executed.")]),
    fauxAssistantMessage([fauxText("Another turn finished.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
  const preparation = Promise.withResolvers<AgentTool[]>();
  const releaseExecution = (): void => preparation.resolve([]);
  if (!holdExecution) releaseExecution();
  const mcp = new McpManager(() => settings, "0.0.0");
  const tools = vi.spyOn(mcp, "openToolSession").mockImplementation(() => ({
    tools: () => preparation.promise,
    policyOf: () => undefined,
    close: async () => {},
  }));
  const hosts: AgentHost[] = [];
  const reopen = (): { host: AgentHost; store: SessionStore } => {
    const store = new SessionStore(sessionDirectory);
    const host = new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: () => {},
      store,
      skillsDir: join(root, "skills"),
      mcp,
    });
    hosts.push(host);
    return { host, store };
  };
  return {
    ...reopen(),
    project,
    verificationDirectory,
    releaseExecution,
    reopen,
    async [Symbol.asyncDispose]() {
      releaseExecution();
      try {
        await Promise.all(hosts.map((host) => host.stopForExit()));
      } finally {
        tools.mockRestore();
        resolveModel.mockRestore();
        profile.remove();
      }
    },
  };
}

async function editPlan(
  host: AgentHost,
  project: string,
  criteria: PlanCriterion[],
): Promise<{ id: string; proposalId: string; markdown: string }> {
  const { composerId: id } = host.openProject(project);
  host.setPlanMode(id, true);
  await host.prompt("Prepare a plan", id);
  const proposal = host.getSnapshot().sessions.find((session) => session.id === id)
    ?.planMode?.proposal;
  expect(proposal).toMatchObject({ markdown: "Review the draft." });
  const markdown = "Goal: update the fixture.\n\nBoundary: keep the test setup.";
  await host.reviewPlan(id, proposal!.id, { type: "save", markdown, criteria });
  const edited = host.getSnapshot().sessions.find((session) => session.id === id)
    ?.planMode?.proposal;
  expect(edited).toMatchObject({ markdown, criteria });
  expect(edited?.id).not.toBe(proposal!.id);
  expect(() => host.reviewPlan(id, proposal!.id, { type: "execute" })).toThrow("计划已更新");
  return { id, proposalId: edited!.id, markdown };
}

function confirmedMessage(snapshot: Snapshot): Snapshot["messages"][number] {
  const message = snapshot.messages.find(({ confirmedPlan }) => confirmedPlan);
  expect(message?.role).toBe("user");
  return message!;
}

function savedVerification(
  history: VerificationHistory,
  fields: Pick<
    VerificationResult,
    "sessionId" | "task" | "workingDirectory" | "kind" | "status" | "startedAt"
  >,
): VerificationResult {
  const result = {
    ...fields,
    runId: randomUUID(),
    command: "check-fixture",
    shell: getCommandShell(),
    durationMs: 5,
    exitCode: fields.status === "success" ? 0 : 7,
    output: fields.status === "success" ? "Verification passed" : "Verification failed",
    revision: 1,
  };
  history.save(result);
  return result;
}

it("keeps the confirmed conditions and binds each result to the original task, directory, and chat after reload", async () => {
  await using fixture = planFixture();
  const { host, project, verificationDirectory } = fixture;
  const criteria: PlanCriterion[] = [
    { title: "Test behavior", verification: "test" },
    { title: "Check types", verification: "typecheck" },
    { title: "Review the output manually" },
  ];
  const { id, proposalId, markdown } = await editPlan(host, project, criteria);
  const { host: reviewing } = fixture.reopen();
  const proposal = reviewing.loadSession(id).sessions.find((session) => session.id === id)
    ?.planMode?.proposal;
  expect(proposal).toMatchObject({ id: proposalId, markdown, criteria });
  await reviewing.reviewPlan(id, proposalId, { type: "execute" });
  const accepted = confirmedMessage(reviewing.getSnapshot());
  expect(accepted.parts).toContainEqual({ type: "text", text: markdown });
  const task = reviewing.verificationScope(id).task!;
  expect(accepted.confirmedPlan).toEqual({
    proposalId,
    sessionId: id,
    taskId: task.taskId,
    workingDirectory: project,
    criteria,
  });

  const history = new VerificationHistory(verificationDirectory);
  const origin = { sessionId: id, task, workingDirectory: project };
  savedVerification(history, { ...origin, kind: "test", status: "failed", startedAt: 10 });
  const pass = savedVerification(history, {
    ...origin,
    kind: "test",
    status: "success",
    startedAt: 20,
  });
  const fail = savedVerification(history, {
    ...origin,
    kind: "typecheck",
    status: "failed",
    startedAt: 30,
  });
  savedVerification(history, {
    ...origin,
    kind: "typecheck",
    status: "success",
    startedAt: 40,
    workingDirectory: join(project, "other"),
  });
  await reviewing.prompt("Another task", id);
  const otherTask = reviewing.verificationScope(id).task!;
  expect(otherTask.taskId).not.toBe(task.taskId);
  savedVerification(history, {
    ...origin,
    task: otherTask,
    kind: "typecheck",
    status: "success",
    startedAt: 50,
  });

  const { host: reloaded, store } = fixture.reopen();
  const otherChat = store.create(project).id;
  savedVerification(history, {
    ...origin,
    sessionId: otherChat,
    kind: "typecheck",
    status: "success",
    startedAt: 60,
  });
  expect(confirmedMessage(reloaded.loadSession(id)).confirmedPlan).toEqual(accepted.confirmedPlan);
  const verification = new VerificationManager(verificationDirectory, () => {});
  const evidence = await planAcceptanceEvidence(store, verification, id, task.taskId);
  expect(evidence.taskStatus).toBe("success");
  expect(evidence.rows).toHaveLength(3);
  expect(evidence.rows[0].verification).toMatchObject({
    runId: pass.runId,
    status: "success",
    exitCode: 0,
  });
  expect(evidence.rows[1].verification).toMatchObject({
    runId: fail.runId,
    status: "failed",
    exitCode: 7,
  });
  expect(evidence.rows[2].verification).toBeUndefined();
  await expect(planAcceptanceEvidence(store, verification, otherChat, task.taskId)).rejects.toThrow(
    "找不到",
  );
});

it("shows the original confirmed task after interruption and keeps its evidence identity on resume", async () => {
  await using fixture = planFixture([], true);
  const { host, project, verificationDirectory } = fixture;
  const criteria: PlanCriterion[] = [{ title: "Run checks", verification: "test" }];
  const { id, proposalId } = await editPlan(host, project, criteria);
  const execution = host.reviewPlan(id, proposalId, { type: "execute" });
  const firstTask = host.verificationScope(id).task!;
  const exiting = host.stopForExit();
  fixture.releaseExecution();
  await execution;
  await exiting;

  const { host: restarted, store } = fixture.reopen();
  const snapshot = restarted.loadSession(id);
  expect(snapshot.interruptedRun).toBeTruthy();
  const confirmed = confirmedMessage(snapshot).confirmedPlan;
  expect(confirmed).toMatchObject({ proposalId, taskId: firstTask.taskId, criteria });
  const verification = new VerificationManager(verificationDirectory, () => {});
  const interrupted = await planAcceptanceEvidence(store, verification, id, firstTask.taskId);
  expect(interrupted).toMatchObject({ taskStatus: "interrupted" });
  expect(interrupted.rows[0].verification).toBeUndefined();

  await restarted.resume(snapshot.interruptedRun!);
  const resumed = restarted.verificationScope(id).task!;
  expect(resumed.taskId).toBe(firstTask.taskId);
  expect(resumed.agentRunId).not.toBe(firstTask.agentRunId);
  const persisted = fixture.reopen().host.loadSession(id);
  expect(confirmedMessage(persisted).confirmedPlan).toEqual(confirmed);
  expect(persisted.messages.filter(({ confirmedPlan }) => confirmedPlan)).toHaveLength(1);
  const completed = await planAcceptanceEvidence(store, verification, id, firstTask.taskId);
  expect(completed.taskStatus).toBe("success");
  expect(completed.rows[0].verification).toBeUndefined();
});

it("keeps the historical Git difference anchored to the confirmed task after later edits", async () => {
  await using fixture = planFixture([
    fauxAssistantMessage([
      fauxToolCall("write_file", { path: "fixture.txt", content: "Plan change\n" }),
    ]),
  ]);
  const { host, project, verificationDirectory } = fixture;
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: project, stdio: "pipe", windowsHide: true });
  };
  git("init", "-q", "--template=", "--initial-branch=main");
  git("config", "user.name", "Pilot Test");
  git("config", "user.email", "pilot@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  const path = join(project, "fixture.txt");
  writeFileSync(path, "Baseline\n");
  git("add", "fixture.txt");
  git("commit", "-qm", "Baseline");

  const { id, proposalId } = await editPlan(host, project, [
    { title: "Review the file change", path: "fixture.txt" },
  ]);
  await host.reviewPlan(id, proposalId, { type: "execute" });
  const accepted = confirmedMessage(host.getSnapshot()).confirmedPlan!;
  writeFileSync(path, "Later user edit\n");
  await host.prompt("Continue with another task", id);

  const { store } = fixture.reopen();
  const verification = new VerificationManager(verificationDirectory, () => {});
  const evidence = await planAcceptanceEvidence(store, verification, id, accepted.taskId);
  expect(evidence.rows[0].hasDiff).toBe(true);
  const diff = planAcceptanceDiff(store, id, accepted.taskId, 0);
  expect(diff?.hunks.flat()).toMatchObject([
    { kind: "removed", text: "Baseline" },
    { kind: "added", text: "Plan change" },
  ]);
});
