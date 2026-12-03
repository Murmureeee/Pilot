// @env browser
import { PuzzleIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { ResourceRow } from "@renderer/components/ai/resource-row";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@renderer/components/ui/dialog";
import { Input } from "@renderer/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { localizeError, t } from "@renderer/lib/i18n";
import { installedMarketplacePlugin, MARKETPLACE_PLUGIN_STATE } from "@renderer/lib/marketplace";
import type { Locale } from "@shared/contract";
import type { PluginMarketplace as Catalog, PluginMarketplaceSource } from "@shared/discovery";
import type { ImportedPluginInfo } from "@shared/imports";

import { MarketplaceCard, MarketplaceGrid } from "./MarketplaceCard";
import { MarketplacePackageAction } from "./MarketplacePackageAction";

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function PluginMarketplace({
  locale,
  installed,
  onInstalled,
  onManage,
}: {
  locale: Locale;
  installed: readonly ImportedPluginInfo[];
  onInstalled(items: ImportedPluginInfo[]): void;
  onManage(id: string): void;
}): JSX.Element {
  const [sources, setSources] = useState<PluginMarketplaceSource[]>([]);
  const [selected, setSelected] = useState("");
  const [address, setAddress] = useState("");
  const [catalog, setCatalog] = useState<Catalog>();
  const [query, setQuery] = useState("");
  const [catalogBusy, setCatalogBusy] = useState(true);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [error, setError] = useState("");
  const [sourceError, setSourceError] = useState("");
  const [notice, setNotice] = useState("");
  const addressInput = useRef<HTMLInputElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  const busy = catalogBusy || sourceBusy;

  const loadSources = useCallback((isActive = (): boolean => true): void => {
    void window.pi
      .pluginMarketplaces()
      .then(async (next) => {
        if (!isActive()) return;
        const location = next[0]?.location ?? "";
        setSources(next);
        setSelected(location);
        if (location) {
          const first = await window.pi.browsePluginMarketplace(location, false);
          if (isActive()) setCatalog(first);
        }
      })
      .catch((cause: unknown) => {
        if (isActive()) setError(messageOf(cause));
      })
      .finally(() => {
        if (isActive()) setCatalogBusy(false);
      });
  }, []);
  useEffect(() => {
    let live = true;
    loadSources(() => live);
    return () => {
      live = false;
    };
  }, [loadSources]);

  const read = async (location: string, remember: boolean): Promise<void> => {
    if (busy || !location) return;
    const setBusy = remember ? setSourceBusy : setCatalogBusy;
    setBusy(true);
    if (remember) setSourceError("");
    else setError("");
    setNotice("");
    try {
      const next = await window.pi.browsePluginMarketplace(location, remember);
      if (remember) {
        const updatedSources = await window.pi.pluginMarketplaces();
        setSources(updatedSources);
        setAddress("");
        setError("");
      }
      setSelected(next.location);
      setCatalog(next);
      if (next.location !== selected) setQuery("");
    } catch (cause) {
      if (remember) setSourceError(messageOf(cause));
      else setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (location: string): Promise<void> => {
    if (busy) return;
    setSourceBusy(true);
    setSourceError("");
    try {
      const next = await window.pi.removePluginMarketplace(location);
      addressInput.current?.focus({ preventScroll: true });
      setSources(next);
      if (location === selected) {
        setSelected(next[0]?.location ?? "");
        setCatalog(undefined);
        setNotice("");
        setError("");
        setQuery("");
      }
    } catch (cause) {
      setSourceError(messageOf(cause));
    } finally {
      setSourceBusy(false);
    }
  };

  const active = sources.find((source) => source.location === selected);
  const needle = query.trim().toLocaleLowerCase();
  const entries = catalog?.entries.filter((entry) =>
    [entry.key, entry.name, entry.author, entry.description].some((part) =>
      part?.toLocaleLowerCase().includes(needle),
    ),
  );
  return (
    <section className="grid min-w-0 gap-4" data-discovery="plugins">
      <div className="grid min-w-0 gap-2">
        <label htmlFor="marketplace-filter" className="text-sm font-medium">
          {t("筛选市场插件", locale)}
        </label>
        <Input
          ref={filter}
          type="search"
          id="marketplace-filter"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="grid min-w-0 gap-2">
        <label htmlFor="plugin-marketplace-source" className="text-sm font-medium">
          {t("市场来源", locale)}
        </label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Select
            value={selected}
            disabled={busy}
            onValueChange={(value) => {
              if (!value || value === selected) return;
              setSelected(value);
              setCatalog(undefined);
              setError("");
              setNotice("");
              setQuery("");
            }}
          >
            <SelectTrigger id="plugin-marketplace-source" className="max-w-full min-w-0">
              <SelectValue>{active && t(active.name, locale)}</SelectValue>
            </SelectTrigger>
            <SelectContent className="max-w-[calc(100vw-2rem)] min-w-40">
              <SelectGroup>
                {sources.map(({ location, name }) => (
                  <SelectItem key={location} value={location}>
                    {t(name, locale)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !selected}
            onClick={() => void read(selected, false)}
          >
            {t(catalog ? "刷新市场" : "浏览市场", locale)}
          </Button>
          <Dialog
            onOpenChange={(open, details) => {
              if (!open && sourceBusy) details.cancel();
              else setSourceError("");
            }}
          >
            <DialogTrigger render={<Button size="sm" variant="outline" />}>
              {t("管理来源…", locale)}
            </DialogTrigger>
            <DialogContent
              layout="scrollable"
              closeLabel={t("关闭", locale)}
              initialFocus={addressInput}
              showCloseButton={false}
              data-marketplace-sources="plugins"
            >
              <DialogHeader>
                <DialogTitle>{t("管理来源", locale)}</DialogTitle>
              </DialogHeader>
              <div className="grid min-h-0 min-w-0 content-start gap-4 overflow-y-auto overscroll-contain">
                <ul className="settings-list" aria-busy={busy}>
                  {sources.map(({ location, name }, index) => (
                    <ResourceRow
                      key={location}
                      name={t(name, locale)}
                      description={<bdi className="break-all">{location}</bdi>}
                      actions={
                        index > 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void remove(location)}
                          >
                            {t("移除来源", locale)}
                          </Button>
                        )
                      }
                    />
                  ))}
                </ul>
                <form
                  className="grid min-w-0 gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void read(address.trim(), true);
                  }}
                >
                  <label htmlFor="plugin-marketplace-url" className="text-sm font-medium">
                    {t("添加 Git 插件市场", locale)}
                  </label>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Input
                      ref={addressInput}
                      id="plugin-marketplace-url"
                      className="min-w-0 flex-1 basis-44"
                      value={address}
                      readOnly={busy}
                      maxLength={8192}
                      placeholder="https://github.com/owner/repo.git"
                      onChange={(event) => setAddress(event.target.value)}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      disabled={busy || !address.trim()}
                    >
                      {t("添加市场", locale)}
                    </Button>
                  </div>
                  {sourceBusy && (
                    <output className="text-xs text-muted-foreground">
                      {t("正在读取插件市场…", locale)}
                    </output>
                  )}
                  {sourceError && (
                    <p role="alert" className="text-xs wrap-anywhere text-destructive">
                      {localizeError(sourceError, locale)}
                    </p>
                  )}
                </form>
              </div>
              <DialogFooter>
                <DialogClose render={<Button size="sm" variant="outline" disabled={sourceBusy} />}>
                  {t("关闭", locale)}
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
      {catalogBusy && (
        <output className="text-xs text-muted-foreground">{t("正在读取插件市场…", locale)}</output>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs wrap-anywhere text-destructive">
            {localizeError(error, locale)}
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (selected) void read(selected, false);
              else {
                setError("");
                setCatalogBusy(true);
                loadSources();
              }
            }}
          >
            {t("重试", locale)}
          </Button>
        </div>
      )}
      {notice && <output className="text-xs text-muted-foreground">{t(notice, locale)}</output>}
      {entries?.length === 0 && (
        <div>
          <ListEmpty
            title={t("没有匹配的插件", locale)}
            description={t("修改筛选词或换一个市场。", locale)}
          />
          {needle && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setQuery("");
                filter.current?.focus();
              }}
            >
              {t("清除筛选", locale)}
            </Button>
          )}
        </div>
      )}
      {entries && entries.length > 0 && (
        <MarketplaceGrid busy={busy}>
          {entries.map((entry) => {
            const plugin = entry.source && installedMarketplacePlugin(installed, entry.source);
            return (
              <MarketplaceCard
                key={entry.key}
                data-marketplace-entry={entry.key}
                icon={<PuzzleIcon aria-hidden="true" />}
                name={entry.name}
                source={entry.author}
                description={entry.description}
                status={
                  plugin
                    ? t(MARKETPLACE_PLUGIN_STATE[plugin.enabled], locale)
                    : !entry.source && t("此来源暂不可安装。", locale)
                }
                actions={
                  entry.source && (
                    <MarketplacePackageAction
                      locale={locale}
                      installedId={plugin?.id}
                      source={entry.source}
                      disabled={busy}
                      onManage={onManage}
                      onInstalled={(items) => {
                        onInstalled(items);
                        setNotice("插件已安装，当前处于停用状态。");
                      }}
                    />
                  )
                }
              />
            );
          })}
        </MarketplaceGrid>
      )}
    </section>
  );
}
