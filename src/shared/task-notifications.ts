// @env all
export interface NotificationHistoryEntry {
  id: string;
  sessionId: string;
  runId: string;
  title: string;
  kind: "approval" | "project-trust" | "question" | "plan" | "success" | "failed";
  status: "pending" | "resolved" | "interrupted" | "finished";
  createdAt: number;
  updatedAt: number;
  availability: "active" | "archived" | "deleted";
}
