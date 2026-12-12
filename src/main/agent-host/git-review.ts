// @env node
import type {
  GitChangesView,
  GitComparisonDiffRequest,
  GitComparisonOptions,
  GitComparisonRequest,
  GitComparisonView,
  GitDiffContextPage,
  GitDiffContextRequest,
  GitDiffRequest,
  GitFileDiff,
  GitPatchRequest,
} from "@shared/contract";

import { EDITOR_LINE_UNAVAILABLE } from "../workspace/constants";
import { captureGitSnapshot, compareGitSnapshots } from "../workspace/git-changes";
import { describeGitCheckpoint } from "../workspace/git-checkpoint";
import {
  readGitComparison,
  readGitComparisonDiff,
  readGitComparisonOptions,
} from "../workspace/git-comparison";
import { GitDiffContextCache } from "../workspace/git-diff-context";
import { gitActionError } from "../workspace/git-index-actions";
import { displayGitPatch, readGitSelection } from "../workspace/git-patch";
import { exportGitPatch } from "../workspace/git-patch-export";
import {
  gitFileDiff,
  gitFilePath,
  readGitWorktreeFile,
  sameGitFile,
} from "../workspace/git-review-files";
import { textLines } from "../workspace/text-diff";
import type { GitCheckpointFile, GitSnapshot, GitTaskCheckpoint } from "../workspace/types";
import type { SavedGitChanges } from "./types";

export class GitReview {
  private readonly contexts = new GitDiffContextCache();

  constructor(
    private readonly getWorkingDirectory: () => string | undefined,
    private readonly checkScope: (id: string, expected?: string) => void,
    private readonly checkWorkspaceAvailable: (directory: string) => void,
    private readonly getGitChanges: (composerId: string) => Promise<GitChangesView | null>,
    private readonly savedChanges: (directory: string | undefined) => SavedGitChanges | undefined,
  ) {}

  private async gitDiffContext(
    composerId: string,
    request: GitDiffRequest,
  ): Promise<{
    snapshot: GitSnapshot;
    change: NonNullable<GitChangesView["changes"]>[number];
    saved?: SavedGitChanges;
  }> {
    if (request.live) {
      this.checkScope(composerId);
      const snapshot = await captureGitSnapshot(this.getWorkingDirectory());
      this.checkScope(composerId);
      const change = compareGitSnapshots(undefined, snapshot, "workspace")?.changes?.find(
        ({ area, path }) => request.area === area && request.path === path,
      );
      if (!change) throw new Error("找不到这条文件变更。");
      return { snapshot, change };
    }
    const view = await this.getGitChanges(composerId);
    this.checkScope(composerId);
    const change = view?.changes?.find(
      ({ area, path }) => request.area === area && request.path === path,
    );
    if (!change) throw new Error("找不到这条文件变更。");
    const directory = this.getWorkingDirectory();
    const saved = view?.phase === "finished" ? this.savedChanges(directory) : undefined;
    const snapshot = saved?.checkpoint?.snapshot ?? (await captureGitSnapshot(directory));
    this.checkScope(composerId);
    return { snapshot, saved, change };
  }

  async fileDiff(composerId: string, request: GitDiffRequest): Promise<GitFileDiff> {
    const { snapshot, saved, change } = await this.gitDiffContext(composerId, request);
    const directory = this.getWorkingDirectory();
    if (!directory || !snapshot || !("root" in snapshot)) return { diff: null, canOpen: false };
    try {
      const review = request.live ? await readGitSelection(directory, snapshot, change) : undefined;
      const diff = await gitFileDiff(
        directory,
        snapshot,
        change,
        saved?.checkpoint?.files.find(({ path }) => path === change.path)?.after,
        review?.partial?.diff,
        request.live ? (source) => this.contexts.save(composerId, directory, source) : undefined,
      );
      return {
        ...diff,
        revision: review?.revision,
        selectableHunks: review?.partial && diff.diff ? true : undefined,
        patch:
          !diff.diff?.hunks.length && review?.patch.length
            ? displayGitPatch(review.patch)
            : undefined,
      };
    } catch (error) {
      throw gitActionError(error);
    }
  }

  private async readGitComparisonInScope<Result>(
    composerId: string,
    read: (directory: string) => Promise<Result>,
  ): Promise<Result> {
    this.checkScope(composerId);
    const directory = this.getWorkingDirectory();
    if (!directory) throw new Error("请先选择工作目录。");
    this.checkWorkspaceAvailable(directory);
    try {
      const result = await read(directory);
      this.checkScope(composerId, directory);
      this.checkWorkspaceAvailable(directory);
      return result;
    } catch (error) {
      throw gitActionError(error);
    }
  }

