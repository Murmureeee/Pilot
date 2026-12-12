// @env node
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { relative } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type {
  GitWorktreeOptions,
  GitWorktreeRemainder,
  ManagedWorktree,
  SessionMeta,
} from "@shared/contract";

import {
  WORKER_ASSIGNMENT_LIMIT,
  type WorkerSessionEvidence,
  type WorkerSessionLink,
  type WorkerSessionPreview,
  type WorkerSessionRequest,
} from "../../shared/workers";
import type { VerificationManager } from "../verification";
import { WORKTREE_UNAVAILABLE } from "../workspace/constants";
import { readGit } from "../workspace/git";
import { gitActionError } from "../workspace/git-index-actions";
import { sameGitFile } from "../workspace/git-review-files";
import {
  createGitWorktree,
  inspectGitWorktree,
  planNewWorktree,
  readWorktreeOptions,
} from "../workspace/git-worktrees";
import { MAX_CONCURRENT_WORKTREE_PROBES } from "./constants";
import { sameProjectPath } from "./session-relocation";
import type { SessionStore } from "./session-store";
import type { WorkerPreviewState } from "./types";
import {
  checkWorkerWorktree,
  rollBackWorkerWorktree,
  workerLink,
  workerWorktreeState,
  workerWouldCycle,
} from "./worker-links";

export class WorktreeSessions {
  private workerPreview?: WorkerPreviewState;
  private workerPreviewRequest = 0;

  constructor(
    private readonly store: SessionStore,
    private readonly worktreesDir: string | undefined,
    private readonly worktreeProject: (id: string) => Promise<string>,
    private readonly workerParent: (
      id: string,
      expected?: string,
    ) => SessionMeta & { workingDirectory: string },
    private readonly isDeleting: (id: string) => boolean,
  ) {}

  async managedWorktree(composerId: string, id: string): Promise<ManagedWorktree> {
    const root = await this.worktreeProject(composerId);
    const worktree = this.store
      .projectWorktrees(root)
      .find((record) => record.id === id && !record.removed);
    const { worktreesDir } = this;
    if (
      !worktree ||
      !worktreesDir ||
      !existsSync(worktreesDir) ||
      relative(realpathSync.native(worktreesDir), worktree.directory) !== worktree.id
    )
      throw new Error(WORKTREE_UNAVAILABLE);
    return worktree;
  }

  async options(composerId: string): Promise<GitWorktreeOptions> {
    try {
      const root = await this.worktreeProject(composerId);
      return await readWorktreeOptions(
        root,
        this.store.projectWorktrees(root).filter(({ removed }) => !removed),
      );
    } catch (error) {
      throw gitActionError(error);
    }
  }

  private workerParents(): ReadonlyMap<string, string> {
    return new Map(
      this.store.workerLinks().map((link) => [link.workerSessionId, link.parentSessionId]),
    );
  }

  private validateWorkerAttachment(
    parent: SessionMeta,
    worker: SessionMeta,
    tree: ManagedWorktree,
    parents = this.workerParents(),
  ): void {
    if (parents.has(worker.id) || workerWouldCycle(parents, parent.id, worker.id))
      throw new Error("此会话已有父会话或会形成循环关联。");
    if (
      worker.archived ||
      worker.standalone ||
      this.isDeleting(worker.id) ||
      !worker.workingDirectory ||
      worker.workingDirectory !== tree.directory ||
      tree.directory === parent.workingDirectory
    )
      throw new Error("请选择同一项目下位于其他工作树的会话。");
  }

  private workerConflicts(tree: ManagedWorktree, exclude?: string): SessionMeta[] {
    return this.store
      .list()
      .filter(
        (meta) =>
          meta.id !== exclude &&
          !meta.archived &&
          (meta.workingDirectory === tree.directory ||
            (meta.worktree?.projectDirectory === tree.projectDirectory &&
              meta.worktree.branch === tree.branch)),
      );
  }

