// @env browser
import { PencilIcon, PlusIcon } from "lucide-react";
import { useId, useRef, useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { InstalledExtensionList } from "@renderer/components/ai/resource-row";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@renderer/components/ui/radio-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { PROVIDER_KIND_LABELS } from "@renderer/lib/constants";
import { displayProviderName, localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import type { ProviderInput, PublicSettings } from "@shared/contract";
import { isOpenAiProvider, modelCatalogInput } from "@shared/providers";

import { ProviderEditor } from "./ProviderEditor";
import { ProviderModelRoles } from "./ProviderModelRoles";
import type { DraftProvider, ProviderEditorState } from "./types";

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
  const [editing, setEditing] = useState<ProviderEditorState | null>(null);
  const [confirm, setConfirm] = useState<"back" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const providerGroupId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLButtonElement>(null);
  const confirmCancel = useRef<HTMLButtonElement>(null);
  const editingId = editing?.draft.id;
  const editLabel = t("编辑…", locale);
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
          <RadioGroup
            aria-label={t("当前提供方", locale)}
            aria-busy={busy || undefined}
            orientation="vertical"
            value={settings.activeProviderId ?? ""}
            onValueChange={(id) => void activate(id)}
          >
            <InstalledExtensionList className="divide-y divide-border/65 overflow-hidden">
              {settings.providers.map((provider, index) => {
                const active = provider.id === settings.activeProviderId;
                const host = provider.baseUrl && URL.parse(provider.baseUrl)?.host;
                const name = displayProviderName(provider, locale) || provider.id;
                const controlId = providerGroupId + "-" + index;
                return (
                  <li
                    key={provider.id}
                    data-provider-row={provider.id}
                    data-active={active || undefined}
                    className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-3 data-active:bg-muted/45"
                  >
                    <RadioGroupItem
                      id={controlId}
                      aria-label={name}
                      value={provider.id}
                      disabled={provider.models.length === 0}
                    />
                    <label
                      htmlFor={controlId}
                      className="grid min-w-0 cursor-pointer gap-0.5 wrap-anywhere"
                    >
                      <span className="text-sm font-medium">
                        <bdi>{name}</bdi>
                      </span>
                      <span className="flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground">
                        <span>{t(PROVIDER_KIND_LABELS[provider.kind], locale)}</span>
                        {host && <bdi>{host}</bdi>}
                        <span>{t("共有 {0} 个模型", locale, [provider.models.length])}</span>
                      </span>
                      <span className="grid min-w-0 gap-0.5 text-xs text-muted-foreground empty:hidden">
                        {settings.auxiliaryModel?.providerId === provider.id && (
                          <span className="flex min-w-0 flex-wrap gap-x-1.5">
                            <span>{t("辅助模型", locale)}</span>
                            <bdi>{settings.auxiliaryModel.modelId}</bdi>
                          </span>
                        )}
                        {settings.subtaskModel?.providerId === provider.id && (
                          <span className="flex min-w-0 flex-wrap gap-x-1.5">
                            <span>{t("子代理模型", locale)}</span>
                            <bdi>{settings.subtaskModel.modelId}</bdi>
                          </span>
                        )}
                      </span>
                    </label>
                    <div className="flex shrink-0 items-center gap-1">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={editLabel}
                            disabled={busy}
                            onClick={(event) => open(provider, event.currentTarget)}
                          >
                            <PencilIcon aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>{editLabel}</TooltipContent>
                      </Tooltip>
                      <ProviderModelRoles provider={provider} settings={settings} disabled={busy} />
                    </div>
                  </li>
                );
              })}
            </InstalledExtensionList>
          </RadioGroup>
        )}
        {error && !editing && (
          <p role="alert" className="text-sm wrap-anywhere text-destructive">
            {localizeError(error, locale)}
          </p>
        )}
      </div>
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
