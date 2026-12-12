// @env node
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { setImmediate } from "node:timers/promises";

import { RUN_SUBTASK_TOOL_NAME } from "../../shared/constants";
import type { Snapshot } from "../../shared/contract";
import type { UsageBreakdown, UsageReport } from "../../shared/usage";
import { USAGE_CACHE_ENTRY_LIMIT } from "./constants";
import { accumulateUsage, assistantUsage } from "./context-compaction";
import type { SessionStore } from "./session-store";
import { readSubtaskTrace } from "./subtask-record";
import type {
  CachedTranscriptUsage,
  TimedAssistantMessage,
  TranscriptUsageSource,
  UsageEntry,
} from "./types";

const usageCache = new WeakMap<SessionStore, Map<string, CachedTranscriptUsage>>();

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
    createHash("sha256")
      .update(
        JSON.stringify([
          message.pilotTiming,
          message.timestamp,
          message.provider,
          message.model,
          message.content,
          message.usage,
        ]),
      )
      .digest("hex")
  );
}

export async function readUsageReport(store: SessionStore): Promise<UsageReport> {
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

  for (const session of store.list().toSorted((a, b) => a.createdAt - b.createdAt)) {
    // Yield between transcripts so a large profile does not block Agent events.
    await setImmediate();
    const current = store.getMeta(session.id);
    if (!current) continue;
    // A damaged transcript must not reserve deduplication keys or contribute partial totals.
    const entries: UsageEntry[] = [];
    const collect: typeof record = (...entry) => {
      const [, , source] = entry;
      if (Object.values(source).some((value) => value !== null && typeof value !== "string"))
        throw new Error("Unreadable transcript usage source");
      entries.push(entry);
    };
    try {
      const project = store.projectOf(current.workingDirectory) ?? null;
      const version = store.transcriptVersion(current.id);
      if (!version) continue;
      const previous = cached?.get(current.id);
      if (previous?.version === version && previous.project === project) {
        for (const entry of previous.entries) record(...entry);
        if (previous.entries.length <= available) {
          refreshed.set(current.id, previous);
          available -= previous.entries.length;
        }
        continue;
      }
      const saved = await store.readTranscript(current.id);
      if (!store.getMeta(current.id)) continue;
      const callers = new Map<string, TranscriptUsageSource>();
      for (const message of saved.messages) {
        if (message.role === "assistant") {
          const assistant: TimedAssistantMessage = message;
          const source = {
            project:
              assistant.pilotUsageProject === undefined ? project : assistant.pilotUsageProject,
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
      if (entries.length <= available && store.transcriptVersion(current.id) === version) {
        refreshed.set(current.id, { version, project, entries });
        available -= entries.length;
      }
    } catch {
      unreadableSessions++;
      continue;
    }
    for (const entry of entries) record(...entry);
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
