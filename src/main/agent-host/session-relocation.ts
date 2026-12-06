// @env node
import { rmSync, statSync } from "node:fs";
import { join, posix, relative, win32 } from "node:path";

import { z } from "zod";

import type { ComposerDraft } from "../../shared/contract";
import {
  NEW_CHAT_DRAFTS_FILE,
  PROJECT_RELOCATION_JOURNAL_FILE,
  PROJECT_RELOCATION_RECOVERY_FAILED,
  SESSION_DRAFT_EXTENSION,
  SESSION_FILE_ID,
} from "../constants";
import { parseStoredJson, readStoredText, writeStorageAtomic } from "../storage-format";
import { createToolPathResolver } from "../workspace/paths";
import type { RelocationJournal } from "./types";

function validDraftName(name: string): boolean {
  return (
    name === NEW_CHAT_DRAFTS_FILE ||
    (name.endsWith(SESSION_DRAFT_EXTENSION) &&
      SESSION_FILE_ID.test(name.slice(0, -SESSION_DRAFT_EXTENSION.length)))
  );
}

const journalSchema = z.strictObject({
  id: z.uuid(),
  drafts: z.array(
    z.strictObject({ name: z.string().refine(validDraftName), before: z.string().nullable() }),
  ),
});

export function readRelocationJournal(directory: string): RelocationJournal | undefined {
  const text = readStoredText(join(directory, PROJECT_RELOCATION_JOURNAL_FILE));
  if (text === undefined) return;
  const parsed = journalSchema.safeParse(parseStoredJson(text));
  if (!parsed.success) throw new Error(PROJECT_RELOCATION_RECOVERY_FAILED);
  return parsed.data;
}

export function recoverRelocationJournal(
  directory: string,
  journal: RelocationJournal,
  committed: boolean,
): void {
  if (!committed) {
    for (const { name, before } of journal.drafts) {
      const path = join(directory, name);
      if ((readStoredText(path) ?? null) !== before) {
        if (before === null) rmSync(path, { force: true });
        else writeStorageAtomic(path, before);
      }
      rmSync(path + ".tmp", { force: true });
    }
    rmSync(join(directory, "index.json.tmp"), { force: true });
  }
  rmSync(join(directory, PROJECT_RELOCATION_JOURNAL_FILE), { force: true });
}

export function sameProjectPath(path: string | undefined, directory: string): boolean {
  return typeof path === "string" && path.length > 0 && relative(path, directory) === "";
}

export function rebaseRelocationDraft(
  draft: ComposerDraft,
  source: string,
  destination: string,
): ComposerDraft {
  const resolve = createToolPathResolver(destination);
  const updated = draft.map((part) => {
    if (!part || typeof part === "string" || (part.type !== "file" && part.type !== "directory"))
      return part;
    if (
      !sameProjectPath(part.meta?.workingDirectory, source) ||
      typeof part.id !== "string" ||
      posix.isAbsolute(part.id) ||
      win32.isAbsolute(part.id) ||
      /^[a-z]:/i.test(part.id) ||
      (part.type === "file" && part.meta.diff)
    )
      return part;
    try {
      const stat = statSync(resolve(part.id), { throwIfNoEntry: false });
      if (part.type === "file" ? stat?.isFile() : stat?.isDirectory())
        return { ...part, meta: { ...part.meta, workingDirectory: destination } };
    } catch {
      // Unavailable references retain their original location for the existing composer feedback.
    }
    return part;
  });
  return updated.some((part, index) => part !== draft[index]) ? updated : draft;
}
