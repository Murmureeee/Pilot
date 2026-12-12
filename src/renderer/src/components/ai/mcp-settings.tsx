// @env browser
import { CableIcon, CompassIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX } from "react";

import {
  ExternalImportDialog,
  ExternalImportResult,
} from "@renderer/components/ai/external-import-dialog";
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
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Input } from "@renderer/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { Switch } from "@renderer/components/ui/switch";
import { Textarea } from "@renderer/components/ui/textarea";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t } from "@renderer/lib/i18n";
import { installedMarketplaceMcp } from "@renderer/lib/marketplace";
import { McpRegistryDiscovery } from "@renderer/views/settings/McpRegistryDiscovery";
import type { Locale } from "@shared/contract";
import type {
  MarketplaceMcpServer,
  McpRegistryConnection,
  McpRegistryEntry,
  McpRegistrySource,
} from "@shared/discovery";
import type { ImportReport } from "@shared/imports";
import type { McpServerInfo, McpServerInput, McpTransportConfig } from "@shared/mcp";

import { isMcpOAuthCallbackUrl } from "../../../../shared/mcp";
import { McpConnectionStatus } from "./mcp-connection-status";
import { McpOAuthControl } from "./mcp-oauth-control";
import { McpRegistryFields } from "./mcp-registry-fields";
import { ProjectConfigSettingsSection } from "./project-config-details";

type McpDraft = McpServerInput & { transport: McpTransportConfig; imported: boolean };
type RegistryDraft = {
  entry: McpRegistryEntry;
  source: McpRegistrySource;
  connection?: McpRegistryConnection;
};

const unresolvedRegistryField = /\{[-\w.]+\}/;
const unsupportedRegistrySecret = "此连接在 URL 或命令参数中使用敏感值。";

function asInput({ id, name, enabled, policy }: McpServerInfo): McpServerInput {
  return { id, name, enabled, policy };
}

function readStringPairs(text: string, invalid: string): [string, string][] | undefined {
  if (!text.trim()) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const entries = Object.entries(value) as [string, unknown][];
      if (entries.every((entry): entry is [string, string] => typeof entry[1] === "string")) {
        return entries;
      }
    }
  } catch {
    // A single message also covers malformed JSON and non-string values.
  }
  throw new Error(invalid);
}

