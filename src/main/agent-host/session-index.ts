// @env node
import { z } from "zod";

import {
  EXECUTION_APPROVAL_MODES,
  PLAN_PROPOSAL_MAX_LENGTH,
  THINKING_LEVELS,
} from "../../shared/constants";
import {
  SESSION_RUN_RESULTS,
  type ComposerDraft,
  type ManagedWorktree,
  type SessionMeta,
  type SessionSettings,
} from "../../shared/contract";
import type { SessionGoal } from "../../shared/goals";
import type { SessionImportOrigin } from "../../shared/session-import";
import { WORKER_ASSIGNMENT_LIMIT, WORKER_HANDOFF_LIMIT } from "../../shared/workers";
import { SESSION_FILE_ID, SESSION_FORMAT_VERSION } from "../constants";
import { formatVersion, parseStoredJson } from "../storage-format";
import { GIT_OBJECT_ID } from "../workspace/constants";
import { planCriteriaSchema } from "./plan-criteria";
import type { NewChatDraft, SessionIndex, WorkerSessionRecord } from "./types";
import { workerWouldCycle } from "./worker-links";

const optionalText = z.string().optional();
export const sessionImportOriginSchema = z.object({
  source: z.enum(["codex", "claude-code"]),
  identity: z.string().regex(/^[a-f0-9]{64}$/),
  originalId: optionalText,
  workingDirectory: optionalText,
}) satisfies z.ZodType<SessionImportOrigin>;
const executionMode = z.enum(EXECUTION_APPROVAL_MODES);
const goalSchema = z.object({
  id: z.uuid(),
  sessionId: z.string().regex(SESSION_FILE_ID),
  proposalId: z.uuid(),
  workingDirectory: z.string().nullable(),
  markdown: z.string().trim().min(1).max(PLAN_PROPOSAL_MAX_LENGTH),
  criteria: planCriteriaSchema,
  status: z.enum(["active", "paused", "completed"]),
  executionMode,
  createdAt: z.int().nonnegative(),
  updatedAt: z.int().nonnegative(),
  completedAt: z.int().nonnegative().optional(),
  commits: z
    .array(z.object({ taskId: z.uuid(), hash: z.string().regex(GIT_OBJECT_ID) }))
    .optional()
    .catch(undefined),
  reviews: z.array(
    z.object({
      criterionIndex: z.int().nonnegative(),
      note: z.string().max(PLAN_PROPOSAL_MAX_LENGTH).optional(),
      reviewedAt: z.int().nonnegative(),
    }),
  ),
}) satisfies z.ZodType<SessionGoal>;
const sessionSettings = z.object({
  approvalMode: executionMode.optional(),
  planMode: z
    .object({
      executionMode,
      proposal: z
        .object({
          id: z.uuid(),
          reviewKey: z.string().optional().catch(undefined),
          markdown: z.string().trim().min(1).max(PLAN_PROPOSAL_MAX_LENGTH),
          workingDirectory: z.string().nullable(),
          criteria: planCriteriaSchema.optional().catch(undefined),
          revision: z
            .object({
              fromProposalId: z.uuid(),
              feedback: z.string().trim().min(1).max(PLAN_PROPOSAL_MAX_LENGTH),
              previousCriteria: planCriteriaSchema.optional().catch(undefined),
            })
            .optional()
            .catch(undefined),
        })
        .optional(),
      revisionError: z.string().optional().catch(undefined),
    })
    .optional(),
  model: z.object({ providerId: z.string(), modelId: z.string() }).optional(),
  scheduledThinkingLevel: z.enum(THINKING_LEVELS).optional().catch(undefined),
}) satisfies z.ZodType<SessionSettings>;

