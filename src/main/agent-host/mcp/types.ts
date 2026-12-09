// @env node
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { JsonRpcId, McpClient } from "@earendil-works/pi-mcp";

import type { McpConnectionFailure } from "@shared/mcp";

import type { McpOAuthEndpoint } from "./oauth/types";

export type McpToolHttpRequest = (
  url: URL,
  body: string,
  headers: Headers,
  signal?: AbortSignal | null,
) => Promise<Response>;

export interface McpFailure {
  kind: McpConnectionFailure;
  message: string;
}

export interface McpCallReceipt {
  mark(): void;
  id?: JsonRpcId;
  responded?: boolean;
}

export interface McpConnection {
  client: McpClient;
  signature: string;
  ready: Promise<void>;
  tools: McpTool[];
  endpoint?: McpOAuthEndpoint;
  failure?: McpFailure;
  pendingCall?: McpCallReceipt;
}

export interface McpTool extends Omit<AgentTool, "execute"> {
  remoteName: string;
}

export interface McpToolPolicy {
  label: string;
  serverName: string;
  toolName: string;
  requireConfirmation: boolean;
  retryUnknown?: boolean;
  recoveryId?: string;
}

export interface McpUnknownCallStore {
  has(key: string): boolean;
  mark(key: string): void;
  clear(key: string): void;
}

export interface McpToolSession {
  tools(signal: AbortSignal): Promise<AgentTool[]>;
  policyOf(name: string): McpToolPolicy | undefined;
  approveRetry?(name: string, callId: string): void;
  close(): Promise<void>;
}
