// @env node
import { createHash } from "node:crypto";
import { addAbortListener } from "node:events";

import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import {
  createMcpToolName,
  isJsonRpcRequest,
  limitMcpContent,
  McpAuthRequiredError,
  McpClient,
  normalizeMcpInputSchema,
  StdioTransport,
  StreamableHttpTransport,
  toLlmContent,
  type McpTransport,
  type StreamableHttpTransportOptions,
  type Tool,
} from "@earendil-works/pi-mcp";
import { McpOAuthAuthorizationRequiredError } from "@earendil-works/pi-mcp/oauth";

import type { Locale } from "@shared/contract";
import type { McpOAuthInfo, McpProjectConnectionStatus, McpServerInfo } from "@shared/mcp";
import type { McpTaskRecovery } from "@shared/task-notifications";

import { APP_NAME, APP_PACKAGE_NAME } from "../../../shared/constants";
import { resolveImportedMcp } from "../../external-import/mcp";
import type { ImportedMcpConnection, ResolvedImportedMcp } from "../../external-import/types";
import { decryptSecret } from "../../settings/secrets";
import type { McpServerConfig, Settings } from "../../settings/types";
import { mcpOAuthEndpoint, type McpOAuth } from "./oauth";
import { MCP_OAUTH_CHANGED } from "./oauth/constants";
import type { McpOAuthEndpoint } from "./oauth/types";
import {
  MCP_CALL_FAILED,
  MCP_UNKNOWN_RESULT,
  McpCallRecordError,
  McpCredentialsUnavailable,
  mcpFailure,
  rejectedMcpAuthentication,
  trackMcpToolRequests,
} from "./recovery";
import type {
  McpCallReceipt,
  McpConnection,
  McpTool,
  McpToolHttpRequest,
  McpToolSession,
  McpUnknownCallStore,
} from "./types";

function readEncrypted<T>(stored?: string): T | undefined {
  if (!stored) return undefined;
  const plaintext = decryptSecret(stored);
  if (!plaintext) throw new McpCredentialsUnavailable();
  return JSON.parse(plaintext) as T;
}

function importedConnection(config: McpServerConfig): ImportedMcpConnection | undefined {
  return config.project?.connection ?? readEncrypted<ImportedMcpConnection>(config.encryptedImport);
}

function resolveConnection(
  config: McpServerConfig,
  cwd?: string,
  imported?: ImportedMcpConnection,
): ResolvedImportedMcp {
  const envPairs = readEncrypted<[string, string][]>(config.encryptedEnv);
  const headerPairs = readEncrypted<[string, string][]>(config.encryptedHeaders);
  return imported
    ? resolveImportedMcp(imported, cwd, envPairs, headerPairs)
    : {
        transport: config.transport,
        cwd,
        env: Object.fromEntries(envPairs ?? []),
        headers: Object.fromEntries(headerPairs ?? []),
      };
}

function createTransport(
  resolved: ResolvedImportedMcp,
  request = globalThis.fetch,
  authProvider?: StreamableHttpTransportOptions["authProvider"],
  toolRequest?: McpToolHttpRequest,
): McpTransport {
  const { transport } = resolved;
  if (transport.type === "http") {
    const headers = resolved.headers;
    return new StreamableHttpTransport({
      url: transport.url,
      headers,
      authProvider,
      // A redirected endpoint must never receive the previous server's private headers.
      fetch: (url, init) => {
        const requestHeaders = new Headers(init?.headers);
        if (
          toolRequest &&
          init?.method === "POST" &&
          requestHeaders.get("Content-Type") === "application/json" &&
          typeof init.body === "string"
        ) {
          const message: unknown = JSON.parse(init.body);
          if (isJsonRpcRequest(message) && message.method === "tools/call")
            return toolRequest(new URL(transport.url), init.body, requestHeaders, init.signal);
        }
        return (headers && Object.keys(headers).length) || requestHeaders.has("Authorization")
          ? request(url, { ...init, redirect: "error" })
          : request(url, init);
      },
    });
  }
  return new StdioTransport({
    command: transport.command,
    args: transport.args,
    cwd: resolved.cwd,
    env: resolved.env,
  });
}