  async candidates(id: string): Promise<SessionMeta[]> {
    const parent = this.workerParent(id);
    const root = await this.worktreeProject(id);
    const parents = this.workerParents();
    const candidates = this.store.list().filter((worker) => {
      const tree = worker.worktree;
      if (!tree || tree.removed || tree.projectDirectory !== root) return false;
      try {
        this.validateWorkerAttachment(parent, worker, tree, parents);
        return true;
      } catch {
        return false;
      }
    });
    this.workerParent(id);
    return candidates;
  }

  invalidateWorker(): void {
    this.workerPreview = undefined;
    this.workerPreviewRequest++;
  }

  async previewWorker(id: string, input: WorkerSessionRequest): Promise<WorkerSessionPreview> {
    this.invalidateWorker();
    const generation = this.workerPreviewRequest;
    const parent = this.workerParent(id);
    const assignment = input.assignment.trim();
    if (!assignment || assignment.length > WORKER_ASSIGNMENT_LIMIT)
      throw new Error("请输入有效的工作分工。");
    const request = { ...input, assignment };
    const { store, worktreesDir } = this;
    const root = await this.worktreeProject(id);
    let tree: ManagedWorktree;
    let conflictingSessions: SessionMeta[];
    let blocked: WorkerSessionPreview["blocked"];
    if (request.kind === "create") {
      if (!worktreesDir) throw new Error(WORKTREE_UNAVAILABLE);
      tree = await planNewWorktree(root, worktreesDir, request.worktree);
      const options = await readWorktreeOptions(root, store.projectWorktrees(root));
      conflictingSessions = this.workerConflicts(tree);
      if (options.branches.some(({ name }) => name === tree.branch)) blocked = "branch-exists";
      else if (conflictingSessions.length) blocked = "worktree-conflict";
    } else {
      const worker = store.getMeta(request.workerSessionId);
      const found = store.worktreeAt(worker?.workingDirectory);
      if (!worker || !found || found.projectDirectory !== root)
        throw new Error("请选择同一项目下位于其他工作树的会话。");
      tree = await this.managedWorktree(id, found.id);
      this.validateWorkerAttachment(parent, worker, tree);
      await checkWorkerWorktree(tree);
      conflictingSessions = this.workerConflicts(tree, worker.id);
      if (
        store
          .workerLinks()
          .some((link) => link.worktreeId === tree.id && store.getMeta(link.workerSessionId))
      )
        blocked = "worktree-conflict";
    }
    const preview = { token: randomUUID(), request, worktree: tree, conflictingSessions, blocked };
    this.workerParent(id, parent.workingDirectory);
    if (generation !== this.workerPreviewRequest)
      throw new Error("工作会话预览已失效，请重新预览。");
    this.workerPreview = { parentSessionId: id, parentDirectory: parent.workingDirectory, preview };
    return preview;
  }

  async confirmWorker(id: string, token: string): Promise<WorkerSessionLink> {
    const parent = this.workerParent(id);
    const state = this.workerPreview;
    const stale = "工作会话预览已失效，请重新预览。";
    if (
      state?.parentSessionId !== id ||
      state.parentDirectory !== parent.workingDirectory ||
      state.preview.token !== token ||
      state.preview.blocked
    )
      throw new Error(stale);
    this.invalidateWorker();
    const { preview } = state;
    const { store } = this;
    const { worktree: tree, request } = preview;
    if ((await this.worktreeProject(id)) !== tree.projectDirectory) throw new Error(stale);
    if (request.kind === "attach") {
      const current = await this.managedWorktree(id, tree.id);
      if (!isDeepStrictEqual(current, tree)) throw new Error(stale);
      await checkWorkerWorktree(tree);
      this.workerParent(id);
      const worker = store.getMeta(request.workerSessionId);
      if (!worker) throw new Error(stale);
      this.validateWorkerAttachment(parent, worker, tree);
      const link = workerLink(parent, worker, tree, request.assignment);
      store.associateWorker(link);
      return { ...link, worktreeState: "available" };
    }

    const options = await readWorktreeOptions(
      tree.projectDirectory,
      store.projectWorktrees(tree.projectDirectory),
    );
    if (
      options.branches.some(({ name }) => name === tree.branch) ||
      this.workerConflicts(tree).length
    )
      throw new Error(stale);
    this.workerParent(id);
    store.saveWorktree(tree);
    let created = false;
    let link;
    try {
      await createGitWorktree(tree);
      created = true;
      await checkWorkerWorktree(tree);
      this.workerParent(id, parent.workingDirectory);
      const now = Date.now();
      const worker = {
        id: randomUUID(),
        title: "新会话",
        workingDirectory: tree.directory,
        createdAt: now,
        updatedAt: now,
      };
      link = workerLink(parent, worker, tree, request.assignment);
      store.associateWorker(link, worker);
    } catch (error) {
      if ((!created && !existsSync(tree.directory)) || (await rollBackWorkerWorktree(tree)))
        store.forgetWorktree(tree.id);
      throw error;
    }

    return { ...link, worktreeState: "available" };
  }

