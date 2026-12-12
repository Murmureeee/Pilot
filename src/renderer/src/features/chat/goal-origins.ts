// @env browser
import type { ChatRow } from "@renderer/lib/types";
import type { SessionGoal } from "@shared/goals";

export function completedGoalOrigins(
  rows: readonly ChatRow[],
  goals: readonly SessionGoal[] | undefined,
  sessionId: string | null,
  workingDirectory: string | null,
): ReadonlyMap<string, SessionGoal[]> {
  const origins = new Map<string, SessionGoal[]>();
  const completed = goals?.filter(
    (goal) => goal.status === "completed" && goal.sessionId === sessionId,
  );
  if (!completed?.length) return origins;

  const byProposal = new Map(completed.map((goal) => [goal.proposalId, goal]));
  const proposals = new Map<string, string>();
  const confirmations = new Map<string, string>();
  for (const row of rows) {
    if (row.role === "user") {
      const plan = row.message.confirmedPlan;
      const goal = plan && byProposal.get(plan.proposalId);
      if (
        goal &&
        plan.sessionId === sessionId &&
        plan.workingDirectory === goal.workingDirectory &&
        !confirmations.has(goal.id)
      )
        confirmations.set(goal.id, row.id);
    } else if (row.role === "assistant") {
      for (const message of row.messages) {
        const goal = message.timing && byProposal.get(message.timing.runId);
        if (!goal || goal.workingDirectory !== workingDirectory || proposals.has(goal.id)) continue;
        if (
          message.parts.some(
            (part) =>
              part.type === "tool" && part.toolName === "propose_plan" && part.state === "success",
          )
        )
          proposals.set(goal.id, row.id);
      }
    }
  }
  for (const goal of completed) {
    const rowId = proposals.get(goal.id) ?? confirmations.get(goal.id);
    if (rowId !== undefined) origins.set(rowId, [...(origins.get(rowId) ?? []), goal]);
  }
  return origins;
}