function buildTool(entry: Tool, name: string, serverName: string): McpTool {
  const label = `${serverName} / ${entry.title ?? entry.name}`;
  return {
    name,
    label,
    remoteName: entry.name,
    description: entry.description ?? entry.name,
    parameters: normalizeMcpInputSchema(entry.inputSchema),
    executionMode: "sequential",
  };
}

export class McpManager {
  private readonly projectObservations = new Map<
    string,
    { sequence: number; status: McpProjectConnectionStatus }
  >();
  private projectObservationSequence = 0;
  private readonly unknownCalls = new Set<string>();
  private readonly probes = new Set<Map<string, McpConnection>>();
  private readonly connections = new Map<string, McpConnection>();
  private readonly runConnections = new Map<Map<string, McpConnection>, string | undefined>();
  private readonly closing = new Set<Promise<void>>();
  private readonly pausedPluginServers = new Map<string, number>();
  private readonly reconnectOnSync = new Set<string>();

  constructor(
    private readonly getSettings: () => Settings,
    private readonly version: string,
    private readonly request?: typeof globalThis.fetch,
    private readonly oauth?: McpOAuth,
    private readonly toolRequest?: McpToolHttpRequest,
  ) {}

  oauthInfo(config: McpServerConfig): McpOAuthInfo | undefined {
    const endpoint = this.oauthEndpoint(config);
    if (endpoint) return this.oauth?.info(endpoint);
  }

  private oauthEndpoint(config?: McpServerConfig): McpOAuthEndpoint | undefined {
    if (!this.oauth || !config || config.transport.type !== "http") return;
    try {
      const connection = resolveConnection(config, undefined, importedConnection(config));
      if (connection.transport.type !== "http") return;
      return mcpOAuthEndpoint(config, connection.transport.url, connection.headers);
    } catch {
      // Editing a connection while browser authorization is open invalidates the pending grant.
    }
  }

  async signIn(
    config: () => McpServerConfig | undefined,
    revision: string,
    requestId: string,
    locale: Locale,
  ): Promise<boolean> {
    const endpoint = this.oauthEndpoint(config());
    if (endpoint?.revision !== revision || !this.oauth) throw new Error(MCP_OAUTH_CHANGED);
    const signedIn = await this.oauth.signIn(
      endpoint,
      requestId,
      locale,
      () => this.oauthEndpoint(config())?.revision === revision,
    );
    if (signedIn) this.reconnectOnSync.add(endpoint.id);
    return signedIn;
  }

  cancelSignIn(requestId?: string): void {
    this.oauth?.cancel(requestId);
  }

  signOut(config: McpServerConfig | undefined, revision: string): void {
    const endpoint = this.oauthEndpoint(config);
    if (endpoint?.revision !== revision || !this.oauth) throw new Error(MCP_OAUTH_CHANGED);
    this.oauth.signOut(endpoint);
    this.reconnectOnSync.add(endpoint.id);
  }

  private sync(workingDirectory: string | undefined, reconnectId?: string): void {
    const active = (this.getSettings().mcpServers ?? []).filter(
      (config) => config.enabled && !this.pausedPluginServers.has(config.id),
    );
    const enabledIds = new Set(active.map((config) => config.id));
    for (const id of this.connections.keys()) {
      if (!enabledIds.has(id) || id === reconnectId || this.reconnectOnSync.has(id)) {
        this.disconnect(this.connections, id);
      }
    }
    this.reconnectOnSync.clear();
    for (const config of active) {
      const signature = this.signature(config, workingDirectory);
      const existing = this.connections.get(config.id);
      if (existing?.signature === signature) continue;
      this.disconnect(this.connections, config.id);
      this.connections.set(config.id, this.createConnection(config, workingDirectory, signature));
    }
  }

