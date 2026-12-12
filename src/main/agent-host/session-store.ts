// @env node
// 会话持久化：每个会话一个 JSONL 文件，另存 index.json 元数据索引。
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { setImmediate as yieldToMain } from "node:timers/promises";

import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, type ToolResultMessage } from "@earendil-works/pi-ai";

import type {
  ComposerDraft,
  ImageAttachment,
  Locale,
  ManagedWorktree,
  SessionMeta,
  SessionRunResult,
  SessionSearchResults,
  SessionSettings,
  StorageUpgrade,
} from "@shared/contract";

import { visibleMessageText } from "../../shared/mentions";
import type { ProjectTrustResult } from "../../shared/project-config";
import type { SessionImportOrigin } from "../../shared/session-import";
import { findTranscript, transcriptSegments } from "../../shared/transcript-search";
import {
  NEW_CHAT_DRAFTS_FILE,
  PROJECT_RELOCATION_CONFLICT,
  PROJECT_RELOCATION_JOURNAL_FILE,
  PROJECT_RELOCATION_RECOVERY_FAILED,
  SESSION_DRAFT_EXTENSION,
  SESSION_DRAFT_IMAGES_EXTENSION,
  SESSION_FILE_ID,
  SESSION_FORMAT_VERSION,
  SESSION_IMPORT_RECOVERY_FAILED,
  SESSION_INDEX_SAVE_BLOCKED,
  SESSION_NEXT_TURN_QUEUE_EXTENSION,
  SESSION_PENDING_IMPORT_FILE,
  SESSION_TRANSCRIPT_EXTENSION,
} from "../constants";
import { backupCorruptFile } from "../corrupt-file";
import type { ParsedImportSession } from "../session-import/types";
import {
  formatVersion,
  NewerFormatError,
  parseStoredJson,
  readStoredText,
  writeStorageAtomic,
} from "../storage-format";
import { CONVERSATION_INDEX_CACHE_SIZE, CONVERSATION_SEARCH_LIMIT } from "./constants";
import { imageAttachmentsSchema } from "./image-attachments";
import { readNextTurnQueue } from "./next-turn-storage";
import { completeToolResults } from "./recovery";
import {
  headerVersion,
  sessionEntries,
  transcriptHeader,
  transcriptPrefix,
} from "./session-format";
import { parseNewChatDrafts, parseSessionIndex, sessionFileKey } from "./session-index";
import {
  readRelocationJournal,
  rebaseRelocationDraft,
  recoverRelocationJournal,
  sameProjectPath,
} from "./session-relocation";
import { transcriptFilename, transcriptMarkdown } from "./transcript-markdown";
import { messageParts, messageText, toUiMessages } from "./transcript-messages";
import { parseTranscript } from "./transcript-parser";
import type {
  CheckpointAppend,
  MessageHistory,
  NewChatDraft,
  NextTurnQueue,
  ReferencedUserMessage,
  RelocationDraftWrite,
  RelocationJournal,
  RelocationRecords,
  RunCheckpoint,
  SavedCompaction,
  SavedGitChanges,
  SessionIndex,
  SessionRecord,
  SessionRunSettings,
  SessionRunSettlement,
  TranscriptWriteState,
  WorkerSessionRecord,
} from "./types";
import { workerWouldCycle } from "./worker-links";

export class SessionStore {
  private indexBackupPending = false;
  private relocationRecoveryBlocked = false;
  private uncommittedRelocation?: RelocationJournal;
  private index: SessionIndex = { sessions: [] };
  private readonly sessionsById = new Map<string, SessionMeta>();
  private readonly worktreesByPath = new Map<string, ManagedWorktree>();
  private indexUpgrade?: NewerFormatError;
  private draftsUpgrade?: NewerFormatError;
  private draftReadFailure?: Error;
  private newChatDrafts: NewChatDraft[];
  private readonly checkpoints = new Map<string, RunCheckpoint | null>();
  private readonly gitChanges = new Map<string, SavedGitChanges | null>();
  private readonly contextCompactions = new Map<string, SavedCompaction[]>();
  private readonly messageHistories = new Map<string, MessageHistory>();
  private readonly transcriptWrites = new Map<string, TranscriptWriteState>();
  private readonly transcriptIndex = new Map<string, ReturnType<typeof transcriptSegments>>();

  constructor(
    private readonly dir: string,
    private readonly removeHistory?: (id: string) => void,
  ) {
    mkdirSync(dir, { recursive: true });
    this.setIndex(this.readIndex());
    this.newChatDrafts = this.readNewChatDrafts();
    this.finishPendingDeletes();
  }

  private readIndex(): SessionIndex {
    const path = this.indexPath();
    let text: string | undefined;
    try {
      text = readStoredText(path);
    } catch {
      this.indexBackupPending = true;
    }
    let parsed: ReturnType<typeof parseSessionIndex>;
    try {
      parsed =
        text === undefined
          ? { index: { sessions: [] }, damaged: false }
          : parseSessionIndex(text, path);
    } catch (error) {
      if (!(error instanceof NewerFormatError)) throw error;
      this.indexUpgrade = error;
      return { sessions: [] };
    }
    const { index, damaged } = parsed;
    this.recoverProjectRelocation(index, !this.indexBackupPending && !damaged);
    let pendingImportId: string | undefined;
    try {
      pendingImportId = this.pendingImportId();
      if (pendingImportId && this.indexBackupPending)
        throw new Error(SESSION_IMPORT_RECOVERY_FAILED);
      this.recoverPendingImport(index, pendingImportId, parsed.damagedOwners);
      pendingImportId = undefined;
    } catch {
      console.warn("[session] " + SESSION_IMPORT_RECOVERY_FAILED);
    }
    for (const meta of index.sessions) {
      if (
        meta.lastRunResult === "interrupted" ||
        (meta.lastRunResult === undefined && this.hasCheckpointHeader(meta.id))
      ) {
        try {
          meta.lastRunResult = checkpointResult(this.checkpoint(meta.id));
        } catch {
          // Keep the index available when one transcript cannot be read.
        }
      }
    }
    if (text !== undefined && !damaged) return index;
    this.indexBackupPending ||= damaged;
    const rebuilt = this.rebuildIndex(index, pendingImportId);
    if (this.indexBackupPending || rebuilt.sessions.length) {
      try {
        this.writeIndex(rebuilt);
      } catch {
        // 仍可查看重建出的会话，恢复文件访问后再保存索引。
        console.error("[session] 重建的会话索引暂时无法保存。");
      }
    }
    return rebuilt;
  }

