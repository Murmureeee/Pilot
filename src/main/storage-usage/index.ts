// @env node
import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, open, opendir, type FileHandle } from "node:fs/promises";
import { join } from "node:path";

import { LOG_FILE_COUNT } from "../../shared/constants";
import type { StorageUsage } from "../../shared/storage";
import { messageImages } from "../agent-host/image-attachments";
import { headerVersion } from "../agent-host/session-format";
import type { CheckpointAppend, ReferencedUserMessage } from "../agent-host/types";
import { SESSION_FILE_ID, SESSION_TRANSCRIPT_EXTENSION } from "../constants";
import { LOG_FILE_NAME } from "../diagnostics/constants";
import {
  STORAGE_CACHE_ERROR,
  STORAGE_PREVIEW_LIFETIME_MS,
  STORAGE_RECORD_LIMIT,
  STORAGE_STALE,
} from "./constants";
import type { CachePreview, ProfileUsage, StorageWindow } from "./types";

async function* transcriptLines(file: FileHandle, size: number): AsyncGenerator<string> {
  if (!size) return;
  let tail = "";
  // Read to the observed end even if the agent keeps appending. Bound malformed lines separately.
  const stream = file.createReadStream({ encoding: "utf8", end: size - 1, autoClose: false });
  for await (const chunk of stream) {
    const lines = (chunk as string).split("\n");
    lines[0] = tail + lines[0];
    if (lines[0].length > STORAGE_RECORD_LIMIT) throw new Error("Oversized record");
    tail = lines.pop()!;
    for (const line of lines) yield line + "\n";
  }
  if (tail) yield tail;
}

function checkTranscript(before: Stats, current: Stats): void {
  if (
    !current.isFile() ||
    current.nlink !== 1 ||
    current.dev !== before.dev ||
    current.ino !== before.ino ||
    current.size !== before.size ||
    current.ctimeMs !== before.ctimeMs ||
    current.mtimeMs !== before.mtimeMs
  )
    throw new Error("Transcript changed");
}

async function imageUsage(path: string, before: Stats): Promise<number> {
  const flags =
    process.platform === "win32"
      ? constants.O_RDONLY
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  await using file = await open(path, flags);
  const opened = await file.stat();
  checkTranscript(before, opened);
  let bytes = 0;
  let first = true;
  for await (const line of transcriptLines(file, opened.size)) {
    if (first) {
      first = false;
      if (headerVersion(line, path)) continue;
    }
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as ReferencedUserMessage | CheckpointAppend;
    const messages =
      "role" in entry ? [entry] : entry.type === "pilot_checkpoint_append" ? entry.messages : [];
    for (const message of messages) {
      if (message.role !== "user") continue;
      for (const image of messageImages(message)) bytes += Buffer.byteLength(image.data);
    }
  }
  checkTranscript(opened, await lstat(path));
  return bytes;
}

async function countFiles(directory: string, logs: boolean, usage: ProfileUsage): Promise<void> {
  try {
    if (!(await lstat(directory)).isDirectory()) {
      usage.skippedFiles++;
      return;
    }
    const logNames = new Set(
      Array.from({ length: LOG_FILE_COUNT }, (_, index) =>
        index ? LOG_FILE_NAME + "." + index : LOG_FILE_NAME,
      ),
    );
    for await (const { name } of await opendir(directory)) {
      if (
        logs
          ? !logNames.has(name)
          : !name.endsWith(SESSION_TRANSCRIPT_EXTENSION) ||
            !SESSION_FILE_ID.test(name.slice(0, -SESSION_TRANSCRIPT_EXTENSION.length))
      )
        continue;
      try {
        const path = join(directory, name);
        const stat = await lstat(path);
        if (!stat.isFile() || stat.nlink !== 1) {
          usage.skippedFiles++;
          continue;
        }
        if (logs) usage.logBytes += stat.size;
        else {
          usage.transcriptBytes += stat.size;
          usage.imageBytes += await imageUsage(path, stat);
        }
      } catch {
        usage.skippedFiles++;
      }
    }
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") usage.skippedFiles++;
  }
}

async function cacheSize(owner: StorageWindow): Promise<number | null> {
  try {
    const bytes = await owner.session.getCacheSize();
    return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
  } catch {
    return null;
  }
}

export class StorageMaintenance {
  private readonly previews = new WeakMap<StorageWindow, CachePreview>();
  private busy = false;

  constructor(
    private readonly sessionsDir: string,
    private readonly logsDir: string,
  ) {}

  async preview(owner: StorageWindow): Promise<StorageUsage> {
    if (this.busy) throw new Error(STORAGE_STALE);
    this.previews.delete(owner);
    this.busy = true;
    try {
      const usage: ProfileUsage = {
        transcriptBytes: 0,
        imageBytes: 0,
        logBytes: 0,
        skippedFiles: 0,
      };
      await countFiles(this.sessionsDir, false, usage);
      await countFiles(this.logsDir, true, usage);
      const cacheBytes = await cacheSize(owner);
      if (!cacheBytes) return { ...usage, cacheBytes };
      const token = randomUUID();
      this.previews.set(owner, {
        token,
        bytes: cacheBytes,
        expires: Date.now() + STORAGE_PREVIEW_LIFETIME_MS,
      });
      return { ...usage, cacheBytes, token };
    } finally {
      this.busy = false;
    }
  }

  async clear(owner: StorageWindow, token: string): Promise<number | null> {
    const preview = this.previews.get(owner);
    if (this.busy || !preview || preview.token !== token) throw new Error(STORAGE_STALE);
    this.previews.delete(owner);
    this.busy = true;
    try {
      if (preview.expires <= Date.now() || (await cacheSize(owner)) !== preview.bytes)
        throw new Error(STORAGE_STALE);
      try {
        await owner.session.clearCache();
      } catch {
        throw new Error(STORAGE_CACHE_ERROR);
      }
      return await cacheSize(owner);
    } finally {
      this.busy = false;
    }
  }
}
