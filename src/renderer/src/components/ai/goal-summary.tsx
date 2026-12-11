// @env browser
import { ChevronRightIcon, CircleCheckIcon, TargetIcon } from "lucide-react";
import type { JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { GOAL_STATUS_LABELS } from "@renderer/lib/constants";
import { goalCheckedCount } from "@renderer/lib/goal-evidence";
import { t, useLocale } from "@renderer/lib/i18n";
import type { SessionGoal, SessionGoalEvidence } from "@shared/goals";

function goalTitle(markdown: string): string {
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

export function GoalSummary({
  goal,
  evidence,
  onOpen,
}: {
  goal: SessionGoal;
  evidence: SessionGoalEvidence | undefined;
  onOpen(id: string, opener: HTMLButtonElement): void;
}): JSX.Element {
  const locale = useLocale();
  const title = goalTitle(goal.markdown) || t("工作目标", locale);
  const checked = goalCheckedCount(goal, evidence);

  return (
    <Button
      variant="outline"
      className="w-full min-w-0 justify-start text-left"
      data-goal-dock={goal.id}
      data-goal-status={goal.status}
      aria-haspopup="dialog"
      onClick={(event) => onOpen(goal.id, event.currentTarget)}
    >
      <TargetIcon data-icon="inline-start" className="text-muted-foreground" aria-hidden="true" />
      <span data-goal-title className="min-w-0 flex-1 truncate" title={title}>
        {title}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {t(GOAL_STATUS_LABELS[goal.status], locale)}
      </span>
      {checked !== undefined && (
        <span
          data-goal-checked
          className="shrink-0 text-xs text-muted-foreground tabular-nums @max-[22rem]/chat:hidden"
        >
          {t("{0}/{1} 已核对", locale, [checked, goal.criteria.length])}
        </span>
      )}
      <ChevronRightIcon
        data-icon="inline-end"
        className="text-muted-foreground"
        aria-hidden="true"
      />
    </Button>
  );
}

export function GoalHistoryButton({
  goal,
  onOpen,
}: {
  goal: SessionGoal;
  onOpen(id: string, opener: HTMLButtonElement): void;
}): JSX.Element {
  const locale = useLocale();
  const title = goalTitle(goal.markdown) || t("工作目标", locale);

  return (
    <Button
      variant="ghost"
      size="xs"
      className="max-w-full justify-start text-muted-foreground"
      data-goal-origin={goal.id}
      data-goal-status={goal.status}
      aria-haspopup="dialog"
      onClick={(event) => onOpen(goal.id, event.currentTarget)}
    >
      <CircleCheckIcon data-icon="inline-start" aria-hidden="true" />
      <span className="shrink-0">{t(GOAL_STATUS_LABELS.completed, locale)}</span>
      <span className="min-w-0 truncate" title={title}>
        {title}
      </span>
    </Button>
  );
}
