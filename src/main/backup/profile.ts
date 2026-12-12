// @env node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type {
  BackupContents,
  BackupCredentials,
  BackupOwnership,
  BackupWorkbenchScope,
} from "../../shared/backup";
import type { ScheduledTask } from "../../shared/scheduled-tasks";
import type { NotificationHistoryEntry } from "../../shared/task-notifications";
import { readNextTurnQueue } from "../agent-host/next-turn-storage";
import { headerVersion, sessionEntries, transcriptPrefix } from "../agent-host/session-format";
import { parseNewChatDrafts, parseSessionIndex, sessionFileKey } from "../agent-host/session-index";
import { sameProjectPath } from "../agent-host/session-relocation";
import {
  NEW_CHAT_DRAFTS_FILE,
  SESSION_DRAFT_EXTENSION,
  SESSION_DRAFT_IMAGES_EXTENSION,
  SESSION_NEXT_TURN_QUEUE_EXTENSION,
  SESSION_TRANSCRIPT_EXTENSION,
  SETTINGS_FILE_NAME,
  SETTINGS_FORMAT_VERSION,
} from "../constants";
import { SCHEDULED_TASKS_FILE } from "../scheduled-tasks/constants";
import { readScheduledTasks } from "../scheduled-tasks/schema";
import { parseSettings } from "../settings/schema";
import type { Settings } from "../settings/types";
import {
  NewerFormatError,
  parseStoredJson,
  readStoredText,
  writeStorageAtomic,
} from "../storage-format";
import { NOTIFICATION_HISTORY_FILE } from "../task-notifications/constants";
import { readNotificationHistory } from "../task-notifications/history";
import { BACKUP_INVALID, WORKBENCH_TABS_FILE } from "./constants";
import type { BackupOverrides, ProfileFile } from "./types";
import { readBackupWorkbench } from "./workbench";

function readBackupDataset<T>(read: () => T[], strict: boolean): T[] {
  try {
    return read();
  } catch (error) {
    if (error instanceof NewerFormatError) throw error;
    if (strict) throw new Error(BACKUP_INVALID, { cause: error });
    return [];
  }
}

function excludedSessionFile(name: string, deleted: ReadonlySet<string>): boolean {
  if (!deleted.size) return false;
  if (name === "index.json.tmp" || name === NEW_CHAT_DRAFTS_FILE + ".tmp") return true;
  const original = name.endsWith(".tmp") ? name.slice(0, -4) : name;
  return [
    SESSION_TRANSCRIPT_EXTENSION,
    SESSION_DRAFT_EXTENSION,
    SESSION_DRAFT_IMAGES_EXTENSION,
    SESSION_NEXT_TURN_QUEUE_EXTENSION,
  ].some(
    (extension) =>
      original.endsWith(extension) &&
      deleted.has(sessionFileKey(original.slice(0, -extension.length))),
  );
}

function notificationOwners(entries: NotificationHistoryEntry[]): BackupOwnership["notifications"] {
  const groups = new Map<string, BackupOwnership["notifications"][number]>();
  for (const entry of entries) {
    const { sessionId, title, workingDirectory } = entry;
    const key = JSON.stringify([sessionId, workingDirectory]);
    const grouping = groups.get(key);
    if (grouping) grouping.count++;
    else
      groups.set(key, {
        sessionId,
        title,
        workingDirectory: workingDirectory ?? undefined,
        count: 1,
      });
  }
  return [...groups.values()];
}

