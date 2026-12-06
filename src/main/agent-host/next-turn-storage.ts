// @env node
import { z } from "zod";

import { SESSION_FORMAT_VERSION } from "../constants";
import { formatVersion, parseStoredJson, readStoredText } from "../storage-format";
import { NEXT_TURN_QUEUE_DAMAGED } from "./constants";
import { promptInputSchema } from "./prompt-input";
import type { NextTurnQueue } from "./types";

const receipt = z.object({ id: z.string().min(1), queuedAt: z.number().int().nonnegative() });
const queue = z.object({
  entries: z.array(
    receipt.extend({
      workingDirectory: z.string().min(1).nullable(),
      input: promptInputSchema,
    }),
  ),
  received: z.array(receipt),
  pause: z
    .object({
      kind: z.enum(["stopped", "failed", "restart", "blocked"]),
      detail: z.string().optional(),
      action: z.literal("project-trust").optional(),
    })
    .optional(),
});

export function readNextTurnQueue(path: string): NextTurnQueue {
  const text = readStoredText(path);
  if (text === undefined) return { entries: [], received: [] };
  const raw = parseStoredJson(text);
  if (formatVersion(raw, SESSION_FORMAT_VERSION, path) !== SESSION_FORMAT_VERSION)
    throw new Error(NEXT_TURN_QUEUE_DAMAGED);
  const parsed = queue.safeParse(raw);
  if (!parsed.success) throw new Error(NEXT_TURN_QUEUE_DAMAGED);
  return parsed.data;
}
