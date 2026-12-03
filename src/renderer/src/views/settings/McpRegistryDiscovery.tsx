// @env browser
import { useCallback, useEffect, useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { Button } from "@renderer/components/ui/button";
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
import { installedMarketplaceMcp } from "@renderer/lib/marketplace";
import type { Locale } from "@shared/contract";
import {
  MCP_REGISTRY_MIN_QUERY,
  type MarketplaceMcpServer,
  type McpRegistryConnection,
  type McpRegistryEntry,
  type McpRegistrySource,
} from "@shared/discovery";

export function McpRegistryDiscovery({
  locale,
  saved,
  onSelect,
  installed,
  onManage,
}: {
  locale: Locale;
  saved?: string;
  installed: readonly MarketplaceMcpServer[];
  onManage?(id: string): void;
  onSelect(
    entry: McpRegistryEntry,
    connection: McpRegistryConnection,
    trigger: HTMLButtonElement,
  ): void;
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
  const [error, setError] = useState("");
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

  const updateSource = async (action: "add" | "remove"): Promise<void> => {
    if (sourceBusy || busy) return;
    const location = address.trim();
    setSourceBusy(true);
    setSourceError("");
    try {
      const items =
        action === "add"
          ? await window.pi.addMcpRegistrySource(location)
          : await window.pi.removeMcpRegistrySource(selected);
      const added =
        action === "add" && items.find((item) => item.location === new URL(location).href);
      setSources(items);
      selectSource(added ? added.location : (items[0]?.location ?? ""));
      if (action === "add") setAddress("");
    } catch (cause) {
      setSourceError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSourceBusy(false);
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
      <div className="grid min-w-0 gap-2">
        <label htmlFor="mcp-registry-source" className="text-sm font-medium">
          {t("市场来源", locale)}
        </label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Select
            value={selected}
            disabled={sourceBusy || busy}
            onValueChange={(location) => {
              if (location && location !== selected) selectSource(location);
            }}
          >
            <SelectTrigger id="mcp-registry-source" className="max-w-full min-w-0">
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
          {active && !active.builtIn && (
            <Button
              variant="ghost"
              size="sm"
              disabled={sourceBusy || busy}
              onClick={() => void updateSource("remove")}
            >
              {t("移除来源", locale)}
            </Button>
          )}
        </div>
        {active && <p className="text-xs wrap-anywhere text-muted-foreground">{active.location}</p>}
      </div>
      <form
        className="grid min-w-0 gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (address.trim()) void updateSource("add");
        }}
      >
        <label htmlFor="mcp-registry-url" className="text-sm font-medium">
          {t("添加 MCP Registry", locale)}
        </label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Input
            id="mcp-registry-url"
            type="url"
            className="min-w-0 flex-1 basis-44"
            value={address}
            maxLength={2048}
            placeholder="https://registry.example.com/v0.1/servers"
            onChange={(event) => setAddress(event.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            disabled={sourceBusy || busy || !address.trim()}
          >
            {t("添加市场", locale)}
          </Button>
        </div>
        {sourceBusy && (
          <output className="text-xs text-muted-foreground">
            {t("正在读取市场来源…", locale)}
          </output>
        )}
        {sourceError && (
          <p role="alert" className="text-xs wrap-anywhere text-destructive">
            {localizeError(sourceError, locale)}
          </p>
        )}
        {sourceError && !sources.length && (
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => {
              setSourceBusy(true);
              setSourceError("");
              loadSources();
            }}
          >
            {t("重试", locale)}
          </Button>
        )}
      </form>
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
      {saved && (
        <div className="flex flex-wrap items-center gap-2">
          <output className="text-xs text-muted-foreground">
            {t("已保存 MCP 配置。可返回服务列表启用。", locale)}
          </output>
          {onManage && (
            <Button size="sm" variant="outline" onClick={() => onManage(saved)}>
              {t("管理", locale)}
            </Button>
          )}
        </div>
      )}
      {entries && (
        <div className="settings-list" aria-busy={busy}>
          {entries.length === 0 && (
            <ListEmpty
              title={t("没有匹配的 MCP 服务", locale)}
              description={t("换一个名称再搜索。", locale)}
            />
          )}
          {entries.map((entry) => (
            <article
              key={entry.id + "@" + entry.version}
              className="grid min-w-0 gap-2 py-3"
              data-registry-entry={entry.id}
            >
              <div className="grid min-w-0 gap-0.5">
                <h3 className="text-sm font-medium wrap-anywhere">{entry.name}</h3>
                {entry.description && (
                  <p className="text-xs wrap-anywhere text-muted-foreground">{entry.description}</p>
                )}
                <p className="text-xs wrap-anywhere text-muted-foreground">
                  {t("发布者 {0}", locale, [entry.publisher])}
                  {" · "}
                  {t("版本 {0}", locale, [entry.version])}
                </p>
                <p className="text-xs wrap-anywhere text-muted-foreground">{entry.id}</p>
                {entry.repository && (
                  <p className="text-xs wrap-anywhere text-muted-foreground">{entry.repository}</p>
                )}
              </div>
              {entry.connections.map((connection, index) => {
                const server = installedMarketplaceMcp(installed, connection);
                const { transport } = connection;
                const label = transport.type === "http" ? "Streamable HTTP" : "stdio";
                const launch =
                  transport.type === "http"
                    ? transport.url
                    : [transport.command, ...transport.args.map((arg) => JSON.stringify(arg))].join(
                        " ",
                      );
                return (
                  <div key={label + index} className="flex min-w-0 flex-wrap items-end gap-2">
                    <div className="grid min-w-0 flex-1 basis-44 gap-0.5">
                      <p className="text-xs text-muted-foreground">{label}</p>
                      <code className="text-xs wrap-anywhere">{launch}</code>
                      {server && (
                        <p className="text-xs text-muted-foreground">
                          {t(server.enabled ? "已启用" : "已停用", locale)}
                        </p>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(event) => {
                        if (server && onManage) onManage(server.id);
                        else onSelect(entry, connection, event.currentTarget);
                      }}
                    >
                      {t(server && onManage ? "管理" : "填入配置", locale)}
                    </Button>
                  </div>
                );
              })}
              {!entry.connections.length && (
                <p className="text-xs text-muted-foreground">
                  {t("此条目没有受支持的连接方式。", locale)}
                </p>
              )}
            </article>
          ))}
        </div>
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
