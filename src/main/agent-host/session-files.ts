// @env node
import { rmSync } from "node:fs";
import { join } from "node:path";

import {
  SESSION_FORMAT_VERSION,
  SESSION_IMPORT_RECOVERY_FAILED,
  SESSION_NEXT_TURN_QUEUE_EXTENSION,
  SESSION_PENDING_IMPORT_FILE,
  SESSION_TRANSCRIPT_EXTENSION,
} from "../constants";
import { formatVersion, parseStoredJson, readStoredText } from "../storage-format";
import type { SessionDrafts } from "./session-drafts";
import { headerVersion, transcriptPrefix } from "./session-format";
import { sessionFileKey } from "./session-index";
import type { SessionIndex } from "./types";

export class SessionFiles {
  constructor(
    private readonly dir: string,
    private readonly drafts: SessionDrafts,
    private readonly removeHistory?: (id: string) => void,
  ) {}

  indexPath(): string {
    return join(this.dir, "index.json");
  }

  filePath(id: string): string {
    return join(this.dir, `${id}${SESSION_TRANSCRIPT_EXTENSION}`);
  }

  pendingImportId(): string | undefined {
    const path = join(this.dir, SESSION_PENDING_IMPORT_FILE);
    const text = readStoredText(path);
    if (text === undefined) return;
    const id = parseStoredJson(text);
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
      throw new Error(SESSION_IMPORT_RECOVERY_FAILED);
    return id;
  }

  recoverPendingImport(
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
      this.assertFormat(id);
      this.removeFiles(id);
      rmSync(this.indexPath() + ".tmp", { force: true });
    }
    rmSync(join(this.dir, SESSION_PENDING_IMPORT_FILE), { force: true });
  }

  nextTurnQueuePath(id: string): string {
    return join(this.dir, id + SESSION_NEXT_TURN_QUEUE_EXTENSION);
  }

  assertFormat(id: string): void {
    const path = this.filePath(id);
    headerVersion(transcriptPrefix(path), path);
    this.drafts.assertFormat(id);
  }

  assertRemovable(id: string): void {
    this.assertFormat(id);
    const queue = this.nextTurnQueuePath(id);
    formatVersion(parseStoredJson(readStoredText(queue)), SESSION_FORMAT_VERSION, queue);
  }

  private removeFiles(id: string, queue?: string): void {
    const paths = [this.filePath(id), this.drafts.draftPath(id), this.drafts.draftImagesPath(id)];
    if (queue) paths.push(queue);
    for (const path of paths) {
      rmSync(path, { force: true });
      rmSync(path + ".tmp", { force: true });
    }
  }

  finishPendingDeletes(index: SessionIndex): string[] {
    const owners = new Set(index.sessions.map(({ id }) => sessionFileKey(id)));
    const remaining: string[] = [];
    for (const id of index.pendingSessionDeletes ?? []) {
      if (owners.has(sessionFileKey(id))) continue;
      try {
        this.assertRemovable(id);
        this.removeHistory?.(id);
        this.drafts.removeNewChatDraft(id);
        this.removeFiles(id, this.nextTurnQueuePath(id));
      } catch {
        remaining.push(id);
        console.warn("[session] 会话清理将在下次启动时重试。");
      }
    }
    return remaining;
  }
}
