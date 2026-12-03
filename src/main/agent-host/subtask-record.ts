// @env node
import { z } from "zod";

import type { SubtaskTrace } from "@shared/contract";

import { MAX_SUBTASK_EVIDENCE, MAX_SUBTASK_STEPS } from "./constants";
import { subtaskEvidenceSchema } from "./subtask-evidence";

const subtaskDetails = z.object({
  pilotSubtask: z.object({
    question: z.string(),
    status: z.enum(["running", "success", "error", "stopped", "interrupted", "timed_out"]),
    startedAt: z.number().nonnegative().optional(),
    endedAt: z.number().nonnegative().optional(),
    steps: z
      .array(
        z.object({
          id: z.string(),
          toolName: z.string(),
          label: z.string(),
          inputSummary: z.string(),
          state: z.enum(["running", "success", "error"]),
          output: z.string().optional(),
          durationMs: z.number().nonnegative().optional(),
        }),
      )
      .max(MAX_SUBTASK_STEPS),
    usageModel: z
      .object({ provider: z.string().min(1), model: z.string().min(1) })
      .optional()
      .catch(undefined),
    workingDirectory: z.string().min(1).optional(),
    evidence: z.array(subtaskEvidenceSchema).max(MAX_SUBTASK_EVIDENCE).optional().catch(undefined),
    conclusion: z.string().optional(),
    usage: z.object({
      input: z.number().nonnegative(),
      output: z.number().nonnegative(),
      cacheRead: z.number().nonnegative(),
      cacheWrite: z.number().nonnegative(),
      costTotal: z.number().nonnegative(),
    }),
  }),
}) satisfies z.ZodType<{ pilotSubtask: SubtaskTrace }>;

export function readSubtaskTrace(details: unknown): SubtaskTrace | undefined {
  return subtaskDetails.safeParse(details).data?.pilotSubtask;
}

export function finishSubtaskTrace(
  trace: SubtaskTrace,
  status: Exclude<SubtaskTrace["status"], "running">,
  reason?: string,
): SubtaskTrace {
  return {
    ...trace,
    status,
    endedAt: trace.startedAt === undefined ? undefined : Date.now(),
    steps: trace.steps.map((step) =>
      step.state === "running" ? { ...step, state: "error", output: reason } : step,
    ),
  };
}
