// @env browser
import type { GoalRoundEvidence, SessionGoal, SessionGoalEvidence } from "@shared/goals";

import type { GoalCriterionEvidence } from "./types";

export function goalCriterionEvidence(
  goal: SessionGoal,
  rounds: readonly GoalRoundEvidence[],
  index: number,
): GoalCriterionEvidence {
  const manual = goal.reviews.find((entry) => entry.criterionIndex === index);
  const checks = rounds.filter(
    (round) => round.rows[index]?.verification || round.rows[index]?.hasDiff,
  );
  const latestVerification = checks.find((round) => round.rows[index]?.verification)?.rows[index]
    ?.verification;
  return { manual, checks, latestVerification };
}

export function goalCheckedCount(
  goal: SessionGoal,
  evidence: SessionGoalEvidence | undefined,
): number | undefined {
  if (!goal.criteria.length) return undefined;
  let checked = 0;
  for (const [index, criterion] of goal.criteria.entries()) {
    const { manual, latestVerification } = goalCriterionEvidence(
      goal,
      evidence?.rounds ?? [],
      index,
    );
    if (manual || latestVerification?.status === "success") checked++;
    else if (criterion.verification && !evidence) return undefined;
  }
  return checked;
}

export function goalTitle(markdown: string): string {
  const heading = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m.exec(markdown)?.[1];
  const firstLine = markdown
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:>\s*|(?:[-+*]|\d+\.)\s+)/, ""))
    .find((line) => /[\p{L}\p{N}]/u.test(line));
  const sentence = /^.+?(?:[。！？]|[.!?](?=\s|$)|$)/u.exec(firstLine ?? "")?.[0];
  return (heading ?? sentence ?? "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*\x60]/g, "")
    .trim();
}
