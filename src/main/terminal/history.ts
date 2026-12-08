// @env node
import { lstatSync, mkdirSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { z } from "zod";

import type { TerminalRecord } from "../../shared/contract";
import { parseStoredJson, readStoredText, writeStorageAtomic } from "../storage-format";
import {
  TERMINAL_FINISHED_LIMIT,
  TERMINAL_HISTORY_FORMAT_VERSION,
  TERMINAL_JOB_COMMAND_LIMIT,
  TERMINAL_JOB_READ_LIMIT,
} from "./constants";
import type { BackgroundCommandSave, SavedBackgroundCommand } from "./types";

const idSchema = z.uuid();
const resultSchema = z.object({
  formatVersion: z.literal(TERMINAL_HISTORY_FORMAT_VERSION),
  composerId: idSchema,
  id: idSchema,
  runId: idSchema.optional(),
  workingDirectory: z.string().min(1),
  shell: z.enum(["bash", "powershell"]),
  command: z.string().min(1).max(TERMINAL_JOB_COMMAND_LIMIT).optional(),
  status: z.enum(["success", "failed"]),
  exitCode: z.int().optional(),
  output: z.string().max(TERMINAL_JOB_READ_LIMIT),
});

function resultFile(name: string): boolean {
  return name.endsWith(".json") && idSchema.safeParse(name.slice(0, -5)).success;
}

export class BackgroundCommandHistory {
  constructor(
    private readonly directory: string,
    private readonly reportError: () => void,
  ) {}

  save(record: TerminalRecord, data: string, runId: string): BackgroundCommandSave | undefined {
    const parsedRunId = idSchema.safeParse(runId);
    const command =
      record.command?.length && record.command.length <= TERMINAL_JOB_COMMAND_LIMIT
        ? record.command
        : undefined;
    try {
      const directory = this.sessionDirectory(record.composerId, true);
      if (!directory || !idSchema.safeParse(record.id).success) return;
      const name = record.id + ".json";
      const target = join(directory, name);
      const { composerId, id, workingDirectory, shell, status, exitCode } = record;
      const stored = {
        formatVersion: TERMINAL_HISTORY_FORMAT_VERSION,
        composerId,
        id,
        runId: parsedRunId.data,
        workingDirectory,
        shell,
        status,
        exitCode,
        command,
        output: stripVTControlCharacters(data).slice(-TERMINAL_JOB_READ_LIMIT).toWellFormed(),
      };
      writeStorageAtomic(target, JSON.stringify(stored), 0o600);
    } catch {
      this.reportError();
      return;
    }
    return {
      runId: command ? parsedRunId.data : undefined,
      evicted: this.prune(record.composerId, record.id),
    };
  }

  private files(directory: string): { name: string; time: number }[] {
    return readdirSync(directory, { withFileTypes: true })
      .flatMap((entry) => {
        if (!entry.isFile() || !resultFile(entry.name)) return [];
        const stat = lstatSync(join(directory, entry.name), { throwIfNoEntry: false });
        return stat ? [{ name: entry.name, time: stat.mtimeMs }] : [];
      })
      .sort((left, right) => left.time - right.time || left.name.localeCompare(right.name));
  }

  private prune(composerId: string, latestId: string): string[] {
    const evicted: string[] = [];
    try {
      const directory = this.sessionDirectory(composerId);
      if (!directory) return evicted;
      const others = this.files(directory).filter(({ name }) => name !== latestId + ".json");
      for (const { name } of others.slice(
        0,
        Math.max(0, others.length - TERMINAL_FINISHED_LIMIT + 1),
      )) {
        rmSync(join(directory, name), { force: true });
        evicted.push(name.slice(0, -5));
      }
    } catch {
      this.reportError();
    }
    return evicted;
  }

  list(composerId: string): TerminalRecord[] {
    try {
      const directory = this.sessionDirectory(composerId);
      if (!directory) return [];
      return this.files(directory)
        .slice(-TERMINAL_FINISHED_LIMIT)
        .flatMap(({ name }) => {
          const saved = this.readRecord(composerId, name.slice(0, -5), directory);
          return saved ? [saved.record] : [];
        });
    } catch {
      this.reportError();
      return [];
    }
  }

  read(composerId: string, id: string): SavedBackgroundCommand | undefined {
    try {
      const directory = this.sessionDirectory(composerId);
      if (directory) return this.readRecord(composerId, id, directory);
    } catch {
      this.reportError();
    }
  }

  private readRecord(
    composerId: string,
    id: string,
    directory: string,
  ): SavedBackgroundCommand | undefined {
    if (!idSchema.safeParse(id).success) return;
    try {
      const path = join(directory, id + ".json");
      const file = lstatSync(path, { throwIfNoEntry: false });
      if (
        !file?.isFile() ||
        file.size > (TERMINAL_JOB_READ_LIMIT + TERMINAL_JOB_COMMAND_LIMIT) * 6 + 64 * 1024
      )
        return;
      const parsed = resultSchema.safeParse(parseStoredJson(readStoredText(path)));
      if (!parsed.success) return;
      const { formatVersion: _version, output, ...record } = parsed.data;
      if (record.composerId !== composerId || record.id !== id) return;
      return {
        record: { ...record, source: "agent", saved: true },
        data: stripVTControlCharacters(output),
      };
    } catch {
      this.reportError();
    }
  }

  remove(composerId: string): void {
    try {
      const directory = this.sessionDirectory(composerId);
      if (!directory) return;
      for (const name of readdirSync(directory)) {
        if (resultFile(name) || (name.endsWith(".tmp") && resultFile(name.slice(0, -4))))
          rmSync(join(directory, name), { force: true });
      }
      if (!readdirSync(directory).length) rmdirSync(directory);
    } catch {
      this.reportError();
      throw new Error("无法清理后台命令输出。请重试。");
    }
  }

  private sessionDirectory(composerId: string, create = false): string | undefined {
    if (!idSchema.safeParse(composerId).success) return;
    if (create) mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (!lstatSync(this.directory, { throwIfNoEntry: false })?.isDirectory()) return;
    const directory = join(this.directory, composerId);
    if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) return directory;
  }
}
