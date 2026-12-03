// @env browser
import { cn } from "cn";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  RotateCcwIcon,
} from "lucide-react";
import { Popover, Slider, Toolbar } from "radix-ui";
import { useEffect, useId, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { COMPOSER_MODEL_OPTION_CLASS } from "@renderer/lib/constants";
import { displayProviderName, t, useLocale } from "@renderer/lib/i18n";
import { levelLabel } from "@renderer/lib/thinking-level";
import type { ComposerModelControlsProps } from "@renderer/lib/types";
import { selectComposerSettings, useAgentStore } from "@renderer/stores/agent";
import { THINKING_LEVELS } from "@shared/constants";
import type { SessionModelSelection, ThinkingLevel } from "@shared/contract";
import { effectiveModelCapabilities } from "@shared/model-capabilities";
import { hasSavedModel, resolveSessionModel } from "@shared/providers";
import { effectiveModelThinkingLevels, selectThinkingLevel } from "@shared/thinking";

export function ComposerModelControls({
  menu,
  setMenu,
  onError,
}: ComposerModelControlsProps): JSX.Element {
  const locale = useLocale();
  const settings = useAgentStore((state) => state.settings);
  const updateSessionSettings = useAgentStore((state) => state.updateSessionSettings);
  const setThinkingLevel = useAgentStore((state) => state.setThinkingLevel);
  const sessionModel = useAgentStore((state) => selectComposerSettings(state).model);
  const selection = settings ? resolveSessionModel(settings, sessionModel) : undefined;
  const provider = settings?.providers.find(({ id }) => id === settings.activeProviderId);
  const providerName = provider ? displayProviderName(provider, locale) : undefined;
  const activeModel = provider?.models.find(({ id }) => id === selection?.modelId);
  const defaultModel = provider?.models.find(({ id }) => id === provider.modelId);
  const usingDefault = !sessionModel || !provider || !hasSavedModel([provider], sessionModel);
  const capabilities =
    activeModel && effectiveModelCapabilities(activeModel.automatic, activeModel.overrides);
  const levels = capabilities
    ? effectiveModelThinkingLevels(capabilities, settings?.thinkingLevels ?? THINKING_LEVELS)
    : [];
  const supportsThinking = levels.length > 0;
  const defaultLevel = selectThinkingLevel(levels);
  const savedLevel = selectThinkingLevel(levels, settings?.thinkingLevel);
  const [preview, setPreview] = useState<ThinkingLevel | null>(null);
  const [saving, setSaving] = useState(false);
  const popupTitle = useId();
  const popup = useRef<HTMLDivElement>(null);
  const modelList = useRef<HTMLDivElement>(null);
  const selectedModelRow = useRef<HTMLButtonElement>(null);
  const modelLink = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const level = selectThinkingLevel(levels, preview ?? savedLevel);
  const index = levels.indexOf(level);
  const thinkingTitle = t("思考强度", locale);
  const modelTitle = t("选择模型", locale);
  const summaryTitle = t(supportsThinking ? "模型与思考强度" : "当前模型", locale);
  const modelName = activeModel?.name ?? modelTitle;
  const effort = t(levelLabel(level), locale);
  const modelDescription = [modelName, providerName, supportsThinking ? effort : undefined]
    .filter(Boolean)
    .join(", ");
  const choosingModel = menu === "model";
  const popupOpen = choosingModel || menu === "thinking";

  useEffect(() => {
    if (!popupOpen) return;

    // Focus moves with the view inside the already-open popover.
    const frame = requestAnimationFrame(() => {
      if (!choosingModel) {
        modelLink.current?.focus({ preventScroll: true });
        return;
      }

      const list = modelList.current;
      const selected = selectedModelRow.current;
      (selected ?? backButton.current)?.focus({ preventScroll: true });
      if (!list || !selected) return;
      const viewport = list.getBoundingClientRect();
      const row = selected.getBoundingClientRect();
      list.scrollTop +=
        row.top < viewport.top ? row.top - viewport.top : Math.max(0, row.bottom - viewport.bottom);
    });

    return () => cancelAnimationFrame(frame);
  }, [popupOpen, choosingModel]);

  const save = async (write: () => Promise<void>): Promise<boolean> => {
    if (saving) return false;
    setSaving(true);
    onError(null);
    try {
      await write();
      return true;
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setPreview(null);
      setSaving(false);
    }
  };

  const commitLevel = (next: ThinkingLevel): void => {
    if (saving) return;
    if (next === savedLevel) {
      setPreview(null);
      return;
    }
    setPreview(next);
    void save(() => setThinkingLevel(next));
  };

  const returnToThinking = (): void => {
    if (modelList.current && popup.current?.contains(document.activeElement)) {
      popup.current.focus({ preventScroll: true });
    }
    setMenu((current) => (current === "model" ? "thinking" : current));
  };

  const commitModel = async (model: SessionModelSelection | null): Promise<void> => {
    if (saving) return;
    const unchanged = model
      ? model.providerId === sessionModel?.providerId && model.modelId === sessionModel.modelId
      : sessionModel === undefined;
    if (unchanged || (await save(() => updateSessionSettings({ model })))) {
      returnToThinking();
    }
  };

  return (
    <Popover.Root
      open={popupOpen}
      onOpenChange={(open) => {
        if (!open && !saving) setPreview(null);
        setMenu((current) => (open ? "thinking" : current === "permissions" ? current : null));
      }}
    >
      <Popover.Trigger
        type="button"
        aria-label={summaryTitle}
        aria-description={modelDescription}
        title={modelDescription}
        disabled={!settings}
        className="flex h-8 max-w-64 min-w-0 items-center gap-1.5 rounded-full bg-secondary/75 px-3 text-xs text-secondary-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/55 focus-visible:ring-inset disabled:opacity-60 data-[state=open]:bg-accent"
      >
        <span className="truncate">
          {modelName}
          {providerName && <span className="text-muted-foreground"> · {providerName}</span>}
        </span>
        {supportsThinking && <span className="shrink-0 text-muted-foreground">{effort}</span>}
        <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={popup}
          aria-labelledby={popupTitle}
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="z-50 flex max-h-[min(20rem,65dvh,var(--radix-popover-content-available-height))] w-72 max-w-[calc(100vw-1.5rem)] origin-(--radix-popover-content-transform-origin) flex-col overflow-hidden rounded-xl border border-border/80 bg-popover text-popover-foreground shadow-md duration-100 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom-1 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-1 motion-reduce:animate-none"
        >
          {choosingModel ? (
            <>
              <div className="flex shrink-0 items-center gap-1.5 border-b border-border/70 bg-muted/45 px-2 py-1.5">
                <Button
                  ref={backButton}
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("返回当前模型", locale)}
                  title={t("返回当前模型", locale)}
                  onClick={returnToThinking}
                >
                  <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
                </Button>
                <div className="min-w-0">
                  <h2 id={popupTitle} className="text-xs font-medium">
                    {modelTitle}
                  </h2>
                  {providerName && (
                    <p title={providerName} className="truncate text-xs text-muted-foreground">
                      {providerName}
                    </p>
                  )}
                </div>
              </div>
              <Toolbar.Root
                ref={modelList}
                orientation="vertical"
                aria-label={modelTitle}
                aria-busy={saving}
                className="min-h-0 [scrollbar-width:thin] [scrollbar-gutter:stable] overflow-y-auto overscroll-contain p-1"
              >
                {defaultModel && (
                  <Toolbar.Button
                    ref={usingDefault ? selectedModelRow : undefined}
                    type="button"
                    aria-pressed={usingDefault}
                    disabled={saving}
                    onClick={() => void commitModel(null)}
                    className={COMPOSER_MODEL_OPTION_CLASS}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[13px] leading-5">
                        {t("跟随全局默认", locale)}
                      </span>
                      <span className="truncate text-xs leading-4 text-muted-foreground">
                        {defaultModel.name}
                      </span>
                      <span className="text-xs leading-4 text-muted-foreground">
                        {t(
                          effectiveModelCapabilities(defaultModel.automatic, defaultModel.overrides)
                            .supportsImages
                            ? "支持图像输入"
                            : "仅支持文本输入",
                          locale,
                        )}
                      </span>
                    </span>
                    {usingDefault && (
                      <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    )}
                  </Toolbar.Button>
                )}
                {provider?.models.map((model) => {
                  const current = !usingDefault && model.id === selection?.modelId;
                  return (
                    <Toolbar.Button
                      key={model.id}
                      ref={current ? selectedModelRow : undefined}
                      type="button"
                      aria-pressed={current}
                      disabled={saving}
                      onClick={() =>
                        void commitModel({ providerId: provider.id, modelId: model.id })
                      }
                      className={COMPOSER_MODEL_OPTION_CLASS}
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span title={model.name} className="truncate text-[13px] leading-5">
                          {model.name}
                        </span>
                        {model.name !== model.id && (
                          <span
                            title={model.id}
                            className="truncate text-xs leading-4 text-muted-foreground"
                          >
                            {model.id}
                          </span>
                        )}
                        <span className="text-xs leading-4 text-muted-foreground">
                          {t(
                            effectiveModelCapabilities(model.automatic, model.overrides)
                              .supportsImages
                              ? "支持图像输入"
                              : "仅支持文本输入",
                            locale,
                          )}
                        </span>
                      </span>
                      {current && (
                        <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                      )}
                    </Toolbar.Button>
                  );
                })}
                {!provider?.models.length && (
                  <p className="px-2.5 py-2 text-xs text-muted-foreground">
                    {t("暂无已保存的模型", locale)}
                  </p>
                )}
              </Toolbar.Root>
            </>
          ) : (
            <div className="grid min-h-0 gap-2 overflow-y-auto overscroll-contain p-3">
              <h2 id={popupTitle} className="sr-only">
                {summaryTitle}
              </h2>
              {supportsThinking && (
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                  <p className="col-start-2 text-sm font-medium">
                    <span className="sr-only">{thinkingTitle} </span>
                    {effort}
                  </p>
                  {levels.length > 1 && (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="justify-self-end"
                      aria-label={t("恢复默认", locale)}
                      title={t("恢复默认", locale)}
                      disabled={level === defaultLevel || saving}
                      onClick={() => commitLevel(defaultLevel)}
                    >
                      <RotateCcwIcon aria-hidden="true" />
                    </Button>
                  )}
                </div>
              )}
              <Button
                ref={modelLink}
                type="button"
                size="sm"
                variant="ghost"
                aria-label={modelTitle}
                aria-description={modelDescription}
                title={modelTitle}
                className="h-auto min-w-0 justify-between gap-2 py-1.5 text-left"
                onClick={() => {
                  popup.current?.focus({ preventScroll: true });
                  setMenu("model");
                }}
              >
                <span className="grid min-w-0 gap-0.5">
                  <span className="truncate">{modelName}</span>
                  {providerName && (
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {providerName}
                    </span>
                  )}
                </span>
                <ChevronRightIcon aria-hidden="true" data-icon="inline-end" />
              </Button>
              {supportsThinking && levels.length > 1 && (
                <Slider.Root
                  value={[index]}
                  max={levels.length - 1}
                  className="relative flex h-9 w-full cursor-pointer touch-none items-center px-2 select-none"
                  onKeyDown={(event) => {
                    // Keep the existing single-level steps for Page keys and Shift+Arrow.
                    const { key, shiftKey } = event;
                    const forward = key === "PageUp" || (shiftKey && /^Arrow(Up|Right)$/.test(key));
                    const backward =
                      key === "PageDown" || (shiftKey && /^Arrow(Down|Left)$/.test(key));
                    if (!forward && !backward) return;
                    event.preventDefault();
                    const next = Math.max(
                      0,
                      Math.min(levels.length - 1, index + (forward ? 1 : -1)),
                    );
                    commitLevel(levels[next]);
                  }}
                  onValueChange={([value]) => {
                    if (!saving) setPreview(levels[value]);
                  }}
                  onValueCommit={([value]) => commitLevel(levels[value])}
                >
                  <Slider.Track className="relative h-5 w-full overflow-hidden rounded-full border border-border/80 bg-muted">
                    <Slider.Range className="absolute h-full rounded-full bg-primary/85" />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 inset-y-0 flex items-center justify-between"
                    >
                      {levels.map((step, stepIndex) => (
                        <span
                          key={step}
                          className={cn(
                            "size-[3px] rounded-full",
                            stepIndex < index
                              ? "bg-primary-foreground/60"
                              : "bg-muted-foreground/45",
                          )}
                        />
                      ))}
                    </div>
                  </Slider.Track>
                  <Slider.Thumb
                    aria-label={thinkingTitle}
                    aria-valuetext={t(levelLabel(level), locale)}
                    className="block size-4 rounded-full border border-primary/40 bg-popover shadow-sm ring-ring/65 outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-popover"
                  />
                </Slider.Root>
              )}
              {supportsThinking && levels.length > 1 && (
                <div
                  className="flex justify-between px-0.5 text-xs text-muted-foreground"
                  aria-hidden="true"
                >
                  <span>{t(levelLabel(levels[0]), locale)}</span>
                  <span>{t(levelLabel(levels[levels.length - 1]), locale)}</span>
                </div>
              )}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
