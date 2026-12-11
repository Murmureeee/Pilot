// @env browser
import { useEffect, useState } from "react";

import type { GoalEvidenceState } from "@renderer/lib/types";
import type { SessionGoal, SessionGoalEvidence } from "@shared/goals";

export function useGoalEvidence(goal: SessionGoal | undefined): GoalEvidenceState {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    evidence?: SessionGoalEvidence;
    error?: string;
  }>();
  const sessionId = goal?.sessionId;
  const goalId = goal?.id;
  const key = goal && [sessionId, goalId, goal.updatedAt, attempt].join(":");

  useEffect(() => {
    if (!sessionId || !goalId || !key) return;
    let request = 0;
    const statuses = new Map<string, string>();
    const refresh = (): void => {
      const generation = ++request;
      void window.pi.sessionGoalEvidence(sessionId, goalId).then(
        (evidence) => {
          if (generation === request) setResult({ key, evidence });
        },
        (cause: unknown) => {
          if (generation === request)
            setResult({ key, error: cause instanceof Error ? cause.message : String(cause) });
        },
      );
    };
    refresh();
    const unsubscribe = window.pi.onAgentEvent((event) => {
      if (
        (event.type === "run_started" || (event.type === "status" && event.status === "idle")) &&
        event.run.sessionId === sessionId
      )
        refresh();
      if (
        event.type !== "verification_updated" ||
        event.result.sessionId !== sessionId ||
        event.result.task.goalId !== goalId
      )
        return;
      const { runId, status } = event.result;
      if (statuses.get(runId) === status) return;
      statuses.set(runId, status);
      refresh();
    });
    return () => {
      request++;
      unsubscribe();
    };
  }, [goalId, key, sessionId]);

  const current = key !== undefined && result?.key === key ? result : undefined;
  return {
    evidence: current?.evidence,
    loading: Boolean(key && !current),
    error: current?.error,
    retry: () => setAttempt((value) => value + 1),
  };
}
