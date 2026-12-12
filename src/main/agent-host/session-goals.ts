// @env node
import { randomUUID } from "node:crypto";

import type { SessionGoal, SessionGoalStatus } from "@shared/goals";

import { APPROVED_PLAN_INSTRUCTIONS } from "./constants";
import type { SessionStore } from "./session-store";
import type { ReferencedUserMessage } from "./types";

export class SessionGoals {
  constructor(
    private readonly store: SessionStore,
    private readonly getWorkingDirectory: () => string | undefined,
    private readonly isRunning: (id: string) => boolean,
    private readonly onChanged: () => void,
  ) {}

  get(id: string, goalId: string): SessionGoal {
    const goal = this.store.getMeta(id)?.goals?.find((record) => record.id === goalId);
    if (!goal || goal.sessionId !== id) throw new Error("目标已更新，请重新打开会话。");
    return goal;
  }

  save(id: string, proposalId: string): void {
    const { store } = this;
    const session = store.getMeta(id);
    const plan = session?.planMode;
    const proposal = plan?.proposal;
    if (
      !session ||
      session.archived ||
      !plan ||
      proposal?.id !== proposalId ||
      this.isRunning(id) ||
      store.checkpoint(id)
    )
      throw new Error("计划已更新，请重新打开会话。");
    if (session.goals?.some(({ status }) => status !== "completed"))
      throw new Error("此会话已有进行中或暂停的目标。");
    if ((this.getWorkingDirectory() ?? null) !== proposal.workingDirectory)
      throw new Error("计划的工作目录已更改。请放弃此计划并重新规划。");
    const now = Date.now();
    store.updateGoals(
      id,
      [
        ...(session.goals ?? []),
        {
          id: randomUUID(),
          sessionId: id,
          proposalId,
          workingDirectory: proposal.workingDirectory,
          markdown: proposal.markdown,
          criteria: proposal.criteria ?? [],
          status: "active",
          executionMode: plan.executionMode,
          createdAt: now,
          updatedAt: now,
          reviews: [],
        },
      ],
      {
        planMode: undefined,
        planReviewResults: {
          ...session.planReviewResults,
          [proposal.reviewKey ?? proposalId]: "goal",
        },
      },
    );
    this.onChanged();
  }

  setStatus(id: string, goalId: string, status: SessionGoalStatus): void {
    const goal = this.get(id, goalId);
    if (goal.status === status) return;
    if (goal.status === "completed" || this.store.getMeta(id)?.archived)
      throw new Error("此目标当前无法更改状态。");
    if (status === "completed" && this.isRunning(id))
      throw new Error("请等待当前回合结束后再确认目标完成。");
    if (status === "completed" && this.store.checkpoint(id)?.task?.goalId === goalId)
      throw new Error("请先处理尚未完成的目标回合。");
    const now = Date.now();
    this.replaceGoal({
      ...goal,
      status,
      updatedAt: now,
      ...(status === "completed" && { completedAt: now }),
    });
  }

  review(id: string, goalId: string, criterionIndex: number, note: string | null): void {
    const goal = this.get(id, goalId);
    if (
      !goal.criteria[criterionIndex] ||
      goal.status === "completed" ||
      this.store.getMeta(id)?.archived
    )
      throw new Error("这项验收条件当前无法更改。");
    const reviews = goal.reviews.filter((entry) => entry.criterionIndex !== criterionIndex);
    const now = Date.now();
    if (note !== null)
      reviews.push({ criterionIndex, note: note.trim() || undefined, reviewedAt: now });
    this.replaceGoal({ ...goal, reviews, updatedAt: now });
  }

  private replaceGoal(goal: SessionGoal): void {
    const { store } = this;
    const goals = store.getMeta(goal.sessionId)?.goals ?? [];
    store.updateGoals(
      goal.sessionId,
      goals.map((entry) => (entry.id === goal.id ? goal : entry)),
    );
    this.onChanged();
  }
}

export function goalMessage(goal: SessionGoal, text?: string): ReferencedUserMessage {
  const taskId = randomUUID();
  const criteria = goal.criteria.map(
    ({ title, verification, path }) =>
      `- ${title}${verification ? ` (${verification})` : ""}${path ? ` (${path})` : ""}`,
  );
  const content = text || goal.markdown;
  return {
    role: "user",
    content,
    timestamp: Date.now(),
    ...(criteria.length && {
      pilotConfirmedPlan: {
        proposalId: goal.proposalId,
        sessionId: goal.sessionId,
        taskId,
        workingDirectory: goal.workingDirectory,
        criteria: goal.criteria,
      },
    }),
    pilotReference: {
      context: [
        APPROVED_PLAN_INSTRUCTIONS,
        "User-confirmed goal:\n" + goal.markdown,
        ...(criteria.length ? ["User-confirmed acceptance criteria:\n" + criteria.join("\n")] : []),
      ].join("\n\n"),
      parts: [{ type: "text", text: content }],
    },
  };
}
