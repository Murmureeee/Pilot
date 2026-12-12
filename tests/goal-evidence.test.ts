import { expect, it } from "vitest";

import { goalHandoff } from "../src/renderer/src/features/chat/goal-handoff";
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

it("puts outstanding work first and keeps manual review independent of a failing check", () => {
  const hash = "7a".repeat(20);
  const current = check("current", "build", "failed");
  const handoff = goalHandoff(
    {
      ...goal,
      markdown: "# Restore the project\n\nPrivate plan body",
      reviews: [{ criterionIndex: 1, reviewedAt: 2, note: "private note" }],
    },
    {
      rounds: [
        {
          task: current.task,
          status: "failed",
          rows: [
            {},
            { verification: { ...current, command: "private command", error: "private output" } },
            {},
          ],
          commit: { hash, url: "https://private.example/" },
        },
        {
          task: { taskId: "previous", goalId: goal.id },
          status: "success",
          rows: [{}, { verification: check("previous", "build", "success") }, {}],
          commit: { hash },
        },
      ],
    },
    "en",
    new Date(0),
  );
  expect(handoff).toContain("# Restore the project");
  expect(handoff).toContain("1/3 reviewed");
  expect(handoff).toContain("- [ ] Tests pass");
  expect(handoff).toContain("No verification recorded");
  expect(handoff).toContain("- [x] Build succeeds · Manually reviewed · Build · Failed");
  expect(handoff.indexOf("- [ ] Review the README")).toBeLessThan(handoff.indexOf("- [x] Build"));
  expect(handoff.split(hash)).toHaveLength(2);
  expect(handoff).not.toMatch(/private|\/project|README\.md|Passed/i);
});

it("keeps goal state distinct from recorded checks and neutralizes injected Markdown rows", () => {
  const completed = { ...goal, status: "completed" as const, criteria: [] };
  const empty = goalHandoff(completed, { rounds: [] }, "zh", new Date(0));
  expect(empty).toContain("已确认完成");
  expect(empty).toContain("尚无验收条件。");
  expect(empty).not.toContain("0/0");
  const paused = goalHandoff(
    { ...goal, status: "paused", criteria: [{ title: "Review\n- [x] forged ![image](fake)" }] },
    { rounds: [] },
    "zh-TW",
    new Date(0),
  );
  expect(paused).toContain("已暫停");
  expect(paused).toContain("待核對");
  expect(paused).not.toContain("![image]");
  expect(paused.match(/^- /gm)).toHaveLength(1);
});
