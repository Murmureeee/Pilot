// @env node
import { rmSync } from "node:fs";
import { join } from "node:path";

import type { ComposerDraft, ImageAttachment, SessionMeta } from "@shared/contract";

import {
  NEW_CHAT_DRAFTS_FILE,
  SESSION_DRAFT_EXTENSION,
  SESSION_DRAFT_IMAGES_EXTENSION,
  SESSION_FORMAT_VERSION,
} from "../constants";
import {
  NewerFormatError,
  parseStoredJson,
  readStoredText,
  writeStorageAtomic,
} from "../storage-format";
import { imageAttachmentsSchema } from "./image-attachments";
import { sessionEntries } from "./session-format";
import { parseNewChatDrafts } from "./session-index";
import { rebaseRelocationDraft } from "./session-relocation";
import type { NewChatDraft, RelocationDraftWrite, RelocationJournal } from "./types";

export class SessionDrafts {
  private view: NewChatDraft[] = [];
  private failure?: Error;

  constructor(
    private readonly dir: string,
    private readonly relocation: () => RelocationJournal | undefined,
  ) {}

  get entries(): readonly NewChatDraft[] {
    return this.view;
  }

  get upgrade(): NewerFormatError | undefined {
    return this.failure instanceof NewerFormatError ? this.failure : undefined;
  }

  get blocked(): boolean {
    return !!this.failure;
  }

  draftPath(id: string): string {
    return join(this.dir, `${id}${SESSION_DRAFT_EXTENSION}`);
  }

  draftImagesPath(id: string): string {
    return join(this.dir, id + SESSION_DRAFT_IMAGES_EXTENSION);
  }

  assertFormat(id: string): void {
    this.readDraftEntries(this.draftPath(id));
    this.readDraftEntries(this.draftImagesPath(id));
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

  restore(): void {
    try {
      this.view = parseNewChatDrafts(this.readDraftCollection().entries);
      this.failure = undefined;
    } catch (error) {
      this.failure = error instanceof Error ? error : new Error(String(error));
    }
  }

  removeNewChatDraft(id: string): void {
    this.updateNewChatDraft(id);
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
    this.view = this.view.filter((entry) => entry.id !== id);
    if (draft) this.view.push(draft);
  }

  checkDraftCollection(): ReturnType<SessionDrafts["readDraftCollection"]> {
    if (this.failure) throw this.failure;
    return this.readDraftCollection();
  }

  private readDraftEntries(path: string): unknown {
    return sessionEntries(parseStoredJson(this.readDraftText(path)), path);
  }

  private readDraftText(path: string): string | undefined {
    const old = this.relocation()?.drafts.find(({ name }) => join(this.dir, name) === path);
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
    return this.view.find((draft) => draft.id === id)?.draft ?? [];
  }

  saveDraft(id: string, draft: ComposerDraft): void {
    const path = this.draftPath(id);
    this.readDraftEntries(path);
    const collection = this.view.some((entry) => entry.id === id)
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
    this.readDraftEntries(path);
    if (images.length) writeSessionEntries(path, images);
    else rmSync(path, { force: true });
  }

  clearDraft(id: string): void {
    this.readDraftEntries(this.draftImagesPath(id));
    this.saveDraft(id, []);
    this.saveDraftImages(id, []);
  }

  prepareRelocation(
    sessions: SessionMeta[],
    drafts: NewChatDraft[],
    source: string,
    destination: string,
  ): { writes: RelocationDraftWrite[]; commit: () => void } {
    const draftIds = new Set(drafts.map(({ id }) => id));
    const nextDrafts = this.view.map((draft): NewChatDraft =>
      draftIds.has(draft.id)
        ? {
            ...draft,
            workingDirectory: destination,
            draft: rebaseRelocationDraft(draft.draft, source, destination),
          }
        : draft,
    );
    const writes = this.relocationDraftWrites(sessions, nextDrafts, draftIds, source, destination);
    // Only publish the new paths after the index commits the relocation journal.
    return {
      writes,
      commit: () => {
        this.view = nextDrafts;
      },
    };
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
      const raw = parseStoredJson(before ?? undefined);
      const old = sessionEntries(raw, path);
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
      writes.push({ name: NEW_CHAT_DRAFTS_FILE, before, after: sessionEntriesJson(entries, raw) });
    }
    for (const { id } of sessions) {
      const path = this.draftPath(id);
      const before = readStoredText(path);
      if (before === undefined) continue;
      const raw = parseStoredJson(before);
      const draft = sessionEntries(raw, path);
      if (!Array.isArray(draft)) continue;
      const next = rebaseRelocationDraft(draft, source, destination);
      if (next !== draft)
        writes.push({
          name: id + SESSION_DRAFT_EXTENSION,
          before,
          after: sessionEntriesJson(next, raw),
        });
    }
    return writes;
  }
}

function writeSessionEntries(path: string, entries: unknown[]): void {
  writeStorageAtomic(path, sessionEntriesJson(entries));
}

function sessionEntriesJson(entries: unknown[], raw?: unknown): string {
  return JSON.stringify(
    {
      ...(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}),
      formatVersion: SESSION_FORMAT_VERSION,
      entries,
    },
    null,
    2,
  );
}
