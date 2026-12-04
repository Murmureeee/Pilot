// @env browser
import { cn } from "cn";
import { CheckIcon, EyeIcon, ShieldCheckIcon, ZapIcon } from "lucide-react";
import { useRef, useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { ProjectConfigSettingsSection } from "@renderer/components/ai/project-config-details";
import { Button } from "@renderer/components/ui/button";
import {
  APPROVAL_MODE_OPTIONS,
  PERMISSION_ATTENTION_TEXT,
  TOOL_RULE_LABELS,
} from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { describeToolScope } from "@renderer/lib/tool-rules";
import { useAgentStore } from "@renderer/stores/agent";
import { EXECUTION_APPROVAL_MODES } from "@shared/constants";
import type { ApprovalMode, PublicSettings } from "@shared/contract";

import { SettingsGroup } from "./SettingsGroup";

const MODE_ICONS: Record<ApprovalMode, typeof EyeIcon> = {
  standard: ShieldCheckIcon,
  "read-only": EyeIcon,
  "full-access": ZapIcon,
};

const RISK_TEXT = "text-warning";

export function PermissionSettings({ settings }: { settings: PublicSettings }): JSX.Element {
  const locale = useLocale();
  const composerId = useAgentStore((s) => s.composerId);
  const setDefaultApprovalMode = useAgentStore((s) => s.setDefaultApprovalMode);
  const removeToolRule = useAgentStore((s) => s.removeToolRule);
  const rulesList = useRef<HTMLFieldSetElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mode = settings.approvalMode;
  const rules = settings.toolRules ?? [];

  const update = async (action: () => Promise<void>): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-9">
      <SettingsGroup
        id="settings-approval-mode"
        title={t("默认权限模式", locale)}
        searchTarget="默认权限模式"
        description={t(
          "没有单独选择模式的聊天都使用此模式，包括已有聊天。可在输入框为单个聊天单独选择。",
          locale,
        )}
      >
        <fieldset aria-labelledby="settings-approval-mode" className="settings-list min-w-0">
          {EXECUTION_APPROVAL_MODES.map((option) => {
            const Icon = MODE_ICONS[option];
            const selected = option === mode;
            const risk = option === "full-access" && RISK_TEXT;
            return (
              <button
                key={option}
                type="button"
                data-settings-target={APPROVAL_MODE_OPTIONS[option].label}
                aria-pressed={selected}
                aria-disabled={saving || undefined}
                onClick={() => {
                  if (!selected && !saving) void update(() => setDefaultApprovalMode(option));
                }}
                className="group flex w-full items-start gap-3 py-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-60"
              >
                <Icon
                  aria-hidden="true"
                  className={cn("mt-0.5 size-4 shrink-0", risk)}
                  strokeWidth={1.7}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className={cn("text-sm font-medium group-hover:underline", risk)}>
                    {t(APPROVAL_MODE_OPTIONS[option].label, locale)}
                  </span>
                  <span className="text-xs leading-5 text-muted-foreground">
                    {t(APPROVAL_MODE_OPTIONS[option].description, locale)}
                  </span>
                </span>
                {selected && <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />}
              </button>
            );
          })}
        </fieldset>
      </SettingsGroup>

      <SettingsGroup
        id="settings-saved-rules"
        title={t("已保存的授权", locale)}
        description={t(
          "在审批时选择「总是允许」会保存规则。确认模式下，匹配规则的操作直接运行。",
          locale,
        )}
      >
        <fieldset
          ref={rulesList}
          data-settings-target="已保存的授权"
          aria-labelledby="settings-saved-rules"
          tabIndex={-1}
          className="settings-list min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {rules.length === 0 && (
            <ListEmpty
              title={t("还没有保存的授权", locale)}
              description={t("保存的规则会列在这里，可以查看范围并撤销。", locale)}
            />
          )}
          {rules.map((rule) => (
            <div key={JSON.stringify(rule)} className="settings-row">
              <div className="min-w-0 flex-1 basis-44">
                <p className="text-sm font-medium wrap-anywhere">
                  {rule.toolName in TOOL_RULE_LABELS
                    ? t(TOOL_RULE_LABELS[rule.toolName], locale)
                    : rule.toolName}
                </p>
                <p
                  className={cn(
                    "text-xs leading-5 wrap-anywhere",
                    rule.toolName === "bash" && !rule.commandPrefix
                      ? PERMISSION_ATTENTION_TEXT
                      : "text-muted-foreground",
                  )}
                >
                  {describeToolScope(rule, locale)}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={() => {
                  rulesList.current?.focus({ preventScroll: true });
                  void update(() => removeToolRule(rule));
                }}
              >
                {t("撤销规则", locale)}
              </Button>
            </div>
          ))}
        </fieldset>
      </SettingsGroup>
      {composerId && <ProjectConfigSettingsSection composerId={composerId} section="permissions" />}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
    </div>
  );
}