  async comparisonOptions(composerId: string): Promise<GitComparisonOptions> {
    return this.readGitComparisonInScope(composerId, readGitComparisonOptions);
  }

  async patch(composerId: string, request: GitPatchRequest): Promise<string> {
    return this.readGitComparisonInScope(composerId, (directory) =>
      exportGitPatch(directory, request),
    );
  }

  async comparison(composerId: string, request: GitComparisonRequest): Promise<GitComparisonView> {
    return this.readGitComparisonInScope(composerId, (directory) =>
      readGitComparison(directory, request),
    );
  }

  async comparisonDiff(
    composerId: string,
    request: GitComparisonDiffRequest,
  ): Promise<GitFileDiff> {
    return this.readGitComparisonInScope(composerId, (directory) =>
      readGitComparisonDiff(directory, request, (source) =>
        this.contexts.save(composerId, directory, source),
      ),
    );
  }

  contextPage(composerId: string, request: GitDiffContextRequest): GitDiffContextPage {
    this.checkScope(composerId);
    const directory = this.getWorkingDirectory();
    if (!directory) throw new Error("请先选择工作目录。");
    this.checkWorkspaceAvailable(directory);
    return this.contexts.page(composerId, directory, request);
  }

  async editorPath(composerId: string, request: GitDiffRequest, line: number): Promise<string> {
    const { snapshot } = await this.gitDiffContext(composerId, request);
    const directory = this.getWorkingDirectory();
    if (!directory || !snapshot || !("root" in snapshot)) throw new Error(EDITOR_LINE_UNAVAILABLE);
    const current = readGitWorktreeFile(directory, snapshot.root, request.path);
    if (!current || line > Math.max(1, textLines(current.text).length))
      throw new Error(EDITOR_LINE_UNAVAILABLE);
    return gitFilePath(directory, snapshot.root, request.path);
  }
}

export function finishedGitView(saved: SavedGitChanges): GitChangesView {
  if (!saved.checkpoint || !saved.checkpoint.files.length) return saved.view;
  const checkpoint = describeGitCheckpoint(saved.checkpoint);
  const reverted = new Set(
    checkpoint.files.filter((file) => file.reverted).map((file) => file.path),
  );
  return {
    ...saved.view,
    checkpoint,
    changes:
      saved.view.changes?.map((change) =>
        change.area !== "staged" && reverted.has(change.path)
          ? { ...change, taskReverted: true }
          : change,
      ) ?? null,
  };
}

export function liveGitView(saved: SavedGitChanges, current: GitSnapshot): GitChangesView {
  const ended = saved.checkpoint?.snapshot ?? saved.snapshot;
  const previous = finishedGitView(saved);
  const paths = new Set(previous.changes?.map((change) => change.path));
  const original = new Map(
    previous.changes?.map((change) => [change.area + ":" + change.path, change]),
  );
  const view = compareGitSnapshots(undefined, current, "workspace");
  const unchanged = new Set(
    (ended &&
      compareGitSnapshots(ended, current, "finished")
        ?.changes?.filter((change) => change.origin === "existing")
        .map((change) => change.area + ":" + change.path)) ||
      [],
  );
  return {
    phase: "workspace",
    hasHistory: true,
    checkpoint: previous.checkpoint,
    changes:
      view?.changes?.map((change) => {
        const key = change.area + ":" + change.path;
        const recorded = original.get(key);
        const origin =
          unchanged.has(key) && recorded
            ? recorded.origin
            : paths.has(change.path)
              ? "mixed"
              : "existing";
        return { ...change, origin };
      }) ?? null,
  };
}

export function settleGitRollback(
  checkpoint: GitTaskCheckpoint,
  directory: string,
): GitTaskCheckpoint {
  const operation = checkpoint.pending;
  if (!operation) return checkpoint;
  const current = readGitWorktreeFile(directory, checkpoint.snapshot.root, operation.path);
  const files = checkpoint.files.map((file): GitCheckpointFile => {
    if (file.path !== operation.path) return file;
    if (sameGitFile(current, operation.after))
      return { ...file, after: operation.after, revision: operation.revision };
    return sameGitFile(current, file.after) ? file : { ...file, conflict: "later-edit" };
  });
  return { ...checkpoint, files, pending: undefined };
}
