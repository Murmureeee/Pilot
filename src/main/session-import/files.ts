// @env node
import { constants, type Stats } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { dirname, extname, isAbsolute, join } from "node:path";

import { isWithinDirectory } from "../workspace/paths";
import {
  SESSION_IMPORT_FILE_BYTES,
  SESSION_IMPORT_FILE_UNAVAILABLE,
  SESSION_IMPORT_MAX_CANDIDATES,
  SESSION_IMPORT_MAX_DEPTH,
  SESSION_IMPORT_MAX_ENTRIES,
  SESSION_IMPORT_SCAN_LIMIT,
} from "./constants";
import type { ImportCandidate } from "./types";

export async function sessionImportCandidate(
  path: string,
  root?: string,
): Promise<ImportCandidate> {
  if (!isAbsolute(path) || !(await lstat(path)).isFile())
    throw new Error(SESSION_IMPORT_FILE_UNAVAILABLE);
  const canonicalPath = await realpath(path);
  const boundary = root ?? dirname(canonicalPath);
  if (!isWithinDirectory(boundary, canonicalPath)) throw new Error(SESSION_IMPORT_FILE_UNAVAILABLE);
  return { path, root: boundary, canonicalPath };
}

export async function sessionImportPaths(
  directory: string,
): Promise<{ paths: string[]; root: string }> {
  if (!isAbsolute(directory) || !(await lstat(directory)).isDirectory())
    throw new Error(SESSION_IMPORT_FILE_UNAVAILABLE);
  const root = await realpath(directory);
  const paths: string[] = [];
  let entries = 0;

  async function visit(path: string, depth: number): Promise<void> {
    if (depth > SESSION_IMPORT_MAX_DEPTH) throw new Error(SESSION_IMPORT_SCAN_LIMIT);
    const canonical = await realpath(path);
    if (!isWithinDirectory(root, canonical) || !(await lstat(path)).isDirectory()) return;
    for await (const item of await opendir(canonical)) {
      if (++entries > SESSION_IMPORT_MAX_ENTRIES) throw new Error(SESSION_IMPORT_SCAN_LIMIT);
      const child = join(canonical, item.name);
      if (item.isDirectory()) await visit(child, depth + 1);
      else if (item.isFile() && extname(item.name).toLowerCase() === ".jsonl") {
        if (paths.length === SESSION_IMPORT_MAX_CANDIDATES)
          throw new Error(SESSION_IMPORT_SCAN_LIMIT);
        paths.push(child);
      }
    }
  }

  await visit(root, 0);
  return { paths: paths.sort(), root };
}

function sameFile(a: Stats, b: Stats): boolean {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs
  );
}

export async function readSessionImportCandidate(candidate: ImportCandidate): Promise<Buffer> {
  const current = await sessionImportCandidate(candidate.path, candidate.root);
  if (current.canonicalPath !== candidate.canonicalPath)
    throw new Error(SESSION_IMPORT_FILE_UNAVAILABLE);
  const path = current.canonicalPath;
  const before = await lstat(path);
  if (!before.isFile() || before.size > SESSION_IMPORT_FILE_BYTES)
    throw new Error(SESSION_IMPORT_FILE_UNAVAILABLE);
  const mode =
    process.platform === "win32"
      ? constants.O_RDONLY
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  await using handle = await open(path, mode);
  const opened = await handle.stat();
  if (!opened.isFile() || !sameFile(before, opened))
    throw new Error(SESSION_IMPORT_FILE_UNAVAILABLE);
  const bytes = Buffer.allocUnsafe(before.size);
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
    if (!bytesRead) throw new Error(SESSION_IMPORT_FILE_UNAVAILABLE);
    offset += bytesRead;
  }
  const after = await lstat(path);
  if (!after.isFile() || !sameFile(before, after) || (await realpath(candidate.path)) !== path)
    throw new Error(SESSION_IMPORT_FILE_UNAVAILABLE);
  return bytes;
}
