// @env node
import type { FileDiff } from "@shared/contract";
import type { GoalRoundEvidence, SessionGoal, SessionGoalEvidence } from "@shared/goals";

import type { VerificationManager } from "../verification";
import { readGit } from "../workspace/git";
import { savedGitFileDiff } from "../workspace/git-checkpoint";
import { sameGitFile } from "../workspace/git-review-files";
import type { GitCheckpointFile } from "../workspace/types";
import { fileEvidence } from "./plan-acceptance";
import type { SessionStore } from "./session-store";

export async function recordGoalCommit(
  store: SessionStore,
  sessionId: string,
  taskId: string,
  directory: string,
  root: string,
  hash: string,
): Promise<boolean> {
  const saved = store.messageHistory(sessionId).tasks.at(-1);
  if (
    !saved ||
    saved.task.taskId !== taskId ||
    !saved.task.goalId ||
    saved.workingDirectory !== directory ||
    saved.workspace.kind !== "git" ||
    saved.workspace.snapshot.root !== root
  )
    return false;
  const files = new Map(saved.workspace.files.map((file) => [file.path, file]));
  const fields = (
    await readGit(root, [
      "diff-tree",
      "--no-commit-id",
      "--name-status",
      "--no-renames",
      "-r",
      "-z",
      "--root",
      hash,
    ])
  ).split("\0");
  if (fields.at(-1) !== "" || fields.length < 3 || fields.length % 2 !== 1) return false;
  for (let index = 0; index < fields.length - 1; index += 2) {
    const status = fields[index];
    const path = fields[index + 1];
    const file = files.get(path);
    if (
      !file ||
      file.before === undefined ||
      file.after === undefined ||
      sameGitFile(file.before, file.after)
    )
      return false;
    if (file.after === null) {
      if (status !== "D") return false;
    } else if (
      status === "D" ||
      (await readGit(root, ["cat-file", "blob", `${hash}:${path}`])) !== file.after.text
    ) {
      return false;
    }
  }
  const session = store.getMeta(sessionId);
  const goals = session?.goals;
  const goal = goals?.find(
    ({ id, workingDirectory }) => id === saved.task.goalId && workingDirectory === directory,
  );
  if (
    session?.lastTask?.taskId !== taskId ||
    !goals ||
    !goal ||
    goal.commits?.some((record) => record.hash === hash)
  )
    return false;
  store.updateGoals(
    sessionId,
    goals.map((entry) =>
      entry === goal
        ? {
            ...entry,
            commits: [...(entry.commits ?? []), { taskId, hash }],
          }
        : entry,
    ),
  );
  return true;
}

function goalRounds(
  store: SessionStore,
  goal: SessionGoal,
  running: boolean,
): (Pick<GoalRoundEvidence, "task" | "status"> & { files: readonly GitCheckpointFile[] })[] {
  const { checkpoint, messageHistory } = store.read(goal.sessionId);
  const active =
    checkpoint?.task?.goalId === goal.id && checkpoint.workingDirectory === goal.workingDirectory
      ? checkpoint
      : undefined;
  const rounds: ReturnType<typeof goalRounds> = messageHistory.tasks
    .toReversed()
    .flatMap((saved) => {
      if (
        saved.task.goalId !== goal.id ||
        saved.workingDirectory !== goal.workingDirectory ||
        saved.task.taskId === active?.task?.taskId
      )
        return [];
      return [
        {
          task: saved.task,
          status: saved.result,
          files: saved.workspace.kind === "git" ? saved.workspace.files : [],
        },
      ];
    });
  if (active?.task)
    rounds.unshift({
      task: active.task,
      status: running ? "running" : active.failure ? "failed" : "interrupted",
      files: [],
    });
  return rounds;
}

export async function goalEvidence(
  store: SessionStore,
  verification: Pick<VerificationManager, "state">,
  goal: SessionGoal,
  running: boolean,
): Promise<SessionGoalEvidence> {
  const { runs } = await verification.state(goal.sessionId, null);
  const byTask = Map.groupBy(
    runs.filter(
      (run) =>
        run.sessionId === goal.sessionId &&
        run.workingDirectory === goal.workingDirectory &&
        run.task.goalId === goal.id,
    ),
    (run) => run.task.taskId,
  );
  return {
    rounds: goalRounds(store, goal, running).map(({ task, status, files }) => ({
      task,
      status,
      commit: goal.commits?.findLast(({ taskId }) => taskId === task.taskId),
      rows: goal.criteria.map((criterion) => ({
        ...(criterion.verification && {
          verification: byTask.get(task.taskId)?.find((run) => run.kind === criterion.verification),
        }),
        ...(criterion.path && { hasDiff: Boolean(fileEvidence(files, criterion.path)) }),
      })),
    })),
  };
}

export function goalDiff(
  store: SessionStore,
  goal: SessionGoal,
  taskId: string,
  index: number,
): FileDiff | null {
  const round = goalRounds(store, goal, false).find(({ task }) => task.taskId === taskId);
  const file = round && fileEvidence(round.files, goal.criteria[index]?.path);
  return file ? savedGitFileDiff(file) : null;
}
