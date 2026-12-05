// @env browser
import { CableIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type JSX } from "react";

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
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t } from "@renderer/lib/i18n";
import { installedMarketplaceMcp } from "@renderer/lib/marketplace";
import type { Locale } from "@shared/contract";
import {
  MCP_REGISTRY_MIN_QUERY,
  type MarketplaceMcpServer,
  type McpRegistryEntry,
  type McpRegistrySource,
} from "@shared/discovery";

import { MarketplaceCard, MarketplaceGrid } from "./MarketplaceCard";

export function McpRegistryDiscovery({
  locale,
  onSelect,
  installed,
  onManage,
}: {
  locale: Locale;
  installed: readonly MarketplaceMcpServer[];
  onManage?(id: string): void;
  onSelect(entry: McpRegistryEntry, source: McpRegistrySource, trigger: HTMLButtonElement): void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  const [sources, setSources] = useState<McpRegistrySource[]>([]);
  const [selected, setSelected] = useState("");
  const [address, setAddress] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [entries, setEntries] = useState<McpRegistryEntry[]>();
  const [cursor, setCursor] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [sourceBusy, setSourceBusy] = useState(true);
  const [sourceError, setSourceError] = useState("");
  const [addressError, setAddressError] = useState("");
  const [managing, setManaging] = useState(false);
  const [error, setError] = useState("");
  const sourceTrigger = useRef<HTMLButtonElement>(null);
  const sourceInput = useRef<HTMLInputElement>(null);
  const trimmed = query.trim();
  const short = Boolean(trimmed) && [...trimmed].length < MCP_REGISTRY_MIN_QUERY;
  const active = sources.find((source) => source.location === selected);

  const loadSources = useCallback((isActive = (): boolean => true): void => {
    void window.pi
      .mcpRegistrySources()
      .then(
        (items) => {
          if (!isActive()) return;
          setSources(items);
          setSelected(items[0]?.location ?? "");
        },
        (cause: unknown) => {
          if (isActive()) setSourceError(cause instanceof Error ? cause.message : String(cause));
        },
      )
      .finally(() => {
        if (isActive()) setSourceBusy(false);
      });
  }, []);

  useEffect(() => {
    let live = true;
    loadSources(() => live);
    return () => {
      live = false;
    };
  }, [loadSources]);

  const selectSource = (location: string): void => {
    setSelected(location);
    setEntries(undefined);
    setCursor(undefined);
    setError("");
  };

  const updateSource = async (action: "add" | "remove", location: string): Promise<void> => {
    if (sourceBusy || busy) return;
    setSourceBusy(true);
    setAddressError("");
    try {
      const items =
        action === "add"
          ? await window.pi.addMcpRegistrySource(location)
          : await window.pi.removeMcpRegistrySource(location);
      const added =
        action === "add" && items.find((item) => item.location === new URL(location).href);
      setSources(items);
      const next = added
        ? added.location
        : (items.find((item) => item.location === selected)?.location ?? items[0]?.location ?? "");
      if (next !== selected) selectSource(next);
      if (action === "add") setAddress("");
      showFeedback(action === "add" ? "已添加 MCP 市场来源。" : "已移除 MCP 市场来源。");
    } catch (cause) {
      if (action === "add") setAddressError(cause instanceof Error ? cause.message : String(cause));
      else showFeedbackError("无法移除 MCP 市场来源。", cause);
    } finally {
      setSourceBusy(false);
      sourceInput.current?.focus();
    }
  };

  const search = async (needle: string, after?: string): Promise<void> => {
    if (busy || sourceBusy || !selected) return;
    setBusy(true);
    setError("");
    try {
      const page = await window.pi.searchMcpRegistry(
        needle,
        after,
        active?.builtIn ? undefined : selected,
      );
      if (after) {
        setEntries((previous) => {
          const seen = new Set(previous?.map(({ id, version }) => id + "@" + version));
          return [
            ...(previous ?? []),
            ...page.entries.filter(({ id, version }) => !seen.has(id + "@" + version)),
          ];
        });
      } else {
        setSubmitted(needle);
        setEntries(page.entries);
      }
      setCursor(page.cursor === after ? undefined : page.cursor);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid min-w-0 gap-4" data-discovery="mcp">
      <form
        className="grid min-w-0 gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!short) void search(trimmed);
        }}
      >
        <label htmlFor="mcp-registry-query" className="text-sm font-medium">
          {t("按名称搜索 MCP 服务", locale)}
        </label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Input
            type="search"
            id="mcp-registry-query"
            className="min-w-0 flex-1 basis-44"
            value={query}
            maxLength={200}
            aria-describedby="mcp-registry-query-help"
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={sourceBusy || busy || !selected || short}>
            {t("搜索", locale)}
          </Button>
        </div>
        <p id="mcp-registry-query-help" className="text-xs text-muted-foreground">
          {t("名称至少输入 {0} 个字符。留空可浏览目录。", locale, [MCP_REGISTRY_MIN_QUERY])}
        </p>
      </form>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {sources.length > 1 && (
          <Select
            value={selected}
            disabled={sourceBusy || busy}
            onValueChange={(location) => {
              if (location && location !== selected) selectSource(location);
            }}
          >
            <SelectTrigger
              id="mcp-registry-source"
              aria-label={t("市场来源", locale)}
              className="max-w-full min-w-0"
            >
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
        )}
        <Dialog
          open={managing}
          onOpenChange={(open) => {
            if (!open && sourceBusy) return;
            if (!open) {
              setAddress("");
              setAddressError("");
            }
            setManaging(open);
          }}
        >
          <DialogTrigger render={<Button ref={sourceTrigger} size="sm" variant="ghost" />}>
            {t("管理来源…", locale)}
          </DialogTrigger>
          <DialogContent
            showOperationFeedback
            layout="scrollable"
            showCloseButton={false}
            initialFocus={sourceInput}
            finalFocus={sourceTrigger}
          >
            <DialogHeader>
              <DialogTitle>{t("管理来源", locale)}</DialogTitle>
              <DialogDescription>MCP Registry</DialogDescription>
            </DialogHeader>
            <div className="grid min-h-0 min-w-0 content-start gap-4 overflow-y-auto overscroll-contain p-0.5">
              <ul className="settings-list">
                {sources.map(({ location, name, builtIn }) => (
                  <ResourceRow
                    key={location}
                    name={t(name, locale)}
                    description={<span title={location}>{location}</span>}
                    actions={
                      !builtIn && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={sourceBusy || busy}
                          aria-label={t("移除来源 {0}", locale, [name])}
                          onClick={() => void updateSource("remove", location)}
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
                  if (address.trim()) void updateSource("add", address.trim());
                }}
              >
                <label htmlFor="mcp-registry-url" className="text-sm font-medium">
                  {t("添加 MCP Registry", locale)}
                </label>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Input
                    ref={sourceInput}
                    id="mcp-registry-url"
                    type="url"
                    className="min-w-0 flex-1 basis-40"
                    value={address}
                    maxLength={2048}
                    placeholder="https://registry.example.com/v0.1/servers"
                    aria-describedby={addressError ? "mcp-registry-url-error" : undefined}
                    onChange={(event) => {
                      setAddress(event.target.value);
                      setAddressError("");
                    }}
                  />
                  <Button size="sm" type="submit" disabled={sourceBusy || busy || !address.trim()}>
                    {t("添加市场", locale)}
                  </Button>
                </div>
              </form>
              {addressError && (
                <p
                  id="mcp-registry-url-error"
                  role="alert"
                  className="text-xs wrap-anywhere text-destructive"
                >
                  {localizeError(addressError, locale)}
                </p>
              )}
              {sourceError && (
                <p role="alert" className="text-xs wrap-anywhere text-destructive">
                  {localizeError(sourceError, locale)}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={sourceBusy}
                onClick={() => {
                  setAddress("");
                  setAddressError("");
                  setManaging(false);
                }}
              >
                {t("关闭", locale)}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      {sourceBusy && !managing && (
        <output className="text-xs text-muted-foreground">{t("正在读取市场来源…", locale)}</output>
      )}
      {sourceError && !managing && !sources.length && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs wrap-anywhere text-destructive">
            {localizeError(sourceError, locale)}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setSourceBusy(true);
              setSourceError("");
              loadSources();
            }}
          >
            {t("重试", locale)}
          </Button>
        </div>
      )}
      {busy && (
        <output className="text-xs text-muted-foreground">
          {t("正在搜索 MCP Registry…", locale)}
        </output>
      )}
      {error && (
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
      {entries?.length === 0 && (
        <ListEmpty
          title={t("没有匹配的 MCP 服务", locale)}
          description={t("换一个名称再搜索。", locale)}
        />
      )}
      {active && Boolean(entries?.length) && (
        <MarketplaceGrid busy={busy}>
          {entries?.map((entry) => {
            const configured = entry.connections.map((connection) =>
              installedMarketplaceMcp(installed, connection),
            );
            const count = configured.filter(Boolean).length;
            const single = configured.length === 1 ? configured[0] : undefined;
            const hasConnections = configured.length > 0;
            const fullyConfigured = hasConnections && count === configured.length;
            return (
              <MarketplaceCard
                key={entry.id + "@" + entry.version}
                data-registry-entry={entry.id}
                icon={<CableIcon aria-hidden="true" />}
                name={entry.name}
                source={entry.publisher}
                description={entry.description}
                status={
                  hasConnections
                    ? single
                      ? t(single.enabled ? "已启用" : "已停用", locale)
                      : count > 0
                        ? t("已配置 {0}/{1} 个连接", locale, [count, configured.length])
                        : undefined
                    : t("此条目没有受支持的连接方式。", locale)
                }
                actions={
                  hasConnections && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(event) => {
                        if (single && onManage) onManage(single.id);
                        else onSelect(entry, active, event.currentTarget);
                      }}
                    >
                      {t(fullyConfigured && onManage ? "管理" : "预览安装…", locale)}
                    </Button>
                  )
                }
              />
            );
          })}
        </MarketplaceGrid>
      )}
      {cursor && (
        <Button
          size="sm"
          variant="outline"
          className="w-fit"
          disabled={sourceBusy || busy}
          onClick={() => void search(submitted, cursor)}
        >
          {t("加载更多", locale)}
        </Button>
      )}
    </section>
  );
}
