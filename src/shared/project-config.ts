// @env all
import type { AfterTurnVerification, ToolRule, VerificationKind } from "./contract";
import type { GitPluginSource } from "./imports";
import type { McpOAuthInfo, McpProjectConnectionStatus, McpTransportConfig } from "./mcp";

export const PROJECT_CONFIG_FILE = ".pilot/config.json";

export type ProjectExtensionSource = Omit<GitPluginSource, "ref" | "sha"> & { sha: string };

export interface ProjectExtensionInfo {
  id: string;
  source: ProjectExtensionSource;
  status: "missing" | "installed" | "version-mismatch";
  installedRevision?: string;
}

export type ProjectConfigIssueReason =
  | "unreadable"
  | "too-large"
  | "invalid-json"
  | "invalid-field"
  | "unsupported-server"
  | "unsupported-rule";

export interface ProjectConfigIssue {
  file: string;
  reason: ProjectConfigIssueReason;
  name?: string;
}

export interface ProjectMcpServerSummary {
  name: string;
  file: string;
  transport: McpTransportConfig;
  cwd?: string;
  envNames: string[];
  policy: "inherit" | "confirm";
}

export interface ProjectConfigSummary {
  directory: string;
  files: string[];
  mcpServers: ProjectMcpServerSummary[];
  toolRules: ToolRule[];
  verification: Partial<Record<VerificationKind, string>>;
  afterTurn?: AfterTurnVerification;
  issues: ProjectConfigIssue[];
}

export interface ProjectTrustRequest extends ProjectConfigSummary {
  type: "project_trust_request";
  requestId: string;
  taskId?: string;
  trust: "untrusted" | "changed";
}

export type ProjectTrustDecision = "trust" | "skip";
export type ProjectTrustResult = "waiting" | "trusted" | "skipped";

export type ProjectTrustState = "not-needed" | "trusted" | "changed" | "untrusted";

export interface ProjectConfigInfo extends ProjectConfigSummary {
  extensions: ProjectExtensionInfo[];
  trust: ProjectTrustState;
  hasSavedTrust: boolean;
  revision: string;
  mcpOAuth?: Record<string, McpOAuthInfo>;
  mcpConnections?: Record<string, McpProjectConnectionStatus>;
}
