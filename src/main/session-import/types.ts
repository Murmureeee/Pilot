// @env node
import type {
  SessionImportEntry,
  SessionImportOrigin,
  SessionImportSource,
} from "../../shared/session-import";

export type ImportParseFailure = "unsupported" | "malformed" | "empty";

export interface ImportTranscriptMessage {
  role: "user" | "assistant";
  text: string;
  timestamp?: number;
}

export interface ParsedImportSession {
  source: SessionImportSource;
  originalId?: string;
  title: string;
  timestamp?: number;
  workingDirectory?: string;
  messages: ImportTranscriptMessage[];
  omittedAttachments: number;
  omittedTools: number;
}

export interface CodexMessageRecord {
  channel: "event" | "item";
  message: ImportTranscriptMessage;
  omittedAttachments: number;
}

export interface ImportCandidate {
  path: string;
  root: string;
  canonicalPath: string;
}

export interface PendingImportEntry {
  preview: SessionImportEntry;
  candidate?: ImportCandidate;
  digest?: string;
  origin?: SessionImportOrigin;
}
