// @env node
import { lstatSync, mkdirSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  VERIFICATION_KINDS,
  type RunRef,
  type VerificationResult,
  type VerificationRun,
} from "../../shared/contract";
import { writeStorageAtomic } from "../storage-format";
import {
  RECENT_VERIFICATION_LIMIT,
  VERIFICATION_READ_ERROR,
  VERIFICATION_RECORD_ID,
  VERIFICATION_RECORD_NAME,
  VERIFICATION_SAVE_ERROR,
  VERIFICATION_SNAPSHOT_NAMES,
} from "./constants";
import type { VerificationHistoryRead, VerificationHistorySession } from "./types";

export function verificationIoCode(error: unknown): string | undefined {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" && /^(?:E[A-Z0-9_]{2,29}|INVALID_RECORD)$/.test(code)
    ? code
    : undefined;
}

function summary({
  output: _output,
  truncated: _truncated,
  ...run
}: VerificationResult): VerificationRun {
  return run;
}

function recover(result: VerificationResult): VerificationResult {
  if (result.status === "running" || result.status === "stopping") {
    return { ...result, status: "interrupted", revision: result.revision + 1 };
  }
  return result;
}

export class VerificationHistory {
  private readonly sessions = new Map<string, VerificationHistorySession>();

  constructor(private readonly directory: string) {}

  private session(id: string): VerificationHistorySession {
    const cached = this.sessions.get(id);
    if (cached) return cached;
    const session: VerificationHistorySession = { runs: new Map(), unsaved: new Map() };
    this.sessions.set(id, session);
    return session;
  }

  private async readSnapshot(
    path: string,
    { sessionId, runId }: RunRef,
  ): Promise<VerificationHistoryRead> {
    try {
      const run = JSON.parse(await readFile(path, "utf8")) as VerificationResult;
      if (
        run?.sessionId === sessionId &&
        run.runId === runId &&
        typeof run.output === "string" &&
        typeof run.task?.taskId === "string" &&
        typeof run.workingDirectory === "string" &&
        typeof run.command === "string" &&
        VERIFICATION_KINDS.includes(run.kind) &&
        ["running", "stopping", "success", "failed", "stopped", "interrupted"].includes(
          run.status,
        ) &&
        Number.isFinite(run.startedAt) &&
        Number.isFinite(run.durationMs) &&
        Number.isSafeInteger(run.revision) &&
        run.revision >= 0 &&
        (run.exitCode === null || Number.isSafeInteger(run.exitCode))
      ) {
        run.outputIssueCode = verificationIoCode({ code: run.outputIssueCode });
        if (!run.outputIssueCode) delete run.outputIssueCode;
        return { result: run };
      }
      return { errorCode: "INVALID_RECORD" };
    } catch (error) {
      const code = verificationIoCode(error);
      return code === "ENOENT" ? {} : { errorCode: code ?? "INVALID_RECORD" };
    }
  }

  private async read(ref: RunRef, names?: Set<string>): Promise<VerificationHistoryRead> {
    const { sessionId, runId } = ref;
    if (!VERIFICATION_RECORD_ID.test(sessionId) || !VERIFICATION_RECORD_ID.test(runId)) return {};
    const [primary, ...alternatives] = await Promise.all(
      VERIFICATION_SNAPSHOT_NAMES.map(async (suffix): Promise<VerificationHistoryRead> => {
        const filename = runId + suffix;
        return names && !names.has(filename)
          ? {}
          : this.readSnapshot(join(this.directory, sessionId, filename), ref);
      }),
    );
    let result = primary.result;
    for (const candidate of alternatives) {
      if (candidate.result && (!result || candidate.result.revision > result.revision))
        result = candidate.result;
    }
    const errorCode =
      primary.errorCode ?? alternatives.find((candidate) => candidate.errorCode)?.errorCode;
    if (!result) return { errorCode };
    if (primary.errorCode) {
      return {
        result: { ...result, outputIssue: "read-failed", outputIssueCode: primary.errorCode },
      };
    }
    if (result !== primary.result) {
      return {
        result: {
          ...result,
          saveError: VERIFICATION_SAVE_ERROR,
          outputIssue: "save-failed",
        },
      };
    }
    return { result };
  }

