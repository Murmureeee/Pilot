// @env all
export interface BackgroundCommandResult {
  terminalId: string;
  workingDirectory: string;
  result: "success" | "failed";
  exitCode?: number;
}

export interface NotificationHistoryEntry {
  id: string;
  sessionId: string;
  runId: string;
  title: string;
  kind:
    | "approval"
    | "project-trust"
    | "question"
    | "plan"
    | "success"
    | "failed"
    | "background-command";
  status: "pending" | "resolved" | "interrupted" | "finished";
  createdAt: number;
  updatedAt: number;
  availability: "active" | "archived" | "deleted";
  workingDirectory?: string | null;
  command?: BackgroundCommandResult;
}
