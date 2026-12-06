// @env node
import { createHash, randomUUID } from "node:crypto";

import type {
  SessionImportOrigin,
  SessionImportPreview,
  SessionImportResult,
  SessionImportSelection,
} from "../../shared/session-import";
import type { SessionStore } from "../agent-host/session-store";
import { normalizeWorkingDirectory } from "../workspace/paths";
import {
  SESSION_IMPORT_EXCERPT_LENGTH,
  SESSION_IMPORT_MAX_CANDIDATES,
  SESSION_IMPORT_MAX_PREVIEWS,
  SESSION_IMPORT_PREVIEW_EXPIRED,
  SESSION_IMPORT_SCAN_LIMIT,
} from "./constants";
import { readSessionImportCandidate, sessionImportCandidate, sessionImportPaths } from "./files";
import { ImportParseError, parseImportedSession } from "./parser";
import type { ParsedImportSession, PendingImportEntry } from "./types";

function digest(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function originOf(session: ParsedImportSession): SessionImportOrigin {
  const { source, originalId, workingDirectory } = session;
  const identity = digest(
    JSON.stringify(
      originalId
        ? [source, originalId]
        : [
            source,
            null,
            workingDirectory,
            session.timestamp,
            session.messages.map(({ role, text, timestamp }) => [role, text, timestamp]),
          ],
    ),
  );
  return { source, identity, originalId, workingDirectory };
}

export class SessionImportManager {
  private readonly previews = new Map<string, Map<string, PendingImportEntry>>();

  constructor(private readonly store: SessionStore) {}

  async preview(
    absolutePaths: readonly string[],
    directory = false,
  ): Promise<SessionImportPreview> {
    if (absolutePaths.length > SESSION_IMPORT_MAX_CANDIDATES)
      throw new Error(SESSION_IMPORT_SCAN_LIMIT);
    const candidates =
      directory && absolutePaths[0]
        ? await sessionImportPaths(absolutePaths[0])
        : { paths: [...new Set(absolutePaths)], root: undefined };
    const entries = new Map<string, PendingImportEntry>();
    for (const path of candidates.paths) {
      const entry = await this.previewEntry(path, candidates.root);
      entries.set(entry.preview.id, entry);
    }
    const id = randomUUID();
    if (this.previews.size === SESSION_IMPORT_MAX_PREVIEWS) {
      const oldest = this.previews.keys().next().value;
      if (oldest) this.previews.delete(oldest);
    }
    this.previews.set(id, entries);
    return {
      id,
      entries: [...entries.values()].map(({ preview }) => preview),
      projects: this.store.listRecentProjects(),
    };
  }

  async commit(
    previewId: string,
    selections: readonly SessionImportSelection[],
    defaultProject: string | null = null,
  ): Promise<SessionImportResult[]> {
    const entries = this.previews.get(previewId);
    if (!entries) throw new Error(SESSION_IMPORT_PREVIEW_EXPIRED);
    const results: SessionImportResult[] = [];
    for (const { id, project } of selections) {
      results.push(
        await this.commitEntry(
          id,
          entries.get(id),
          project === undefined ? defaultProject : project,
        ),
      );
    }
    return results;
  }

  discard(previewId: string): void {
    this.previews.delete(previewId);
  }

  private async previewEntry(path: string, root: string | undefined): Promise<PendingImportEntry> {
    const id = randomUUID();
    try {
      const candidate = await sessionImportCandidate(path, root);
      const bytes = await readSessionImportCandidate(candidate);
      const session = parseImportedSession(bytes);
      const origin = originOf(session);
      const first = session.messages.find(({ role }) => role === "user") ?? session.messages[0];
      return {
        candidate,
        digest: digest(bytes),
        origin,
        preview: {
          id,
          path,
          source: session.source,
          title: session.title,
          timestamp: session.timestamp,
          workingDirectory: session.workingDirectory,
          messageCount: session.messages.length,
          excerpt: first?.text.slice(0, SESSION_IMPORT_EXCERPT_LENGTH),
          omittedAttachments: session.omittedAttachments,
          omittedTools: session.omittedTools,
          status: this.store.importedSession(origin.identity) ? "imported" : "ready",
        },
      };
    } catch (error) {
      return {
        preview: {
          id,
          path,
          status: error instanceof ImportParseError ? error.reason : "unavailable",
        },
      };
    }
  }

  private async commitEntry(
    id: string,
    entry: PendingImportEntry | undefined,
    project: string | null,
  ): Promise<SessionImportResult> {
    if (!entry) return { id, status: "skipped" };
    const { candidate, origin } = entry;
    if (!candidate || !origin) return { id, status: "skipped" };
    let bytes: Buffer;
    try {
      bytes = await readSessionImportCandidate(candidate);
    } catch {
      return { id, status: "failed", reason: "unavailable" };
    }
    if (digest(bytes) !== entry.digest) return { id, status: "failed", reason: "changed" };
    const duplicate = this.store.importedSession(origin.identity);
    if (duplicate) return { id, status: "duplicate", sessionId: duplicate.id };
    let workingDirectory: string | undefined;
    try {
      if (project !== null) workingDirectory = normalizeWorkingDirectory(project);
    } catch {
      return { id, status: "failed", reason: "project" };
    }
    try {
      const result = this.store.importSession(
        parseImportedSession(bytes),
        origin,
        workingDirectory,
      );
      return {
        id,
        status: result.duplicate ? "duplicate" : "imported",
        sessionId: result.sessionId,
      };
    } catch {
      return { id, status: "failed", reason: "write" };
    }
  }
}
