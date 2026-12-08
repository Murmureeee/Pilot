// @env browser
import { useId, useState, type JSX } from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { displayProviderName, localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import type { SessionModelSelection } from "@shared/contract";
import { isLocalOpenAiProvider, resolveComposerModel } from "@shared/providers";

const GLOBAL_MODEL = "global";
const MISSING_MODEL = "missing";

export function ProjectDefaultModel({
  composerId,
  projectDirectory,
}: {
  composerId: string;
  projectDirectory: string;
}): JSX.Element {
  const locale = useLocale();
  const settings = useAgentStore((state) => state.settings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const description = useId();
  const problem = useId();
  const selected = settings?.projectModels?.[projectDirectory];
  const resolved = settings && resolveComposerModel(settings, undefined, selected);
  const selection = resolved?.status === "unconfigured" ? undefined : resolved?.selection;
  const provider = settings?.providers.find(({ id }) => id === selection?.providerId);
  const model = provider?.models.find(({ id }) => id === selection?.modelId);
  const models =
    settings?.providers.flatMap((provider) =>
      provider.models.map((model) => ({
        value: JSON.stringify([provider.id, model.id]),
        selection: { providerId: provider.id, modelId: model.id },
        label: model.name + " · " + displayProviderName(provider, locale),
      })),
    ) ?? [];
  const issue =
    resolved?.status === "removed"
      ? "此模型已移除。请选择其他模型或恢复默认。"
      : resolved?.status === "unconfigured"
        ? "未配置默认模型。请先配置供应商。"
        : provider &&
            !provider.hasKey &&
            provider.kind !== "faux" &&
            !isLocalOpenAiProvider(provider)
          ? "此供应商缺少可用凭据。请检查模型设置。"
          : undefined;
  const title = t("项目默认模型", locale);
  const defaultLabel = t("跟随全局默认", locale);

  async function save(choice: SessionModelSelection | null): Promise<void> {
    if (saving) return;
    setSaving(true);
    setError(undefined);
    try {
      await window.pi.sessionSetProjectModel(composerId, projectDirectory, choice);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="grid min-w-0 gap-1.5 border-b pb-3 text-sm" aria-label={title}>
      <h3 className="font-medium">{title}</h3>
      <p id={description} className="font-mono text-xs wrap-anywhere text-muted-foreground">
        {projectDirectory}
      </p>
      <Select
        value={
          selected
            ? model
              ? JSON.stringify([selected.providerId, selected.modelId])
              : MISSING_MODEL
            : GLOBAL_MODEL
        }
        disabled={!settings}
        onValueChange={(value) => {
          if (value === GLOBAL_MODEL) void save(null);
          else {
            const option = models.find((item) => item.value === value);
            if (option) void save(option.selection);
          }
        }}
      >
        <SelectTrigger
          className="w-full min-w-0"
          aria-label={title}
          aria-describedby={error || issue ? description + " " + problem : description}
          aria-busy={saving}
          data-project-default-model
        >
          <SelectValue>
            <span className="truncate" title={model?.name ?? selected?.modelId ?? defaultLabel}>
              {selected ? (model?.name ?? selected.modelId) : defaultLabel}
              {provider && model && <> · {displayProviderName(provider, locale)}</>}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            <SelectItem value={GLOBAL_MODEL} data-project-model-inherit>
              {defaultLabel}
            </SelectItem>
            {selected && !model && (
              <SelectItem value={MISSING_MODEL} disabled>
                {selected.modelId}
              </SelectItem>
            )}
          </SelectGroup>
          <SelectGroup>
            <SelectLabel>{t("已保存的模型", locale)}</SelectLabel>
            {models.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                disabled={saving}
                className="min-w-0 [&_span]:wrap-anywhere [&_span]:whitespace-normal"
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {(error || issue) && (
        <p id={problem} role="alert" className="text-xs wrap-anywhere text-destructive">
          {error ? localizeError(error, locale) : t(issue ?? "", locale)}
        </p>
      )}
    </section>
  );
}
