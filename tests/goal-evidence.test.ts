import { expect, it } from "vitest";

import { goalCheckedCount } from "../src/renderer/src/lib/goal-evidence";
import type { VerificationKind, VerificationRun, VerificationStatus } from "../src/shared/contract";
import type { SessionGoal, SessionGoalEvidence } from "../src/shared/goals";

const goal: SessionGoal = {
  id: "goal",
  sessionId: "session",
  proposalId: "proposal",
  workingDirectory: "/project",
  markdown: "Verify the project changes.",
  criteria: [
    { title: "Tests pass", verification: "test" },
    { title: "Build succeeds", verification: "build" },
    { title: "Review the README", path: "README.md" },
  ],
  status: "active",
  executionMode: "standard",
  createdAt: 1,
  updatedAt: 1,
  reviews: [],
};

function check(
  taskId: string,
  kind: VerificationKind,
  status: VerificationStatus,
): VerificationRun {
  return {
    sessionId: goal.sessionId,
    runId: taskId + "-" + kind,
    task: { taskId, goalId: goal.id },
    kind,
    workingDirectory: goal.workingDirectory!,
    command: "check",
    shell: "bash",
    status,
    startedAt: 1,
    durationMs: 1,
    exitCode: status === "success" ? 0 : 1,
    revision: 1,
  };
}

it("counts each goal criterion once using manual review or its latest passing verification", () => {
  const evidence: SessionGoalEvidence = {
    rounds: [
      {
        task: { taskId: "later", goalId: goal.id },
        status: "success",
        rows: [
          { verification: check("later", "test", "failed") },
          { verification: check("later", "build", "success") },
          { hasDiff: true },
        ],
      },
      {
        task: { taskId: "earlier", goalId: goal.id },
        status: "success",
        rows: [{ verification: check("earlier", "test", "success") }, {}, {}],
      },
    ],
  };
  expect(goalCheckedCount(goal, evidence)).toBe(1);
  const reviewed = {
    ...goal,
    reviews: [0, 1].map((criterionIndex) => ({ criterionIndex, reviewedAt: 2 })),
  };
  expect(goalCheckedCount(reviewed, evidence)).toBe(2);
  expect(goalCheckedCount(reviewed, undefined)).toBe(2);
});

it("waits for verification evidence when a total is still uncertain", () => {
  expect(goalCheckedCount(goal, undefined)).toBeUndefined();
  expect(goalCheckedCount(goal, { rounds: [] })).toBe(0);
  expect(goalCheckedCount({ ...goal, criteria: [] }, { rounds: [] })).toBeUndefined();
});
