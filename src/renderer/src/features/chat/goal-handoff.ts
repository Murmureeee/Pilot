// @env browser
import type { Locale } from "@shared/contract";
import type { SessionGoal, SessionGoalEvidence } from "@shared/goals";

import {
  GOAL_STATUS_LABELS,
  VERIFICATION_LABELS,
  VERIFICATION_STATUS_LABELS,
} from "../../lib/constants";
import { goalCheckedCount, goalCriterionEvidence, goalTitle } from "../../lib/goal-evidence";
import { t } from "../../lib/i18n";

// Criterion titles are free text. A pasted title must not introduce another task or embed an image.
function inlineText(value: string): string {
  return value
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[\\`*_[\]<>~|]/gu, "\\$&");
}

export function goalHandoff(
  goal: SessionGoal,
  evidence: SessionGoalEvidence,
  locale: Locale,
  createdAt: Date,
): string {
  const checked = goalCheckedCount(goal, evidence);
  const progress = [t(GOAL_STATUS_LABELS[goal.status], locale)];
  if (checked !== undefined)
    progress.push(t("{0}/{1} 已核对", locale, [checked, goal.criteria.length]));
  progress.push(createdAt.toISOString());
  const lines = [
    "# " + inlineText(goalTitle(goal.markdown) || t("工作目标", locale)),
    "",
    progress.join(" · "),
    "",
    t("以下为已保存的验收记录，接手时请核对当前代码。", locale),
  ];
  const pending: string[] = [];
  const reviewed: string[] = [];
  for (const [index, criterion] of goal.criteria.entries()) {
    const { manual, latestVerification: run } = goalCriterionEvidence(goal, evidence.rounds, index);
    const details = [inlineText(criterion.title)];
    if (manual) details.push(t("已人工核对", locale));
    if (run) {
      details.push(
        t(VERIFICATION_LABELS[run.kind], locale),
        t(VERIFICATION_STATUS_LABELS[run.status], locale),
      );
    } else if (criterion.verification) {
      details.push(
        t(VERIFICATION_LABELS[criterion.verification], locale),
        t("暂无验证记录", locale),
      );
    }
    const done = manual || run?.status === "success";
    (done ? reviewed : pending).push((done ? "- [x] " : "- [ ] ") + details.join(" · "));
  }
  if (!goal.criteria.length) lines.push("", t("尚无验收条件。", locale));
  if (pending.length) lines.push("", "## " + t("待核对", locale), "", ...pending);
  if (reviewed.length) lines.push("", "## " + t("已核对", locale), "", ...reviewed);
  const commits = new Set<string>();
  for (const { commit } of evidence.rounds) {
    if (commit && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commit.hash)) commits.add(commit.hash);
  }
  if (commits.size) {
    lines.push("", "## " + t("关联提交", locale), "");
    for (const hash of commits) lines.push("- `" + hash + "`");
  }
  return lines.join("\n");
}
