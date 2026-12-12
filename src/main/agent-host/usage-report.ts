// @env node
import { hash } from "node:crypto";
import { basename } from "node:path";
import { setImmediate } from "node:timers/promises";

import { RUN_SUBTASK_TOOL_NAME } from "../../shared/constants";
import type { Snapshot } from "../../shared/contract";
import type { UsageBreakdown, UsageReport } from "../../shared/usage";
import {
  USAGE_CACHE_ENTRY_LIMIT,
  USAGE_PARALLEL_FILE_BYTES,
  USAGE_READ_GROUP_SIZE,
} from "./constants";
import { accumulateUsage, assistantUsage } from "./context-compaction";
import type { SessionStore } from "./session-store";
import { readSubtaskTrace } from "./subtask-record";
import type {
  CachedTranscriptUsage,
  TimedAssistantMessage,
  TranscriptUsageSource,
  UsageEntry,
  UsageTranscript,
} from "./types";

const usageCache = new WeakMap<SessionStore, Map<string, CachedTranscriptUsage>>();
const pendingReports = new WeakMap<SessionStore, Promise<UsageReport>>();

function emptyUsage(): Snapshot["usage"] {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costTotal: 0 };
}

function localDay(timestamp: number): string | null {
  if (!Number.isFinite(timestamp)) return null;
  const day = new Date(timestamp);
  if (!Number.isFinite(day.getTime())) return null;
  return [
    String(day.getFullYear()).padStart(4, "0"),
    String(day.getMonth() + 1).padStart(2, "0"),
    String(day.getDate()).padStart(2, "0"),
  ].join("-");
}

function add(
  rows: Map<string, UsageBreakdown>,
  key: string,
  label: string | null,
  usage: Snapshot["usage"],
  description?: string,
): void {
  let row = rows.get(key);
  if (!row) {
    row = { key, label, description, usage: emptyUsage() };
    rows.set(key, row);
  }
  accumulateUsage(row.usage, usage);
}

function assistantKey(message: TimedAssistantMessage): string {
  // Old forks already share these transcript fields, including PI's message timestamp.
  return (
    message.pilotUsageId ??
    hash(
      "sha256",
      JSON.stringify([
        message.pilotTiming,
        message.timestamp,
        message.provider,
        message.model,
        message.content,
        message.usage,
      ]),
      "hex",
    )
  );
}

function transcriptInfo(
  store: SessionStore,
  id: string,
  requireFile = false,
): UsageTranscript | undefined {
  const session = store.getMeta(id);
  if (!session) return;
  const stat = store.transcriptStat(id);
  // Empty chats can lack a transcript, but an existing transcript must not vanish mid-scan.
  if (!stat && requireFile) throw new Error("Missing transcript");
  if (!stat) return;
  return { id, ...stat, project: store.projectOf(session.workingDirectory) ?? null };
}

function matches(
  source: UsageTranscript,
  current: Pick<UsageTranscript, "version" | "project">,
): boolean {
  return source.version === current.version && source.project === current.project;
}

async function readEntries(
  store: SessionStore,
  { id, project }: UsageTranscript,
): Promise<UsageEntry[]> {
  const saved = await store.readTranscript(id);
  // A damaged transcript must not reserve deduplication keys or contribute partial totals.
  const entries: UsageEntry[] = [];
  const collect = (...entry: UsageEntry): void => {
    const [, , source] = entry;
    if (Object.values(source).some((value) => value !== null && typeof value !== "string"))
      throw new Error("Unreadable transcript usage source");
    entries.push(entry);
  };
  const callers = new Map<string, TranscriptUsageSource>();
  for (const message of saved.messages) {
    if (message.role === "assistant") {
      const assistant: TimedAssistantMessage = message;
      const source = {
        project: assistant.pilotUsageProject === undefined ? project : assistant.pilotUsageProject,
        provider: assistant.provider || null,
        model: assistant.model || null,
      };
      for (const block of assistant.content ?? []) {
        if (block.type === "toolCall") callers.set(block.id, source);
      }
      if (assistant.usage)
        collect(
          "assistant:" + assistantKey(assistant),
          assistant.pilotTiming?.endedAt ?? assistant.timestamp,
          source,
          assistantUsage(assistant.usage),
        );
    } else if (message.role === "toolResult" && message.toolName === RUN_SUBTASK_TOOL_NAME) {
      const trace = readSubtaskTrace(message.details);
      if (trace) {
        const source = callers.get(message.toolCallId) ?? {
          project,
          provider: null,
          model: null,
        };
        const usageSource = trace.usageModel ? { ...source, ...trace.usageModel } : source;
        collect("subtask:" + message.toolCallId, message.timestamp, usageSource, trace.usage);
      }
    }
  }
  for (const item of saved.compactions) {
    if (!item.usage) continue;
    collect(
      "compaction:" + item.id,
      item.timestamp,
      {
        project: item.usageProject === undefined ? project : item.usageProject,
        provider: item.usageModel?.provider ?? null,
        model: item.usageModel?.model ?? null,
      },
      item.usage,
    );
  }
  return entries;
}