  private signature(config: McpServerConfig, workingDirectory: string | undefined): string {
    // A changed endpoint or executable gets a new namespace so old approvals do not transfer.
    return JSON.stringify([
      config.id,
      config.name,
      config.transport,
      config.encryptedEnv,
      config.encryptedHeaders,
      config.encryptedImport,
      config.transport.type === "stdio" ? workingDirectory : undefined,
      ...(config.project ? [config.project] : []),
      ...(config.oauthClient ? [config.oauthClient] : []),
    ]);
  }

  private createConnection(
    config: McpServerConfig,
    workingDirectory: string | undefined,
    signature: string,
  ): McpConnection {
    const client = new McpClient({
      name: APP_PACKAGE_NAME,
      title: APP_NAME,
      version: this.version,
      requestTimeoutMs: 10000,
    });
    const connection: McpConnection = { client, signature, ready: Promise.resolve(), tools: [] };
    connection.ready = this.connect(connection, config, workingDirectory);
    return connection;
  }

  private projectKey(config: McpServerConfig, directory: string): string {
    return createHash("sha256")
      .update(JSON.stringify([directory, this.signature(config, directory)]))
      .digest("hex");
  }

  private observeProject(
    config: McpServerConfig,
    directory: string | undefined,
    connection: McpConnection,
    sequence: number,
  ): void {
    if (!directory || !config.project) return;
    const key = this.projectKey(config, directory);
    const previous = this.projectObservations.get(key);
    if (previous && previous.sequence > sequence) return;
    this.projectObservations.delete(key);
    this.projectObservations.set(key, {
      sequence,
      status: this.projectStatusOf(config.id, connection),
    });
    const oldest = this.projectObservations.keys().next().value;
    if (oldest && this.projectObservations.size > 128) this.projectObservations.delete(oldest);
  }

  private projectStatusOf(id: string, connection: McpConnection): McpProjectConnectionStatus {
    if (connection.failure)
      return {
        id,
        status: "error",
        failure: connection.failure.kind,
        error: connection.failure.message,
      };
    return { id, status: connection.client.connectionState === "connected" ? "connected" : "idle" };
  }

  projectStatus(
    workingDirectory: string,
    projectServers: readonly McpServerConfig[],
  ): McpProjectConnectionStatus[] {
    return projectServers.map(
      (config) =>
        this.projectObservations.get(this.projectKey(config, workingDirectory))?.status ?? {
          id: config.id,
          status: "idle",
        },
    );
  }

  async reconnectProject(
    workingDirectory: string,
    config: McpServerConfig,
  ): Promise<McpProjectConnectionStatus> {
    const connection = this.createConnection(
      config,
      workingDirectory,
      this.signature(config, workingDirectory),
    );
    const probe = new Map([[config.id, connection]]);
    this.probes.add(probe);
    try {
      await connection.ready;
    } finally {
      this.probes.delete(probe);
      await this.disconnect(probe, config.id);
    }
    return this.projectStatus(workingDirectory, [config])[0];
  }

  private loginRequired(connection: McpConnection, error: unknown): boolean {
    return (
      error instanceof McpOAuthAuthorizationRequiredError ||
      Boolean(
        connection.endpoint &&
        this.oauth &&
        error instanceof McpAuthRequiredError &&
        this.oauth.recordChallenge(connection.endpoint, error.wwwAuthenticate),
      )
    );
  }

  private disconnect(
    connections: Map<string, McpConnection>,
    id: string,
  ): Promise<void> | undefined {
    const connection = connections.get(id);
    if (!connection) return;
    connections.delete(id);
    const closed = connection.client.close().catch(() => {});
    this.closing.add(closed);
    void closed.then(() => this.closing.delete(closed));
    return closed;
  }

  async withPluginServersClosed(ids: readonly string[], change: () => void): Promise<void> {
    for (const id of ids) {
      this.pausedPluginServers.set(id, (this.pausedPluginServers.get(id) ?? 0) + 1);
      this.disconnect(this.connections, id);
    }
    try {
      await Promise.all(this.closing);
      change();
    } finally {
      for (const id of ids) {
        const remaining = (this.pausedPluginServers.get(id) ?? 1) - 1;
        if (remaining > 0) this.pausedPluginServers.set(id, remaining);
        else this.pausedPluginServers.delete(id);
      }
    }
  }

