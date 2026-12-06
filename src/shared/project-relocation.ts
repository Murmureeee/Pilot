// @env all
export interface ProjectRelocationPreview {
  id: string;
  source: string;
  destination: string;
  sessionCount: number;
  draftCount: number;
  worktrees: { id: string; directory: string; status: "verified" | "unverified" }[];
  conflictSessionCount: number;
  conflictDraftCount: number;
  blocked?: "target-conflict" | "running" | "repository";
}

export type ProjectRelocationResult = Pick<ProjectRelocationPreview, "source" | "destination">;
