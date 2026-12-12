// @env node
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { readGit } from "../src/main/workspace/git";
import type { VerificationRun } from "../src/shared/contract";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

it("restores explicit goal rounds and keeps ordinary messages and other scopes separate", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-session-goal-"));
  const root = realpathSync(profile.path);
  const project = join(root, "project");
  mkdirSync(project);
  const path = "README.md";
  writeFileSync(join(project, path), "Original content\n");
  await readGit(project, ["init", "-q", "--initial-branch=main"]);
  await readGit(project, ["config", "core.autocrlf", "false"]);
  await readGit(project, ["config", "commit.gpgsign", "false"]);
  await readGit(project, ["config", "user.name", "Pilot tests"]);
  await readGit(project, ["config", "user.email", "pilot@example.invalid"]);
  await readGit(project, ["add", "--", path]);
  await readGit(project, ["commit", "-qm", "Initial content"]);
  const settings: Settings = {
    providers: [{ id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" }],
    activeProviderId: "faux",
    approvalMode: "full-access",
  };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  const text = fauxAssistantMessage([fauxText("Round finished.")]);
  const failure = fauxAssistantMessage([], {
    stopReason: "error",
    errorMessage: "401 Unauthorized",
  });
  faux.appendResponses([
    fauxAssistantMessage([fauxToolCall("write_file", { path, content: "Goal content\n" })]),
    text,
    text,
    failure,
    text,
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
  const hosts: AgentHost[] = [];
  const reopen = () => {
    const store = new SessionStore(join(root, "sessions"));
    const host = new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: () => {},
      store,
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
    hosts.push(host);
    return { host, store };
  };
  try {
    const { host, store } = reopen();
    const { id } = store.create(project);
    const proposalId = randomUUID();
    store.updateSettings(id, {
      planMode: {
        executionMode: "full-access",
        proposal: {
          id: proposalId,
          markdown: "Original confirmed scope.",
          workingDirectory: project,
          criteria: [{ title: "Run tests", verification: "test", path }],
        },
      },
    });
    host.loadSession(id);
    expect(() => host.saveGoal(id, randomUUID())).toThrow("计划已更新");
    host.saveGoal(id, proposalId);
    const [goal] = store.getMeta(id)!.goals!;
    expect(goal).toMatchObject({ proposalId, workingDirectory: project, status: "active" });
    expect(store.getMeta(id)?.planMode).toBeUndefined();

    await host.continueGoal(id, goal.id, "First explicit round");
    const first = store.messageHistory(id).tasks.at(-1)!.task;
    expect(first.goalId).toBe(goal.id);
    const unstaged = await host.getGitFileDiff(id, { path, area: "unstaged", live: true });
    await host.stageGit(id, { path, area: "unstaged", revision: unstaged.revision! });
    const staged = await host.getGitFileDiff(id, { path, area: "staged", live: true });
    const preview = await host.previewGitCommit(id, [{ path, revision: staged.revision! }]);
    const committed = await host.commitGit(id, preview.token, "Goal change");
    expect(store.getMeta(id)?.goals?.[0].commits).toEqual([
      { taskId: first.taskId, hash: committed.commit },
    ]);
    await host.prompt("Unrelated ordinary message", id);
    expect(store.messageHistory(id).tasks.at(-1)?.task.goalId).toBeUndefined();

    await host.continueGoal(id, goal.id, "Second explicit round");
    const interrupted = store.checkpoint(id)!;
    expect(interrupted.task).toMatchObject({ goalId: goal.id });
    expect(interrupted.task?.taskId).not.toBe(first.taskId);
    expect(() => host.prompt("Unrelated while goal interrupted", id)).toThrow("尚未完成的目标");
    host.setGoalStatus(id, goal.id, "paused");
    expect(() => host.resume({ sessionId: id, runId: interrupted.runId })).toThrow("恢复目标");

    const restarted = reopen();
    restarted.host.loadSession(id);
    expect(restarted.store.getMeta(id)?.goals?.[0]).toMatchObject({ status: "paused" });
    restarted.host.setGoalStatus(id, goal.id, "active");
    await restarted.host.continueGoal(id, goal.id);
    const latest = restarted.store.messageHistory(id).tasks.at(-1)!.task;
    expect(latest).toMatchObject({ goalId: goal.id, taskId: interrupted.task?.taskId });
    expect(latest.agentRunId).not.toBe(interrupted.runId);

    const testRun: VerificationRun = {
      runId: randomUUID(),
      sessionId: id,
      task: first,
      workingDirectory: project,
      kind: "test",
      command: "test fixture",
      shell: "bash",
      status: "success",
      startedAt: 1,
      durationMs: 1,
      exitCode: 0,
      revision: 0,
    };
    const evidence = await restarted.host.getGoalEvidence(id, goal.id, {
      state: async () => ({
        workingDirectory: null,
        commands: {},
        runs: [
          { ...testRun, runId: randomUUID(), workingDirectory: root, status: "failed" },
          testRun,
        ],
      }),
    });
    expect(evidence.rounds.map(({ task }) => task.taskId)).toEqual([latest.taskId, first.taskId]);
    expect(evidence.rounds[1].rows[0].verification?.runId).toBe(testRun.runId);
    expect(evidence.rounds[1].commit?.hash).toBe(committed.commit);
    expect(restarted.host.getGoalDiff(id, goal.id, first.taskId, 0)).not.toBeNull();
    expect(() => restarted.host.reviewGoalCriterion(id, goal.id, 1, "Invalid")).toThrow(
      "验收条件当前无法更改",
    );
    restarted.host.reviewGoalCriterion(id, goal.id, 0, "First review");
    restarted.host.reviewGoalCriterion(id, goal.id, 0, null);
    expect(restarted.store.getMeta(id)?.goals?.[0].reviews).toEqual([]);
    restarted.host.reviewGoalCriterion(id, goal.id, 0, " Verified manually. ");
    restarted.host.setGoalStatus(id, goal.id, "completed");
    expect(() => restarted.host.reviewGoalCriterion(id, goal.id, 0, null)).toThrow(
      "验收条件当前无法更改",
    );
    expect(reopen().store.getMeta(id)?.goals?.[0]).toMatchObject({
      status: "completed",
      reviews: [{ criterionIndex: 0, note: "Verified manually." }],
    });
  } finally {
    await Promise.all(hosts.map((host) => host.stopForExit()));
    resolveModel.mockRestore();
  }
});