  private async connect(
    connection: McpConnection,
    config: McpServerConfig,
    cwd?: string,
  ): Promise<void> {
    const { client, signature } = connection;
    const sequence = ++this.projectObservationSequence;
    let configuring = true;
    try {
      const imported = importedConnection(config);
      const resolved = resolveConnection(config, cwd, imported);
      if (this.oauth && resolved.transport.type === "http")
        connection.endpoint = mcpOAuthEndpoint(config, resolved.transport.url, resolved.headers);
      const transport = createTransport(
        resolved,
        this.request,
        connection.endpoint && this.oauth?.provider(connection.endpoint),
        this.toolRequest,
      );
      configuring = false;
      await client.connect(trackMcpToolRequests(transport, connection));
      const entries = client.serverCapabilities?.tools ? await client.listTools() : [];
      const include = imported?.includeTools ? new Set(imported.includeTools) : undefined;
      const exclude = new Set(imported?.excludeTools);
      const namespace = createHash("sha256").update(signature).digest("hex").slice(0, 12);
      const names = new Set<string>();
      connection.tools = entries
        .filter(({ name }) => (!include || include.has(name)) && !exclude.has(name))
        .map((tool) => {
          const name = createMcpToolName(namespace, tool.name, (candidate) => names.has(candidate));
          names.add(name);
          return buildTool(tool, name, config.name);
        });
    } catch (error) {
      // Process output and response bodies can contain secrets from the server environment.
      connection.failure = mcpFailure(error, this.loginRequired(connection, error), configuring);
      await client.close().catch(() => {});
    } finally {
      this.observeProject(config, cwd, connection, sequence);
    }
  }

  async list(
    workingDirectory: string | undefined,
    reconnectId?: string,
    preserveConnections = false,
  ): Promise<McpServerInfo[]> {
    // A tool in flight still holds the client created for its run's working directory.
    if (preserveConnections && reconnectId) this.reconnectOnSync.add(reconnectId);
    if (!preserveConnections) this.sync(workingDirectory, reconnectId);
    const configs = this.getSettings().mcpServers ?? [];
    const running = [...this.runConnections].find(
      ([, directory]) => directory === workingDirectory,
    );
    const connections = running?.[0] ?? this.connections;
    return Promise.all(
      configs.map(async (config) => {
        const { id, name, transport, enabled, policy, encryptedEnv, encryptedImport, oauthClient } =
          config;
        const connection = connections.get(id);
        await connection?.ready;
        const connected = connection?.client.connectionState === "connected" && !connection.failure;
        return {
          id,
          name,
          transport,
          enabled,
          registryKey: config.registryKey,
          policy,
          imported: Boolean(encryptedImport),
          oauth: this.oauthInfo(config),
          oauthClient,
          hasEnv: Boolean(encryptedEnv || (encryptedImport && transport.type === "stdio")),
          status: !enabled ? "disabled" : connected ? "connected" : "error",
          tools: connected
            ? connection.tools.map((tool) => ({ name: tool.name, label: tool.label }))
            : [],
          failure: enabled && !connected ? (connection?.failure?.kind ?? "transport") : undefined,
          error:
            enabled && !connected
              ? (connection?.failure?.message ?? "MCP 连接已断开。")
              : undefined,
        };
      }),
    );
  }