export function inspectProfile(
  directory: string,
  files: readonly ProfileFile[],
  strict: boolean,
  rendererWorkbench?: BackupWorkbenchScope[],
): {
  contents: BackupContents;
  ownership: BackupOwnership;
  settings: Settings | undefined;
  schedules: ScheduledTask[];
  workbench: BackupWorkbenchScope[];
  overrides: BackupOverrides;
} {
  const paths = new Set(files.map(({ path }) => path));
  const settingsFile = join(directory, SETTINGS_FILE_NAME);
  const settings = paths.has(SETTINGS_FILE_NAME)
    ? parseSettings(readFileSync(settingsFile), settingsFile)
    : undefined;
  if (strict && paths.has(SETTINGS_FILE_NAME) && !settings) throw new Error(BACKUP_INVALID);
  const indexFile = join(directory, "sessions", "index.json");
  const indexText = readStoredText(indexFile);
  const parsed = indexText === undefined ? undefined : parseSessionIndex(indexText, indexFile);
  if (strict && parsed?.damaged) throw new Error(BACKUP_INVALID);
  const chats = new Set(parsed?.index.sessions.map(({ id }) => id));
  const owners = new Set([...chats].map(sessionFileKey));
  const deleted = new Set(
    parsed?.index.pendingSessionDeletes?.map(sessionFileKey).filter((key) => !owners.has(key)),
  );
  const overrides: BackupOverrides = new Map();
  if (deleted.size) {
    const raw = parseStoredJson(indexText);
    if (!raw || typeof raw !== "object") throw new Error(BACKUP_INVALID);
    overrides.set(
      "sessions/index.json",
      JSON.stringify({ ...raw, pendingSessionDeletes: undefined }),
    );
  }
  const scopes = new Map(
    parsed?.index.sessions.flatMap(({ id, title, workingDirectory, archived, standalone }) =>
      workingDirectory && !archived && !standalone
        ? [[id, { title, workingDirectory }] as const]
        : [],
    ),
  );
  const drafts = new Set<string>();
  let skills = 0;
  for (const file of paths) {
    if (/^skills\/[^/]+\/SKILL\.md$/.test(file)) skills++;
    const [root, name, nested] = file.split("/");
    if (root !== "sessions" || !name) continue;
    if (nested) {
      if (
        (name === "verification" || name === "background-commands") &&
        deleted.has(sessionFileKey(nested))
      )
        overrides.set(file, null);
      continue;
    }
    if (excludedSessionFile(name, deleted)) {
      overrides.set(file, null);
      continue;
    }
    const target = join(directory, root, name);
    if (name.endsWith(SESSION_TRANSCRIPT_EXTENSION)) {
      try {
        headerVersion(transcriptPrefix(target), target);
      } catch (error) {
        if (error instanceof NewerFormatError) throw error;
        if (strict) throw new Error(BACKUP_INVALID, { cause: error });
      }
      chats.add(name.slice(0, -SESSION_TRANSCRIPT_EXTENSION.length));
    } else if (name.endsWith(SESSION_NEXT_TURN_QUEUE_EXTENSION)) {
      try {
        readNextTurnQueue(target);
      } catch (error) {
        if (error instanceof NewerFormatError) throw error;
        if (strict) throw new Error(BACKUP_INVALID, { cause: error });
      }
    } else if (
      name === NEW_CHAT_DRAFTS_FILE ||
      name.endsWith(SESSION_DRAFT_EXTENSION) ||
      name.endsWith(SESSION_DRAFT_IMAGES_EXTENSION)
    ) {
      const raw = parseStoredJson(readStoredText(target));
      const entries = sessionEntries(raw, target);
      if (!Array.isArray(entries)) {
        if (strict || (deleted.size && name === NEW_CHAT_DRAFTS_FILE))
          throw new Error(BACKUP_INVALID);
        continue;
      }
      if (name === NEW_CHAT_DRAFTS_FILE) {
        const kept = entries.filter(
          (entry) => typeof entry?.id !== "string" || !deleted.has(sessionFileKey(entry.id)),
        );
        if (kept.length !== entries.length) {
          const contents = Array.isArray(raw) ? kept : { ...(raw as object), entries: kept };
          overrides.set(file, JSON.stringify(contents));
        }
        for (const draft of parseNewChatDrafts(kept)) {
          drafts.add(draft.id);
          if (draft.workingDirectory && !draft.standalone && !chats.has(draft.id))
            scopes.set(draft.id, { workingDirectory: draft.workingDirectory, title: "" });
        }
      } else if (entries.length) {
        const extension = name.endsWith(SESSION_DRAFT_EXTENSION)
          ? SESSION_DRAFT_EXTENSION
          : SESSION_DRAFT_IMAGES_EXTENSION;
        drafts.add(name.slice(0, -extension.length));
      }
    }
  }
  const schedules = readBackupDataset(
    () => readScheduledTasks(join(directory, SCHEDULED_TASKS_FILE)),
    strict,
  );
  if (strict && new Set(schedules.map(({ id }) => id)).size !== schedules.length)
    throw new Error(BACKUP_INVALID);
  const notifications = readBackupDataset(
    () => readNotificationHistory(join(directory, NOTIFICATION_HISTORY_FILE), strict),
    strict,
  );
  const requestedTabs =
    rendererWorkbench ??
    readBackupDataset(() => readBackupWorkbench(join(directory, WORKBENCH_TABS_FILE)), strict);
  const workbench: BackupWorkbenchScope[] = [];
  const fileTabs: BackupOwnership["fileTabs"] = [];
  const restoredScopes = new Set<string>();
  for (const entry of requestedTabs) {
    if (deleted.has(sessionFileKey(entry.sessionId))) continue;
    const owner = scopes.get(entry.sessionId);
    if (
      !owner ||
      !sameProjectPath(entry.workingDirectory, owner.workingDirectory) ||
      restoredScopes.has(entry.sessionId)
    ) {
      if (strict) throw new Error(BACKUP_INVALID);
      continue;
    }
    const { workingDirectory, title } = owner;
    workbench.push({ ...entry, workingDirectory });
    fileTabs.push({
      sessionId: entry.sessionId,
      workingDirectory,
      title,
      count: entry.files.length,
    });
    restoredScopes.add(entry.sessionId);
  }
  return {
    contents: {
      settings: paths.has(SETTINGS_FILE_NAME),
      chats: chats.size,
      drafts: drafts.size,
      skills,
      rules: settings?.toolRules?.length ?? 0,
      plugins: settings?.importedPlugins?.length ?? 0,
      scheduledTasks: schedules.length,
      notifications: notifications.length,
      fileTabs: fileTabs.reduce((count, entry) => count + entry.count, 0),
    },
    ownership: {
      scheduledTasks: schedules.map(({ id, title, directory: workingDirectory, paused }) => ({
        id,
        title,
        workingDirectory,
        paused: strict || paused,
      })),
      notifications: notificationOwners(notifications),
      fileTabs,
    },
    settings,
    schedules,
    workbench,
    overrides,
  };
}