  async links(): Promise<WorkerSessionLink[]> {
    const { store } = this;
    const states = new Map<string, Promise<WorkerSessionLink["worktreeState"]>>();
    const links = store.workerLinks();
    const results: WorkerSessionLink[] = [];
    for (let start = 0; start < links.length; start += MAX_CONCURRENT_WORKTREE_PROBES) {
      const batch = links.slice(start, start + MAX_CONCURRENT_WORKTREE_PROBES);
      results.push(
        ...(await Promise.all(
          batch.map(async (link) => {
            const worktreeState = states.get(link.worktreeId) ?? workerWorktreeState(store, link);
            states.set(link.worktreeId, worktreeState);
            return {
              ...link,
              parentTitle: store.getMeta(link.parentSessionId)?.title ?? link.parentTitle,
              workerTitle: store.getMeta(link.workerSessionId)?.title ?? link.workerTitle,
              worktreeState: await worktreeState,
            };
          }),
        )),
      );
    }
    return results;
  }

  async evidence(
    id: string,
    linkId: string,
    verification: Pick<VerificationManager, "state">,
  ): Promise<WorkerSessionEvidence> {
    const { store } = this;
    const link = store
      .workerLinks()
      .find(
        (entry) =>
          entry.id === linkId && (entry.parentSessionId === id || entry.workerSessionId === id),
      );
    if (!link) throw new Error("找不到该工作会话关联。");
    const worker = store.getMeta(link.workerSessionId);
    if (!worker) return { files: [] };
    const saved = store
      .messageHistory(worker.id)
      .tasks.findLast((task) => task.workingDirectory === link.workingDirectory);
    const files =
      saved?.workspace.kind === "git" &&
      sameProjectPath(saved.workspace.snapshot.root, link.workingDirectory)
        ? saved.workspace.files.flatMap(({ path, before, after }) =>
            before !== undefined && after !== undefined && !sameGitFile(before, after)
              ? [{ path }]
              : [],
          )
        : [];
    const { runs } = await verification.state(worker.id, null);
    const summary = runs.find(
      (run) => run.sessionId === worker.id && run.workingDirectory === link.workingDirectory,
    );
    let hash = worker.goals
      ?.flatMap(({ commits }) => commits ?? [])
      .findLast(({ taskId }) => taskId === saved?.task.taskId)?.hash;
    if (!hash && (await workerWorktreeState(store, link)) === "available") {
      hash = await readGit(link.workingDirectory, [
        "rev-list",
        "-1",
        `${link.baseCommit}..refs/heads/${link.branch}`,
      ]).then(
        (value) => value.trim() || undefined,
        () => undefined,
      );
    }
    return {
      files,
      verification: summary,
      lastRunResult: worker.lastRunResult,
      ...(hash && { commit: { hash } }),
    };
  }

  async archiveRemainder(sessionId: string): Promise<GitWorktreeRemainder> {
    const { store } = this;
    const worktree = store.worktreeAt(store.getMeta(sessionId)?.workingDirectory);
    if (!worktree) throw new Error(WORKTREE_UNAVAILABLE);
    try {
      return (await inspectGitWorktree(worktree)).remainder;
    } catch {
      return { worktree, head: "", changes: [], omittedChanges: 0, commits: 0, unavailable: true };
    }
  }
}
