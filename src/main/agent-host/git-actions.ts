// @env node
import { randomUUID } from "node:crypto";

import type {
  GitBranchOptions,
  GitBranchRequest,
  GitCommitPreview,
  GitCommitResult,
  GitPatchSelection,
  GitPullRequestDraft,
  GitPullRequestPreview,
  GitPushPreview,
  GitPushResult,
  GitStageSelection,
} from "@shared/contract";

import {
  previewGitPush,
  pushGitBranch,
  readGitBranches,
  switchGitBranch,
} from "../workspace/git-branch-actions";
import { captureGitSnapshot } from "../workspace/git-changes";
import {
  applyGitCommit,
  gitActionError,
  previewGitCommit,
  stageGitSelection,
} from "../workspace/git-index-actions";
import { createGitPullRequest, previewGitPullRequest } from "../workspace/git-pull-request";
import type { GitWorktree } from "../workspace/types";
import { recordGoalCommit } from "./goals";
import type { SessionStore } from "./session-store";
import type { GitBranchAction, GitBranchOperation, GitCommitOperation } from "./types";

export class GitActions {
  private gitCommit?: GitCommitOperation;
  private gitBranchOperation?: GitBranchOperation;
  private gitBranchPreviewRequest = 0;
  private commitPreviewRequest = 0;

  constructor(
    private readonly store: SessionStore,
    private readonly gitActionDirectory: (id: string) => string,
    private readonly checkGitActionSession: (id: string, directory: string) => void,
    private readonly withSelection: <Result>(operation: () => Promise<Result>) => Promise<Result>,
    private readonly sendSessions: () => void,
  ) {}

  private invalidateCommit(): void {
    this.gitCommit = undefined;
    this.commitPreviewRequest++;
  }

  invalidate(): void {
    this.invalidateCommit();
    this.gitBranchOperation = undefined;
    this.gitBranchPreviewRequest++;
  }

  private async prepareGitBranchAction<Preview>(
    composerId: string,
    prepare: (directory: string) => Promise<{ action: GitBranchAction; preview: Preview }>,
  ): Promise<Preview & { token: string }> {
    const directory = this.gitActionDirectory(composerId);
    const request = ++this.gitBranchPreviewRequest;
    this.gitBranchOperation = undefined;
    try {
      const { action, preview } = await prepare(directory);
      if (
        this.gitActionDirectory(composerId) !== directory ||
        request !== this.gitBranchPreviewRequest
      )
        throw new Error("Git 操作预览已失效，请重新加载。");
      const token = randomUUID();
      this.gitBranchOperation = { ...action, composerId, directory, token };
      return { ...preview, token };
    } catch (error) {
      throw gitActionError(error);
    }
  }

  private async applyGitBranchAction<Kind extends GitBranchAction["kind"], Result>(
    composerId: string,
    token: string,
    kind: Kind,
    apply: (
      directory: string,
      operation: Extract<GitBranchOperation, { kind: Kind }>,
      assertCurrent: () => void,
    ) => Promise<Result>,
  ): Promise<Result> {
    const directory = this.gitActionDirectory(composerId);
    const operation = this.gitBranchOperation;
    if (
      !operation ||
      operation.composerId !== composerId ||
      operation.directory !== directory ||
      operation.token !== token ||
      operation.kind !== kind
    )
      throw new Error("Git 操作预览已失效，请重新加载。");
    this.gitBranchOperation = undefined;
    return this.withSelection(() =>
      apply(directory, operation as Extract<GitBranchOperation, { kind: Kind }>, () =>
        this.checkGitActionSession(composerId, directory),
      ),
    );
  }

  async gitBranches(composerId: string): Promise<GitBranchOptions> {
    return this.prepareGitBranchAction(composerId, async (directory) => {
      const { plan, options } = await readGitBranches(directory);
      return { action: { kind: "branch", plan }, preview: options };
    });
  }

  async switchGitBranch(
    composerId: string,
    token: string,
    request: GitBranchRequest,
  ): Promise<void> {
    await this.applyGitBranchAction(
      composerId,
      token,
      "branch",
      (directory, { plan }, assertCurrent) =>
        switchGitBranch(directory, plan, request, assertCurrent),
    );
    this.invalidateCommit();
  }

