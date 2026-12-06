// @env node
import { z } from "zod";

import {
  PLAN_CRITERIA_LIMIT,
  PLAN_CRITERION_PATH_LIMIT,
  PLAN_CRITERION_TITLE_LIMIT,
} from "../../shared/constants";
import { VERIFICATION_KINDS } from "../../shared/contract";

export const planCriteriaSchema = z
  .array(
    z.strictObject({
      title: z.string().trim().min(1).max(PLAN_CRITERION_TITLE_LIMIT),
      verification: z.enum(VERIFICATION_KINDS).optional(),
      path: z
        .string()
        .trim()
        .min(1)
        .max(PLAN_CRITERION_PATH_LIMIT)
        .refine(
          (path) =>
            !/[\\:\0\r\n]/.test(path) &&
            path.split("/").every((part) => part && part !== "." && part !== ".."),
        )
        .optional(),
    }),
  )
  .max(PLAN_CRITERIA_LIMIT);