  private rebuildIndex(index: SessionIndex, pendingImportId?: string): SessionIndex {
    const sessions = new Map(index.sessions.map((entry) => [entry.id, entry]));
    const reserved = new Set([...sessions.keys()].map(sessionFileKey));
    for (const id of index.pendingSessionDeletes ?? []) reserved.add(sessionFileKey(id));
    if (pendingImportId) reserved.add(sessionFileKey(pendingImportId));
    const ids = new Set<string>();
    for (const entry of readdirSync(this.dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const extension = [SESSION_TRANSCRIPT_EXTENSION, SESSION_DRAFT_EXTENSION].find((suffix) =>
        entry.name.endsWith(suffix),
      );
      if (!extension) continue;
      const id = entry.name.slice(0, -extension.length);
      if (SESSION_FILE_ID.test(id) && !reserved.has(sessionFileKey(id))) ids.add(id);
    }
    for (const id of ids) {
      const file =
        statSync(this.filePath(id), { throwIfNoEntry: false }) ??
        statSync(this.draftPath(id), { throwIfNoEntry: false });
      if (!file) continue;
      let record: ReturnType<SessionStore["read"]> | undefined;
      try {
        record = this.read(id);
      } catch (error) {
        if (!(error instanceof NewerFormatError)) console.warn("[session] 暂时无法读取聊天记录。");
      }
      const { messages = [], checkpoint, gitChanges, importedFrom } = record ?? {};
      const started = (messages[0] ?? checkpoint?.pending?.[0])?.timestamp;
      const workingDirectory = checkpoint?.workingDirectory ?? gitChanges?.workingDirectory;
      sessions.set(id, {
        id,
        title: sessionTitle(messages, checkpoint),
        createdAt: Math.round(
          typeof started === "number" && Number.isFinite(started) ? started : file.birthtimeMs,
        ),
        updatedAt: Math.round(file.mtimeMs),
        workingDirectory: typeof workingDirectory === "string" ? workingDirectory : undefined,
        standalone: importedFrom && !workingDirectory ? true : undefined,
        titleCustom: importedFrom ? true : undefined,
        importedFrom,
        lastRunResult: checkpointResult(checkpoint),
      });
    }
    return { ...index, sessions: [...sessions.values()] };
  }

  private backUpIndexIfNeeded(): void {
    if (!this.indexBackupPending) return;
    try {
      const backup = backupCorruptFile(this.indexPath());
      console.warn(`[session] 已为重建会话索引保留原文件: ${backup}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(SESSION_INDEX_SAVE_BLOCKED, { cause: error });
      }
    }
    this.indexBackupPending = false;
  }

  private writeIndex(index = this.index): void {
    const path = this.indexPath();
    this.checkIndexFormat();
    this.backUpIndexIfNeeded();
    writeStorageAtomic(
      path,
      JSON.stringify({ ...index, formatVersion: SESSION_FORMAT_VERSION }, null, 2),
    );
    this.setIndex(index);
  }

  private setIndex(index: SessionIndex): void {
    if (index.sessions !== this.index.sessions) {
      this.sessionsById.clear();
      for (const session of index.sessions) this.sessionsById.set(session.id, session);
    }
    if (index.worktrees !== this.index.worktrees) {
      this.worktreesByPath.clear();
      for (const worktree of index.worktrees ?? []) {
        const key = this.worktreeKey(worktree.directory);
        if (!this.worktreesByPath.has(key)) this.worktreesByPath.set(key, worktree);
      }
    }
    this.index = index;
  }

  private worktreeKey(directory: string): string {
    const path = resolve(directory);
    return process.platform === "win32" ? path.toLowerCase() : path;
  }

  private checkIndexFormat(): void {
    this.checkRelocationRecovery();
    if (this.indexUpgrade) throw this.indexUpgrade;
    const path = this.indexPath();
    formatVersion(parseStoredJson(readStoredText(path)), SESSION_FORMAT_VERSION, path);
  }

  storageUpgrade(): StorageUpgrade | undefined {
    const problem = this.indexUpgrade ?? this.draftsUpgrade;
    if (problem) return { path: problem.path, version: problem.version };
  }

  assertSessionFormat(id: string): void {
    if (this.indexUpgrade) throw this.indexUpgrade;
    const path = this.filePath(id);
    headerVersion(transcriptPrefix(path), path);
    this.readDraftEntries(this.draftPath(id));
    this.readDraftEntries(this.draftImagesPath(id));
  }

  private indexPath(): string {
    return join(this.dir, "index.json");
  }

  private filePath(id: string): string {
    return join(this.dir, `${id}${SESSION_TRANSCRIPT_EXTENSION}`);
  }

  private pendingImportId(): string | undefined {
    const path = join(this.dir, SESSION_PENDING_IMPORT_FILE);
    const text = readStoredText(path);
    if (text === undefined) return;
    const id = parseStoredJson(text);
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
      throw new Error(SESSION_IMPORT_RECOVERY_FAILED);
    return id;
  }

  private recoverPendingImport(
    index: SessionIndex,
    id: string | undefined,
    damagedOwners?: ReadonlySet<string>,
  ): void {
    if (!id) return;
    const key = sessionFileKey(id);
    if (
      !damagedOwners?.has(key) &&
      !index.sessions.some((session) => sessionFileKey(session.id) === key)
    ) {
      this.assertSessionFormat(id);
      for (const path of [this.filePath(id), this.draftPath(id), this.draftImagesPath(id)]) {
        rmSync(path, { force: true });
        rmSync(path + ".tmp", { force: true });
      }
      rmSync(this.indexPath() + ".tmp", { force: true });
    }
    rmSync(join(this.dir, SESSION_PENDING_IMPORT_FILE), { force: true });
  }

  importedSession(identity: string): SessionMeta | undefined {
    return this.index.sessions.find(({ importedFrom }) => importedFrom?.identity === identity);
  }

  importSession(
    source: ParsedImportSession,
    importedFrom: SessionImportOrigin,
    workingDirectory?: string,
  ): { sessionId: string; duplicate: boolean } {
    this.checkIndexFormat();
    const existing = this.importedSession(importedFrom.identity);
    if (existing) return { sessionId: existing.id, duplicate: true };
    const id = randomUUID();
    const createdAt =
      source.timestamp ??
      source.messages.find((message) => message.timestamp !== undefined)?.timestamp ??
      Date.now();
    const messages = source.messages.map(({ role, text, timestamp = createdAt }): AgentMessage =>
      role === "user"
        ? { role, content: text, timestamp }
        : fauxAssistantMessage(text, { timestamp }),
    );
    const meta: SessionMeta = {
      id,
      title: source.title,
      titleCustom: true,
      createdAt,
      updatedAt: messages.reduce((latest, { timestamp }) => Math.max(latest, timestamp), createdAt),
      workingDirectory,
      standalone: workingDirectory ? undefined : true,
      importedFrom,
    };
    this.commitNewSession(meta, () => {
      this.writeTranscript(id, messages, undefined, null, [], { tasks: [] }, importedFrom);
    });
    return { sessionId: id, duplicate: false };
  }

  private commitNewSession(
    meta: SessionMeta,
    writeFiles: () => void,
    worker?: WorkerSessionRecord,
  ): void {
    this.checkIndexFormat();
    this.recoverPendingImport(this.index, this.pendingImportId());
    const { id, workingDirectory } = meta;
    const journal = join(this.dir, SESSION_PENDING_IMPORT_FILE);
    try {
      writeStorageAtomic(journal, JSON.stringify(id), 0o600);
      writeFiles();
      this.writeIndex({
        ...this.index,
        sessions: [...this.index.sessions, meta],
        workerLinks: worker ? [...this.workerLinks(), worker] : this.index.workerLinks,
        recentProjects:
          workingDirectory && !meta.standalone && !worker
            ? this.projectOpened(this.projectOf(workingDirectory) ?? workingDirectory)
            : this.index.recentProjects,
      });
    } catch (error) {
      try {
        this.recoverPendingImport(this.index, this.pendingImportId());
        rmSync(journal + ".tmp", { force: true });
      } catch {
        // The journal remains available for the next startup or import attempt.
      }
      this.forgetTranscript(id);
      throw error;
    }
    try {
      this.recoverPendingImport(this.index, id);
    } catch {
      // The committed index lets startup recognize that this import finished.
    }
  }

  private hasCheckpointHeader(id: string): boolean {
    // Older settled failures have no result in the index.
    try {
      const path = this.filePath(id);
      const prefix = transcriptPrefix(path);
      const offset = headerVersion(prefix, path) ? prefix.indexOf("\n") + 1 : 0;
      return /^\{"type":"pilot_(run_checkpoint|checkpoint_append)"/.test(prefix.slice(offset));
    } catch {
      return false;
    }
  }

  private draftPath(id: string): string {
    return join(this.dir, `${id}${SESSION_DRAFT_EXTENSION}`);
  }

  private draftImagesPath(id: string): string {
    return join(this.dir, id + SESSION_DRAFT_IMAGES_EXTENSION);
  }

  private nextTurnQueuePath(id: string): string {
    return join(this.dir, id + SESSION_NEXT_TURN_QUEUE_EXTENSION);
  }

  nextTurnQueue(id: string): NextTurnQueue {
    if (this.indexUpgrade) throw this.indexUpgrade;
    return readNextTurnQueue(this.nextTurnQueuePath(id));
  }

  saveNextTurnQueue(id: string, queue: NextTurnQueue): void {
    this.checkIndexFormat();
    const path = this.nextTurnQueuePath(id);
    formatVersion(parseStoredJson(readStoredText(path)), SESSION_FORMAT_VERSION, path);
    try {
      writeStorageAtomic(
        path,
        JSON.stringify({ ...queue, formatVersion: SESSION_FORMAT_VERSION }),
        0o600,
      );
    } catch (error) {
      try {
        rmSync(path + ".tmp", { force: true });
      } catch {
        // Keep the original write error if the temporary file is locked.
      }
      throw error;
    }
  }

  private readDraftCollection(): { entries: unknown[]; formatVersion: number } {
    const path = join(this.dir, NEW_CHAT_DRAFTS_FILE);
    const text = this.readDraftText(path);
    const raw = parseStoredJson(text);
    const entries = text === undefined ? [] : sessionEntries(raw, path);
    if (!Array.isArray(entries)) throw new Error("草稿文件无法读取，请检查后重新打开应用。");
    return {
      ...(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}),
      formatVersion: SESSION_FORMAT_VERSION,
      entries,
    };
  }

  private readNewChatDrafts(): NewChatDraft[] {
    if (this.indexUpgrade) return [];
    try {
      return parseNewChatDrafts(this.readDraftCollection().entries);
    } catch (error) {
      if (error instanceof NewerFormatError) this.draftsUpgrade = error;
      this.draftReadFailure = error instanceof Error ? error : new Error(String(error));
      return [];
    }
  }

  newChatDraft(directory?: string | null, standalone?: true): NewChatDraft | undefined {
    return this.newChatDrafts.findLast(
      (draft) =>
        !this.getMeta(draft.id) &&
        !this.pendingDelete(draft.id) &&
        !this.worktreeAt(draft.workingDirectory)?.removed &&
        (directory === undefined ||
          ((draft.workingDirectory ?? null) === directory && draft.standalone === standalone)),
    );
  }

  saveNewChatDraft(draft: NewChatDraft): void {
    this.updateNewChatDraft(draft.id, draft);
  }

  private updateNewChatDraft(
    id: string,
    draft?: NewChatDraft,
    collection = this.checkDraftCollection(),
  ): void {
    // The parsed view omits unreadable drafts and unknown fields belonging to other chats.
    const entries = collection.entries.filter(
      (entry) => !entry || typeof entry !== "object" || !("id" in entry) || entry.id !== id,
    );
    if (draft) entries.push(draft);
    if (draft || entries.length !== collection.entries.length) {
      writeStorageAtomic(
        join(this.dir, NEW_CHAT_DRAFTS_FILE),
        JSON.stringify({ ...collection, entries }, null, 2),
      );
    }
    this.newChatDrafts = this.newChatDrafts.filter((entry) => entry.id !== id);
    if (draft) this.newChatDrafts.push(draft);
  }

  private checkDraftCollection(): ReturnType<SessionStore["readDraftCollection"]> {
    this.checkRelocationRecovery();
    if (this.indexUpgrade) throw this.indexUpgrade;
    if (this.draftReadFailure) throw this.draftReadFailure;
    return this.readDraftCollection();
  }

  private readDraftEntries(path: string): unknown {
    return sessionEntries(parseStoredJson(this.readDraftText(path)), path);
  }

  private readDraftText(path: string): string | undefined {
    const old = this.uncommittedRelocation?.drafts.find(
      ({ name }) => join(this.dir, name) === path,
    );
    return old ? (old.before ?? undefined) : readStoredText(path);
  }

  loadDraft(id: string): ComposerDraft {
    try {
      const path = this.draftPath(id);
      const text = this.readDraftText(path);
      if (text !== undefined) {
        const draft = sessionEntries(JSON.parse(text), path);
        return Array.isArray(draft) ? (draft as ComposerDraft) : [];
      }
    } catch (error) {
      if (error instanceof NewerFormatError) throw error;
    }
    return this.newChatDrafts.find((draft) => draft.id === id)?.draft ?? [];
  }

  saveDraft(id: string, draft: ComposerDraft): void {
    const path = this.draftPath(id);
    this.checkRelocationRecovery();
    if (this.indexUpgrade) throw this.indexUpgrade;
    this.readDraftEntries(path);
    const collection = this.newChatDrafts.some((entry) => entry.id === id)
      ? this.checkDraftCollection()
      : undefined;
    if (draft.length) writeSessionEntries(path, draft);
    else rmSync(path, { force: true });
    if (collection) this.updateNewChatDraft(id, undefined, collection);
  }

  loadDraftImages(id: string): ImageAttachment[] {
    try {
      const stored = this.readDraftEntries(this.draftImagesPath(id));
      return imageAttachmentsSchema.safeParse(stored).data ?? [];
    } catch (error) {
      if (error instanceof NewerFormatError) throw error;
      return [];
    }
  }

  saveDraftImages(id: string, images: ImageAttachment[]): void {
    const path = this.draftImagesPath(id);
    this.checkRelocationRecovery();
    if (this.indexUpgrade) throw this.indexUpgrade;
    this.readDraftEntries(path);
    if (images.length) writeSessionEntries(path, images);
    else rmSync(path, { force: true });
  }

  clearDraft(id: string): void {
    this.readDraftEntries(this.draftImagesPath(id));
    this.saveDraft(id, []);
    this.saveDraftImages(id, []);
  }

  relocationRecords(source: string, destination: string): RelocationRecords {
    const sessions = (directory: string): SessionMeta[] =>
      this.index.sessions.filter(
        (session) => !session.standalone && sameProjectPath(session.workingDirectory, directory),
      );
    const drafts = (directory: string): NewChatDraft[] =>
      this.newChatDrafts.filter(
        (draft) => !draft.standalone && sameProjectPath(draft.workingDirectory, directory),
      );
    const worktrees = this.index.worktrees ?? [];
    const projects = this.listRecentProjects();
    return {
      sessions: sessions(source),
      drafts: drafts(source),
      worktrees: worktrees.filter(({ projectDirectory }) =>
        sameProjectPath(projectDirectory, source),
      ),
      targetSessions: sessions(destination),
      targetDrafts: drafts(destination),
      targetWorktrees: worktrees.filter(
        ({ directory, projectDirectory }) =>
          sameProjectPath(projectDirectory, destination) || sameProjectPath(directory, destination),
      ),
      sourceRecent: projects.some((project) => sameProjectPath(project, source)),
      targetRecent: projects.some((project) => sameProjectPath(project, destination)),
    };
  }

  relocateProject(
    source: string,
    destination: string,
    verifiedWorktreeIds: readonly string[],
  ): void {
    this.checkIndexFormat();
    this.checkDraftCollection();
    const records = this.relocationRecords(source, destination);
    const { sessions, drafts, worktrees, targetSessions, targetDrafts, targetWorktrees } = records;
    const verified = new Set(verifiedWorktreeIds);
    if (
      sameProjectPath(source, destination) ||
      targetSessions.length ||
      targetDrafts.length ||
      targetWorktrees.length ||
      (!records.sourceRecent && !sessions.length && !drafts.length && !worktrees.length) ||
      [...verified].some(
        (id) => !worktrees.some((worktree) => worktree.id === id && !worktree.removed),
      )
    )
      throw new Error(PROJECT_RELOCATION_CONFLICT);

    const sessionIds = new Set(sessions.map(({ id }) => id));
    const draftIds = new Set(drafts.map(({ id }) => id));
    const nextDrafts = this.newChatDrafts.map((draft): NewChatDraft =>
      draftIds.has(draft.id)
        ? {
            ...draft,
            workingDirectory: destination,
            draft: rebaseRelocationDraft(draft.draft, source, destination),
          }
        : draft,
    );
    const writes = this.relocationDraftWrites(sessions, nextDrafts, draftIds, source, destination);
    const oldProjectRemains = worktrees.some(({ id }) => !verified.has(id));
    const recentProjects = this.listRecentProjects()
      .filter((project) => !sameProjectPath(project, destination))
      .flatMap((project) =>
        sameProjectPath(project, source)
          ? oldProjectRemains
            ? [destination, source]
            : [destination]
          : [project],
      );
    if (!records.sourceRecent)
      recentProjects.unshift(destination, ...(oldProjectRemains ? [source] : []));

    const journal: RelocationJournal = {
      id: randomUUID(),
      drafts: writes.map(({ name, before }) => ({ name, before })),
    };
    const index: SessionIndex = {
      ...this.index,
      sessions: this.index.sessions.map((session) =>
        sessionIds.has(session.id)
          ? {
              ...session,
              workingDirectory: destination,
              relocatedFrom: [...new Set([...(session.relocatedFrom ?? []), source])],
            }
          : session,
      ),
      worktrees: this.index.worktrees?.map((worktree) =>
        verified.has(worktree.id) ? { ...worktree, projectDirectory: destination } : worktree,
      ),
      workerLinks: this.index.workerLinks?.map((link) =>
        verified.has(link.worktreeId) && sameProjectPath(link.projectDirectory, source)
          ? { ...link, projectDirectory: destination }
          : link,
      ),
      recentProjects: [...new Set(recentProjects)],
      lastProjectRelocation: journal.id,
    };
    const journalPath = join(this.dir, PROJECT_RELOCATION_JOURNAL_FILE);
    // Resolve a prior committed journal before beginning another transaction.
    const previous = readRelocationJournal(this.dir);
    if (previous)
      recoverRelocationJournal(
        this.dir,
        previous,
        this.index.lastProjectRelocation === previous.id,
      );
    try {
      writeStorageAtomic(journalPath, JSON.stringify(journal), 0o600);
      for (const { name, after } of writes) writeStorageAtomic(join(this.dir, name), after);
      this.writeIndex(index);
    } catch (error) {
      if (existsSync(journalPath)) this.recoverProjectRelocation(this.index, true);
      try {
        rmSync(journalPath + ".tmp", { force: true });
      } catch {
        // Keep the operation error when storage permissions also prevent temporary-file cleanup.
      }
      throw error;
    }
    this.newChatDrafts = nextDrafts;
    this.recoverProjectRelocation(index, true);
  }

  private relocationDraftWrites(
    sessions: SessionMeta[],
    nextDrafts: NewChatDraft[],
    draftIds: ReadonlySet<string>,
    source: string,
    destination: string,
  ): RelocationDraftWrite[] {
    const writes: RelocationDraftWrite[] = [];
    if (draftIds.size) {
      const path = join(this.dir, NEW_CHAT_DRAFTS_FILE);
      const before = readStoredText(path) ?? null;
      const old = sessionEntries(parseStoredJson(before ?? undefined), path);
      const updates = new Map(
        nextDrafts.filter(({ id }) => draftIds.has(id)).map((draft) => [draft.id, draft]),
      );
      const entries = Array.isArray(old)
        ? old.map((draft: unknown) => {
            if (
              !draft ||
              typeof draft !== "object" ||
              !("id" in draft) ||
              typeof draft.id !== "string"
            )
              return draft;
            const updated = updates.get(draft.id);
            return updated ? { ...draft, ...updated } : draft;
          })
        : nextDrafts;
      writes.push({ name: NEW_CHAT_DRAFTS_FILE, before, after: sessionEntriesJson(entries) });
    }
    for (const { id } of sessions) {
      const path = this.draftPath(id);
      const before = readStoredText(path);
      if (before === undefined) continue;
      const draft = sessionEntries(parseStoredJson(before), path);
      if (!Array.isArray(draft)) continue;
      const next = rebaseRelocationDraft(draft, source, destination);
      if (next !== draft)
        writes.push({
          name: id + SESSION_DRAFT_EXTENSION,
          before,
          after: sessionEntriesJson(next),
        });
    }
    return writes;
  }

  private recoverProjectRelocation(index: SessionIndex, indexReadable: boolean): void {
    let committed = false;
    try {
      const journal = readRelocationJournal(this.dir);
      if (!journal) return;
      committed = index.lastProjectRelocation === journal.id;
      if (!committed) {
        this.uncommittedRelocation = journal;
        if (!indexReadable) throw new Error(PROJECT_RELOCATION_RECOVERY_FAILED);
      }
      recoverRelocationJournal(this.dir, journal, committed);
      this.uncommittedRelocation = undefined;
    } catch {
      this.relocationRecoveryBlocked = !committed;
      console.warn("[session] " + PROJECT_RELOCATION_RECOVERY_FAILED);
    }
  }

  private checkRelocationRecovery(): void {
    if (this.relocationRecoveryBlocked) throw new Error(PROJECT_RELOCATION_RECOVERY_FAILED);
  }

  list(): SessionMeta[] {
    return this.index.sessions
      .map((meta) => {
        if (meta.lastRunResult !== "interrupted" || !this.checkpoints.has(meta.id)) return meta;
        const result = checkpointResult(this.checkpoints.get(meta.id) ?? undefined);
        return result === meta.lastRunResult ? meta : { ...meta, lastRunResult: result };
      })
      .map((meta) => {
        const worktree = meta.standalone ? undefined : this.worktreeAt(meta.workingDirectory);
        return worktree ? { ...meta, worktree } : meta;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  worktreeAt(directory: string | undefined): ManagedWorktree | undefined {
    return directory !== undefined && this.worktreesByPath.size
      ? this.worktreesByPath.get(this.worktreeKey(directory))
      : undefined;
  }

  projectWorktrees(directory: string): ManagedWorktree[] {
    return (this.index.worktrees ?? []).filter(
      (worktree) => relative(worktree.projectDirectory, directory) === "",
    );
  }

  saveWorktree(worktree: ManagedWorktree): void {
    const worktrees = (this.index.worktrees ?? []).filter(({ id }) => id !== worktree.id);
    this.writeIndex({
      ...this.index,
      worktrees: [...worktrees, worktree],
      recentProjects: this.projectOpened(worktree.projectDirectory),
    });
  }

  forgetWorktree(id: string): void {
    this.writeIndex({
      ...this.index,
      worktrees: this.index.worktrees?.filter((record) => record.id !== id),
    });
  }

  workerLinks(): readonly WorkerSessionRecord[] {
    return this.index.workerLinks ?? [];
  }

  associateWorker(link: WorkerSessionRecord, newWorker?: SessionMeta): void {
    const { parentSessionId, workerSessionId } = link;
    const parent = this.getMeta(parentSessionId);
    const worker = newWorker ?? this.getMeta(workerSessionId);
    if (!parent || !worker || parent.archived || worker.archived || worker.id !== workerSessionId)
      throw new Error("工作会话已变更。请重新预览。");
    const links = this.workerLinks();
    const parents = new Map(links.map((entry) => [entry.workerSessionId, entry.parentSessionId]));
    if (parents.has(workerSessionId) || workerWouldCycle(parents, parentSessionId, workerSessionId))
      throw new Error("此会话已有父会话或会形成循环关联。");
    if (
      links.some(
        (entry) => entry.worktreeId === link.worktreeId && this.getMeta(entry.workerSessionId),
      )
    )
      throw new Error("此工作树已被其他会话占用。请选择其他工作会话。");
    if (newWorker) {
      const key = sessionFileKey(workerSessionId);
      if (this.index.sessions.some(({ id }) => sessionFileKey(id) === key))
        throw new Error("工作会话已变更。请重新预览。");
      this.commitNewSession(
        newWorker,
        () => this.saveDraft(workerSessionId, [link.assignment]),
        link,
      );
      return;
    }
    this.writeIndex({ ...this.index, workerLinks: [...links, link] });
  }

  saveWorkerHandoff(workerSessionId: string, text: string): void {
    const record = this.workerLinks().find((link) => link.workerSessionId === workerSessionId);
    const worker = this.getMeta(workerSessionId);
    if (!record || !worker || worker.archived) throw new Error("工作会话已变更。请重新打开会话。");
    const updatedAt = Date.now();
    this.writeIndex({
      ...this.index,
      workerLinks: this.workerLinks().map((link) =>
        link.id === record.id
          ? {
              ...link,
              updatedAt,
              handoff: text ? { note: text, updatedAt } : undefined,
            }
          : link,
      ),
    });
  }

  listRecentProjects(sessions = this.list()): string[] {
    // The saved list is authoritative once the user can remove entries.
    return this.index.recentProjects === undefined
      ? [
          ...new Set(
            sessions.flatMap(({ workingDirectory, worktree, standalone }) =>
              workingDirectory && !standalone
                ? [worktree?.projectDirectory ?? workingDirectory]
                : [],
            ),
          ),
        ]
      : [...new Set(this.index.recentProjects)];
  }

  hasProject(workingDirectory: string): boolean {
    return (
      this.index.recentProjects?.includes(workingDirectory) === true ||
      this.index.sessions.some(
        (session) =>
          !session.standalone && this.projectOf(session.workingDirectory) === workingDirectory,
      )
    );
  }

  removeRecentProject(workingDirectory: string): void {
    const projects = this.listRecentProjects();
    if (projects.includes(workingDirectory)) {
      this.writeIndex({
        ...this.index,
        recentProjects: projects.filter((directory) => directory !== workingDirectory),
      });
    }
  }

  private projectOpened(workingDirectory: string): string[] {
    return [
      workingDirectory,
      ...this.listRecentProjects().filter((directory) => directory !== workingDirectory),
    ];
  }

  rememberProject(workingDirectory: string): void {
    const project = this.projectOf(workingDirectory) ?? workingDirectory;
    if (this.index.recentProjects?.[0] === project) return;
    this.writeIndex({ ...this.index, recentProjects: this.projectOpened(project) });
  }

  projectOf(directory: string | undefined): string | undefined {
    return this.worktreeAt(directory)?.projectDirectory ?? directory;
  }

  /** 单个会话元数据（host 组装 systemPrompt 时读会话级人设覆盖） */
  getMeta(id: string): SessionMeta | null {
    return this.sessionsById.get(id) ?? null;
  }

  setRunResult(id: string, lastRunResult: SessionRunResult): void {
    const meta = this.getMeta(id);
    if (!meta || meta.lastRunResult === lastRunResult) return;
    this.writeIndex({
      ...this.index,
      sessions: this.index.sessions.map((session) =>
        session.id === id ? { ...session, lastRunResult } : session,
      ),
    });
  }

  /** 会话级人设/指令覆盖（null 或空白 = 清除，回落全局 persona） */
  setPersonaOverride(id: string, persona: string | null): SessionMeta | null {
    return this.updateMeta(id, { personaOverride: persona?.trim() || undefined });
  }

  create(
    workingDirectory?: string,
    id: string = randomUUID(),
    settings?: SessionSettings,
    options?: { title?: string; standalone?: true },
  ): SessionMeta {
    this.assertSessionFormat(id);
    if (!this.getMeta(id)) this.checkDraftCollection();
    const meta: SessionMeta = {
      ...settings,
      id,
      title: options?.title ?? "新会话",
      titleCustom: options?.title === undefined ? undefined : true,
      scheduled: options?.title === undefined ? undefined : true,
      standalone: options?.standalone,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      workingDirectory,
    };
    this.writeIndex({
      ...this.index,
      sessions: [...this.index.sessions, meta],
      recentProjects:
        workingDirectory && !meta.standalone
          ? this.projectOpened(this.projectOf(workingDirectory) ?? workingDirectory)
          : this.index.recentProjects,
    });
    return meta;
  }

  updateSettings(id: string, changes: SessionRunSettings): void {
    this.writeIndex({
      ...this.index,
      sessions: this.index.sessions.map((meta) =>
        meta.id === id ? { ...meta, ...changes } : meta,
      ),
    });
  }

  setMcpCallUnresolved(id: string, key: string, unresolved: boolean): void {
    const meta = this.getMeta(id);
    if (!meta) throw new Error("找不到该会话。");
    const calls = new Set(meta.unresolvedMcpCalls);
    if (calls.has(key) === unresolved) return;
    if (unresolved) calls.add(key);
    else calls.delete(key);
    this.updateMeta(id, { unresolvedMcpCalls: calls.size ? [...calls] : undefined });
  }

  recordProjectTrust(id: string, taskId: string, result: ProjectTrustResult): void {
    const projectTrustResults = this.getMeta(id)?.projectTrustResults;
    if (!this.updateMeta(id, { projectTrustResults: { ...projectTrustResults, [taskId]: result } }))
      throw new Error("找不到该会话。");
  }

  updateGoals(
    id: string,
    goals: NonNullable<SessionMeta["goals"]>,
    plan?: SessionRunSettings,
  ): void {
    if (!this.updateMeta(id, { goals, ...plan })) throw new Error("找不到该会话。");
  }

  bindProject(id: string, workingDirectory: string): void {
    const meta = this.getMeta(id);
    if (!meta) throw new Error("找不到该会话。");
    if (meta.workingDirectory && !meta.standalone) throw new Error("该会话已关联项目。");
    this.writeIndex({
      ...this.index,
      sessions: this.index.sessions.map((session) =>
        session.id === id ? { ...session, workingDirectory, standalone: undefined } : session,
      ),
      recentProjects: this.projectOpened(this.projectOf(workingDirectory) ?? workingDirectory),
    });
  }

  /** 手动重命名：置 titleCustom，之后的自动标题不再覆盖 */
  rename(id: string, title: string): SessionMeta | null {
    return this.updateMeta(id, { title, titleCustom: true, updatedAt: Date.now() });
  }

  saveGeneratedTitle(id: string, runId: string, title: string): boolean {
    const meta = this.getMeta(id);
    if (!meta || meta.titleCustom || meta.titleGenerated) return false;
    const history = this.messageHistory(id);
    if (
      history.rollback ||
      !history.tasks.some(({ task, result }) => task.agentRunId === runId && result === "success")
    )
      return false;
    this.writeIndex({
      ...this.index,
      sessions: this.index.sessions.map((session) =>
        session.id === id ? { ...session, title, titleGenerated: true } : session,
      ),
    });
    return true;
  }

  /** 置顶/取消置顶（渲染层在同一项目内优先展示） */
  setPinned(id: string, pinned: boolean): SessionMeta | null {
    return this.updateMeta(id, { pinned });
  }

  /** 归档/取消归档（主列表隐藏 ↔ 已归档分区） */
  setArchived(id: string, archived: boolean): SessionMeta | null {
    return this.updateMeta(id, { archived });
  }

  unarchivedProjectChatIds(directory: string): string[] {
    return this.index.sessions
      .filter(
        (session) =>
          !session.archived &&
          !session.standalone &&
          this.projectOf(session.workingDirectory) === directory,
      )
      .map(({ id }) => id);
  }

  archiveSessions(ids: ReadonlySet<string>): void {
    this.writeIndex({
      ...this.index,
      sessions: this.index.sessions.map((session) =>
        ids.has(session.id) ? { ...session, archived: true } : session,
      ),
    });
  }

  /** 标记/清除未读（打开会话时由 host 清除） */
  setUnread(id: string, unread: boolean): SessionMeta | null {
    const meta = this.getMeta(id);
    if (!meta) return null;
    if (Boolean(meta.unread) === unread) return meta;
    return this.updateMeta(id, { unread });
  }

  private updateMeta(id: string, changes: Partial<SessionMeta>): SessionMeta | null {
    const previous = this.getMeta(id);
    if (!previous) return null;
    const meta = { ...previous, ...changes };
    this.writeIndex({
      ...this.index,
      sessions: this.index.sessions.map((session) => (session.id === id ? meta : session)),
    });
    return meta;
  }

  private forkMeta(origin: SessionMeta): SessionMeta {
    this.checkDraftCollection();
    const now = Date.now();
    return {
      id: randomUUID(),
      title: "分叉：" + origin.title.slice(0, 21),
      titleCustom: true,
      createdAt: now,
      updatedAt: now,
      workingDirectory: origin.workingDirectory,
      standalone: origin.standalone,
    };
  }

  fork(id: string): SessionMeta | null {
    const origin = this.getMeta(id);
    if (!origin) return null;
    const { messages, checkpoint, gitChanges, compactions } = this.read(id);
    const transcript = checkpoint
      ? [...completeToolResults(messages, checkpoint.approvals), ...checkpoint.pending]
      : messages;
    const meta = this.forkMeta(origin);
    this.commitNewSession(meta, () => {
      if (transcript.length)
        this.writeTranscript(meta.id, transcript, undefined, gitChanges ?? null, compactions, {
          tasks: [],
        });
    });
    return meta;
  }

  branchFromMessage(
    origin: SessionMeta,
    messages: AgentMessage[],
    draft: ComposerDraft,
    planMode?: SessionSettings["planMode"],
    images?: ImageAttachment[],
  ): string {
    const meta = {
      ...this.forkMeta(origin),
      model: origin.model,
      approvalMode: origin.approvalMode,
      planMode,
      personaOverride: origin.personaOverride,
    };
    const { id } = meta;
    this.commitNewSession(meta, () => {
      const compactions = this.compactions(origin.id).filter(
        ({ cutoff }) => cutoff <= messages.length,
      );
      const tasks = this.messageHistory(origin.id).tasks.filter(
        ({ endIndex }) => endIndex <= messages.length,
      );
      if (messages.length)
        this.writeTranscript(id, messages, undefined, null, compactions, { tasks });
      if (draft.length) this.saveDraft(id, draft);
      if (images?.length) this.saveDraftImages(id, images);
    });
    return id;
  }

  /** 会话全文（复制用）：user/assistant 逐条带角色标签 */
  transcriptText(id: string): string | null {
    const meta = this.getMeta(id);
    if (!meta) return null;
    const messages = this.load(id);
    return messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) =>
        m.role === "user"
          ? "【用户】" + visibleMessageText(messageParts(m))
          : "【助手】" + messageText(m),
      )
      .join("\n\n");
  }

  async searchTranscripts(
    query: string,
    project?: string | null,
    signal?: AbortSignal,
  ): Promise<SessionSearchResults> {
    const hits: SessionSearchResults["hits"] = [];
    if (!query.trim()) return { hits, hasMore: false };
    let scanned = 0;
    for (const { id, workingDirectory, worktree, standalone } of this.list()) {
      const directory = standalone ? null : (workingDirectory ?? null);
      if (project !== undefined && directory !== project && worktree?.projectDirectory !== project)
        continue;
      await yieldToMain();
      if (signal?.aborted) return { hits: [], hasMore: false };
      let segments: ReturnType<typeof transcriptSegments>;
      try {
        // Admit the newest matching sessions without letting the tail of a bulk scan evict them.
        segments = await this.indexedTranscript(
          id,
          scanned++ < CONVERSATION_INDEX_CACHE_SIZE,
          signal,
        );
      } catch (error) {
        if (signal?.aborted) return { hits: [], hasMore: false };
        if (error instanceof NewerFormatError) continue;
        throw error;
      }
      for (const match of findTranscript(segments, query)) {
        if (hits.length === CONVERSATION_SEARCH_LIMIT) return { hits, hasMore: true };
        hits.push({ sessionId: id, ...match });
      }
    }
    return { hits, hasMore: false };
  }

  private async indexedTranscript(
    id: string,
    cache: boolean,
    signal?: AbortSignal,
  ): Promise<ReturnType<typeof transcriptSegments>> {
    if (this.indexUpgrade) throw this.indexUpgrade;
    const path = this.filePath(id);
    const cached = this.transcriptIndex.get(id);
    if (cached) {
      headerVersion(transcriptPrefix(path), path);
      if (cache) {
        this.transcriptIndex.delete(id);
        this.transcriptIndex.set(id, cached);
      }
      return cached;
    }
    const before = statSync(path, { throwIfNoEntry: false });
    const text = await readFile(path, { encoding: "utf8", signal }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return "";
      },
    );
    signal?.throwIfAborted();
    const { messages, checkpoint, compactions } = parseTranscript(id, this.filePath(id), text);
    const searchable = checkpoint
      ? [...completeToolResults(messages, checkpoint.approvals), ...checkpoint.pending]
      : messages;
    const segments = transcriptSegments(toUiMessages(searchable, "s", undefined, compactions));
    if (!cache || !before) return segments;
    const after = statSync(path, { throwIfNoEntry: false });
    if (
      !after ||
      before.ino !== after.ino ||
      before.ctimeMs !== after.ctimeMs ||
      before.mtimeMs !== after.mtimeMs ||
      before.size !== after.size
    )
      return segments;
    this.transcriptIndex.delete(id);
    this.transcriptIndex.set(id, segments);
    if (this.transcriptIndex.size > CONVERSATION_INDEX_CACHE_SIZE) {
      const oldest = this.transcriptIndex.keys().next().value;
      if (oldest !== undefined) this.transcriptIndex.delete(oldest);
    }
    return segments;
  }

  exportMarkdown(id: string, locale: Locale): { filename: string; markdown: string } {
    const session = this.getMeta(id);
    if (!session) throw new Error("找不到该会话。");
    const messages = toUiMessages(this.load(id), "s", undefined, this.compactions(id));
    return {
      filename: transcriptFilename(session.title),
      markdown: transcriptMarkdown(session.title, messages, locale),
    };
  }

  /** 删除：移除转录文件与索引项（文件不存在也照常清索引） */
  remove(id: string): void {
    this.checkIndexFormat();
    if (!SESSION_FILE_ID.test(id)) throw new Error("无效的会话标识。");
    if (!this.getMeta(id)) return;
    this.assertSessionFormat(id);
    const queuePath = this.nextTurnQueuePath(id);
    formatVersion(parseStoredJson(readStoredText(queuePath)), SESSION_FORMAT_VERSION, queuePath);
    if (this.newChatDrafts.some((draft) => draft.id === id)) this.checkDraftCollection();
    this.writeIndex({
      ...this.index,
      sessions: this.index.sessions.filter((session) => session.id !== id),
      pendingSessionDeletes: [...new Set([...(this.index.pendingSessionDeletes ?? []), id])],
    });
    this.forgetTranscript(id);
    this.finishPendingDeletes();
  }

  private forgetTranscript(id: string): void {
    this.checkpoints.delete(id);
    this.gitChanges.delete(id);
    this.contextCompactions.delete(id);
    this.messageHistories.delete(id);
    this.transcriptWrites.delete(id);
    this.transcriptIndex.delete(id);
  }

  pendingDelete(id: string): boolean {
    return (
      this.index.pendingSessionDeletes?.some(
        (deleted) => sessionFileKey(deleted) === sessionFileKey(id),
      ) ?? false
    );
  }

  private finishPendingDeletes(): void {
    const pending = this.index.pendingSessionDeletes;
    if (
      !pending?.length ||
      this.indexUpgrade ||
      this.draftReadFailure ||
      this.relocationRecoveryBlocked
    )
      return;
    const owners = new Set(this.index.sessions.map(({ id }) => sessionFileKey(id)));
    const remaining: string[] = [];
    for (const id of pending) {
      if (owners.has(sessionFileKey(id))) continue;
      try {
        this.assertSessionFormat(id);
        const queue = this.nextTurnQueuePath(id);
        formatVersion(parseStoredJson(readStoredText(queue)), SESSION_FORMAT_VERSION, queue);
        this.removeHistory?.(id);
        this.updateNewChatDraft(id);
        for (const path of [
          this.filePath(id),
          this.draftPath(id),
          this.draftImagesPath(id),
          queue,
        ]) {
          rmSync(path, { force: true });
          rmSync(path + ".tmp", { force: true });
        }
      } catch {
        remaining.push(id);
        console.warn("[session] 会话清理将在下次启动时重试。");
      }
    }
    if (remaining.length === pending.length) return;
    try {
      this.writeIndex({
        ...this.index,
        pendingSessionDeletes: remaining.length ? remaining : undefined,
      });
    } catch {
      console.warn("[session] 下次启动时将重新核对会话清理状态。");
    }
  }

  load(id: string): AgentMessage[] {
    const { messages, checkpoint } = this.read(id);
    return checkpoint
      ? [...completeToolResults(messages, checkpoint.approvals), ...checkpoint.pending]
      : messages;
  }

  checkpoint(id: string): RunCheckpoint | undefined {
    if (!this.checkpoints.has(id)) return this.read(id).checkpoint;
    return this.checkpoints.get(id) ?? undefined;
  }

  acceptedNextTurnIds(id: string): Set<string> {
    const { checkpoint, messages } = this.read(id);
    const accepted = new Set<string>();
    for (const message of checkpoint?.pending ?? []) {
      if (message.pilotNextTurnId) accepted.add(message.pilotNextTurnId);
    }
    for (const message of messages) {
      if (message.role !== "user") continue;
      const entryId = (message as ReferencedUserMessage).pilotNextTurnId;
      if (entryId) accepted.add(entryId);
    }
    return accepted;
  }

  lastGitChanges(id: string): SavedGitChanges | undefined {
    if (!this.gitChanges.has(id)) return this.read(id).gitChanges;
    return this.gitChanges.get(id) ?? undefined;
  }

  compactions(id: string): SavedCompaction[] {
    return this.contextCompactions.get(id) ?? this.read(id).compactions;
  }

  messageHistory(id: string): MessageHistory {
    return this.messageHistories.get(id) ?? this.read(id).messageHistory;
  }

  transcriptVersion(id: string): string {
    if (this.indexUpgrade) throw this.indexUpgrade;
    const stat = statSync(this.filePath(id), { bigint: true, throwIfNoEntry: false });
    return stat ? `${stat.dev}:${stat.ino}:${stat.size}:${stat.ctimeNs}:${stat.mtimeNs}` : "";
  }

  async readTranscript(id: string): Promise<SessionRecord> {
    if (this.indexUpgrade) throw this.indexUpgrade;
    return parseTranscript(id, this.filePath(id), await readFile(this.filePath(id), "utf8"));
  }

  addCompaction(
    id: string,
    messages: AgentMessage[],
    compaction: SavedCompaction,
    checkpoint = this.checkpoint(id),
  ): void {
    this.writeTranscript(id, messages, checkpoint, undefined, [
      ...this.compactions(id),
      compaction,
    ]);
  }

  read(id: string): SessionRecord & Pick<SessionMeta, "importedFrom"> {
    if (this.indexUpgrade) throw this.indexUpgrade;
    const text = readStoredText(this.filePath(id)) ?? "";
    const record = parseTranscript(id, this.filePath(id), text);
    this.checkpoints.set(id, record.checkpoint ?? null);
    this.gitChanges.set(id, record.gitChanges ?? null);
    this.contextCompactions.set(id, record.compactions);
    this.messageHistories.set(id, record.messageHistory);
    this.transcriptWrites.set(id, {
      messageCount: record.messages.length,
      appendable: text.length === 0 || text.endsWith("\n"),
    });
    return record;
  }

  startCheckpoint(
    id: string,
    messages: AgentMessage[],
    checkpoint: RunCheckpoint,
    settings?: SessionRunSettings,
  ): void {
    this.checkIndexFormat();
    const state = this.transcriptWriteState(id);
    if (
      !state.appendable ||
      this.checkpoint(id) ||
      (state.messageCount !== 0 && state.messageCount !== messages.length)
    ) {
      // A resumed transcript can contain repaired tool results and accepted queued input.
      this.writeTranscript(id, messages, checkpoint);
    } else {
      this.appendCheckpoint(id, state.messageCount === 0 ? messages : [], checkpoint);
    }
    this.saveSessionMeta(id, messages, checkpoint, "interrupted", { settings });
  }

  appendCheckpoint(
    id: string,
    messages: AgentMessage[],
    checkpoint: RunCheckpoint,
    completedTool?: ToolResultMessage,
  ): void {
    if (this.indexUpgrade) throw this.indexUpgrade;
    const path = this.filePath(id);
    const version = headerVersion(transcriptPrefix(path), path);
    this.transcriptIndex.delete(id);
    const state = this.transcriptWriteState(id);
    if (!state.appendable) throw new Error("无法保存任务进度。");
    const record: CheckpointAppend = {
      type: "pilot_checkpoint_append",
      checkpoint,
      messages,
      completedTool,
    };
    try {
      const line = JSON.stringify(record) + "\n";
      if (!version) {
        // Insert the first version header without rewriting the meaning of existing records.
        writeStorageAtomic(path, transcriptHeader + (readStoredText(path) ?? "") + line);
      } else {
        appendFileSync(path, line, { encoding: "utf8", flush: true });
      }
    } catch (error) {
      // Replacing the file before writing again prevents replaying an uncertain append.
      this.transcriptWrites.set(id, { ...state, appendable: false });
      throw error;
    }
    this.checkpoints.set(id, checkpoint);
    this.transcriptWrites.set(id, {
      messageCount: state.messageCount + messages.length,
      appendable: true,
    });
  }

  private transcriptWriteState(id: string): TranscriptWriteState {
    const state = this.transcriptWrites.get(id);
    if (state) return state;
    this.read(id);
    return this.transcriptWrites.get(id)!;
  }

  save(
    id: string,
    messages: AgentMessage[],
    checkpoint?: RunCheckpoint,
    gitChanges?: SavedGitChanges | null,
    settlement?: SessionRunSettlement,
    compactions?: SavedCompaction[],
  ): SessionMeta {
    this.checkIndexFormat();
    const history = this.messageHistory(id);
    const { messageRange, task, result } = settlement ?? {};
    const next =
      messageRange && task && result && messageRange.startIndex < messages.length
        ? {
            ...history,
            tasks: [
              ...history.tasks.filter((entry) => entry.task.taskId !== task.taskId),
              {
                type: "pilot_message_task" as const,
                ...messageRange,
                task,
                result,
                endIndex: messages.length,
              },
            ],
          }
        : history;
    this.writeTranscript(id, messages, checkpoint, gitChanges, compactions, next);
    return this.saveSessionMeta(id, messages, checkpoint, settlement?.result, settlement);
  }

  finishMessageRollback(id: string, record: SessionRecord, endIndex: number): void {
    this.assertSessionFormat(id);
    const tasks = record.messageHistory.tasks.filter((task) => task.endIndex <= endIndex);
    const compactions = record.compactions.filter(({ cutoff }) => cutoff <= endIndex);
    if (!this.getMeta(id)) throw new Error("找不到该会话。");
    const task = tasks.at(-1);
    const previousIndex = this.index;
    this.writeIndex({
      ...previousIndex,
      sessions: previousIndex.sessions.map((session) =>
        session.id === id
          ? {
              ...session,
              planMode: session.planMode && { executionMode: session.planMode.executionMode },
              updatedAt: Date.now(),
              lastTask: task?.task,
              lastRunResult: task?.result,
            }
          : session,
      ),
    });
    try {
      this.writeTranscript(id, record.messages.slice(0, endIndex), undefined, null, compactions, {
        tasks,
      });
    } catch (error) {
      this.writeIndex(previousIndex);
      throw error;
    }
  }

  private saveSessionMeta(
    id: string,
    messages: AgentMessage[],
    checkpoint?: RunCheckpoint,
    lastRunResult?: SessionRunResult,
    settlement?: Pick<SessionRunSettlement, "task" | "settings">,
  ): SessionMeta {
    const title = sessionTitle(messages, checkpoint);
    const previous = this.getMeta(id);
    const now = Date.now();
    const meta: SessionMeta = {
      ...previous,
      ...settlement?.settings,
      id,
      title: previous?.titleCustom || previous?.titleGenerated ? previous.title : title,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      lastTask: settlement?.task ?? previous?.lastTask,
      lastRunResult: lastRunResult ?? previous?.lastRunResult,
    };
    this.writeIndex({
      ...this.index,
      sessions: previous
        ? this.index.sessions.map((session) => (session.id === id ? meta : session))
        : [...this.index.sessions, meta],
    });
    return meta;
  }

  writeTranscript(
    id: string,
    messages: AgentMessage[],
    checkpoint?: RunCheckpoint,
    gitChanges = this.lastGitChanges(id) ?? null,
    compactions = this.compactions(id),
    messageHistory = this.messageHistory(id),
    importedFrom = this.getMeta(id)?.importedFrom,
  ): void {
    if (this.indexUpgrade) throw this.indexUpgrade;
    const path = this.filePath(id);
    headerVersion(transcriptPrefix(path), path);
    this.transcriptIndex.delete(id);
    const git = gitChanges?.checkpoint;
    const tasks = git
      ? messageHistory.tasks.map((task) =>
          task.task.agentRunId === git.id && task.workspace.kind === "git"
            ? { ...task, workspace: { ...task.workspace, files: git.files } }
            : task,
        )
      : messageHistory.tasks;
    // The checkpoint and its transcript commit together, including the transition to a finished run.
    const records = [
      ...(importedFrom ? [{ type: "pilot_session_import", origin: importedFrom }] : []),
      ...(checkpoint ? [checkpoint] : []),
      ...(gitChanges ? [gitChanges] : []),
      ...tasks,
      ...(messageHistory.rollback ? [messageHistory.rollback] : []),
      ...compactions,
      ...messages,
    ];
    const contents = records.map((record) => JSON.stringify(record) + "\n").join("");
    writeStorageAtomic(path, transcriptHeader + contents);
    this.checkpoints.set(id, checkpoint ?? null);
    this.gitChanges.set(id, gitChanges);
    this.contextCompactions.set(id, compactions);
    this.messageHistories.set(id, { tasks, rollback: messageHistory.rollback });
    this.transcriptWrites.set(id, { messageCount: messages.length, appendable: true });
  }
}

function checkpointResult(checkpoint: RunCheckpoint | undefined): SessionRunResult | undefined {
  if (checkpoint) return checkpoint.failure ? "failed" : "interrupted";
}

function sessionTitle(messages: AgentMessage[], checkpoint?: RunCheckpoint): string {
  const firstUser = messages.find((m) => m.role === "user") ?? checkpoint?.pending?.[0];
  return firstUser
    ? visibleMessageText(messageParts(firstUser)).slice(0, 24) || "新会话"
    : "新会话";
}

function writeSessionEntries(path: string, entries: unknown[]): void {
  writeStorageAtomic(path, sessionEntriesJson(entries));
}

function sessionEntriesJson(entries: unknown[]): string {
  return JSON.stringify({ formatVersion: SESSION_FORMAT_VERSION, entries }, null, 2);
}
