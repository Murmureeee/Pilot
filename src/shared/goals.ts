// @env all
import type {
  ApprovalMode,
  PlanAcceptanceEvidence,
  PlanCriterion,
  VerificationTask,
} from "./contract";

export type SessionGoalStatus = "active" | "paused" | "completed";

interface GoalCriterionReview {
  criterionIndex: number;
  note?: string;
  reviewedAt: number;
}

export interface SessionGoal {
  id: string;
  sessionId: string;
  proposalId: string;
  workingDirectory: string | null;
  markdown: string;
  criteria: PlanCriterion[];
  status: SessionGoalStatus;
  executionMode: ApprovalMode;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  reviews: GoalCriterionReview[];
  commits?: { taskId: string; hash: string }[];
}

export interface GoalRoundEvidence {
  task: VerificationTask;
  status: PlanAcceptanceEvidence["taskStatus"];
  rows: PlanAcceptanceEvidence["rows"];
  commit?: { hash: string; url?: string };
}

export interface SessionGoalEvidence {
  rounds: GoalRoundEvidence[];
}