  openToolSession(
    workingDirectory: string | undefined,
    projectServers: readonly McpServerConfig[],
    sessionId?: string,
    savedUnknownCalls?: McpUnknownCallStore,
    reportFailure?: (recovery: McpTaskRecovery) => void,
  ): McpToolSession {
    const configs = [...(this.getSettings().mcpServers ?? []), ...projectServers].filter(
      (config) => config.enabled && !this.pausedPluginServers.has(config.id),
    );
    // Stdio working directories and tool policies are bound to the run that loaded them.
    const connections = new Map<string, McpConnection>();
    this.runConnections.set(connections, workingDirectory);
    for (const config of configs) {
      const signature = this.signature(config, workingDirectory);
      const idle = this.connections.get(config.id);
      if (
        idle?.signature === signature &&
        !idle.failure &&
        idle.client.connectionState !== "closed" &&
        !this.reconnectOnSync.has(config.id)
      ) {
        this.connections.delete(config.id);
        connections.set(config.id, idle);
      } else {
        this.disconnect(this.connections, config.id);
        this.reconnectOnSync.delete(config.id);
        connections.set(config.id, this.createConnection(config, workingDirectory, signature));
      }
    }
    const pending = sessionId ? this.unknownCalls : new Set<string>();
    const unknown: McpUnknownCallStore = savedUnknownCalls ?? {
      has: (key) => pending.has(key),
      mark: (key) => {
        pending.add(key);
      },
      clear: (key) => {
        pending.delete(key);
      },
    };
    const visible = new Map<string, { config: McpServerConfig; tool: McpTool; key: string }>();
    const approvals = new Map<string, string>();
    const report = (
      config: McpServerConfig,
      reason: McpTaskRecovery["reason"],
      recoveryId?: string,
    ): void => {
      reportFailure?.({
        kind: "mcp",
        reason,
        scope: config.project ? "project" : "global",
        serverId: config.id,
        recoveryId,
      });
    };
    return {
      tools: async (signal) => {
        signal.throwIfAborted();
        const cancelled = Promise.withResolvers<never>();
        const listener = addAbortListener(signal, () => cancelled.reject(signal.reason));
        try {
          await Promise.race([
            Promise.all([...connections.values()].map((connection) => connection.ready)),
            cancelled.promise,
          ]);
        } finally {
          listener[Symbol.dispose]();
        }
        signal.throwIfAborted();
        const tools: AgentTool[] = [];
        for (const config of configs) {
          const connection = connections.get(config.id);
          if (!connection) continue;
          if (connection.failure) report(config, connection.failure.kind);
          if (connection.client.connectionState !== "connected") continue;
          for (const tool of connection.tools) {
            const key = createHash("sha256")
              .update(
                JSON.stringify([
                  sessionId,
                  workingDirectory,
                  connection.signature,
                  tool.remoteName,
                ]),
              )
              .digest("hex");
            visible.set(tool.name, { config, tool, key });
            tools.push({
              ...tool,
              execute: async (callId, args, callSignal) => {
                const approved = approvals.get(tool.name) === callId;
                if (approved) approvals.delete(tool.name);
                if (unknown.has(key) && !approved) {
                  report(config, "unknown", key);
                  throw new Error(MCP_UNKNOWN_RESULT);
                }
                return this.call(
                  config,
                  workingDirectory,
                  connections,
                  tool,
                  args as Record<string, unknown>,
                  unknown,
                  key,
                  approved,
                  (reason) => report(config, reason, reason === "unknown" ? key : undefined),
                  callSignal,
                );
              },
            });
          }
        }
        return tools;
      },
      policyOf: (name) => {
        const entry = visible.get(name);
        if (!entry) return;
        return {
          label: entry.tool.label,
          serverName: entry.config.name,
          toolName: entry.tool.remoteName,
          requireConfirmation: entry.config.policy === "confirm",
          ...(unknown.has(entry.key) && { retryUnknown: true, recoveryId: entry.key }),
        };
      },
      approveRetry: (name, callId) => {
        const entry = visible.get(name);
        if (entry && unknown.has(entry.key)) approvals.set(name, callId);
      },
      close: async () => {
        const closed = [...connections.keys()].map((id) => this.disconnect(connections, id));
        this.runConnections.delete(connections);
        visible.clear();
        approvals.clear();
        await Promise.all(closed);
      },
    };
  }

