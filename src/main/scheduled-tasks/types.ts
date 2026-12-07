// @env node
import type { SessionRunResult } from "../../shared/contract";
import type { ScheduledTaskInput } from "../../shared/scheduled-tasks";

export type ScheduledTaskExecution = Pick<
  ScheduledTaskInput,
  "title" | "directory" | "prompt" | "model" | "thinkingLevel"
>;

export interface ScheduledTasksDependencies {
  file: string;
  now?: () => number;
  validateResume?(task: ScheduledTaskInput): void;
  run(task: ScheduledTaskInput, sessionId: string): Promise<"success" | "interrupted">;
  settled?(sessionId: string): { status?: SessionRunResult; error?: string } | undefined;
  reportError(): void;
}
