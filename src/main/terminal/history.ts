// @env node
import { lstatSync, mkdirSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import { z } from "zod";

import type { TerminalRecord } from "../../shared/contract";
import type { BackgroundCommandResult } from "../../shared/task-notifications";
import { parseStoredJson, readStoredText, writeStorageAtomic } from "../storage-format";
import {
  TERMINAL_FINISHED_LIMIT,
  TERMINAL_HISTORY_FORMAT_VERSION,
  TERMINAL_JOB_READ_LIMIT,
} from "./constants";
import type { TerminalEntry } from "./types";

const idSchema = z.uuid();
const resultSchema = z.object({
  formatVersion: z.literal(TERMINAL_HISTORY_FORMAT_VERSION),
  composerId: idSchema,
  id: idSchema,
  workingDirectory: z.string().min(1),
  shell: z.enum(["bash", "powershell"]),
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

  save(record: TerminalRecord, data: string): void {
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
        workingDirectory,
        shell,
        status,
        exitCode,
        output: stripVTControlCharacters(data).slice(-TERMINAL_JOB_READ_LIMIT).toWellFormed(),
      };
      writeStorageAtomic(target, JSON.stringify(stored), 0o600);

      const older = readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        if (!entry.isFile() || entry.name === name || !resultFile(entry.name)) return [];
        const path = join(directory, entry.name);
        const stat = lstatSync(path, { throwIfNoEntry: false });
        return stat ? [{ path, time: stat.mtimeMs }] : [];
      });
      older.sort((left, right) => right.time - left.time);
      for (const { path } of older.slice(TERMINAL_FINISHED_LIMIT - 1))
        rmSync(path, { force: true });
    } catch {
      this.reportError();
    }
  }

  read(
    composerId: string,
    command: BackgroundCommandResult,
  ): Pick<TerminalEntry, "record" | "data"> | undefined {
    try {
      const directory = this.sessionDirectory(composerId);
      if (!directory || !idSchema.safeParse(command.terminalId).success) return;
      const path = join(directory, command.terminalId + ".json");
      const file = lstatSync(path, { throwIfNoEntry: false });
      if (!file?.isFile() || file.size > TERMINAL_JOB_READ_LIMIT * 6 + 64 * 1024) return;
      const parsed = resultSchema.safeParse(parseStoredJson(readStoredText(path)));
      if (!parsed.success) return;
      const { formatVersion: _version, output, ...record } = parsed.data;
      if (
        record.composerId !== composerId ||
        record.id !== command.terminalId ||
        record.workingDirectory !== command.workingDirectory ||
        record.status !== command.result ||
        record.exitCode !== command.exitCode
      )
        return;
      return { record: { ...record, source: "agent" }, data: stripVTControlCharacters(output) };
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
