// @env browser
import { useId, type JSX, type RefObject } from "react";

import { Input } from "@renderer/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { t, useLocale } from "@renderer/lib/i18n";
import { GIT_BRANCH_NAME_LIMIT } from "@shared/constants";
import type { GitWorktreeOptions } from "@shared/contract";

export function GitWorktreeFields({
  options,
  base,
  branch,
  onBaseChange,
  onBranchChange,
  disabled,
  branchField,
  baseTestId,
  branchTestId,
}: {
  options: GitWorktreeOptions;
  base: string | null;
  branch: string;
  onBaseChange(value: string | null): void;
  onBranchChange(value: string): void;
  disabled: boolean;
  branchField?: RefObject<HTMLInputElement | null>;
  baseTestId?: string;
  branchTestId?: string;
}): JSX.Element {
  const locale = useLocale();
  const labelId = useId();
  const baseCommit = options.branches.find(({ name }) => name === base)?.commit;
  return (
    <>
      <div className="grid min-w-0 content-start gap-1">
        <span id={labelId}>{t("基准分支", locale)}</span>
        <Select value={base} onValueChange={onBaseChange} disabled={disabled}>
          <SelectTrigger
            data-testid={baseTestId}
            aria-labelledby={labelId}
            className="w-full min-w-0"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {options.branches.map(({ name }) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {baseCommit && (
          <span className="font-mono text-xs text-muted-foreground">{baseCommit.slice(0, 12)}</span>
        )}
      </div>
      <label className="grid min-w-0 content-start gap-1">
        {t("任务分支名称", locale)}
        <Input
          ref={branchField}
          data-testid={branchTestId}
          value={branch}
          maxLength={GIT_BRANCH_NAME_LIMIT}
          disabled={disabled}
          onChange={(event) => onBranchChange(event.target.value)}
        />
      </label>
    </>
  );
}