  async previewGitPush(composerId: string): Promise<GitPushPreview> {
    return this.prepareGitBranchAction(composerId, async (directory) => {
      const { plan, preview } = await previewGitPush(directory);
      return { action: { kind: "push", plan }, preview };
    });
  }

  async pushGit(composerId: string, token: string): Promise<GitPushResult> {
    return this.applyGitBranchAction(
      composerId,
      token,
      "push",
      (directory, { plan }, assertCurrent) => pushGitBranch(directory, plan, assertCurrent),
    );
  }

  async previewGitPullRequest(
    composerId: string,
    task: () => string | undefined,
  ): Promise<GitPullRequestPreview> {
    return this.prepareGitBranchAction(composerId, async (directory) => {
      const { plan, preview } = await previewGitPullRequest(directory, task());
      return { action: { kind: "pull-request", plan }, preview };
    });
  }

  async createGitPullRequest(
    composerId: string,
    token: string,
    draft: GitPullRequestDraft,
  ): Promise<string> {
    return this.applyGitBranchAction(
      composerId,
      token,
      "pull-request",
      (directory, { plan }, assertCurrent) =>
        createGitPullRequest(directory, plan, draft, assertCurrent),
    );
  }

  private async gitActionSnapshot(directory: string): Promise<GitWorktree> {
    const snapshot = await captureGitSnapshot(directory);
    if (!snapshot || !("root" in snapshot)) throw new Error("无法读取 Git 变更");
    return snapshot;
  }

  async stageGit(composerId: string, selection: GitStageSelection): Promise<void> {
    const directory = this.gitActionDirectory(composerId);
    return this.withSelection(async () => {
      const snapshot = await this.gitActionSnapshot(directory);
      await stageGitSelection(directory, snapshot, selection, () =>
        this.checkGitActionSession(composerId, directory),
      );
      this.invalidateCommit();
    });
  }

  async previewGitCommit(
    composerId: string,
    selections: GitPatchSelection[],
  ): Promise<GitCommitPreview> {
    const directory = this.gitActionDirectory(composerId);
    this.invalidateCommit();
    const request = this.commitPreviewRequest;
    try {
      const snapshot = await this.gitActionSnapshot(directory);
      const { plan, branch, patch } = await previewGitCommit(directory, snapshot, selections);
      if (
        request !== this.commitPreviewRequest ||
        this.gitActionDirectory(composerId) !== directory
      )
        throw new Error("Git 变更已更新，请重新查看差异。");
      const token = randomUUID();
      const task = this.store.getMeta(composerId)?.lastTask;
      const goalTaskId =
        task?.goalId && !this.store.checkpoint(composerId) ? task.taskId : undefined;
      this.gitCommit = { composerId, directory, token, plan, goalTaskId };
      return { token, branch, patch };
    } catch (error) {
      throw gitActionError(error);
    }
  }

  async commitGit(composerId: string, token: string, message: string): Promise<GitCommitResult> {
    const directory = this.gitActionDirectory(composerId);
    const operation = this.gitCommit;
    if (
      !operation ||
      operation.composerId !== composerId ||
      operation.token !== token ||
      operation.directory !== directory
    )
      throw new Error("Git 分支或暂存区已变更，请重新预览提交。");
    this.invalidateCommit();
    return this.withSelection(async () => {
      const snapshot = await this.gitActionSnapshot(directory);
      if (snapshot.root !== operation.plan.root)
        throw new Error("Git 分支或暂存区已变更，请重新预览提交。");
      const result = await applyGitCommit(operation.plan, message, () =>
        this.checkGitActionSession(composerId, directory),
      );
      if (operation.goalTaskId) {
        try {
          if (
            await recordGoalCommit(
              this.store,
              composerId,
              operation.goalTaskId,
              directory,
              snapshot.root,
              result.commit,
            )
          )
            this.sendSessions();
        } catch {
          console.warn("[goal] 无法保留提交证据。");
        }
      }
      return result;
    });
  }
}
