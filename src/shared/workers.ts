// @env all
import type {
  GitWorktreeCreate,
  ManagedWorktree,
  SessionMeta,
  SessionRunResult,
  VerificationRun,
} from "./contract";

export const WORKER_ASSIGNMENT_LIMIT = 12_000;
export const WORKER_HANDOFF_LIMIT = 12_000;

export interface WorkerSessionLink {
  id: string;
  parentSessionId: string;
  workerSessionId: string;
  parentTitle: string;
  workerTitle: string;
  projectDirectory: string;
  workingDirectory: string;
  worktreeId: string;
  branch: string;
  baseBranch: string;
  baseCommit: string;
  assignment: string;
  createdAt: number;
  updatedAt: number;
  handoff?: { note: string; updatedAt: number };
  worktreeState: "available" | "removed" | "unavailable";
}

export type WorkerSessionRequest =
  | { kind: "create"; assignment: string; worktree: GitWorktreeCreate }
  | { kind: "attach"; assignment: string; workerSessionId: string };

export interface WorkerSessionPreview {
  token: string;
  request: WorkerSessionRequest;
  worktree: ManagedWorktree;
  conflictingSessions: SessionMeta[];
  blocked?: "branch-exists" | "worktree-conflict";
}

export interface WorkerSessionEvidence {
  lastRunResult?: SessionRunResult;
  verification?: VerificationRun;
  files: { path: string }[];
  commit?: { hash: string };
}