export async function readUsageReport(store: SessionStore): Promise<UsageReport> {
  // Concurrent refreshes share the read budget but must still see mutations since the previous scan.
  const previous = pendingReports.get(store);
  const run = (): Promise<UsageReport> => scanUsage(store);
  const pending = previous ? previous.then(run, run) : run();
  pendingReports.set(store, pending);
  try {
    return await pending;
  } finally {
    if (pendingReports.get(store) === pending) pendingReports.delete(store);
  }
}

async function scanUsage(store: SessionStore): Promise<UsageReport> {
  const cached = usageCache.get(store);
  const refreshed = new Map<string, CachedTranscriptUsage>();
  let available = USAGE_CACHE_ENTRY_LIMIT;
  const total = emptyUsage();
  const days = new Map<string, UsageBreakdown>();
  const projects = new Map<string, UsageBreakdown>();
  const models = new Map<string, UsageBreakdown>();
  const seen = new Set<string>();
  let unreadableSessions = 0;

  const record = (
    id: string,
    timestamp: number,
    { project, model, provider }: TranscriptUsageSource,
    usage: Snapshot["usage"],
  ): void => {
    const values = [
      usage.input,
      usage.output,
      usage.cacheRead,
      usage.cacheWrite ?? 0,
      usage.costTotal,
    ];
    if (seen.has(id) || values.some((value) => !Number.isFinite(value) || value < 0)) return;
    if (!values.some((value) => value > 0)) return;
    seen.add(id);
    const day = localDay(timestamp);
    accumulateUsage(total, usage);
    add(days, day ?? "", day, usage);
    add(
      projects,
      project ?? "",
      project ? basename(project) || project : null,
      usage,
      project ?? undefined,
    );
    add(models, JSON.stringify([provider, model]), model, usage, provider ?? undefined);
  };

  const commit = (id: string, data: CachedTranscriptUsage): void => {
    for (const entry of data.entries) record(...entry);
    if (data.entries.length <= available) {
      refreshed.set(id, data);
      available -= data.entries.length;
    }
  };

  const sessions = store.list().toSorted((a, b) => a.createdAt - b.createdAt);
  let index = 0;
  while (index < sessions.length) {
    // Yield between groups. Reading a large transcript in isolation bounds concurrent parse work.
    await setImmediate();
    const batch: UsageTranscript[] = [];
    const end = Math.min(index + USAGE_READ_GROUP_SIZE, sessions.length);
    while (index < end) {
      const { id } = sessions[index];
      let large = false;
      try {
        const source = transcriptInfo(store, id);
        if (source) {
          const previous = cached?.get(id);
          large = source.size > USAGE_PARALLEL_FILE_BYTES;
          const reusable = previous && matches(source, previous);
          if (batch.length && (large || reusable)) break;
          if (reusable) commit(id, previous);
          else batch.push(source);
        }
      } catch {
        unreadableSessions++;
      }
      index++;
      if (large) break;
    }
    if (!batch.length) continue;

    const results = await Promise.allSettled(batch.map((source) => readEntries(store, source)));
    // The oldest fork owns a shared usage key regardless of read completion order.
    for (const [position, result] of results.entries()) {
      const source = batch[position];
      const { id } = source;
      try {
        const latest = transcriptInfo(store, id, true);
        if (!latest) continue;
        if (matches(source, latest)) {
          if (result.status === "rejected") unreadableSessions++;
          else
            commit(id, { version: latest.version, project: latest.project, entries: result.value });
          continue;
        }
        // Retry a concurrent write once. Never cache a moving target or reserve its deduplication keys.
        const entries = await readEntries(store, latest);
        const checked = transcriptInfo(store, id, true);
        if (!checked) continue;
        if (matches(latest, checked))
          commit(id, { version: latest.version, project: latest.project, entries });
        else unreadableSessions++;
      } catch {
        if (store.getMeta(id)) unreadableSessions++;
      }
    }
  }

  usageCache.set(store, refreshed);
  return {
    total,
    days: [...days.values()].sort((a, b) => b.key.localeCompare(a.key)),
    projects: [...projects.values()].sort((a, b) => a.key.localeCompare(b.key)),
    models: [...models.values()].sort((a, b) => (a.label ?? "").localeCompare(b.label ?? "")),
    unreadableSessions,
  };
}
