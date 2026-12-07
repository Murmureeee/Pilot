// @env node
import { posix, win32 } from "node:path";

import { z } from "zod";

import type { BackupWorkbenchScope } from "../../shared/backup";
import { SESSION_FILE_ID } from "../constants";
import { formatVersion, parseStoredJson, readStoredText } from "../storage-format";
import { BACKUP_INVALID, WORKBENCH_TABS_VERSION } from "./constants";

const storedPath = z
  .string()
  .min(1)
  .max(4096)
  .refine((path) => path.isWellFormed() && !path.includes("\0"));
const relativeFile = storedPath.refine((path) => {
  const segments = path.split("/");
  return (
    !path.includes("\\") &&
    !/^[a-z][a-z\d+.-]*:/i.test(segments[0]) &&
    segments.every((segment) => segment && segment !== "." && !/^\.{1,2} *$/.test(segment))
  );
});
const scrollTop = z.number().nonnegative();
const tabs = z
  .array(
    z.strictObject({
      path: relativeFile,
      line: z.int().positive().optional(),
      scrollTop: scrollTop.optional(),
      markdown: z
        .strictObject({ view: z.enum(["source", "preview", "split"]), scrollTop })
        .optional(),
    }),
  )
  .min(1);

export const backupWorkbenchScopes = z
  .array(
    z
      .strictObject({
        sessionId: z.string().regex(SESSION_FILE_ID),
        workingDirectory: storedPath.refine(
          (path) => posix.isAbsolute(path) || win32.isAbsolute(path),
        ),
        files: tabs,
        selectedPath: relativeFile.optional(),
      })
      .refine(({ files, selectedPath }) => {
        const paths = new Set(files.map(({ path }) => path));
        return paths.size === files.length && (!selectedPath || paths.has(selectedPath));
      }),
  )
  .refine(
    (entries) =>
      new Set(
        entries.map(({ sessionId, workingDirectory }) =>
          JSON.stringify([sessionId, workingDirectory]),
        ),
      ).size === entries.length,
  );

const storedWorkbench = z.strictObject({
  formatVersion: z.literal(WORKBENCH_TABS_VERSION),
  entries: backupWorkbenchScopes,
});

export function readBackupWorkbench(path: string): BackupWorkbenchScope[] {
  const text = readStoredText(path);
  if (text === undefined) return [];
  const data = parseStoredJson(text);
  formatVersion(data, WORKBENCH_TABS_VERSION, path);
  const parsed = storedWorkbench.safeParse(data);
  if (!parsed.success) throw new Error(BACKUP_INVALID);
  return parsed.data.entries;
}

export function backupWorkbenchJson(entries: BackupWorkbenchScope[]): string {
  return JSON.stringify({ formatVersion: WORKBENCH_TABS_VERSION, entries });
}
