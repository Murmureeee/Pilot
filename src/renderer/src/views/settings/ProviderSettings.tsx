// @env browser
import { BotIcon, CheckIcon, ChevronDownIcon, PlusIcon } from "lucide-react";
import { useRef, useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { InstalledExtensionList, ResourceRow } from "@renderer/components/ai/resource-row";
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
  const [confirm, setConfirm] = useState<"back" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLButtonElement>(null);
  const confirmCancel = useRef<HTMLButtonElement>(null);
  const editingId = editing?.draft.id;
  const dirty = Boolean(
    editing &&
    (editing.baseline === null ||
      editing.makeDefault ||
      JSON.stringify(editing.draft) !== JSON.stringify(editing.baseline)),
  );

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
    returnTo.current = trigger;
    setEditing({ baseline, draft, makeDefault: false });
    setSaved(false);
    setError(null);
  };

  const leave = (): void => {
    setConfirm(null);
    setEditing(null);
    setError(null);
  };

  const requestLeave = (): void => {
    if (dirty) setConfirm("back");
    else leave();
  };

  const activate = async (providerId: string): Promise<void> => {
    if (busy || providerId === settings.activeProviderId) return;
    setBusy(true);
    setError(null);
    try {
      await saveSettings({ kind: "activate-provider", providerId });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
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
      leave();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Tabs value={tab} onValueChange={setTab} className="grid min-w-0 gap-5">
        <TabsList aria-label={t("模型与提供方", locale)}>
          <TabsTrigger value="providers" disabled={busy}>
            {t("提供方管理", locale)}
          </TabsTrigger>
          <TabsTrigger value="preferences" disabled={busy}>
            {t("模型偏好", locale)}
          </TabsTrigger>
        </TabsList>
        <TabsPanel value="providers" className="min-w-0">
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
              <InstalledExtensionList>
                {settings.providers.map((provider) => {
                  const active = provider.id === settings.activeProviderId;
                  const host = provider.baseUrl && URL.parse(provider.baseUrl)?.host;
                  return (
                    <ResourceRow
                      key={provider.id}
                      variant="installed"
                      data-provider-row={provider.id}
                      icon={<BotIcon />}
                      name={displayProviderName(provider, locale) || provider.id}
                      description={
                        <span className="flex flex-wrap gap-x-2">
                          <span>{t(PROVIDER_KIND_LABELS[provider.kind], locale)}</span>
                          {host && <bdi>{host}</bdi>}
                        </span>
                      }
                      detail={t("共有 {0} 个模型", locale, [provider.models.length])}
                      actions={
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-disabled={active || undefined}
                            disabled={busy || !provider.models.length}
                            focusableWhenDisabled
                            onClick={() => void activate(provider.id)}
                          >
                            {active && <CheckIcon data-icon="inline-start" aria-hidden="true" />}
                            {t(active ? "当前提供方" : "设为当前提供方", locale)}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={(event) => open(provider, event.currentTarget)}
                          >
                            {t("编辑…", locale)}
                          </Button>
                        </>
                      }
                    />
                  );
                })}
              </InstalledExtensionList>
            )}
            {error && !editing && (
              <p role="alert" className="text-sm wrap-anywhere text-destructive">
                {localizeError(error, locale)}
              </p>
            )}
          </div>
        </TabsPanel>
        <TabsPanel value="preferences" keepMounted className="min-w-0">
          <ModelPreferences settings={settings} />
        </TabsPanel>
      </Tabs>
      <Dialog
        open={Boolean(editing)}
        onOpenChange={(nextOpen, details) => {
          if (nextOpen) return;
          details.cancel();
          if (!busy) requestLeave();
        }}
      >
        {editing && (
          <DialogContent
            closeLabel={t("关闭", locale)}
            layout="scrollable"
            className="sm:max-w-2xl"
            data-provider-editor
            initialFocus={heading}
            finalFocus={() =>
              returnTo.current?.isConnected ? returnTo.current : addButton.current
            }
          >
            <DialogHeader>
              <DialogTitle ref={heading} tabIndex={-1} className="wrap-anywhere outline-none">
                {displayProviderName(editing.draft, locale) || t("新提供方", locale)}
              </DialogTitle>
              <DialogDescription className="sr-only">{t("连接设置", locale)}</DialogDescription>
            </DialogHeader>
            <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-1">
              <fieldset disabled={busy} className="min-w-0">
                <ProviderEditor
                  key={editing.draft.id}
                  draft={editing.draft}
                  active={editing.makeDefault || editingId === settings.activeProviderId}
                  toInput={toProviderInput}
                  onChange={(patch) =>
                    setEditing((current) =>
                      current ? { ...current, draft: { ...current.draft, ...patch } } : current,
                    )
                  }
                  onActivate={() =>
                    setEditing((current) => (current ? { ...current, makeDefault: true } : current))
                  }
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
            </div>
            <DialogFooter className="gap-3">
              <div className="me-auto grid min-w-0 gap-1">
                {error && confirm !== "remove" && (
                  <p role="alert" className="text-sm wrap-anywhere text-destructive">
                    {localizeError(error, locale)}
                  </p>
                )}
                {(dirty || saved) && (
                  <output className="text-xs text-muted-foreground">
                    {t(dirty ? "有未保存的改动" : "已保存", locale)}
                  </output>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" variant="ghost" disabled={busy} onClick={requestLeave}>
                  {t("返回提供方列表", locale)}
                </Button>
                <Button size="sm" disabled={busy || !dirty} onClick={() => void save()}>
                  {t(busy ? "保存中…" : "保存", locale)}
                </Button>
              </div>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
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
                  else leave();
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
