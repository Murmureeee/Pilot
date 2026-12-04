// @env browser
import { useEffect, useMemo, useState } from "react";

import type { VerificationIndicator } from "@renderer/lib/types";
import type { VerificationStatus } from "@shared/contract";

export function useVerificationRuns(composerId: string | null): {
  status?: VerificationStatus;
  byTask: ReadonlyMap<string, VerificationIndicator>;
} {
  const [current, setCurrent] = useState<{ composerId: string; runs: VerificationIndicator[] }>();

  useEffect(() => {
    if (!composerId) return;
    let disposed = false;
    const runs = new Map<string, VerificationIndicator>();
    const receive = (items: VerificationIndicator[]): void => {
      if (disposed) return;
      let changed = false;
      for (const item of items) {
        const { runId, startedAt, revision, status, kind, task, trigger, rerunOf } = item;
        const previous = runs.get(runId);
        if (previous && previous.revision > revision) continue;
        runs.set(runId, { runId, startedAt, revision, status, kind, task, trigger, rerunOf });
        // Log output can stream while the evidence label stays the same.
        if (previous?.status !== status) changed = true;
      }
      if (changed)
        setCurrent({
          composerId,
          runs: [...runs.values()].sort((a, b) => b.startedAt - a.startedAt),
        });
    };
    const unsubscribe = window.pi.onAgentEvent((event) => {
      if (event.type === "verification_updated" && event.result.sessionId === composerId)
        receive([event.result]);
    });
    void window.pi.sessionVerification(composerId).then(
      ({ runs: savedRuns }) => receive(savedRuns),
      () => {
        // The verification tab reports read errors alongside its retry action.
      },
    );
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [composerId]);

  const runs = current?.composerId === composerId ? current.runs : undefined;
  return useMemo(() => {
    const active = runs?.find(({ status }) => status === "running" || status === "stopping");
    const byTask = new Map<string, VerificationIndicator>();
    for (const run of runs ?? []) {
      const taskId = run.task?.taskId;
      if (taskId && run.trigger === "after-turn" && !run.rerunOf && !byTask.has(taskId))
        byTask.set(taskId, run);
    }
    return { status: (active ?? runs?.[0])?.status, byTask };
  }, [runs]);
}