export function McpSettings({
  composerId,
  locale,
  workingDirectory,
  marketplace = false,
  onDiscover,
  onManage,
  focusId,
}: {
  composerId: string | null;
  locale: Locale;
  workingDirectory: string | null;
  marketplace?: boolean;
  onDiscover?(): void;
  onManage?(id: string): void;
  focusId?: string;
}): JSX.Element {
  const [report, setReport] = useState<ImportReport | null>(null);
  const [servers, setServers] = useState<McpServerInfo[]>([]);
  const [marketplaceServers, setMarketplaceServers] = useState<MarketplaceMcpServer[]>([]);
  const [draft, setDraft] = useState<McpDraft | null>(null);
  const [args, setArgs] = useState("");
  const [env, setEnv] = useState("");
  const [headers, setHeaders] = useState("");
  const [busy, setBusy] = useState(!marketplace);
  const [error, setError] = useState<string | null>(null);
  const [remove, setRemove] = useState<McpServerInfo | null>(null);
  const [registry, setRegistry] = useState<RegistryDraft>();
  const [registryValues, setRegistryValues] = useState<ReadonlyMap<string, string>>(new Map());
  const [registryIssues, setRegistryIssues] = useState<ReadonlyMap<string, string>>(new Map());
  const [registryJson, setRegistryJson] = useState<string | null>(null);
  const registryTrigger = useRef<HTMLButtonElement>(null);
  const registryChoice = useRef<HTMLButtonElement>(null);
  const [lastRegistryChoice, setLastRegistryChoice] = useState<string>();
  const nameField = useRef<HTMLInputElement>(null);
  const urlId = useId();
  const registryForm = useRef<HTMLDivElement>(null);
  const managementRow = useRef<HTMLLIElement>(null);
  const hasFocusRow = servers.some((server) => server.id === focusId);

  const errorText = (err: unknown): string =>
    localizeError(err instanceof Error ? err.message : String(err), locale);

  useEffect(() => {
    if (marketplace) return;
    let live = true;
    void window.pi.mcpList().then(
      (items) => {
        if (live) {
          setServers(items);
          setBusy(false);
        }
      },
      (err: unknown) => {
        if (live) {
          setError(err instanceof Error ? err.message : String(err));
          setBusy(false);
        }
      },
    );
    return () => {
      live = false;
    };
  }, [marketplace]);

  useEffect(() => {
    if (!marketplace) return;
    let live = true;
    void window.pi.marketplaceMcpServers().then(
      (items) => {
        if (live) setMarketplaceServers(items);
      },
      (err: unknown) => {
        if (live) setError(String(err));
      },
    );
    return () => {
      live = false;
    };
  }, [marketplace]);

  useEffect(() => {
    if (focusId && hasFocusRow) managementRow.current?.focus();
  }, [focusId, hasFocusRow]);

  const run = async (
    operation: () => Promise<McpServerInfo[]>,
    failureTitle?: string,
  ): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      setServers(await operation());
    } catch (err) {
      if (failureTitle) showFeedbackError(failureTitle, err);
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const edit = (server?: McpServerInfo): void => {
    setError(null);
    setRegistry(undefined);
    registryTrigger.current = null;
    setArgs(server?.transport.type === "stdio" ? server.transport.args.join("\n") : "");
    setEnv("");
    setHeaders("");
    setDraft(
      server
        ? {
            ...asInput(server),
            transport: server.transport,
            imported: server.imported,
            oauthClient: server.oauthClient,
          }
        : {
            id: crypto.randomUUID(),
            name: "",
            enabled: false,
            policy: "inherit",
            transport: { type: "stdio", command: "", args: [] },
            imported: false,
          },
    );
  };

  const useRegistryConnection = (
    entry: McpRegistryEntry,
    connection: McpRegistryConnection,
    source: McpRegistrySource,
  ): void => {
    if (connection.unavailableReason) return;
    const { transport } = connection;
    setError(null);
    setRegistry({ entry, source, connection });
    setRegistryValues(new Map(connection.values));
    setRegistryIssues(new Map());
    setRegistryJson(null);
    setArgs(transport.type === "stdio" ? transport.args.join("\n") : "");
    setEnv("");
    setHeaders("");
    setDraft({
      id: crypto.randomUUID(),
      name: entry.name,
      enabled: false,
      policy: "confirm",
      registryKey: connection.key,
      transport,
      imported: false,
    });
  };

  const previewRegistryEntry = (
    entry: McpRegistryEntry,
    source: McpRegistrySource,
    trigger: HTMLButtonElement,
  ): void => {
    registryTrigger.current = trigger;
    setLastRegistryChoice(undefined);
    setError(null);
    const [connection] = entry.connections;
    if (connection && !connection.unavailableReason && entry.connections.length === 1)
      useRegistryConnection(entry, connection, source);
    else setRegistry({ entry, source });
  };

  useEffect(() => {
    if (registry?.connection) nameField.current?.focus();
    else if (registry) (registryChoice.current ?? registryForm.current)?.focus();
  }, [registry]);

  const resetRegistryFields = (): void => {
    setRegistryValues(new Map());
    setRegistryIssues(new Map());
    setRegistryJson(null);
  };

  const closeDraft = (): void => {
    setDraft(null);
    setRegistry(undefined);
    setError(null);
    setEnv("");
    setHeaders("");
    resetRegistryFields();
  };

  const registryConnection = registry?.connection;

  const registryJsonValues = (connection: McpRegistryConnection): ReadonlyMap<string, string> => {
    if (registryJson === null) return registryValues;
    const http = connection.transport.type === "http";
    const key = (name: string): string => (http ? name.toLowerCase() : name);
    const declared = new Map(connection.fields.map((field) => [key(field.name), field]));
    const next = new Map<string, string>();
    const seen = new Set<string>();
    const entries = readStringPairs(
      registryJson,
      http ? "请求头须为字符串值的 JSON 对象。" : "环境变量须为字符串值的 JSON 对象。",
    );
    for (const [name, value] of entries ?? []) {
      const normalized = key(name);
      const field = declared.get(normalized);
      if (field?.secret) throw new Error("敏感字段请在上方表单填写。");
      if (seen.has(normalized)) throw new Error("JSON 中包含重复字段。");
      seen.add(normalized);
      next.set(field?.name ?? name, value);
    }
    for (const field of connection.fields) {
      if (field.secret) next.set(field.name, registryValues.get(field.name) ?? "");
    }
    return next;
  };

  const saveRegistryFields = (connection: McpRegistryConnection): [string, string][] | null => {
    const values = registryJsonValues(connection);
    const issues = new Map<string, string>();
    const http = connection.transport.type === "http";
    for (const field of connection.fields) {
      const value = values.get(field.name) ?? "";
      let issue: string | undefined;
      if (!value.trim() && field.required) issue = "此字段为必填项。";
      else if (value !== "") {
        if ((http && /[\r\n]/.test(value)) || value.includes("\0")) issue = "字段值包含无效字符。";
        else if (field.choices?.length && !field.choices.includes(value))
          issue = "请选择声明的选项。";
        else if (
          (field.format === "number" && (!value.trim() || !Number.isFinite(Number(value)))) ||
          (field.format === "boolean" && value !== "true" && value !== "false")
        )
          issue = "字段值不符合声明的格式。";
        else if (!field.secret && unresolvedRegistryField.test(value))
          issue = "请先替换连接配置中的占位符。";
      }
      if (issue) issues.set(field.name, t(issue, locale));
    }
    setRegistryValues(values);
    setRegistryIssues(issues);
    setRegistryJson(null);
    if (issues.size) {
      requestAnimationFrame(() => {
        registryForm.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
      return null;
    }
    return [...values].filter(([, value]) => value !== "");
  };

  const save = (): void => {
    if (!draft) return;
    void run(async () => {
      const { imported, ...input } = draft;
      const transport =
        draft.transport.type === "stdio"
          ? {
              ...draft.transport,
              command: draft.transport.command.trim(),
              args: args.split(/\r?\n/).filter(Boolean),
            }
          : { ...draft.transport, url: draft.transport.url.trim() };
      const registryPairs = registryConnection ? saveRegistryFields(registryConnection) : undefined;
      if (registryPairs === null) return servers;
      const variables =
        transport.type === "stdio"
          ? (registryPairs ?? readStringPairs(env, "环境变量须为字符串值的 JSON 对象。"))
          : undefined;
      const requestHeaders =
        transport.type === "http"
          ? (registryPairs ?? readStringPairs(headers, "请求头须为字符串值的 JSON 对象。"))
          : undefined;
      const oauthClient = input.oauthClient;
      const clientId = oauthClient?.clientId.trim();
      const callbackUrl = oauthClient?.callbackUrl?.trim() || undefined;
      const scope = oauthClient?.scope?.trim() || undefined;
      if (transport.type === "http" && !clientId && (callbackUrl || scope))
        throw new Error(t("设置回调地址或授权范围时，请填写 OAuth 客户端 ID。", locale));
      if (transport.type === "http" && callbackUrl && !isMcpOAuthCallbackUrl(callbackUrl))
        throw new Error(
          t("OAuth 回调地址须使用本机 HTTP 地址，例如 http://127.0.0.1:8080/callback。", locale),
        );
      if (registryConnection) {
        const address =
          transport.type === "http" ? [transport.url] : [transport.command, ...transport.args];
        if (address.some((value) => unresolvedRegistryField.test(value)))
          throw new Error(t("请先替换连接配置中的占位符。", locale));
      }
      const saved = await window.pi.mcpSave({
        ...input,
        transport:
          imported && !(transport.type === "stdio" ? transport.command : transport.url)
            ? undefined
            : transport,
        env: variables,
        headers: requestHeaders,
        oauthClient:
          transport.type === "http" && clientId
            ? {
                clientId,
                callbackUrl,
                scope,
              }
            : null,
      });
      if (registry) {
        setMarketplaceServers(saved);
      }
      closeDraft();
      showFeedback(registry ? "已保存 MCP 配置。可返回服务列表启用。" : "已保存");
      return saved;
    });
  };

  const registryFields = registryConnection && (
    <McpRegistryFields
      fields={registryConnection.fields}
      values={registryValues}
      issues={registryIssues}
      locale={locale}
      http={registryConnection.transport.type === "http"}
      disabled={busy}
      json={registryJson}
      onChange={(name, value) => {
        setRegistryValues((current) => new Map(current).set(name, value));
        setRegistryIssues((current) => {
          if (!current.has(name)) return current;
          const next = new Map(current);
          next.delete(name);
          return next;
        });
        setError(null);
      }}
      onOpenJson={() => {
        const secretNames = new Set(
          registryConnection.fields.filter((field) => field.secret).map((field) => field.name),
        );
        const publicValues = [...registryValues].filter(([name]) => !secretNames.has(name));
        setRegistryJson(JSON.stringify(Object.fromEntries(publicValues), null, 2));
        setError(null);
      }}
      onEditJson={(value) => {
        setRegistryJson(value);
        setError(null);
      }}
      onApplyJson={() => {
        try {
          setRegistryValues(registryJsonValues(registryConnection));
          setRegistryJson(null);
          setRegistryIssues(new Map());
          setError(null);
          return true;
        } catch (cause) {
          setError(errorText(cause));
          return false;
        }
      }}
      onCancelJson={() => {
        setRegistryJson(null);
        setError(null);
      }}
    />
  );

  const valid =
    draft &&
    draft.name.trim() &&
    (draft.imported ||
      (draft.transport.type === "stdio"
        ? draft.transport.command.trim()
        : draft.transport.url.trim()));

  return (
    <div className="grid gap-3">
      {marketplace ? (
        <McpRegistryDiscovery
          locale={locale}
          installed={marketplaceServers}
          onManage={onManage}
          onSelect={previewRegistryEntry}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              data-settings-target="添加 MCP 服务"
              size="sm"
              onClick={() => edit()}
              disabled={busy}
              focusableWhenDisabled
            >
              <PlusIcon data-icon="inline-start" />
              {t("添加 MCP 服务", locale)}
            </Button>
            <ExternalImportDialog
              kind="mcp"
              label="从 Codex 或 Claude Code 导入"
              locale={locale}
              workingDirectory={workingDirectory}
              disabled={busy}
              onImported={(result) => {
                setReport(result);
                void run(() => window.pi.mcpList());
              }}
            />
            <Button
              data-settings-target="发现 MCP 服务"
              variant="outline"
              size="sm"
              onClick={onDiscover}
            >
              <CompassIcon data-icon="inline-start" /> {t("发现 MCP 服务", locale)}
            </Button>
          </div>
          <ExternalImportResult report={report} locale={locale} />
          <div aria-busy={busy}>
            {servers.length === 0 && busy && (
              <output className="block py-4 text-sm text-muted-foreground">
                {t("正在读取 MCP 状态…", locale)}
              </output>
            )}
            {servers.length === 0 && !busy && !error && (
              <ListEmpty
                title={t("还没有 MCP 服务", locale)}
                description={t("添加服务后，这里会显示连接状态和它提供的工具。", locale)}
              />
            )}
            {servers.length > 0 && (
              <InstalledExtensionList>
                {servers.map((server) => (
                  <ResourceRow
                    key={server.id}
                    data-managed-mcp={server.id}
                    data-settings-target={"mcp-global:" + server.id}
                    ref={server.id === focusId ? managementRow : undefined}
                    tabIndex={server.id === focusId ? -1 : undefined}
                    aria-label={server.name}
                    className="focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    variant="installed"
                    icon={<CableIcon />}
                    name={server.name}
                    description={server.transport.type === "stdio" ? "stdio" : "Streamable HTTP"}
                    detail={
                      server.transport.type === "http" ? (
                        <bdi>{URL.parse(server.transport.url)?.host || t("本机", locale)}</bdi>
                      ) : (
                        t("本机", locale)
                      )
                    }
                    status={
                      <>
                        {server.status === "connected" &&
                          (server.tools.length > 0 ? (
                            <details className="mt-0.5 text-xs">
                              <summary className="cursor-pointer text-success">
                                {t("已连接，{0} 个工具", locale, [server.tools.length])}
                              </summary>
                              <ul className="mt-1 grid gap-0.5 pl-3 text-muted-foreground">
                                {server.tools.map((tool) => (
                                  <li key={tool.name} className="wrap-anywhere">
                                    {tool.label}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          ) : (
                            <p className="text-xs text-success">
                              {t("已连接，{0} 个工具", locale, [0])}
                            </p>
                          ))}
                        {server.status === "disabled" && (
                          <span className="text-muted-foreground">{t("已停用", locale)}</span>
                        )}
                      </>
                    }
                    actions={
                      <>
                        {server.oauth &&
                          (server.oauth.status !== "required" ||
                            !server.failure ||
                            server.failure === "authentication") && (
                            <McpOAuthControl
                              key={server.oauth.revision}
                              info={server.oauth}
                              name={server.name}
                              onChanged={() => void run(() => window.pi.mcpList())}
                            />
                          )}
                        <div className="flex shrink-0 items-center gap-2">
                          <Switch
                            aria-label={t("启用 {0}", locale, [server.name])}
                            checked={server.enabled}
                            disabled={busy}
                            onCheckedChange={(enabled) =>
                              void run(
                                () => window.pi.mcpSave({ ...asInput(server), enabled }),
                                "操作失败，请重试。",
                              )
                            }
                          />
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <IconButton
                                disabled={busy}
                                label={t("{0} 的操作", locale, [server.name])}
                              >
                                <EllipsisIcon aria-hidden="true" />
                              </IconButton>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuGroup>
                                <DropdownMenuItem onClick={() => edit(server)}>
                                  {t("编辑", locale)}
                                </DropdownMenuItem>
                                {server.enabled && (
                                  <DropdownMenuItem
                                    onClick={() =>
                                      void run(
                                        () => window.pi.mcpReconnect(server.id),
                                        "操作失败，请重试。",
                                      )
                                    }
                                  >
                                    {t("重新连接", locale)}
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant="destructive"
                                  onClick={() => setRemove(server)}
                                >
                                  {t("删除", locale)}
                                </DropdownMenuItem>
                              </DropdownMenuGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </>
                    }
                  >
                    {server.status === "error" && (
                      <McpConnectionStatus
                        status="error"
                        failure={server.failure}
                        error={
                          server.oauth?.status === "required" &&
                          (!server.failure || server.failure === "authentication")
                            ? undefined
                            : server.error
                        }
                      />
                    )}
                  </ResourceRow>
                ))}
              </InstalledExtensionList>
            )}
          </div>
          {composerId && <ProjectConfigSettingsSection composerId={composerId} section="mcp" />}
          {error && !draft && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </>
      )}
      <Dialog
        open={draft !== null || registry !== undefined}
        onOpenChange={(open) => {
          if (!open && !busy) closeDraft();
        }}
      >
        <DialogContent
          data-mcp-install-preview={registry ? "" : undefined}
          showCloseButton={false}
          layout="scrollable"
          className="sm:max-w-lg"
          initialFocus={() =>
            registry && !draft
              ? (registryChoice.current ?? registryForm.current)
              : nameField.current
          }
          finalFocus={() => registryTrigger.current}
        >
          <DialogHeader>
            <DialogTitle>{t(registry ? "预览安装 MCP 服务" : "配置 MCP 服务", locale)}</DialogTitle>
            <DialogDescription>
              {t(
                registry
                  ? draft
                    ? "核对地址或启动命令，填写必填字段并替换占位符。保存后默认停用。"
                    : "选择连接方式"
                  : draft?.imported
                    ? "留空保留导入的连接信息。"
                    : "添加本地程序或 Streamable HTTP 地址。",
                locale,
              )}
            </DialogDescription>
          </DialogHeader>
          <div
            ref={registryForm}
            tabIndex={-1}
            className="grid min-h-0 min-w-0 content-start gap-4 overflow-y-auto overscroll-contain p-0.5"
          >
            {registry && (
              <div className="grid min-w-0 gap-1">
                <p className="text-sm font-medium wrap-anywhere">{registry.entry.name}</p>
                <p className="text-xs wrap-anywhere text-muted-foreground">{registry.entry.id}</p>
                <p className="text-xs wrap-anywhere text-muted-foreground">
                  {t("发布者 {0}", locale, [registry.entry.publisher])}
                </p>
                <p className="text-xs wrap-anywhere text-muted-foreground">
                  {t("版本 {0}", locale, [registry.entry.version])}
                </p>
                <p className="text-xs wrap-anywhere text-muted-foreground">
                  {registry.source.location}
                </p>
                {registry.entry.repository && (
                  <p className="text-xs wrap-anywhere text-muted-foreground">
                    {registry.entry.repository}
                  </p>
                )}
              </div>
            )}
            {registry && !draft && (
              <ul className="settings-list" aria-label={t("选择连接方式", locale)}>
                {registry.entry.connections.map((connection) => {
                  const blocked = Boolean(connection.unavailableReason);
                  const server = blocked
                    ? undefined
                    : installedMarketplaceMcp(marketplaceServers, connection);
                  const { transport } = connection;
                  const focusedKey =
                    lastRegistryChoice ??
                    registry.entry.connections.find((item) => !item.unavailableReason)?.key;
                  const launch =
                    transport.type === "http"
                      ? transport.url
                      : [
                          transport.command,
                          ...transport.args.map((arg) => JSON.stringify(arg)),
                        ].join(" ");
                  return (
                    <ResourceRow
                      key={connection.key}
                      data-mcp-registry-connection={connection.key}
                      name={transport.type === "http" ? "Streamable HTTP" : "stdio"}
                      description={
                        blocked ? t(unsupportedRegistrySecret, locale) : <code>{launch}</code>
                      }
                      status={server && t(server.enabled ? "已启用" : "已停用", locale)}
                      actions={
                        <Button
                          ref={connection.key === focusedKey ? registryChoice : undefined}
                          size="sm"
                          variant="outline"
                          disabled={blocked}
                          onClick={() => {
                            if (server && onManage) onManage(server.id);
                            else {
                              setLastRegistryChoice(connection.key);
                              useRegistryConnection(registry.entry, connection, registry.source);
                            }
                          }}
                        >
                          {t(server && onManage ? "管理" : "填入配置", locale)}
                        </Button>
                      }
                    />
                  );
                })}
              </ul>
            )}
            {draft && (
              <div className="grid gap-3">
                <label className="grid gap-1 text-xs">
                  {t("名称", locale)}
                  <Input
                    ref={nameField}
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </label>
                <Select
                  value={draft.transport.type}
                  disabled={Boolean(registry?.connection)}
                  onValueChange={(type: "stdio" | "http" | null) => {
                    if (type && type !== draft.transport.type) {
                      setArgs("");
                      setEnv("");
                      setHeaders("");
                      setRegistry(undefined);
                      setDraft({
                        ...draft,
                        imported: false,
                        oauthClient: null,
                        transport:
                          type === "stdio" ? { type, command: "", args: [] } : { type, url: "" },
                      });
                    }
                  }}
                >
                  <SelectTrigger aria-label={t("传输方式", locale)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="stdio">stdio</SelectItem>
                      <SelectItem value="http">Streamable HTTP</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                {draft.transport.type === "stdio" ? (
                  <>
                    <label className="grid gap-1 text-xs">
                      {t("启动命令", locale)}
                      <Input
                        value={draft.transport.command}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            transport: { type: "stdio", command: event.target.value, args: [] },
                          })
                        }
                      />
                    </label>
                    <label className="grid gap-1 text-xs">
                      {t("参数（每行一个）", locale)}
                      <Textarea
                        value={args}
                        rows={2}
                        onChange={(event) => setArgs(event.target.value)}
                      />
                    </label>
                    {registryFields ?? (
                      <label className="grid gap-1 text-xs">
                        {t("环境变量（JSON）", locale)}
                        <Textarea
                          value={env}
                          rows={2}
                          onChange={(event) => setEnv(event.target.value)}
                        />
                        <span className="text-muted-foreground">
                          {t("保留同一命令的变量可留空，输入 {} 可清空。", locale)}
                        </span>
                      </label>
                    )}
                  </>
                ) : (
                  <>
                    <label htmlFor={urlId} className="grid gap-1 text-xs">
                      URL
                      <Input
                        id={urlId}
                        value={draft.transport.url}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            transport: { type: "http", url: event.target.value },
                          })
                        }
                      />
                    </label>
                    {registryFields ?? (
                      <label className="grid gap-1 text-xs">
                        {t("请求头（JSON）", locale)}
                        <Textarea
                          value={headers}
                          rows={2}
                          onChange={(event) => setHeaders(event.target.value)}
                        />
                        <span className="text-muted-foreground">
                          {t("留空保留同一连接的请求头，输入 {} 可清空。", locale)}
                        </span>
                      </label>
                    )}
                    <details className="text-xs">
                      <summary className="cursor-pointer">
                        {t("OAuth 客户端（可选）", locale)}
                      </summary>
                      <div className="mt-2 grid gap-2">
                        <p className="text-muted-foreground">
                          {t("默认自动注册。如果服务提供了公共客户端 ID，可在这里填写。", locale)}
                        </p>
                        <label className="grid gap-1">
                          {t("OAuth 客户端 ID", locale)}
                          <Input
                            value={draft.oauthClient?.clientId ?? ""}
                            maxLength={2048}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                oauthClient: { ...draft.oauthClient, clientId: event.target.value },
                              })
                            }
                          />
                        </label>
                        <label className="grid gap-1">
                          {t("OAuth 回调地址", locale)}
                          <Input
                            value={draft.oauthClient?.callbackUrl ?? ""}
                            maxLength={2048}
                            placeholder="http://127.0.0.1:8080/callback"
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                oauthClient: {
                                  clientId: "",
                                  ...draft.oauthClient,
                                  callbackUrl: event.target.value,
                                },
                              })
                            }
                          />
                        </label>
                        <label className="grid gap-1">
                          {t("OAuth 授权范围", locale)}
                          <Input
                            value={draft.oauthClient?.scope ?? ""}
                            maxLength={2048}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                oauthClient: {
                                  clientId: "",
                                  ...draft.oauthClient,
                                  scope: event.target.value,
                                },
                              })
                            }
                          />
                        </label>
                      </div>
                    </details>
                  </>
                )}
                <Select
                  value={draft.policy}
                  onValueChange={(policy: McpServerInput["policy"] | null) => {
                    if (policy) setDraft({ ...draft, policy });
                  }}
                >
                  <SelectTrigger aria-label={t("权限策略", locale)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="inherit">{t("跟随当前权限模式", locale)}</SelectItem>
                      <SelectItem value="confirm">{t("使用确认模式和授权规则", locale)}</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            )}
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            {registry && draft && registry.entry.connections.length > 1 && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setDraft(null);
                  resetRegistryFields();
                  setRegistry({ entry: registry.entry, source: registry.source });
                }}
              >
                {t("返回连接方式", locale)}
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={closeDraft}>
              {t("取消", locale)}
            </Button>
            {draft && (
              <Button disabled={busy || !valid} onClick={save}>
                {t(busy ? "保存中…" : "保存", locale)}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={remove !== null}
        onOpenChange={(open) => {
          if (!open) setRemove(null);
        }}
      >
        <DialogContent closeLabel={t("关闭", locale)} className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("删除 MCP 服务", locale)}</DialogTitle>
            <DialogDescription>{remove?.name}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemove(null)}>
              {t("取消", locale)}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (remove)
                  void run(async () => {
                    const next = await window.pi.mcpRemove(remove.id);
                    showFeedback("已删除 MCP 服务。");
                    return next;
                  }, "无法删除 MCP 服务。");
                setRemove(null);
              }}
            >
              {t("删除", locale)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
