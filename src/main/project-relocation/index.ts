// @env node
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { isAbsolute, relative } from "node:path";

import type { ProjectRelocationPreview } from "../../shared/project-relocation";
import type { SessionStore } from "../agent-host/session-store";
import { GIT_OBJECT_ID } from "../workspace/constants";
import { readGit } from "../workspace/git";
import { verifyLinkedWorktree } from "../workspace/git-worktrees";
import { normalizeWorkingDirectory } from "../workspace/paths";
import { RELOCATION_BLOCKED, RELOCATION_SOURCE_AVAILABLE, RELOCATION_STALE } from "./constants";
import type { RelocationPlan } from "./types";

function directoryKey(path: string): string {
  const stats = statSync(path, { bigint: true });
  if (!stats.isDirectory()) throw new Error(RELOCATION_STALE);
  return `${stats.dev}:${stats.ino}:${stats.birthtimeNs}`;
}

function recordsKey(records: ReturnType<SessionStore["relocationRecords"]>): string {
  return JSON.stringify({
    sessions: records.sessions.map(({ id }) => id).sort(),
    drafts: records.drafts.map(({ id }) => id).sort(),
    worktrees: records.worktrees.slice().sort((left, right) => left.id.localeCompare(right.id)),
    sourceRecent: records.sourceRecent,
  });
}

function hasTargetConflict(records: ReturnType<SessionStore["relocationRecords"]>): boolean {
  return Boolean(
    records.targetSessions.length || records.targetDrafts.length || records.targetWorktrees.length,
  );
}

export class ProjectRelocation {
  private latestId?: string;
  private pending?: RelocationPlan;

  constructor(
    private readonly store: SessionStore,
    private readonly hasActiveWork: (directories: readonly string[]) => boolean,
  ) {}

  canRelocate(source: string): boolean {
    if (!isAbsolute(source) || !this.store.hasProject(source)) return false;
    try {
      return !statSync(source).isDirectory();
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      return code === "ENOENT" || code === "ENOTDIR";
    }
  }

  async preview(source: string, destination: string): Promise<ProjectRelocationPreview> {
    const id = randomUUID();
    this.latestId = id;
    this.pending = undefined;
    const canonical = normalizeWorkingDirectory(destination);
    const pending = await this.inspect(id, source, canonical);
    if (this.latestId !== id) throw new Error(RELOCATION_STALE);
    this.pending = pending;
    return pending.preview;
  }

  cancel(id: string): void {
    if (this.latestId !== id) return;
    this.latestId = undefined;
    this.pending = undefined;
  }

  async confirm(id: string): Promise<{ source: string; destination: string }> {
    const pending = this.pending;
    if (pending?.preview.id !== id) throw new Error(RELOCATION_STALE);
    const { source, destination, blocked } = pending.preview;
    if (blocked) throw new Error(RELOCATION_BLOCKED[blocked]);
    const current = await this.inspect(id, source, destination);
    if (this.pending !== pending) throw new Error(RELOCATION_STALE);
    if (current.preview.blocked) throw new Error(RELOCATION_BLOCKED[current.preview.blocked]);
    if (
      current.recordsKey !== pending.recordsKey ||
      current.directoryKey !== pending.directoryKey ||
      current.preview.worktrees.some(({ id: worktreeId, status }, index) => {
        const previous = pending.preview.worktrees[index];
        return previous?.id !== worktreeId || previous.status !== status;
      })
    )
      throw new Error(RELOCATION_STALE);
    const verified = current.preview.worktrees.flatMap(({ id: worktreeId, status }) =>
      status === "verified" ? [worktreeId] : [],
    );
    this.store.relocateProject(source, destination, verified);
    this.cancel(id);
    return { source, destination };
  }

  private async inspect(id: string, source: string, destination: string): Promise<RelocationPlan> {
    if (!this.canRelocate(source)) throw new Error(RELOCATION_SOURCE_AVAILABLE);
    if (
      relative(source, destination) === "" ||
      normalizeWorkingDirectory(destination) !== destination
    )
      throw new Error(RELOCATION_STALE);
    const initialDirectory = directoryKey(destination);
    const records = this.store.relocationRecords(source, destination);
    const initialRecords = recordsKey(records);
    const directories = [
      source,
      destination,
      ...records.worktrees.map(({ directory }) => directory),
    ];
    const worktreeChecks = Promise.all(
      records.worktrees.map(async (worktree) => {
        const verified = await verifyLinkedWorktree({
          ...worktree,
          projectDirectory: destination,
        }).then(
          () => true,
          () => false,
        );
        return {
          id: worktree.id,
          directory: worktree.directory,
          status: verified ? ("verified" as const) : ("unverified" as const),
        };
      }),
    );
    const [worktrees, matchesRepository] = await Promise.all([
      worktreeChecks,
      this.matchesRepository(source, destination, records),
    ]);
    const current = this.store.relocationRecords(source, destination);
    if (
      !this.canRelocate(source) ||
      normalizeWorkingDirectory(destination) !== destination ||
      directoryKey(destination) !== initialDirectory ||
      recordsKey(current) !== initialRecords
    )
      throw new Error(RELOCATION_STALE);
    const blocked = hasTargetConflict(current)
      ? "target-conflict"
      : this.hasActiveWork(directories)
        ? "running"
        : !matchesRepository
          ? "repository"
          : undefined;
    return {
      recordsKey: initialRecords,
      directoryKey: initialDirectory,
      preview: {
        id,
        source,
        destination,
        sessionCount: records.sessions.length,
        draftCount: records.drafts.length,
        worktrees,
        conflictSessionCount: current.targetSessions.length,
        conflictDraftCount: current.targetDrafts.length,
        blocked,
      },
    };
  }

  private async matchesRepository(
    source: string,
    destination: string,
    records: ReturnType<SessionStore["relocationRecords"]>,
  ): Promise<boolean> {
    const commits = new Set<string>();
    const add = (head: string | undefined): void => {
      if (head && GIT_OBJECT_ID.test(head)) commits.add(head);
    };
    for (const { id } of records.sessions) {
      const checkpoint = this.store.checkpoint(id);
      const baseline = checkpoint?.gitBaseline;
      if (checkpoint?.workingDirectory === source && baseline && "head" in baseline)
        add(baseline.head);
      const saved = this.store.lastGitChanges(id);
      const snapshot = saved?.checkpoint?.snapshot ?? saved?.snapshot;
      if (saved?.workingDirectory === source && snapshot && "head" in snapshot) add(snapshot.head);
      for (const { workingDirectory, workspace } of this.store.messageHistory(id).tasks) {
        if (workingDirectory === source && workspace.kind === "git") add(workspace.snapshot.head);
      }
    }
    for (const { baseCommit } of records.worktrees) add(baseCommit);
    if (!commits.size) return true;
    try {
      const matches = await readGit(destination, ["cat-file", "--batch-check=%(objecttype)"], {
        input: Buffer.from([...commits].join("\n") + "\n"),
      });
      return matches.split(/\r?\n/).includes("commit");
    } catch {
      return false;
    }
  }
}
