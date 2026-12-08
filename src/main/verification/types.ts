// @env node
import type { ChildProcessWithoutNullStreams } from "node:child_process";

import type {
  CommandShell,
  StartVerification,
  VerificationResult,
  VerificationRun,
  VerificationTask,
} from "@shared/contract";

export interface VerificationHistorySession {
  runs: Map<string, VerificationRun>;
  unsaved: Map<string, VerificationResult>;
  load?: Promise<void>;
}

export interface VerificationHistoryRead {
  result?: VerificationResult;
  errorCode?: string;
}

export interface VerificationRequest extends StartVerification {
  sessionId: string;
  shell: CommandShell;
  task?: VerificationTask;
  rerunOf?: string;
  trigger?: VerificationResult["trigger"];
}

export interface ActiveVerification {
  result: VerificationResult;
  child: ChildProcessWithoutNullStreams;
  started: number;
  done: PromiseWithResolvers<VerificationResult>;
  update?: ReturnType<typeof setTimeout>;
  stopReason?: "stopped" | "interrupted";
}
