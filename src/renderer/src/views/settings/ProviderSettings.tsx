// @env browser
import { BotIcon, CheckIcon, PlusIcon } from "lucide-react";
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
                  detail={
                    <>
                      <p>{t("共有 {0} 个模型", locale, [provider.models.length])}</p>
                      {settings.auxiliaryModel?.providerId === provider.id && (
                        <p className="mt-0.5 wrap-anywhere">
                          <span className="block">{t("辅助模型", locale)}</span>
                          <bdi>{settings.auxiliaryModel.modelId}</bdi>
                        </p>
                      )}
                      {settings.subtaskModel?.providerId === provider.id && (
                        <p className="mt-0.5 wrap-anywhere">
                          <span className="block">{t("子代理模型", locale)}</span>
                          <bdi>{settings.subtaskModel.modelId}</bdi>
                        </p>
                      )}
                    </>
                  }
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
                      <ProviderModelRoles provider={provider} settings={settings} disabled={busy} />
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