  private async load(id: string, session: VerificationHistorySession): Promise<void> {
    const entries = await readdir(join(this.directory, id), { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return [];
      },
    );
    const names = new Set(entries.filter((entry) => entry.isFile()).map(({ name }) => name));
    const runIds = new Set<string>();
    for (const name of names) {
      const runId = VERIFICATION_RECORD_NAME.exec(name)?.[1];
      if (runId) runIds.add(runId);
    }
    for (const runId of runIds) {
      if (session.runs.has(runId)) continue;
      const { result: run } = await this.read({ sessionId: id, runId }, names);
      if (run && !session.runs.has(runId)) session.runs.set(runId, summary(recover(run)));
    }
  }

  async list(id: string): Promise<VerificationRun[]> {
    const session = this.session(id);
    session.load ??= this.load(id, session).catch((error: unknown) => {
      session.load = undefined;
      throw error;
    });
    await session.load;
    return [...session.runs.values()].sort((a, b) => b.startedAt - a.startedAt);
  }

  async recent(include?: (id: string) => boolean): Promise<VerificationRun[]> {
    const entries = await readdir(this.directory, { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return [];
      },
    );
    const ids = [
      ...new Set([
        ...this.sessions.keys(),
        ...entries
          .filter((entry) => entry.isDirectory() && /^[a-f\d-]{36}$/i.test(entry.name))
          .map((entry) => entry.name),
      ]),
    ];
    const recent: VerificationRun[] = [];
    const active: VerificationRun[] = [];
    for (let offset = 0; offset < ids.length; offset += 8) {
      const histories = await Promise.all(
        ids
          .slice(offset, offset + 8)
          .filter((id) => !include || include(id))
          .map((id) => this.list(id)),
      );
      for (const run of histories.flat()) {
        if (run.status === "running" || run.status === "stopping") active.push(run);
        else recent.push(run);
      }
      recent.sort((a, b) => b.startedAt - a.startedAt).splice(RECENT_VERIFICATION_LIMIT);
    }
    return [...active, ...recent];
  }

  async get(ref: RunRef): Promise<VerificationResult | undefined> {
    const { sessionId, runId } = ref;
    const session = this.session(sessionId);
    const unsaved = session.unsaved.get(runId);
    if (unsaved) return unsaved;
    const { result: run, errorCode } = await this.read(ref);
    if (this.sessions.get(sessionId) !== session) return;
    const latest = session.unsaved.get(runId);
    if (latest) return latest;
    const current = session.runs.get(runId);
    if (run) return current?.status === run.status ? run : recover(run);
    if (!errorCode) return;
    if (!current) throw new Error(VERIFICATION_READ_ERROR);
    return { ...current, output: "", outputIssue: "read-failed", outputIssueCode: errorCode };
  }

  save(result: VerificationResult): void {
    const directory = join(this.directory, result.sessionId);
    const path = join(directory, result.runId + ".json");
    mkdirSync(directory, { recursive: true });
    writeStorageAtomic(path, JSON.stringify(result));
    const session = this.session(result.sessionId);
    session.runs.set(result.runId, summary(result));
    if (session.unsaved.delete(result.runId)) {
      try {
        rmSync(path + ".recovery", { force: true });
        rmSync(path + ".recovery.tmp", { force: true });
      } catch {
        // An older recovery snapshot cannot replace a newer result.
      }
    }
  }

  remember(result: VerificationResult): void {
    const session = this.session(result.sessionId);
    session.runs.set(result.runId, summary(result));
    session.unsaved.set(result.runId, result);
    try {
      const directory = join(this.directory, result.sessionId);
      mkdirSync(directory, { recursive: true });
      writeStorageAtomic(join(directory, result.runId + ".json.recovery"), JSON.stringify(result));
    } catch {
      // Keep the in-memory result and any readable snapshots when storage is unavailable.
    }
  }

  remove(sessionId: string): void {
    this.sessions.delete(sessionId);
    if (!VERIFICATION_RECORD_ID.test(sessionId)) return;
    const directory = join(this.directory, sessionId);
    if (
      lstatSync(this.directory, { throwIfNoEntry: false })?.isDirectory() &&
      lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()
    ) {
      for (const name of readdirSync(directory)) {
        if (VERIFICATION_RECORD_NAME.test(name)) rmSync(join(directory, name), { force: true });
      }
      if (!readdirSync(directory).length) rmdirSync(directory);
    }
  }
}
