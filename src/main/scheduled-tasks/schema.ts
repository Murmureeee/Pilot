// @env node
import { z } from "zod";

import { THINKING_LEVELS } from "../../shared/constants";
import { SCHEDULE_FREQUENCIES, SCHEDULE_RUN_STATUSES } from "../../shared/scheduled-tasks";
import type { ScheduledTask } from "../../shared/scheduled-tasks";
import { formatVersion, parseStoredJson, readStoredText } from "../storage-format";

export const scheduledTaskInput = z.strictObject({
  title: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(20_000),
  directory: z
    .string()
    .min(1)
    .max(4096)
    .refine((value) => !value.includes("\0")),
  frequency: z.enum(SCHEDULE_FREQUENCIES),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  timeZone: z.string().min(1).max(100),
  paused: z.boolean(),
  model: z
    .strictObject({
      providerId: z.string().trim().min(1).max(512),
      modelId: z.string().trim().min(1).max(512),
    })
    .optional(),
  thinkingLevel: z.enum(THINKING_LEVELS).optional(),
});

const scheduledTaskStore = z.strictObject({
  formatVersion: z.literal(1),
  tasks: z.array(
    scheduledTaskInput.extend({
      id: z.uuid(),
      nextAt: z.number().int().nullable(),
      runs: z.array(
        z.strictObject({
          id: z.uuid(),
          at: z.number().int(),
          trigger: z.enum(["schedule", "manual", "retry"]),
          status: z.enum(SCHEDULE_RUN_STATUSES),
          sessionId: z.uuid().optional(),
          error: z.string().optional(),
        }),
      ),
    }),
  ),
});

export function readScheduledTasks(path: string): ScheduledTask[] {
  const text = readStoredText(path);
  if (text === undefined) return [];
  const data = parseStoredJson(text);
  formatVersion(data, 1, path);
  const parsed = scheduledTaskStore.safeParse(data);
  if (!parsed.success) throw new Error("无法读取定时任务。请检查本地任务数据。");
  return parsed.data.tasks;
}
