// @env node
import { z } from "zod";

import { gitDiffReferenceSchema } from "../workspace/reference";
import { imageAttachmentsSchema } from "./image-attachments";

const id = z.string().min(1);
const mentionId = id.refine((value) => !value.includes("\0"));
const directory = z.string().refine((value) => value.trim().length > 0);
const mentionOffset = z.number().int().nonnegative().optional();
const fileMentionMeta = z
  .strictObject({
    workingDirectory: directory,
    diff: gitDiffReferenceSchema.optional(),
    line: z.number().int().positive().optional(),
  })
  .refine(({ diff, line }) => diff === undefined || line === undefined);
const fileMention = z.strictObject({
  type: z.literal("file"),
  id: mentionId,
  label: id,
  meta: fileMentionMeta,
});
const directoryMention = z.strictObject({
  type: z.literal("directory"),
  id: mentionId,
  label: id,
  meta: z.strictObject({ workingDirectory: directory }),
});
const skillMention = z.strictObject({
  type: z.literal("skill"),
  id: mentionId,
  label: id,
  meta: z.strictObject({ description: z.string(), workingDirectory: directory.optional() }),
});

export const composerDraftSchema = z.array(
  z.union([
    z.string(),
    z.discriminatedUnion("type", [fileMention, directoryMention, skillMention]),
  ]),
);

export const promptInputSchema = z
  .strictObject({
    text: z.string(),
    mentions: z.array(
      z.discriminatedUnion("type", [
        fileMention.extend({ offset: mentionOffset }),
        directoryMention.extend({ offset: mentionOffset }),
        skillMention.extend({ offset: mentionOffset }),
      ]),
    ),
    images: imageAttachmentsSchema.optional(),
  })
  .refine(({ text, images }) => text.trim().length > 0 || Boolean(images?.length));
