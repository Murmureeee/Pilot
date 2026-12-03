// @env browser
import { ArrowLeftIcon, BotIcon, CheckIcon, ChevronDownIcon, PlusIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { ResourceRow } from "@renderer/components/ai/resource-row";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsPanel, TabsTrigger } from "@renderer/components/ui/tabs";
import { PROVIDER_KIND_LABELS } from "@renderer/lib/constants";
import { displayProviderName, localizeError, t, useLocale } from "@renderer/lib/i18n";
import { levelLabel } from "@renderer/lib/thinking-level";
import { useAgentStore } from "@renderer/stores/agent";
import { THINKING_LEVELS } from "@shared/constants";
import type { ProviderInput, PublicSettings } from "@shared/contract";
import { hasSavedModel, isOpenAiProvider, modelCatalogInput } from "@shared/providers";

import { AuxiliaryModelSetting } from "./AuxiliaryModelSetting";
import { ProviderEditor } from "./ProviderEditor";
import { SettingsGroup } from "./SettingsGroup";
import type { DraftProvider, ModelPreferencesDraft, ProviderEditorState } from "./types";

function toProviderInput(draft: DraftProvider): ProviderInput {
  return {
    id: draft.id,
    kind: draft.kind,
    name: draft.name.trim() || draft.id,
    baseUrl: isOpenAiProvider(draft.kind) ? draft.baseUrl.trim() : undefined,
    modelId: draft.modelId,
    models: modelCatalogInput(draft.models),
    apiKey: draft.kind === "faux" ? undefined : draft.apiKeyInput.trim() || undefined,
  };
}

function toDraft(provider: PublicSettings["providers"][number]): DraftProvider {
  return { ...provider, baseUrl: provider.baseUrl ?? "", apiKeyInput: "" };
}

