// @env node
import { createHash } from "node:crypto";

import { z } from "zod";

import type { RunRef, SessionMeta, UiAgentEvent } from "../../shared/contract";
import type {
  BackgroundCommandResult,
  NotificationHistoryEntry,
  TaskRecovery,
} from "../../shared/task-notifications";
import {
  formatVersion,
  parseStoredJson,
  readStoredText,
  writeStorageAtomic,
} from "../storage-format";
import { HISTORY_FORMAT_VERSION, NOTIFICATION_TITLE_LIMIT } from "./constants";
import type { TaskNotificationOptions } from "./types";

const recoverySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("model"),
    reason: z.enum([
      "network",
      "rate-limit",
      "server",
      "credentials",
      "quota",
      "capability",
      "context-limit",
      "other",
    ]),
    providerId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal("mcp"),
    reason: z.enum(["transport", "authentication", "configuration", "unknown"]),
    scope: z.enum(["global", "project"]),
    serverId: z.string().min(1),
    recoveryId: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  }),
]);

const entrySchema = z
  .object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    sessionId: z.string().min(1),
    runId: z.string().min(1),
    title: z.string().max(NOTIFICATION_TITLE_LIMIT),
    kind: z.enum([
      "approval",
      "project-trust",
      "question",
      "plan",
      "success",
      "failed",
      "background-command",
    ]),
    status: z.enum(["pending", "resolved", "interrupted", "finished"]),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    availability: z.enum(["active", "archived", "deleted"]),
    workingDirectory: z.string().nullable().optional(),
    command: z
      .object({
        terminalId: z.uuid(),
        workingDirectory: z.string().min(1),
        result: z.enum(["success", "failed"]),
        exitCode: z.int().optional(),
      })
      .optional(),
    recovery: recoverySchema.optional(),
  })
  .refine(
    ({ kind, command }) => (kind === "background-command") === Boolean(command),
  ) satisfies z.ZodType<NotificationHistoryEntry>;

export function readNotificationHistory(path: string, strict = false): NotificationHistoryEntry[] {
  const text = readStoredText(path);
  if (text === undefined) return [];
  const raw = parseStoredJson(text);
  const header = z.object({
    formatVersion: z.literal(HISTORY_FORMAT_VERSION),
    entries: z.array(z.unknown()),
  });
  formatVersion(raw, HISTORY_FORMAT_VERSION, path);
  const data = header.parse(raw);
  const entries = new Map<string, NotificationHistoryEntry>();
  for (const value of data.entries) {
    const parsed = entrySchema.safeParse(value);
    if (parsed.success && !entries.has(parsed.data.id)) entries.set(parsed.data.id, parsed.data);
    else if (strict) throw new Error("Invalid task notification history");
  }
  return [...entries.values()];
}

function eventId({ sessionId, runId }: RunRef, kind: string, requestId?: string): string {
  return createHash("sha256")
    .update(JSON.stringify([sessionId, runId, kind, requestId]))
    .digest("hex");
}

function availability(session: SessionMeta | null): NotificationHistoryEntry["availability"] {
  return !session ? "deleted" : session.archived ? "archived" : "active";
}

export function notificationTitle(session: SessionMeta): string {
  return session.title.replace(/\s+/g, " ").trim().slice(0, NOTIFICATION_TITLE_LIMIT);
}

export class TaskNotificationHistory {
  private readonly entries = new Map<string, NotificationHistoryEntry>();
  private readonly runDirectories = new Map<string, string | null>();
  private writable = true;
  private dirty = false;

  constructor(private readonly options: TaskNotificationOptions) {
    this.read();
    this.refreshSessions(true);
  }

  private read(): void {
    const path = this.options.historyFile;
    if (!path) return;
    try {
      for (const entry of readNotificationHistory(path)) this.entries.set(entry.id, entry);
    } catch {
      this.writable = false;
      this.options.reportError("history");
    }
  }

  private flush(): void {
    if (!this.dirty || !this.writable) return;
    const file = this.options.historyFile;
    try {
      if (file)
        writeStorageAtomic(
          file,
          JSON.stringify({
            formatVersion: HISTORY_FORMAT_VERSION,
            entries: [...this.entries.values()],
          }),
          0o600,
        );
    } catch {
      this.options.reportError("history");
      return;
    }
    this.dirty = false;
    this.options.onHistoryChanged?.();
  }

