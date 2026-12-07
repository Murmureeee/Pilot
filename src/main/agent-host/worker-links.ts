// @env node
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";

import type { ManagedWorktree, SessionMeta } from "../../shared/contract";
import type { WorkerSessionLink } from "../../shared/workers";
import { readGit } from "../workspace/git";
import { readGitBranchState } from "../workspace/git-branch-actions";
import { verifyLinkedWorktree } from "../workspace/git-worktrees";
import { sameProjectPath } from "./session-relocation";
import type { SessionStore } from "./session-store";
import type { WorkerSessionRecord } from "./types";

export function workerWouldCycle(
  parents: ReadonlyMap<string, string>,
  parentId: string,
  workerId: string,
): boolean {
  for (let id: string | undefined = parentId; id; id = parents.get(id)) {
    if (id === workerId) return true;
  }
  return false;
}

export function workerLink(
  parent: SessionMeta,
  worker: SessionMeta,
  worktree: ManagedWorktree,
  assignment: string,
): WorkerSessionRecord {
  const now = Date.now();
  return {
    id: randomUUID(),
    parentSessionId: parent.id,
    parentTitle: parent.title,
    workerSessionId: worker.id,
    workerTitle: worker.title,
    projectDirectory: worktree.projectDirectory,
    workingDirectory: worktree.directory,
    worktreeId: worktree.id,
    branch: worktree.branch,
    baseBranch: worktree.baseBranch,
    baseCommit: worktree.baseCommit,
    assignment,
    createdAt: now,
    updatedAt: now,
  };
}

export async function checkWorkerWorktree(worktree: ManagedWorktree): Promise<string> {
  await verifyLinkedWorktree(worktree);
  const { root, ref, commit } = await readGitBranchState(worktree.directory);
  if (
    !sameProjectPath(root, worktree.directory) ||
    ref !== `refs/heads/${worktree.branch}` ||
    !commit
  )
    throw new Error("工作会话的工作树或分支已变更。");
  return commit;
}

export async function workerWorktreeState(
  store: SessionStore,
  link: WorkerSessionRecord,
): Promise<WorkerSessionLink["worktreeState"]> {
  const tree = store.worktreeAt(link.workingDirectory);
  if (!tree || tree.id !== link.worktreeId || tree.projectDirectory !== link.projectDirectory)
    return "unavailable";
  if (tree.removed) return "removed";
  try {
    await checkWorkerWorktree(tree);
    return tree.branch === link.branch ? "available" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function rollBackWorkerWorktree(tree: ManagedWorktree): Promise<boolean> {
  try {
    if (existsSync(tree.directory)) {
      if ((await checkWorkerWorktree(tree)) !== tree.baseCommit) return false;
      await readGit(tree.projectDirectory, ["worktree", "remove", "--", tree.directory]);
    }
    await readGit(tree.projectDirectory, [
      "update-ref",
      "-d",
      `refs/heads/${tree.branch}`,
      tree.baseCommit,
    ]);
    return true;
  } catch {
    return false;
  }
}