const sessionMeta = z.looseObject({
  ...sessionSettings.shape,
  id: z.string().regex(SESSION_FILE_ID),
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  workingDirectory: optionalText,
  lastTask: z
    .object({
      taskId: z.string(),
      agentRunId: optionalText,
      title: optionalText,
      goalId: z.uuid().optional().catch(undefined),
    })
    .optional(),
  goals: z
    .array(z.unknown())
    .transform((entries) =>
      entries.flatMap((entry) => {
        const goal = goalSchema.safeParse(entry);
        return goal.success ? [goal.data] : [];
      }),
    )
    .optional()
    .catch(undefined),
  planReviewResults: z
    .record(z.string(), z.enum(["confirmed", "discarded", "revised", "goal"]))
    .optional()
    .catch(undefined),
  projectTrustResults: z
    .record(z.uuid(), z.enum(["waiting", "trusted", "skipped"]))
    .optional()
    .catch(undefined),
  lastRunResult: z.enum(SESSION_RUN_RESULTS).optional().catch(undefined),
  scheduled: z.literal(true).optional().catch(undefined),
  standalone: z.literal(true).optional().catch(undefined),
  titleCustom: z.boolean().optional(),
  titleGenerated: z.literal(true).optional().catch(undefined),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  unread: z.boolean().optional(),
  personaOverride: optionalText,
  importedFrom: sessionImportOriginSchema.optional().catch(undefined),
  relocatedFrom: z.array(z.string().min(1)).optional().catch(undefined),
}) satisfies z.ZodType<SessionMeta>;

const newChatDraft = z.object({
  id: z.uuid(),
  draft: z.custom<ComposerDraft>(Array.isArray),
  settings: sessionSettings,
  workingDirectory: optionalText,
  standalone: z.literal(true).optional().catch(undefined),
}) satisfies z.ZodType<NewChatDraft>;

export function parseNewChatDrafts(raw: unknown): NewChatDraft[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value) => {
    const entry = newChatDraft.safeParse(value);
    return entry.success ? [entry.data] : [];
  });
}

// Use the same key order and defaults before writing the marker and after parsing the index.
export const rewindMetadata = z.object({
  id: sessionMeta.shape.id,
  updatedAt: sessionMeta.shape.updatedAt,
  lastTask: sessionMeta.shape.lastTask,
  lastRunResult: sessionMeta.shape.lastRunResult,
  planMode: sessionMeta.shape.planMode,
});

export const messageRollbackMarker = z.strictObject({
  formatVersion: z.literal(SESSION_FORMAT_VERSION),
  id: z.string().regex(SESSION_FILE_ID),
  updatedAt: z.int().nonnegative(),
  before: z.hash("sha256"),
  after: z.hash("sha256"),
});

const indexFields = z.looseObject({
  pendingSessionDeletes: z.unknown().optional(),
  formatVersion: z.number().optional(),
  sessions: z.unknown().optional(),
  recentProjects: z.unknown().optional(),
  worktrees: z.unknown().optional(),
  workerLinks: z.unknown().optional(),
  lastProjectRelocation: z.uuid().optional().catch(undefined),
});

const worktreeRecord = z.object({
  id: z.uuid(),
  projectDirectory: z.string().min(1),
  directory: z.string().min(1),
  branch: z.string().min(1),
  baseBranch: z.string().min(1),
  baseCommit: z.string().regex(GIT_OBJECT_ID),
  removed: z.literal(true).optional(),
}) satisfies z.ZodType<ManagedWorktree>;

const workerRecord = z.object({
  id: z.uuid(),
  parentSessionId: z.uuid(),
  workerSessionId: z.uuid(),
  parentTitle: z.string(),
  workerTitle: z.string(),
  projectDirectory: z.string().min(1),
  workingDirectory: z.string().min(1),
  worktreeId: z.uuid(),
  branch: z.string().min(1),
  baseBranch: z.string().min(1),
  baseCommit: z.string().regex(GIT_OBJECT_ID),
  assignment: z.string().trim().min(1).max(WORKER_ASSIGNMENT_LIMIT),
  createdAt: z.int().nonnegative(),
  updatedAt: z.int().nonnegative(),
  handoff: z
    .object({
      note: z.string().trim().min(1).max(WORKER_HANDOFF_LIMIT),
      updatedAt: z.int().nonnegative(),
    })
    .optional()
    .catch(undefined),
}) satisfies z.ZodType<WorkerSessionRecord>;

