// @env node
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { RunRef, VerificationResult, VerificationRun } from "@shared/contract";

import { RECENT_VERIFICATION_LIMIT } from "./constants";
import type { VerificationHistorySession } from "./types";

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

  private async read({ sessionId, runId }: RunRef): Promise<VerificationResult | undefined> {
    if (!/^[a-f0-9-]{36}$/i.test(runId)) return;
    try {
      const text = await readFile(join(this.directory, sessionId, runId + ".json"), "utf8");
      const run = JSON.parse(text) as VerificationResult;
      if (run?.sessionId === sessionId && run.runId === runId && typeof run.output === "string")
        return run;
    } catch {
      // A damaged run record does not hide the rest of the session history.
    }
  }

  private async load(id: string, session: VerificationHistorySession): Promise<void> {
    const entries = await readdir(join(this.directory, id), { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return [];
      },
    );
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const runId = entry.name.slice(0, -5);
      if (session.runs.has(runId)) continue;
      const run = await this.read({ sessionId: id, runId });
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

  async recent(): Promise<VerificationRun[]> {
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
      const histories = await Promise.all(ids.slice(offset, offset + 8).map((id) => this.list(id)));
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
    let run = session.unsaved.get(runId);
    if (run) return run;
    run = await this.read(ref);
    if (this.sessions.get(sessionId) !== session) return;
    const current = session.runs.get(runId);
    return (
      session.unsaved.get(runId) ?? (run && (current?.status === run.status ? run : recover(run)))
    );
  }

  save(result: VerificationResult): void {
    const directory = join(this.directory, result.sessionId);
    const path = join(directory, result.runId + ".json");
    const temporary = path + ".tmp";
    mkdirSync(directory, { recursive: true });
    writeFileSync(temporary, JSON.stringify(result), { encoding: "utf8", flush: true });
    renameSync(temporary, path);
    const session = this.session(result.sessionId);
    session.runs.set(result.runId, summary(result));
    session.unsaved.delete(result.runId);
  }

  remember(result: VerificationResult): void {
    const session = this.session(result.sessionId);
    session.runs.set(result.runId, summary(result));
    session.unsaved.set(result.runId, result);
  }

  remove(sessionId: string): void {
    const directory = join(this.directory, sessionId);
    if (existsSync(directory)) {
      for (const name of readdirSync(directory)) {
        if (/^[a-f0-9-]{36}\.json(?:\.tmp)?$/i.test(name))
          rmSync(join(directory, name), { force: true });
      }
      rmdirSync(directory);
    }
    this.sessions.delete(sessionId);
  }
}
