// @env browser
import { cn } from "cn";
import { CheckIcon, SlidersHorizontalIcon } from "lucide-react";
import { useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@renderer/components/ui/dialog";
import { Input } from "@renderer/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { showFeedback } from "@renderer/lib/feedback";
import { displayProviderName, localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import type { PublicSettings, SessionModelSelection } from "@shared/contract";

function sameModel(
  left: SessionModelSelection | null,
  right: SessionModelSelection | null,
): boolean {
  return left?.providerId === right?.providerId && left?.modelId === right?.modelId;
}

export function ProviderModelRoles({
  provider,
  settings,
  disabled,
}: {
  provider: PublicSettings["providers"][number];
  settings: PublicSettings;
  disabled: boolean;
}): JSX.Element {
  const locale = useLocale();
  const saveSettings = useAgentStore((state) => state.saveSettings);
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<"auxiliaryModel" | "subtaskModel">("auxiliaryModel");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<
    Partial<Pick<PublicSettings, "auxiliaryModel" | "subtaskModel">>
  >({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const triggerLabel = t("模型用途…", locale);
  const subtask = role === "subtaskModel";
  const selection = draft[role] === undefined ? settings[role] : draft[role];
  const selectedProvider = settings.providers.find(({ id }) => id === selection?.providerId);
  const selectedModel = selectedProvider?.models.find(({ id }) => id === selection?.modelId);
  const follow = t(subtask ? "跟随当前会话" : "跟随当前模型", locale);
  const search = query.trim().toLowerCase();
  const matches = provider.models.filter(
    ({ id, name }) =>
      !search || id.toLowerCase().includes(search) || name.toLowerCase().includes(search),
  );
  const values = { ...draft };
  if (
    values.auxiliaryModel !== undefined &&
    sameModel(values.auxiliaryModel, settings.auxiliaryModel)
  )
    delete values.auxiliaryModel;
  if (values.subtaskModel !== undefined && sameModel(values.subtaskModel, settings.subtaskModel))
    delete values.subtaskModel;
  const dirty = Object.keys(values).length > 0;

  const select = (modelId: string | null): void => {
    setDraft({ ...draft, [role]: modelId === null ? null : { providerId: provider.id, modelId } });
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await saveSettings({ kind: "preferences", values });
      setDraft({});
      showFeedback("已保存");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (busy) {
          details.cancel();
          return;
        }
        if (next) {
          setRole("auxiliaryModel");
          setQuery("");
          setDraft({});
          setError(null);
        }
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger asChild>
            <Button
              ref={trigger}
              data-settings-target={
                provider.id === settings.activeProviderId ? "模型用途" : undefined
              }
              variant="ghost"
              size="icon"
              aria-label={triggerLabel}
              disabled={disabled}
            >
              <SlidersHorizontalIcon aria-hidden="true" />
            </Button>
          </DialogTrigger>
        </TooltipTrigger>
        <TooltipContent>{triggerLabel}</TooltipContent>
      </Tooltip>
      <DialogContent
        showOperationFeedback
        closeLabel={t("关闭", locale)}
        layout="scrollable"
        className="sm:max-w-lg"
        initialFocus={searchInput}
        finalFocus={trigger}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {t("「{0}」的模型用途", locale, [displayProviderName(provider, locale)])}
          </DialogTitle>
          <DialogDescription>
            {t(
              subtask
                ? "用于执行子代理的项目调研，设置在下一次任务生效。"
                : "用于生成首轮会话标题和上下文压缩摘要。",
              locale,
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-1">
          <fieldset disabled={busy} className="flex min-w-0 flex-wrap gap-2">
            <legend className="sr-only">{t("模型用途", locale)}</legend>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={!subtask}
              onClick={() => setRole("auxiliaryModel")}
            >
              {t("辅助模型", locale)}
              {!subtask && <CheckIcon data-icon="inline-end" aria-hidden="true" />}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={subtask}
              onClick={() => setRole("subtaskModel")}
            >
              {t("子代理模型", locale)}
              {subtask && <CheckIcon data-icon="inline-end" aria-hidden="true" />}
            </Button>
          </fieldset>
          <div className="grid min-w-0 gap-0.5 wrap-anywhere">
            <p className="text-xs text-muted-foreground">{t("当前选择", locale)}</p>
            <p>{selectedModel?.name || selection?.modelId || follow}</p>
            {selection && (
              <p className="text-xs text-muted-foreground">
                {selectedProvider
                  ? displayProviderName(selectedProvider, locale)
                  : selection.providerId}
              </p>
            )}
            {selection && !selectedModel && (
              <p className="text-xs text-muted-foreground">
                {t(
                  subtask
                    ? "子代理模型已不可用。请更新配置或选回「跟随当前会话」。"
                    : "辅助模型已不可用。请重新选择。",
                  locale,
                )}
              </p>
            )}
          </div>
          <Input
            ref={searchInput}
            aria-label={t("搜索模型", locale)}
            placeholder={t("搜索模型", locale)}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <fieldset disabled={busy} className="grid min-w-0 gap-0.5 rounded-xl border p-1">
            <legend className="sr-only">{t(subtask ? "子代理模型" : "辅助模型", locale)}</legend>
            {[null, ...matches].map((model) => {
              const checked = model
                ? selection?.providerId === provider.id && selection.modelId === model.id
                : selection === null;
              return (
                <button
                  key={model ? "model:" + model.id : "follow"}
                  type="button"
                  title={model?.id}
                  aria-pressed={checked}
                  onClick={() => select(model?.id ?? null)}
                  className={cn(
                    "flex min-w-0 items-start gap-2 rounded-lg px-2.5 py-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    checked && "bg-accent/65",
                  )}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate">{model?.name || model?.id || follow}</span>
                    {model?.name && model.name !== model.id && (
                      <span className="truncate text-xs text-muted-foreground">{model.id}</span>
                    )}
                  </span>
                  {checked && <CheckIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
            {matches.length === 0 && (
              <p className="px-2.5 py-1.5 text-xs text-muted-foreground">
                {t("没有匹配的模型", locale)}
              </p>
            )}
          </fieldset>
        </div>
        <DialogFooter>
          <div className="me-auto grid min-w-0 gap-1">
            {error && (
              <p role="alert" className="text-sm wrap-anywhere text-destructive">
                {localizeError(error, locale)}
              </p>
            )}
            {dirty && (
              <output className="text-xs text-muted-foreground">
                {t("有未保存的改动", locale)}
              </output>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setOpen(false)}>
              {t(dirty ? "取消" : "关闭", locale)}
            </Button>
            <Button
              size="sm"
              disabled={busy || !dirty}
              focusableWhenDisabled
              onClick={() => void save()}
            >
              {t(busy ? "保存中…" : "保存", locale)}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