// A journal entry must never unlink a live file through an alias on a case-insensitive volume.
export function sessionFileKey(id: string): string {
  return process.platform === "win32" || process.platform === "darwin" ? id.toLowerCase() : id;
}

export function parseSessionIndex(
  text: string,
  path: string,
): { index: SessionIndex; damaged: boolean; damagedOwners?: ReadonlySet<string> } {
  const raw = parseStoredJson(text);
  if (formatVersion(raw, SESSION_FORMAT_VERSION, path) === undefined)
    return { index: { sessions: [] }, damaged: true };
  const result = indexFields.safeParse(raw);
  if (!result.success) return { index: { sessions: [] }, damaged: true };

  const {
    formatVersion: _formatVersion,
    sessions,
    pendingSessionDeletes,
    recentProjects,
    worktrees,
    workerLinks,
    ...otherFields
  } = result.data;
  let damaged = !Array.isArray(sessions);
  const pending = new Set<string>();
  if (pendingSessionDeletes !== undefined) {
    if (!Array.isArray(pendingSessionDeletes)) damaged = true;
    else
      for (const id of pendingSessionDeletes) {
        if (typeof id === "string" && SESSION_FILE_ID.test(id)) pending.add(id);
        else damaged = true;
      }
  }
  const valid = new Map<string, SessionMeta>();
  const damagedOwners = new Set<string>();
  for (const candidate of Array.isArray(sessions) ? sessions : []) {
    const entry = sessionMeta.safeParse(candidate);
    if (!entry.success || valid.has(entry.data.id)) {
      // A malformed title or timestamp does not surrender ownership of a recoverable transcript.
      if (typeof candidate?.id === "string") damagedOwners.add(sessionFileKey(candidate.id));
      damaged = true;
      continue;
    }
    const { id, goals } = entry.data;
    if (goals) {
      const seen = new Set<string>();
      let ongoing = false;
      entry.data.goals = goals.filter((goal) => {
        if (goal.sessionId !== id || seen.has(goal.id) || (ongoing && goal.status !== "completed"))
          return false;
        seen.add(goal.id);
        ongoing ||= goal.status !== "completed";
        return true;
      });
    }
    valid.set(id, entry.data);
  }
  for (const id of pending) {
    if (damagedOwners.has(sessionFileKey(id))) pending.delete(id);
  }

  const projects = Array.isArray(recentProjects)
    ? recentProjects.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  if (recentProjects !== undefined) {
    damaged ||= !Array.isArray(recentProjects) || projects?.length !== recentProjects.length;
  }
  const records = new Map<string, ManagedWorktree>();
  if (worktrees !== undefined) {
    damaged ||= !Array.isArray(worktrees);
    for (const record of Array.isArray(worktrees) ? worktrees : []) {
      const parsed = worktreeRecord.safeParse(record);
      if (!parsed.success || records.has(parsed.data.id)) damaged = true;
      else records.set(parsed.data.id, parsed.data);
    }
  }
  const links = new Map<string, WorkerSessionRecord>();
  const parents = new Map<string, string>();
  if (workerLinks !== undefined) {
    damaged ||= !Array.isArray(workerLinks);
    for (const item of Array.isArray(workerLinks) ? workerLinks : []) {
      const parsed = workerRecord.safeParse(item);
      if (!parsed.success) {
        damaged = true;
        continue;
      }
      const link = parsed.data;
      if (
        links.has(link.id) ||
        parents.has(link.workerSessionId) ||
        workerWouldCycle(parents, link.parentSessionId, link.workerSessionId)
      ) {
        damaged = true;
        continue;
      }
      links.set(link.id, link);
      parents.set(link.workerSessionId, link.parentSessionId);
    }
  }
  return {
    index: {
      ...otherFields,
      sessions: [...valid.values()],
      ...(pending.size && { pendingSessionDeletes: [...pending] }),
      recentProjects: projects,
      ...(worktrees !== undefined && { worktrees: [...records.values()] }),
      ...(workerLinks !== undefined && { workerLinks: [...links.values()] }),
    },
    damaged,
    damagedOwners,
  };
}
