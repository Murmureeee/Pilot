// @env browser
import { PlusIcon, XIcon } from "lucide-react";
import { useRef, type JSX } from "react";

import { Badge } from "@renderer/components/ui/badge";
import { Button } from "@renderer/components/ui/button";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Input } from "@renderer/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { VERIFICATION_LABELS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import type { PlanCriterionDraft } from "@renderer/lib/types";
import {
  PLAN_CRITERIA_LIMIT,
  PLAN_CRITERION_PATH_LIMIT,
  PLAN_CRITERION_TITLE_LIMIT,
} from "@shared/constants";
import { VERIFICATION_KINDS, type PlanCriterion, type VerificationKind } from "@shared/contract";

export function PlanCriteria({
  criteria,
  previousCriteria,
}: {
  criteria: readonly PlanCriterion[];
  previousCriteria?: readonly PlanCriterion[];
}): JSX.Element {
  const locale = useLocale();
  const remaining = [...(previousCriteria ?? [])];
  const changed =
    previousCriteria &&
    criteria.map((criterion) => {
      const match = remaining.findIndex(
        (earlier) =>
          earlier.title === criterion.title &&
          earlier.path === criterion.path &&
          earlier.verification === criterion.verification,
      );
      if (match < 0) return true;
      remaining.splice(match, 1);
      return false;
    });
  const hasChanges = remaining.length > 0 || changed?.some(Boolean);

  return (
    <section
      aria-label={t("验收条件", locale)}
      className="grid gap-1.5 px-2"
      data-plan-revision-changes={hasChanges ? "" : undefined}
    >
      <h3 className="text-sm font-medium">{t("验收条件", locale)}</h3>
      {criteria.length ? (
        <ol role="list" className="min-w-0 divide-y rounded-md border px-2">
          {criteria.map(({ title, path, verification }, index) => (
            <li key={index} className="grid min-w-0 gap-0.5 py-1.5 text-sm wrap-anywhere">
              <div className="flex flex-wrap items-start gap-1.5">
                <p className="min-w-0">{title}</p>
                {changed?.[index] && <Badge variant="secondary">{t("新增或修订", locale)}</Badge>}
              </div>
              {(path || verification) && (
                <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  {verification && <span>{t(VERIFICATION_LABELS[verification], locale)}</span>}
                  {path && <code className="min-w-0 wrap-anywhere">{path}</code>}
                </p>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-xs text-muted-foreground">{t("尚无验收条件。", locale)}</p>
      )}
      {remaining.length > 0 && (
        <>
          <h4 className="text-xs font-medium">{t("原版本移除或修订的条件", locale)}</h4>
          <ul role="list" className="min-w-0 divide-y rounded-md border px-2">
            {remaining.map(({ title, path, verification }, index) => (
              <li
                key={index}
                className="grid gap-0.5 py-1.5 text-xs wrap-anywhere text-muted-foreground"
              >
                <p>{title}</p>
                {(path || verification) && (
                  <p className="flex flex-wrap gap-x-2">
                    {verification && <span>{t(VERIFICATION_LABELS[verification], locale)}</span>}
                    {path && <code className="min-w-0 wrap-anywhere">{path}</code>}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function PlanCriteriaEditor({
  criteria,
  pending,
  onChange,
}: {
  criteria: PlanCriterionDraft[];
  pending: boolean;
  onChange(criteria: PlanCriterionDraft[]): void;
}): JSX.Element {
  const locale = useLocale();
  const addButton = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<string>(null);
  const update = (id: string, patch: Partial<PlanCriterion>): void => {
    onChange(criteria.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  return (
    <fieldset className="grid min-w-0 gap-2" disabled={pending}>
      <legend className="mb-2 text-sm font-medium">{t("验收条件", locale)}</legend>
      <ol role="list" className="grid min-w-0 gap-2">
        {criteria.map(({ id, title, path, verification }, index) => (
          <li key={id} className="grid min-w-0 gap-2 rounded-md border p-2">
            <div className="flex min-w-0 items-end gap-1">
              <label className="grid min-w-0 flex-1 gap-1 text-xs">
                {t("条件 {0}", locale, [index + 1])}
                <Input
                  ref={(input) => {
                    if (!input || focusRow.current !== id) return;
                    focusRow.current = null;
                    input.focus();
                  }}
                  value={title}
                  maxLength={PLAN_CRITERION_TITLE_LIMIT}
                  onChange={(event) => update(id, { title: event.currentTarget.value })}
                />
              </label>
              <IconButton
                type="button"
                label={t("移除条件 {0}", locale, [index + 1])}
                onClick={() => {
                  onChange(criteria.filter((row) => row.id !== id));
                  requestAnimationFrame(() => addButton.current?.focus());
                }}
              >
                <XIcon aria-hidden="true" />
              </IconButton>
            </div>
            <div className="flex min-w-0 flex-wrap gap-2">
              <div className="grid min-w-0 flex-1 basis-28 gap-1 text-xs">
                <label htmlFor={id + "-verification"}>{t("验证类型", locale)}</label>
                <Select<VerificationKind | "none">
                  value={verification ?? "none"}
                  disabled={pending}
                  onValueChange={(value) =>
                    update(id, { verification: value && value !== "none" ? value : undefined })
                  }
                >
                  <SelectTrigger id={id + "-verification"} className="w-full min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("无需关联验证", locale)}</SelectItem>
                    {VERIFICATION_KINDS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {t(VERIFICATION_LABELS[value], locale)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <label className="grid min-w-0 flex-1 basis-40 gap-1 text-xs">
                {t("文件路径", locale)}
                <Input
                  value={path ?? ""}
                  maxLength={PLAN_CRITERION_PATH_LIMIT}
                  placeholder={t("相对路径，可选", locale)}
                  onChange={(event) => update(id, { path: event.currentTarget.value })}
                />
              </label>
            </div>
          </li>
        ))}
      </ol>
      <Button
        ref={addButton}
        type="button"
        size="sm"
        variant="outline"
        disabled={criteria.length >= PLAN_CRITERIA_LIMIT}
        className="justify-self-start"
        onClick={() => {
          const id = crypto.randomUUID();
          focusRow.current = id;
          onChange([...criteria, { id, title: "" }]);
        }}
      >
        <PlusIcon data-icon="inline-start" aria-hidden="true" />
        {t("添加验收条件", locale)}
      </Button>
    </fieldset>
  );
}