  private async call(
    config: McpServerConfig,
    workingDirectory: string | undefined,
    connections: Map<string, McpConnection>,
    tool: McpTool,
    args: Record<string, unknown>,
    unknown: McpUnknownCallStore,
    key: string,
    approved: boolean,
    reportFailure: (reason: McpTaskRecovery["reason"]) => void,
    signal?: AbortSignal,
  ): Promise<AgentToolResult> {
    signal?.throwIfAborted();
    let connection = connections.get(config.id);
    if (!connection) {
      reportFailure("transport");
      throw new Error("MCP 连接已断开。");
    }
    if (connection.failure || connection.client.connectionState === "closed") {
      this.disconnect(connections, config.id);
      connection = this.createConnection(config, workingDirectory, connection.signature);
      connections.set(config.id, connection);
    }
    await connection.ready;
    signal?.throwIfAborted();
    if (connection.failure) {
      reportFailure(connection.failure.kind);
      throw new Error(connection.failure.message);
    }
    if (
      connections.get(config.id) !== connection ||
      connection.client.connectionState !== "connected"
    ) {
      reportFailure("transport");
      throw new Error("MCP 连接已断开。");
    }
    const currentTool = connection.tools.find(({ remoteName }) => remoteName === tool.remoteName);
    if (!currentTool || JSON.stringify(currentTool.parameters) !== JSON.stringify(tool.parameters))
      throw new Error("MCP 工具定义已变更。请开始新一轮后重试。");
    if (connection.pendingCall) throw new Error("MCP 服务仍在处理另一条调用。");

    const unresolvedBeforeDispatch = unknown.has(key);
    if (unresolvedBeforeDispatch && !approved) {
      reportFailure("unknown");
      throw new Error(MCP_UNKNOWN_RESULT);
    }
    const sequence = ++this.projectObservationSequence;
    const receipt: McpCallReceipt = { mark: () => unknown.mark(key) };
    const clearReceipt = (): void => {
      try {
        unknown.clear(key);
      } catch {
        throw new McpCallRecordError("无法更新 MCP 调用记录。请检查会话存储。");
      }
    };
    connection.pendingCall = receipt;
    try {
      let result;
      /* oxlint-disable eslint/preserve-caught-error -- Remote errors may contain credentials or tool arguments. */
      try {
        result = await connection.client.callTool(tool.remoteName, args, { signal });
      } catch (error) {
        if (error instanceof McpCallRecordError) throw error;
        const auth = rejectedMcpAuthentication(error);
        if (receipt.responded) {
          this.observeProject(config, workingDirectory, connection, sequence);
          clearReceipt();
          throw new Error(MCP_CALL_FAILED);
        }
        if (auth && receipt.id !== undefined && !unresolvedBeforeDispatch) clearReceipt();
        if (signal?.aborted && !auth) {
          if (receipt.id !== undefined) {
            reportFailure("unknown");
            throw new Error(MCP_UNKNOWN_RESULT);
          }
          signal.throwIfAborted();
        }
        connection.failure = mcpFailure(error, this.loginRequired(connection, error));
        this.observeProject(config, workingDirectory, connection, sequence);
        if (receipt.id !== undefined && !auth) {
          reportFailure("unknown");
          throw new Error(MCP_UNKNOWN_RESULT);
        }
        reportFailure(connection.failure.kind);
        throw new Error(connection.failure.message);
      }
      /* oxlint-enable eslint/preserve-caught-error */
      this.observeProject(config, workingDirectory, connection, sequence);
      clearReceipt();
      if (result.isError) throw new Error(MCP_CALL_FAILED);
      const { content } = await limitMcpContent(toLlmContent(result));
      return { content, details: { toolLabel: tool.label } };
    } finally {
      connection.pendingCall = undefined;
    }
  }

  async close(): Promise<void> {
    for (const connections of [this.connections, ...this.runConnections.keys(), ...this.probes])
      for (const id of connections.keys()) this.disconnect(connections, id);
    this.runConnections.clear();
    this.probes.clear();
    await Promise.all([this.oauth?.close(), ...this.closing]);
  }
}