  private add(
    run: RunRef,
    kind: NotificationHistoryEntry["kind"],
    status: NotificationHistoryEntry["status"],
    id: string,
    command?: BackgroundCommandResult,
    recovery?: TaskRecovery,
  ): boolean {
    if (this.entries.has(id)) return false;
    const session = this.options.getSession(run.sessionId);
    if (!session) return false;
    const time = Date.now();
    const activeDirectory = this.runDirectories.get(run.runId);
    const workingDirectory = command
      ? command.workingDirectory
      : activeDirectory !== undefined
        ? activeDirectory
        : kind === "plan"
          ? session.planMode?.proposal?.workingDirectory
          : undefined;
    this.entries.set(id, {
      id,
      sessionId: run.sessionId,
      runId: run.runId,
      kind,
      status,
      title: notificationTitle(session),
      availability: availability(session),
      createdAt: time,
      updatedAt: time,
      ...(workingDirectory !== undefined && { workingDirectory }),
      ...(command && { command }),
      ...(recovery && { recovery }),
    });
    this.dirty = true;
    return true;
  }

  private resolve(id: string, interrupted: boolean): void {
    const entry = this.entries.get(id);
    if (entry?.status !== "pending") return;
    this.entries.set(id, {
      ...entry,
      status: interrupted ? "interrupted" : "resolved",
      updatedAt: Date.now(),
    });
    this.dirty = true;
  }

  refreshSessions(restart = false): void {
    const now = Date.now();
    for (const entry of this.entries.values()) {
      const session = this.options.getSession(entry.sessionId);
      const currentAvailability = availability(session);
      const title = session ? notificationTitle(session) : entry.title;
      let status = entry.status;
      if (status === "pending") {
        if (!session || (restart && entry.kind !== "plan")) status = "interrupted";
        else if (entry.kind === "plan" && !session.planMode?.proposal) status = "resolved";
      }
      if (
        currentAvailability === entry.availability &&
        status === entry.status &&
        title === entry.title
      )
        continue;
      this.entries.set(entry.id, {
        ...entry,
        status,
        title,
        availability: currentAvailability,
        updatedAt: now,
      });
      this.dirty = true;
    }
    this.flush();
  }

  handleEvent(event: UiAgentEvent): void {
    if (event.type === "sessions") {
      this.refreshSessions();
      return;
    }
    if (!("run" in event)) return;
    switch (event.type) {
      case "run_started":
        this.runDirectories.set(event.run.runId, event.run.workingDirectory);
        return;
      case "permission_request":
        this.add(event.run, "approval", "pending", eventId(event.run, "approval", event.requestId));
        break;
      case "project_trust_request":
        this.add(
          event.run,
          "project-trust",
          "pending",
          eventId(event.run, "project-trust", event.requestId),
        );
        break;
      case "question_request":
        this.add(event.run, "question", "pending", eventId(event.run, "question", event.requestId));
        break;
      case "task_mcp_failure": {
        const { recovery } = event;
        const identity = JSON.stringify([
          recovery.scope,
          recovery.serverId,
          recovery.recoveryId,
          recovery.reason,
        ]);
        this.add(
          event.run,
          "failed",
          "finished",
          eventId(event.run, "mcp-failure", identity),
          undefined,
          recovery,
        );
        break;
      }
      case "permission_resolved":
        this.resolve(eventId(event.run, "approval", event.requestId), false);
        break;
      case "project_trust_resolved":
        this.resolve(
          eventId(event.run, "project-trust", event.requestId),
          event.interrupted === true,
        );
        break;
      case "question_resolved":
        this.resolve(eventId(event.run, "question", event.requestId), event.interrupted === true);
        break;
      case "status":
        if (event.status !== "idle") return;
        this.finishRun(event);
        this.runDirectories.delete(event.run.runId);
        break;
      default:
        return;
    }
    this.flush();
  }

  recordBackgroundCommand(run: RunRef, command: BackgroundCommandResult): boolean {
    const kind = "background-command";
    const recorded = this.add(
      run,
      kind,
      "finished",
      eventId(run, kind, command.terminalId),
      command,
    );
    this.flush();
    return recorded;
  }

  private finishRun(event: Extract<UiAgentEvent, { type: "status" }>): void {
    const { run, result } = event;
    for (const entry of this.entries.values()) {
      if (entry.sessionId === run.sessionId && entry.runId === run.runId && entry.kind !== "plan")
        this.resolve(entry.id, true);
    }
    if (result !== "success" && result !== "failed") return;
    const awaitingPlan =
      result === "success" && this.options.getSession(run.sessionId)?.planMode?.proposal;
    const kind = awaitingPlan ? "plan" : result;
    const recovery =
      event.failedRun && result === "failed"
        ? {
            kind: "model" as const,
            reason: event.failedRun.failure.kind,
            providerId: event.modelProviderId,
          }
        : undefined;
    this.add(
      run,
      kind,
      awaitingPlan ? "pending" : "finished",
      eventId(run, "completion"),
      undefined,
      recovery,
    );
  }

  list(): NotificationHistoryEntry[] {
    this.refreshSessions();
    return [...this.entries.values()].reverse().sort((a, b) => b.updatedAt - a.updatedAt);
  }

  revealableEntry(id: string): NotificationHistoryEntry | undefined {
    const entry = this.entries.get(id);
    if (entry && this.options.getSession(entry.sessionId)) return entry;
  }
}
