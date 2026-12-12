// @env node
import { createHash } from "node:crypto";

import type { SessionMeta } from "../../shared/contract";
import { SESSION_FORMAT_VERSION, SESSION_REWIND_RECOVERY_FAILED } from "../constants";
import { formatVersion, readStoredText } from "../storage-format";
import type { SessionFiles } from "./session-files";
import { headerVersion } from "./session-format";
import { messageRollbackMarker, rewindMetadata, sessionFileKey } from "./session-index";
import { parseTranscript } from "./transcript-parser";
import type { SavedMessageTask, SessionIndex } from "./types";

export function rewindOwner(index: SessionIndex, id: string): SessionMeta {
  const key = sessionFileKey(id);
  const owners = index.sessions.filter((entry) => sessionFileKey(entry.id) === key);
  if (owners.length !== 1 || owners[0].id !== id) throw new Error(SESSION_REWIND_RECOVERY_FAILED);
  return owners[0];
}

export function rewindDigest(session: SessionMeta, updatedAt: number, text: string): string {
  return createHash("sha256")
    .update(JSON.stringify([rewindMetadata.parse(session), updatedAt]))
    .update(text)
    .digest("hex");
}

export function rewoundIndex(
  index: SessionIndex,
  id: string,
  updatedAt: number,
  task: SavedMessageTask | undefined,
): SessionIndex {
  return {
    ...index,
    sessions: index.sessions.map((session) =>
      session.id === id
        ? {
            ...session,
            planMode: session.planMode && { executionMode: session.planMode.executionMode },
            updatedAt,
            lastTask: task?.task,
            lastRunResult: task?.result,
          }
        : session,
    ),
  };
}

export function recoverMessageRollback(index: SessionIndex, files: SessionFiles): SessionIndex {
  const { pendingMessageRollback, ...previous } = index;
  formatVersion(pendingMessageRollback, SESSION_FORMAT_VERSION, files.indexPath());
  const { id, updatedAt, before, after } = messageRollbackMarker.parse(pendingMessageRollback);
  const owner = rewindOwner(index, id);
  const path = files.filePath(id);
  const text = readStoredText(path);
  if (text === undefined) throw new Error(SESSION_REWIND_RECOVERY_FAILED);
  headerVersion(text, path);
  const digest = rewindDigest(owner, updatedAt, text);
  if (digest === before) return previous;
  if (digest !== after) throw new Error(SESSION_REWIND_RECOVERY_FAILED);
  const task = parseTranscript(id, path, text).messageHistory.tasks.at(-1);
  return rewoundIndex(previous, id, updatedAt, task);
}
