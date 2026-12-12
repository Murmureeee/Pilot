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
import { IconButton } from "@renderer/components/ui/icon-button";
import { COMPOSER_MODEL_OPTION_CLASS } from "@renderer/lib/constants";
import { displayProviderName, t, useLocale } from "@renderer/lib/i18n";
import { levelLabel } from "@renderer/lib/thinking-level";
import type { ComposerModelControlsProps } from "@renderer/lib/types";
import {
  selectComposerProjectModel,
  selectComposerSettings,
  useAgentStore,
} from "@renderer/stores/agent";
import { THINKING_LEVELS } from "@shared/constants";
import type { SessionModelSelection, ThinkingLevel } from "@shared/contract";
import { effectiveModelCapabilities } from "@shared/model-capabilities";
import {
  isLocalOpenAiProvider,
  isOpenAiProvider,
  resolveComposerModel,
  selectedCatalogModel,
} from "@shared/providers";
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
  const projectModel = useAgentStore(selectComposerProjectModel);
  const resolved = settings && resolveComposerModel(settings, sessionModel, projectModel);
  const selection = resolved?.status === "unconfigured" ? undefined : resolved?.selection;
  const provider = settings?.providers.find(({ id }) => id === selection?.providerId);
  const providerName = provider ? displayProviderName(provider, locale) : undefined;
  const activeModel = provider?.models.find(({ id }) => id === selection?.modelId);
  const defaultModel = settings && selectedCatalogModel(settings, undefined, projectModel);
  const inherited = settings && resolveComposerModel(settings, undefined, projectModel);
  const usingDefault = !sessionModel;
  const sourceLabel = t(
    resolved?.source === "session"
      ? "会话选择"
      : resolved?.source === "project"
        ? "项目默认模型"
        : "全局默认模型",
    locale,
  );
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
  const capabilities =
    activeModel && effectiveModelCapabilities(activeModel.automatic, activeModel.overrides);
  const levels = capabilities
    ? effectiveModelThinkingLevels(capabilities, settings?.thinkingLevels ?? THINKING_LEVELS)
    : [];
  const supportsThinking = levels.length > 0;
  const canConfigureThinking = Boolean(
    provider &&
    isOpenAiProvider(provider.kind) &&
    activeModel &&
    !capabilities?.supportsThinking &&
    activeModel.supportsThinking === undefined &&
    activeModel.overrides?.supportsThinking === undefined,
  );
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
  const modelName = activeModel?.name ?? selection?.modelId ?? modelTitle;
  const effort = t(levelLabel(level), locale);
  const modelDescription = [
    modelName,
    providerName,
    supportsThinking ? effort : undefined,
    sourceLabel,
  ]
    .filter(Boolean)
    .join(", ");
  const choosingModel = menu === "model";
  const popupOpen = choosingModel || menu === "thinking";

  useEffect(() => {
    if (!popupOpen) return;

    // Focus moves with the view inside the already-open popover.
    const frame = requestAnimationFrame(() => {
      if (
        popup.current?.contains(document.activeElement) &&
        popup.current !== document.activeElement
      )
        return;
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
        data-composer-model-source={resolved?.source}
        data-composer-model-status={resolved?.status}
        className="flex h-8 max-w-64 min-w-0 items-center gap-1.5 rounded-full bg-secondary/75 px-3 text-xs text-secondary-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/55 focus-visible:ring-inset disabled:opacity-60 data-[state=open]:bg-accent"
      >
        <span className="truncate">
          {modelName}
          {providerName && <span className="text-muted-foreground"> · {providerName}</span>}
        </span>
        {supportsThinking ? (
          <span className="shrink-0 text-thinking">{effort}</span>
        ) : (
          <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        )}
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
          className={cn(
            "z-50 flex max-h-[min(20rem,65dvh,var(--radix-popover-content-available-height))] max-w-[calc(100vw-1.5rem)] origin-(--radix-popover-content-transform-origin) flex-col overflow-hidden rounded-2xl border border-border/80 bg-popover text-popover-foreground shadow-md duration-100 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom-1 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-1 motion-reduce:animate-none",
            choosingModel ? "w-72" : "w-64",
          )}
        >
          {choosingModel ? (
            <>
              <div className="flex shrink-0 items-center gap-1.5 border-b border-border/70 bg-muted/45 px-2 py-1.5">
                <IconButton
                  ref={backButton}
                  label={t("返回当前模型", locale)}
                  onClick={returnToThinking}
                >
                  <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
                </IconButton>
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
                className="min-h-0 scrollbar-thin scrollbar-gutter-stable overflow-y-auto overscroll-contain p-1"
              >
                {(defaultModel || sessionModel || projectModel) && (
                  <Toolbar.Button
                    ref={usingDefault ? selectedModelRow : undefined}
                    type="button"
                    aria-pressed={usingDefault}
                    disabled={saving}
                    onClick={() => void commitModel(null)}
                    data-composer-model-inherit
                    className={COMPOSER_MODEL_OPTION_CLASS}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[13px] leading-5">
                        {t(projectModel ? "跟随项目默认" : "跟随全局默认", locale)}
                      </span>
                      <span className="truncate text-xs leading-4 text-muted-foreground">
                        {defaultModel?.name ??
                          (inherited?.status === "removed"
                            ? inherited.selection.modelId
                            : t("暂无已保存的模型", locale))}
                      </span>
                      {defaultModel && (
                        <span className="text-xs leading-4 text-muted-foreground">
                          {t(
                            effectiveModelCapabilities(
                              defaultModel.automatic,
                              defaultModel.overrides,
                            ).supportsImages
                              ? "支持图像输入"
                              : "仅支持文本输入",
                            locale,
                          )}
                        </span>
                      )}
                    </span>
                    {usingDefault && (
                      <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                    )}
                  </Toolbar.Button>
                )}
                {settings?.providers
                  .filter(({ models }) => models.length > 0)
                  .map((item) => (
                    <section key={item.id} aria-label={displayProviderName(item, locale)}>
                      <p
                        className="truncate px-2.5 pt-1.5 pb-0.5 text-xs text-muted-foreground"
                        title={displayProviderName(item, locale)}
                      >
                        {displayProviderName(item, locale)}
                      </p>
                      {item.models.map((model) => {
                        const current =
                          !usingDefault &&
                          item.id === selection?.providerId &&
                          model.id === selection.modelId;
                        return (
                          <Toolbar.Button
                            key={model.id}
                            ref={current ? selectedModelRow : undefined}
                            type="button"
                            aria-pressed={current}
                            disabled={saving}
                            data-composer-provider={item.id}
                            data-composer-model={model.id}
                            onClick={() =>
                              void commitModel({ providerId: item.id, modelId: model.id })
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
                    </section>
                  ))}
                {!settings?.providers.some(({ models }) => models.length > 0) && (
                  <p className="px-2.5 py-2 text-xs text-muted-foreground">
                    {t("暂无已保存的模型", locale)}
                  </p>
                )}
              </Toolbar.Root>
            </>
          ) : (
            <div className="grid min-h-0 gap-1 overflow-y-auto overscroll-contain px-2.5 pt-2 pb-2.5">
              <h2 id={popupTitle} className="sr-only">
                {summaryTitle}
              </h2>
              <div className="grid grid-cols-[1.75rem_minmax(0,1fr)_1.75rem] items-center">
                <Button
                  ref={modelLink}
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-label={modelTitle}
                  aria-description={modelDescription}
                  title={modelTitle}
                  className="col-start-2 h-auto w-fit max-w-full min-w-0 flex-col gap-0.5 justify-self-center px-2.5 py-1.5 text-center"
                  onClick={() => {
                    popup.current?.focus({ preventScroll: true });
                    setMenu("model");
                  }}
                >
                  {supportsThinking && (
                    <span className="text-sm leading-4 text-thinking">{effort}</span>
                  )}
                  <span
                    className={cn(
                      "flex max-w-full min-w-0 items-center gap-0.5",
                      supportsThinking && "text-xs font-normal text-muted-foreground",
                    )}
                  >
                    <span className="truncate">
                      {modelName}
                      {providerName && <span> · {providerName}</span>}
                    </span>
                    <ChevronRightIcon aria-hidden="true" className="size-3 shrink-0" />
                  </span>
                </Button>
                {levels.length > 1 && (
                  <IconButton
                    size="icon-xs"
                    className="col-start-3 justify-self-end text-muted-foreground"
                    label={t("恢复默认", locale)}
                    disabled={level === defaultLevel || saving}
                    onClick={() => commitLevel(defaultLevel)}
                  >
                    <RotateCcwIcon aria-hidden="true" />
                  </IconButton>
                )}
              </div>
              {resolved && (
                <p
                  className="text-center text-xs text-muted-foreground"
                  data-composer-model-source-label
                >
                  {sourceLabel}
                </p>
              )}
              {issue && (
                <div className="grid justify-items-center gap-1 px-1 text-xs">
                  <p
                    role="alert"
                    className="text-center text-destructive"
                    data-composer-model-issue
                  >
                    {t(issue, locale)}
                  </p>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setMenu(null);
                      const store = useAgentStore.getState();
                      store.setSettingsSection("providers");
                      store.setView("settings");
                    }}
                  >
                    {t("打开模型设置", locale)}
                  </Button>
                </div>
              )}
              {canConfigureThinking && (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="justify-self-center text-muted-foreground"
                  onClick={() => {
                    setMenu(null);
                    const store = useAgentStore.getState();
                    store.setSettingsSection("providers");
                    store.setView("settings");
                  }}
                >
                  {t("配置模型思考档位", locale)}
                </Button>
              )}
              {supportsThinking && levels.length > 1 && (
                <Slider.Root
                  value={[index]}
                  max={levels.length - 1}
                  className="relative mx-0.5 flex h-8 cursor-pointer touch-none items-center select-none"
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
                  <Slider.Track className="relative h-6 w-full overflow-hidden rounded-full bg-muted ring-1 ring-border/80 ring-inset">
                    {/* Radix insets the thumb center by half its width at either end. */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-3 inset-y-0 flex items-center justify-between"
                    >
                      {index > 0 && (
                        <Slider.Range
                          className={cn(
                            "absolute inset-y-0 -ms-3 bg-linear-to-r from-thinking-track-start to-thinking-track-end",
                            index === levels.length - 1 && "-me-3",
                          )}
                        />
                      )}
                      {levels.map((step, stepIndex) => (
                        <span
                          key={step}
                          className={cn(
                            "relative mx-[-1.5px] size-[3px] rounded-full",
                            stepIndex < index ? "bg-thinking-marker/70" : "bg-muted-foreground/45",
                          )}
                        />
                      ))}
                    </div>
                  </Slider.Track>
                  <Slider.Thumb
                    aria-label={thinkingTitle}
                    aria-valuetext={t(levelLabel(level), locale)}
                    className="block size-6 rounded-full border border-border bg-popover shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-popover"
                  />
                </Slider.Root>
              )}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