export function ProviderSettings({ settings }: { settings: PublicSettings }): JSX.Element {
  const locale = useLocale();
  const saveSettings = useAgentStore((state) => state.saveSettings);
  const [tab, setTab] = useState("providers");
  const [editing, setEditing] = useState<ProviderEditorState | null>(null);
  const [confirm, setConfirm] = useState<"back" | "preferences" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const preferencesTab = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLButtonElement>(null);
  const confirmCancel = useRef<HTMLButtonElement>(null);
  const scrollPosition = useRef(0);
  const needsFocus = useRef(false);
  const editingId = editing?.draft.id;
  const dirty = Boolean(
    editing &&
    (editing.baseline === null ||
      editing.makeDefault ||
      JSON.stringify(editing.draft) !== JSON.stringify(editing.baseline)),
  );

  useLayoutEffect(() => {
    if (!needsFocus.current) return;
    needsFocus.current = false;
    const scroller = tabs.current?.closest(".settings-scroll");
    if (editingId) {
      scroller?.scrollTo({ top: 0 });
      heading.current?.focus({ preventScroll: true });
    } else if (tab === "providers") {
      scroller?.scrollTo({ top: scrollPosition.current });
      (returnTo.current?.isConnected ? returnTo.current : addButton.current)?.focus({
        preventScroll: true,
      });
    } else {
      scroller?.scrollTo({ top: 0 });
      preferencesTab.current?.focus({ preventScroll: true });
    }
  }, [editingId, tab]);

  const open = (
    provider: PublicSettings["providers"][number] | undefined,
    trigger: HTMLButtonElement,
  ): void => {
    const baseline = provider ? toDraft(provider) : null;
    const draft: DraftProvider = baseline ?? {
      id: crypto.randomUUID(),
      kind: "openai-compatible",
      name: t("新提供方", locale),
      baseUrl: "",
      modelId: "",
      models: [],
      hasKey: false,
      apiKeyInput: "",
    };
    scrollPosition.current = list.current?.closest(".settings-scroll")?.scrollTop ?? 0;
    returnTo.current = trigger;
    needsFocus.current = true;
    setEditing({ baseline, draft, makeDefault: false });
    setSaved(false);
    setError(null);
  };

  const leave = (next: "back" | "preferences"): void => {
    needsFocus.current = true;
    setConfirm(null);
    setEditing(null);
    setError(null);
    if (next === "preferences") setTab("preferences");
  };

  const requestLeave = (next: "back" | "preferences"): void => {
    if (dirty) setConfirm(next);
    else leave(next);
  };

  const save = async (): Promise<void> => {
    if (!editing || busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveSettings({
        kind: "save-provider",
        provider: toProviderInput(editing.draft),
        makeDefault: editing.makeDefault,
      });
      const provider = useAgentStore
        .getState()
        .settings?.providers.find(({ id }) => id === editingId);
      if (provider) {
        const baseline = toDraft(provider);
        setEditing({ baseline, draft: baseline, makeDefault: false });
      }
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (!editingId || busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveSettings({ kind: "remove-provider", providerId: editingId });
      leave("back");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Tabs
        ref={tabs}
        value={tab}
        onValueChange={(next, details) => {
          if (next === "preferences" && editing) {
            details.cancel();
            requestLeave("preferences");
          } else if (next === "providers" || next === "preferences") setTab(next);
        }}
        className="grid min-w-0 gap-5"
      >
        <TabsList aria-label={t("模型与提供方", locale)}>
          <TabsTrigger value="providers" disabled={busy}>
            {t("提供方管理", locale)}
          </TabsTrigger>
          <TabsTrigger ref={preferencesTab} value="preferences" disabled={busy}>
            {t("模型偏好", locale)}
          </TabsTrigger>
        </TabsList>
        <TabsPanel value="providers" className="min-w-0">
          <div ref={list} hidden={Boolean(editing)}>
            <div className="grid min-w-0 gap-3">
              <div className="flex justify-end">
                <Button
                  ref={addButton}
                  size="sm"
                  onClick={(event) => open(undefined, event.currentTarget)}
                >
                  <PlusIcon data-icon="inline-start" /> {t("添加提供方", locale)}
                </Button>
              </div>
              {settings.providers.length === 0 ? (
                <ListEmpty
                  title={t("尚未配置 Provider", locale)}
                  description={t("添加提供方后可配置模型。", locale)}
                />
              ) : (
                <ul className="settings-list">
                  {settings.providers.map((provider) => (
                    <ResourceRow
                      key={provider.id}
                      data-provider-row={provider.id}
                      icon={<BotIcon />}
                      name={displayProviderName(provider, locale) || provider.id}
                      description={t(PROVIDER_KIND_LABELS[provider.kind], locale)}
                      status={
                        provider.id === settings.activeProviderId ? (
                          <span className="inline-flex items-center gap-1">
                            <CheckIcon className="size-3.5" aria-hidden="true" />
                            {t("当前提供方", locale)}
                          </span>
                        ) : !provider.models.length ? (
                          t("尚未配置模型", locale)
                        ) : undefined
                      }
                      actions={
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={(event) => open(provider, event.currentTarget)}
                        >
                          {t("编辑…", locale)}
                        </Button>
                      }
                    />
                  ))}
                </ul>
              )}
            </div>
          </div>
          {editing && (
            <section className="grid min-w-0 gap-4" data-provider-editor>
              <Button
                size="sm"
                variant="ghost"
                className="w-fit"
                disabled={busy}
                onClick={() => requestLeave("back")}
              >
                <ArrowLeftIcon data-icon="inline-start" /> {t("返回提供方列表", locale)}
              </Button>
              <fieldset disabled={busy} className="min-w-0">
                <ProviderEditor
                  key={editing.draft.id}
                  heading={heading}
                  draft={editing.draft}
                  active={editing.makeDefault || editingId === settings.activeProviderId}
                  toInput={toProviderInput}
                  onChange={(patch) =>
                    setEditing({ ...editing, draft: { ...editing.draft, ...patch } })
                  }
                  onActivate={() => setEditing({ ...editing, makeDefault: true })}
                  onRemove={
                    editing.baseline
                      ? () => {
                          setError(null);
                          setConfirm("remove");
                        }
                      : undefined
                  }
                />
              </fieldset>
              {error && confirm !== "remove" && (
                <p role="alert" className="text-sm wrap-anywhere text-destructive">
                  {localizeError(error, locale)}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {(dirty || saved) && (
                  <output className="text-xs text-muted-foreground">
                    {t(dirty ? "有未保存的改动" : "已保存", locale)}
                  </output>
                )}
                <Button size="sm" disabled={busy || !dirty} onClick={() => void save()}>
                  {t(busy ? "保存中…" : "保存", locale)}
                </Button>
              </div>
            </section>
          )}
        </TabsPanel>
        <TabsPanel value="preferences" keepMounted className="min-w-0">
          <ModelPreferences settings={settings} />
        </TabsPanel>
      </Tabs>
      <Dialog
        open={confirm !== null}
        onOpenChange={(nextOpen, details) => {
          if (nextOpen) return;
          if (busy) details.cancel();
          else setConfirm(null);
        }}
      >
        {confirm && (
          <DialogContent
            closeLabel={t("关闭", locale)}
            showCloseButton={false}
            initialFocus={confirmCancel}
          >
            <DialogHeader>
              <DialogTitle>
                {t(confirm === "remove" ? "删除提供方" : "放弃未保存的改动？", locale)}
              </DialogTitle>
              <DialogDescription>
                {confirm === "remove" && editing
                  ? t("将删除「{0}」及其已保存的模型和凭据。", locale, [
                      displayProviderName(editing.draft, locale),
                    ])
                  : t("此提供方的未保存改动将丢失。", locale)}
              </DialogDescription>
            </DialogHeader>
            {error && confirm === "remove" && (
              <p role="alert" className="text-sm wrap-anywhere text-destructive">
                {localizeError(error, locale)}
              </p>
            )}
            <DialogFooter>
              <Button
                ref={confirmCancel}
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => setConfirm(null)}
              >
                {t("取消", locale)}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (confirm === "remove") void remove();
                  else leave(confirm);
                }}
              >
                {t(confirm === "remove" ? "删除" : "放弃改动", locale)}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function ModelPreferences({ settings }: { settings: PublicSettings }): JSX.Element {
  const locale = useLocale();
  const saveSettings = useAgentStore((state) => state.saveSettings);
  const [draft, setDraft] = useState<ModelPreferencesDraft>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const levels = draft.thinkingLevels ?? settings.thinkingLevels;
  const auxiliary =
    draft.auxiliaryModel === undefined ? settings.auxiliaryModel : draft.auxiliaryModel;
  const subtask = draft.subtaskModel === undefined ? settings.subtaskModel : draft.subtaskModel;
  const modelChanged = (
    left: ModelPreferencesDraft["subtaskModel"],
    right: ModelPreferencesDraft["subtaskModel"],
  ): boolean => left?.providerId !== right?.providerId || left?.modelId !== right?.modelId;
  const values: ModelPreferencesDraft = {};
  if (JSON.stringify(levels) !== JSON.stringify(settings.thinkingLevels))
    values.thinkingLevels = levels;
  if (modelChanged(auxiliary, settings.auxiliaryModel)) values.auxiliaryModel = auxiliary;
  if (modelChanged(subtask, settings.subtaskModel)) values.subtaskModel = subtask;
  const dirty = Object.keys(values).length > 0;

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await saveSettings({ kind: "preferences", values });
      setDraft({});
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-w-0 gap-4">
      <SettingsGroup id="model-preferences-heading" title={t("模型偏好", locale)}>
        <div className="settings-list">
          <AuxiliaryModelSetting
            providers={settings.providers.map(toDraft)}
            selection={auxiliary && hasSavedModel(settings.providers, auxiliary) ? auxiliary : null}
            onChange={(auxiliaryModel) => setDraft({ ...draft, auxiliaryModel })}
            disabled={busy}
          />
          <AuxiliaryModelSetting
            providers={settings.providers.map(toDraft)}
            selection={subtask}
            purpose="subtask"
            onChange={(subtaskModel) => setDraft({ ...draft, subtaskModel })}
            disabled={busy}
          />
          <div className="settings-row gap-x-3">
            <div className="min-w-0 flex-1 basis-48">
              <h2 id="thinking-levels-heading" className="text-sm font-medium">
                {t("可用思考强度", locale)}
              </h2>
              <p className="text-xs leading-5 text-muted-foreground">
                {t("选择聊天面板显示的档位。实际生效取决于模型支持。", locale)}
              </p>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button size="sm" variant="outline" disabled={busy} />}>
                {t("已选 {0} 档", locale, [levels.length])}
                <ChevronDownIcon data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-40">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => setDraft({ ...draft, thinkingLevels: [...THINKING_LEVELS] })}
                  >
                    {t("恢复默认", locale)}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {THINKING_LEVELS.map((level) => {
                    const checked = levels.includes(level);
                    return (
                      <DropdownMenuCheckboxItem
                        key={level}
                        checked={checked}
                        disabled={checked && levels.length === 1}
                        onCheckedChange={(selected) =>
                          setDraft({
                            ...draft,
                            thinkingLevels: selected
                              ? THINKING_LEVELS.filter(
                                  (item) => item === level || levels.includes(item),
                                )
                              : levels.filter((item) => item !== level),
                          })
                        }
                        closeOnClick={false}
                      >
                        {t(levelLabel(level), locale)}
                      </DropdownMenuCheckboxItem>
                    );
                  })}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </SettingsGroup>
      {error && (
        <p role="alert" className="text-sm wrap-anywhere text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {(dirty || saved) && (
          <output className="text-xs text-muted-foreground">
            {t(dirty ? "有未保存的改动" : "已保存", locale)}
          </output>
        )}
        <Button size="sm" disabled={busy || !dirty} onClick={() => void save()}>
          {t(busy ? "保存中…" : "保存", locale)}
        </Button>
      </div>
    </div>
  );
}
