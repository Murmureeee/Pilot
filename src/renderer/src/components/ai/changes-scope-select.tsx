// @env browser
import type { JSX } from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { GIT_CHANGE_AREAS, GIT_CHANGE_AREA_LABELS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import type { GitChangesRange } from "@renderer/lib/types";
import type { GitChangesView } from "@shared/contract";

const RANGE_LABELS = {
  live: "未提交",
  ...GIT_CHANGE_AREA_LABELS,
  history: "任务变更记录",
  checkpoint: "任务检查点",
  "compare-branch": "分支比较",
  "compare-commit": "提交差异",
  turn: "本轮变更",
} satisfies Record<GitChangesRange, string>;

export function gitChangeRanges(view: GitChangesView, canShowTurn: boolean): GitChangesRange[] {
  return [
    "live",
    ...GIT_CHANGE_AREAS,
    "compare-branch",
    "compare-commit",
    ...(view.hasHistory ? (["history"] as const) : []),
    ...(view.checkpoint ? (["checkpoint"] as const) : []),
    ...(canShowTurn ? (["turn"] as const) : []),
  ];
}

export function ChangesScopeSelect({
  value,
  options,
  onChange,
  disabled,
  grouped = false,
}: {
  value: GitChangesRange;
  options: readonly GitChangesRange[];
  onChange(range: GitChangesRange): void;
  disabled?: boolean;
  grouped?: boolean;
}): JSX.Element {
  const locale = useLocale();
  const items = options.map((option) => ({
    value: option,
    label: t(RANGE_LABELS[option], locale),
  }));
  return (
    <Select
      value={value}
      items={items}
      disabled={disabled}
      onValueChange={(next) => {
        if (next) onChange(next);
      }}
    >
      <SelectTrigger
        size="sm"
        className={
          grouped
            ? "max-w-full shrink-0 rounded-full border-transparent bg-transparent text-xs shadow-none dark:bg-transparent"
            : "max-w-full shrink-0 text-xs"
        }
        data-changes-scope
        data-changes-range={value}
        aria-label={t("变更范围", locale)}
      >
        <SelectValue>
          {value === "compare-branch"
            ? t("分支", locale)
            : value === "compare-commit"
              ? t("提交", locale)
              : undefined}
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        <SelectGroup>
          {items.map(({ value: option, label }) => (
            <SelectItem key={option} value={option} data-changes-range-option={option}>
              {label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