export function pauseRestoredTasks(directory: string, tasks: ScheduledTask[]): void {
  if (tasks.some(({ paused }) => !paused)) {
    writeStorageAtomic(
      join(directory, SCHEDULED_TASKS_FILE),
      JSON.stringify({ formatVersion: 1, tasks: tasks.map((task) => ({ ...task, paused: true })) }),
      0o600,
    );
  }
}

export async function prepareRestoredCredentials(
  settings: Settings,
  canRead: (value: string, oauth?: boolean) => Promise<boolean>,
): Promise<BackupCredentials> {
  let providers = 0;
  const services = new Set<string>();
  for (const provider of settings.providers) {
    if (provider.apiKey && !(await canRead(provider.apiKey))) {
      delete provider.apiKey;
      providers++;
    }
  }
  for (const server of settings.mcpServers ?? []) {
    for (const field of ["encryptedEnv", "encryptedHeaders", "encryptedImport"] as const) {
      const value = server[field];
      if (value && !(await canRead(value))) {
        delete server[field];
        server.enabled = false;
        services.add(server.id);
      }
    }
  }
  for (const [id, credential] of Object.entries(settings.mcpOAuth ?? {})) {
    if (services.has(id) || !(await canRead(credential.encryptedState, true))) {
      delete settings.mcpOAuth?.[id];
      services.add(id);
    }
  }
  return { providers, services: services.size };
}

export function restoredSettingsJson(settings: Settings): string {
  const { recoveredFrom: _previousPath, ...portable } = settings;
  return JSON.stringify({ ...portable, formatVersion: SETTINGS_FORMAT_VERSION }, null, 2);
}

export function writeRestoredSettings(directory: string, settings: Settings): void {
  writeStorageAtomic(join(directory, SETTINGS_FILE_NAME), restoredSettingsJson(settings), 0o600);
}
