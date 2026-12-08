// @env node
import type { Dirent } from "node:fs";

import type {
  FileChangeSummary,
  FileDiff,
  GitChange,
  GitComparisonBranch,
  GitComparisonChange,
  GitComparisonView,
  GitDiffContext,
  GitRollbackConflict,
  GitWorktreeRemainder,
  WorkspaceEntry,
  WorkspaceFilePreviewUnavailable,
} from "@shared/contract";

export type WorkspaceDiscovery = (directory: string) => ((entry: Dirent) => boolean) | undefined;

export interface WorkspaceSearchSnapshot {
  entries: WorkspaceEntry[];
  scanned: number;
  scanComplete: boolean;
}

export interface WorkspaceSearchRequest {
  composerId: string;
  workingDirectory: string;
  controller: AbortController;
  snapshot?: WorkspaceSearchSnapshot;
}

export interface WslLaunch {
  executable: string;
  args: string[];
  cwd: string;
}

export interface GitWorktreeInspection {
  signature: string;
  ancestor: string;
  target: string | null;
  remainder: GitWorktreeRemainder;
  mergeBlock?: string;
  removeBlock?: string;
}

export interface GitCommandOptions {
  index?: string;
  input?: Buffer;
  timeout?: number;
  noPrompt?: true;
}

export interface GitBranchState {
  root: string;
  ref: string | null;
  commit: string | null;
}

export interface GitComparisonBase extends GitComparisonBranch {
  id: string;
}

export interface GitComparisonRange extends Omit<GitComparisonView, "changes"> {
  root: string;
  scope: string;
}

export interface GitComparisonEntry extends GitComparisonChange {
  afterObject: string;
  afterMode: string;
}

export interface GitDiffContextSource {
  root: string;
  path: string;
  diff: FileDiff;
  after: string;
}

export type SaveGitDiffContext = (source: GitDiffContextSource) => GitDiffContext | undefined;

export interface StoredGitDiffContext {
  composerId: string;
  directory: string;
  root: string;
  path: string;
  after: string;
  context: GitDiffContext;
}

export interface GitPushTarget {
  branch: string;
  head: string;
  remote: string;
  url: string;
  ref: string;
  trackUpstream: boolean;
}

export interface GitPushPlan {
  root: string;
  target: GitPushTarget;
  remoteRevision: string;
}

export interface GitPullRequestPlan {
  root: string;
  target: GitPushTarget;
  sourceRepository: string;
  repository: string;
  head: string;
}

export interface GitPatchHunk {
  header: string;
  newStart: number;
  delta: number;
  lines: string[];
}

export interface GitSelectionReview {
  paths: string[];
  revision?: string;
  patch: Buffer;
  partial?: { header: string; hunks: GitPatchHunk[]; diff: FileDiff };
}

export interface GitCommitTarget {
  ref: string | null;
  head: string | null;
}

export interface GitCommitPlan extends GitCommitTarget {
  root: string;
  indexPath: string;
  indexTree: string;
  tree: string;
}

export type RecordedFileChange = {
  summary: FileChangeSummary;
  absolutePath: string;
  workingDirectory?: string;
  snapshot?: { before: string | null; afterHash: string; diff: FileDiff };
};

export type FileSnapshotResult =
  | { text: string }
  | { text: null; unavailable: WorkspaceFilePreviewUnavailable | "missing" };

export interface GitEntry extends Omit<GitChange, "origin" | "resolved"> {
  fingerprint: string | null;
  headBlob?: string;
  indexBlob?: string;
  indexMode?: string;
  worktreeMode?: string;
  worktree?: WorktreeFingerprint;
}

export interface GitNumstatEntry {
  previousPath?: string;
  stats: NonNullable<GitChange["stats"]>;
}

export type GitSnapshot = GitWorktree | { unavailable: true } | null;

export interface GitWorktree {
  root: string;
  head: string;
  format: GitObjectFormat;
  entries: GitEntry[];
}

export type GitObjectFormat = "sha1" | "sha256";

export interface WorktreeFingerprint {
  blob: string;
  mode: "file" | "symlink";
  lfBlob?: string;
}

export type GitFileState = { text: string; mode: number } | null;

export interface GitCheckpointBase {
  index: Map<string, string>;
  known: Set<string>;
  ignored: string[];
  files: Map<string, GitFileState>;
}

export interface GitCommandObservation {
  before: GitSnapshot;
  after: GitSnapshot;
}

export interface LineRange {
  start: number;
  end: number;
}

export interface GitCheckpointFile {
  path: string;
  before?: GitFileState;
  after?: GitFileState;
  index: string;
  revision: string;
  conflict?: GitRollbackConflict;
  userEdits?: LineRange[];
}

export interface GitTaskCheckpoint {
  id: string;
  snapshot: GitWorktree;
  files: GitCheckpointFile[];
  pending?: { path: string; after: GitFileState; revision: string };
}

export interface GitRollbackOperation {
  token: string;
  sessionId: string;
  checkpointId: string;
  file: GitCheckpointFile;
  after: GitFileState;
}
