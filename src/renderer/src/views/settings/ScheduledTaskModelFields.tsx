// @env browser
import { useId, type JSX } from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { displayProviderName, t, useLocale } from "@renderer/lib/i18n";
import { levelLabel } from "@renderer/lib/thinking-level";
import { useAgentStore } from "@renderer/stores/agent";
import type { SessionModelSelection, ThinkingLevel } from "@shared/contract";
import { effectiveModelCapabilities } from "@shared/model-capabilities";
import { resolveSessionModel } from "@shared/providers";
import type { ScheduledTaskInput } from "@shared/scheduled-tasks";
import { effectiveModelThinkingLevels } from "@shared/thinking";

export function ScheduledTaskModelFields({
  draft,
  busy,
  onChange,
}: {
  draft: ScheduledTaskInput;
  busy: boolean;
  onChange(settings: Partial<Pick<ScheduledTaskInput, "model" | "thinkingLevel">>): void;
}): JSX.Element {
  const locale = useLocale();
  const settings = useAgentStore((state) => state.settings);
  const modelLabel = useId();
  const modelError = useId();
  const levelLabelId = useId();
  const levelError = useId();
  const models =
    settings?.providers.flatMap((provider) =>
      (provider.models.length
        ? provider.models
        : [{ id: provider.modelId, name: provider.modelId }]
      )
        .filter(({ id }) => Boolean(id))
        .map((model) => ({
          id: JSON.stringify([provider.id, model.id]),
          selection: { providerId: provider.id, modelId: model.id },
          label: t("{0} · {1}", locale, [model.name, displayProviderName(provider, locale)]),
        })),
    ) ?? [];
  const exact = (selection: SessionModelSelection | undefined): string =>
    selection ? JSON.stringify([selection.providerId, selection.modelId]) : "default";
  const selection = draft.model ?? (settings && resolveSessionModel(settings)) ?? undefined;
  const selectedProvider = settings?.providers.find(({ id }) => id === selection?.providerId);
  const selectedModel = selectedProvider?.models.find(({ id }) => id === selection?.modelId);
  const explicit = models.find(({ id }) => id === exact(draft.model));
  const modelMissing = Boolean(draft.model && settings && !explicit);
  const capabilities = selectedModel
    ? effectiveModelCapabilities(selectedModel.automatic, selectedModel.overrides)
    : undefined;
  const levels: ThinkingLevel[] = capabilities?.supportsThinking
    ? effectiveModelThinkingLevels(capabilities)
    : ["off"];
  const thinkingMissing = Boolean(draft.thinkingLevel && !levels.includes(draft.thinkingLevel));
  const defaultLabel = t("跟随全局默认", locale);

  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="grid min-w-0 content-start gap-1.5">
        <div id={modelLabel}>{t("模型", locale)}</div>
        <Select
          value={modelMissing ? "missing" : exact(draft.model)}
          disabled={busy || !settings}
          onValueChange={(id) => {
            if (id === "default") onChange({ model: undefined });
            else {
              const model = models.find((option) => option.id === id);
              if (model) onChange({ model: model.selection });
            }
          }}
        >
          <SelectTrigger
            aria-labelledby={modelLabel}
            aria-describedby={modelMissing ? modelError : undefined}
            aria-invalid={modelMissing || undefined}
            className="w-full min-w-0"
          >
            <SelectValue>
              <span
                className="truncate"
                title={explicit?.label ?? draft.model?.modelId ?? defaultLabel}
              >
                {explicit?.label ?? draft.model?.modelId ?? defaultLabel}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              <SelectItem value="default">{defaultLabel}</SelectItem>
              {modelMissing && (
                <SelectItem value="missing" disabled>
                  <span className="min-w-0 truncate">{draft.model?.modelId}</span>
                </SelectItem>
              )}
              {models.map(({ id, label }) => (
                <SelectItem
                  key={id}
                  value={id}
                  className="min-w-0 [&_span]:shrink [&_span]:wrap-anywhere [&_span]:whitespace-normal"
                >
                  {label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {modelMissing && (
          <p id={modelError} role="alert" className="text-xs text-destructive">
            {t("定时任务的模型已不可用。请编辑任务并重新选择模型。", locale)}
          </p>
        )}
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <div id={levelLabelId}>{t("思考强度", locale)}</div>
        <Select<ThinkingLevel | "default">
          value={draft.thinkingLevel ?? "default"}
          disabled={busy || !settings}
          onValueChange={(value) => {
            if (value) onChange({ thinkingLevel: value === "default" ? undefined : value });
          }}
        >
          <SelectTrigger
            aria-labelledby={levelLabelId}
            aria-describedby={!modelMissing && thinkingMissing ? levelError : undefined}
            aria-invalid={(!modelMissing && thinkingMissing) || undefined}
            className="w-full min-w-0"
          >
            <SelectValue>
              {draft.thinkingLevel ? t(levelLabel(draft.thinkingLevel), locale) : defaultLabel}
            </SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              <SelectItem value="default">{defaultLabel}</SelectItem>
              {thinkingMissing && draft.thinkingLevel && (
                <SelectItem value={draft.thinkingLevel} disabled>
                  {t(levelLabel(draft.thinkingLevel), locale)}
                </SelectItem>
              )}
              {levels.map((level) => (
                <SelectItem key={level} value={level}>
                  {t(levelLabel(level), locale)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {!modelMissing && thinkingMissing && (
          <p id={levelError} role="alert" className="text-xs text-destructive">
            {t("定时任务的思考档位已不可用。请编辑任务并重新选择档位。", locale)}
          </p>
        )}
      </div>
    </div>
  );
}
