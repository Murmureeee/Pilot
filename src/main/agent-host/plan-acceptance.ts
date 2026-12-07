// @env node
import type { AgentMessage } from "@earendil-works/pi-agent-core";

import type { ConfirmedPlan, FileDiff, PlanAcceptanceEvidence } from "@shared/contract";

import type { VerificationManager } from "../verification";
import { savedGitFileDiff } from "../workspace/git-checkpoint";
import { sameGitFile } from "../workspace/git-review-files";
import type { GitCheckpointFile } from "../workspace/types";
import { PLAN_ACCEPTANCE_UNAVAILABLE } from "./constants";
import { planCriteriaSchema } from "./plan-criteria";
import type { SessionStore } from "./session-store";
import type { ReferencedUserMessage } from "./types";

export function confirmedPlanOf(
  message: AgentMessage,
  sessionId: string | undefined,
): ConfirmedPlan | undefined {
  if (message.role !== "user" || !sessionId) return;
  const plan = (message as ReferencedUserMessage).pilotConfirmedPlan;
  if (
    plan?.sessionId !== sessionId ||
    typeof plan.taskId !== "string" ||
    typeof plan.proposalId !== "string" ||
    (plan.workingDirectory !== null && typeof plan.workingDirectory !== "string")
  )
    return;
  const criteria = planCriteriaSchema.safeParse(plan.criteria);
  if (criteria.success)
    return {
      sessionId,
      proposalId: plan.proposalId,
      taskId: plan.taskId,
      workingDirectory: plan.workingDirectory,
      criteria: criteria.data,
    };
}

function evidenceScope(
  store: SessionStore,
  sessionId: string,
  taskId: string,
  running: boolean,
): {
  plan: ConfirmedPlan;
  taskStatus: PlanAcceptanceEvidence["taskStatus"];
  files: readonly GitCheckpointFile[];
} {
  if (!store.getMeta(sessionId)) throw new Error(PLAN_ACCEPTANCE_UNAVAILABLE);
  const { checkpoint, messages, messageHistory } = store.read(sessionId);
  const active = checkpoint?.task?.taskId === taskId ? checkpoint : undefined;
  const saved = messageHistory.tasks.find(({ task }) => task.taskId === taskId);
  const task = active ?? saved;
  if (!task) throw new Error(PLAN_ACCEPTANCE_UNAVAILABLE);

  const planMessages = active
    ? [...messages.slice(active.startIndex), ...active.pending]
    : messages.slice(saved?.startIndex, saved?.endIndex);
  const plan = planMessages
    .map((message) => confirmedPlanOf(message, sessionId))
    .find((entry) => entry?.taskId === taskId && entry.workingDirectory === task.workingDirectory);
  if (!plan) throw new Error(PLAN_ACCEPTANCE_UNAVAILABLE);

  let taskStatus: PlanAcceptanceEvidence["taskStatus"] = saved?.result ?? "interrupted";
  if (active) taskStatus = running ? "running" : active.failure ? "failed" : "interrupted";
  const files =
    saved?.workspace.kind === "git" && saved.workingDirectory === plan.workingDirectory
      ? saved.workspace.files
      : [];
  return { plan, taskStatus, files };
}

export function fileEvidence(
  files: readonly GitCheckpointFile[],
  path: string | undefined,
): GitCheckpointFile | undefined {
  if (!path) return;
  return files.find(
    (file) =>
      file.path === path &&
      file.before !== undefined &&
      file.after !== undefined &&
      !sameGitFile(file.before, file.after),
  );
}

export async function planAcceptanceEvidence(
  store: SessionStore,
  verification: Pick<VerificationManager, "state">,
  sessionId: string,
  taskId: string,
  running = false,
): Promise<PlanAcceptanceEvidence> {
  const { runs } = await verification.state(sessionId, null);
  const { plan, taskStatus, files } = evidenceScope(store, sessionId, taskId, running);
  const taskRuns = runs.filter(
    (run) =>
      run.sessionId === sessionId &&
      run.task?.taskId === taskId &&
      run.workingDirectory === plan.workingDirectory,
  );
  return {
    taskStatus,
    rows: plan.criteria.map((criterion) => ({
      ...(criterion.verification && {
        verification: taskRuns.find((run) => run.kind === criterion.verification),
      }),
      ...(criterion.path && { hasDiff: Boolean(fileEvidence(files, criterion.path)) }),
    })),
  };
}

export function planAcceptanceDiff(
  store: SessionStore,
  sessionId: string,
  taskId: string,
  criterionIndex: number,
): FileDiff | null {
  const { plan, files } = evidenceScope(store, sessionId, taskId, false);
  const file = fileEvidence(files, plan.criteria[criterionIndex]?.path);
  return file ? savedGitFileDiff(file) : null;
}
