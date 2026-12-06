// @env all
export type SessionImportSource = "codex" | "claude-code";

export interface SessionImportOrigin {
  source: SessionImportSource;
  identity: string;
  originalId?: string;
  workingDirectory?: string;
}

export interface SessionImportEntry {
  id: string;
  path: string;
  source?: SessionImportSource;
  title?: string;
  timestamp?: number;
  workingDirectory?: string;
  messageCount?: number;
  excerpt?: string;
  omittedAttachments?: number;
  omittedTools?: number;
  status: "ready" | "imported" | "unsupported" | "malformed" | "empty" | "unavailable";
}

export interface SessionImportPreview {
  id: string;
  entries: SessionImportEntry[];
  projects: string[];
}

export interface SessionImportSelection {
  id: string;
  project?: string | null;
}

export interface SessionImportResult {
  id: string;
  status: "imported" | "duplicate" | "skipped" | "failed";
  sessionId?: string;
  reason?: "changed" | "project" | "write" | "unavailable";
}
