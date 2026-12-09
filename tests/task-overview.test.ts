// @env all
import { expect, it } from "vitest";

import { taskRows } from "../src/renderer/src/views/tasks/task-rows";
import type { SessionMeta } from "../src/shared/contract";
import type { NotificationHistoryEntry } from "../src/shared/task-notifications";

const session: SessionMeta = {
  id: "chat",
  title: "First project chat",
  createdAt: 1,
  updatedAt: 10,
  workingDirectory: "worktree",
  lastRunResult: "failed",
  lastTask: { taskId: "task", agentRunId: "round" },
};
const result: NotificationHistoryEntry = {
  id: "completion",
  sessionId: session.id,
  runId: "round",
  title: session.title,
  kind: "failed",
  status: "finished",
  createdAt: 3,
  updatedAt: 4,
  availability: "active",
  workingDirectory: "previous-worktree",
};

it("keeps an active request distinct from earlier events with the same session", () => {
  const rows = taskRows(
    [session],
    [
      {
        sessionId: session.id,
        runId: "new-round",
        status: "waiting_approval",
        approvalKind: "question",
        questionRequestId: "question",
        workingDirectory: "active-worktree",
      },
    ],
    [result],
    [],
    [],
  );
  expect(rows).toMatchObject([
    {
      state: "pending",
      runId: "new-round",
      directory: "active-worktree",
      target: { kind: "agent", pending: { kind: "question", id: "question" } },
    },
    {
      state: "failed",
      runId: "round",
      directory: "previous-worktree",
      target: { kind: "notification", id: "completion" },
    },
  ]);
});

it("deduplicates a settled run without merging its command result", () => {
  const rows = taskRows(
    [session],
    [],
    [
      result,
      { ...result, id: "older-completion", updatedAt: 2, workingDirectory: "wrong-worktree" },
      {
        ...result,
        id: "command",
        kind: "background-command",
        command: {
          terminalId: "terminal",
          workingDirectory: "previous-worktree",
          result: "failed",
          exitCode: 7,
        },
      },
    ],
    [],
    [],
  );
  expect(rows).toMatchObject([
    { directory: "previous-worktree", target: { kind: "notification", id: "completion" } },
    { exitCode: 7, target: { kind: "notification", id: "command" } },
  ]);
});

it("shows an MCP fault separately from the completion of its model run", () => {
  const model = { kind: "model", reason: "credentials", providerId: "provider-b" } as const;
  const mcp = {
    kind: "mcp",
    reason: "unknown",
    scope: "project",
    serverId: "project:fixture",
    recoveryId: "a".repeat(64),
  } as const;
  const rows = taskRows(
    [session],
    [],
    [
      { ...result, recovery: model },
      { ...result, id: "mcp-failure", updatedAt: 3, recovery: mcp },
    ],
    [],
    [],
  );
  expect(rows).toMatchObject([
    { sessionId: session.id, recovery: model, directory: result.workingDirectory },
    { sessionId: session.id, recovery: mcp, directory: result.workingDirectory },
  ]);
});
