// @env node
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SessionStore } from "../src/main/agent-host/session-store";
import type { NextTurnQueue } from "../src/main/agent-host/types";
import { unpackArchive, writeArchive } from "../src/main/backup/archive";
import { RESTORE_DIRECTORY, WORKBENCH_TABS_FILE } from "../src/main/backup/constants";
import { checkExportDestination, collectProfileFiles } from "../src/main/backup/files";
import { ProfileBackup } from "../src/main/backup/index";
import { inspectProfile, prepareRestoredCredentials } from "../src/main/backup/profile";
import { applyPendingBackup, armRestore } from "../src/main/backup/restore";
import { backupWorkbenchJson } from "../src/main/backup/workbench";
import {
  NEW_CHAT_DRAFTS_FILE,
  SESSION_DRAFT_EXTENSION,
  SESSION_DRAFT_IMAGES_EXTENSION,
  SESSION_FORMAT_VERSION,
  SESSION_NEXT_TURN_QUEUE_EXTENSION,
  SESSION_TRANSCRIPT_EXTENSION,
} from "../src/main/constants";
import type { DesktopExit } from "../src/main/desktop-exit";
import { SCHEDULED_TASKS_FILE } from "../src/main/scheduled-tasks/constants";
import { readScheduledTasks } from "../src/main/scheduled-tasks/schema";
import type { Settings } from "../src/main/settings/types";
import { NewerFormatError } from "../src/main/storage-format";
import { NOTIFICATION_HISTORY_FILE } from "../src/main/task-notifications/constants";
import { readNotificationHistory } from "../src/main/task-notifications/history";
import type { BackupWorkbenchScope } from "../src/shared/backup";
import type { ScheduledTask } from "../src/shared/scheduled-tasks";

vi.mock("electron", () => ({ safeStorage: { getSelectedStorageBackend: () => "basic_text" } }));

let scratch: string;
let profile: string;
let stage: string;
let incoming: string;
let original: string;
let archive: string;

function put(path: string, text: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), "pilot-backup-test-"));
  profile = join(scratch, "profile");
  stage = join(profile, RESTORE_DIRECTORY);
  incoming = join(stage, "incoming");
  original = join(stage, "original");
  archive = join(scratch, "profile.pilot-backup");
  mkdirSync(profile);
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const credentials = { providers: 1, services: 2 };

it("round-trips multi-chunk binary data, legacy settings and the session index", async () => {
  const plugin = "imported-plugins/example/资产.bin";
  const bytes = Buffer.alloc(150_001, 0xd4);
  const settings = '{"providers":[],"toolRules":[{"toolName":"read_file"}]}';
  put(join(profile, plugin), bytes);
  put(join(profile, "settings.json"), settings);
  put(join(profile, "sessions", "index.json"), '{"sessions":[]}');
  put(join(profile, "skills", "主题", "SKILL.md"), "# Example");
  await writeArchive(profile, collectProfileFiles(profile), archive, () => {});
  await expect(unpackArchive(archive, incoming)).resolves.toEqual({ providers: 0, services: 0 });
  expect(readFileSync(join(incoming, plugin))).toEqual(bytes);
  const { contents } = inspectProfile(incoming, collectProfileFiles(incoming), true);
  expect(contents).toEqual({
    settings: true,
    skills: 1,
    chats: 0,
    drafts: 0,
    plugins: 0,
    rules: 1,
    scheduledTasks: 0,
    notifications: 0,
    fileTabs: 0,
  });
});

it("restores queued messages and images with the original chat and deletes them with it", async () => {
  const sessions = join(profile, "sessions");
  const store = new SessionStore(sessions);
  const { id } = store.create();
  const receipt = { id: "queued", queuedAt: 2 };
  const image = {
    type: "image",
    name: "pending.png",
    mimeType: "image/png",
    data: "iVBORw0KGgo=",
  } as const;
  const queue: NextTurnQueue = {
    entries: [
      { ...receipt, workingDirectory: null, input: { text: "", mentions: [], images: [image] } },
    ],
    received: [receipt],
  };
  store.save(id, [{ role: "user", content: "Original turn", timestamp: 1 }]);
  store.saveNextTurnQueue(id, queue);

  await writeArchive(profile, collectProfileFiles(profile), archive, () => {});
  const savedCredentials = await unpackArchive(archive, incoming);
  expect(inspectProfile(incoming, collectProfileFiles(incoming), true).contents.chats).toBe(1);
  store.remove(id);
  armRestore(stage, { phase: "pending", locale: "en", credentials: savedCredentials });
  expect(applyPendingBackup(profile)?.status).toBe("applied");
  const restored = new SessionStore(sessions);
  expect(restored.nextTurnQueue(id)).toEqual(queue);
  expect(restored.load(id)).toEqual([{ role: "user", content: "Original turn", timestamp: 1 }]);

  restored.remove(id);
  expect(existsSync(join(sessions, id + SESSION_NEXT_TURN_QUEUE_EXTENSION))).toBe(false);
  expect(restored.getMeta(id)).toBeNull();
});

it("does not replace an existing backup when the live profile changes during export", async () => {
  put(archive, "previous backup");
  put(join(profile, "settings.json"), "{}");
  await expect(
    writeArchive(profile, collectProfileFiles(profile), archive, () => {
      throw new Error("Profile changed");
    }),
  ).rejects.toThrow("Profile changed");
  expect(readFileSync(archive, "utf8")).toBe("previous backup");
});

it("does not save a backup inside a data root, including a child whose name starts with two dots", () => {
  const inside = join(profile, "skills", "..notes");
  mkdirSync(inside, { recursive: true });
  expect(() => checkExportDestination(profile, join(inside, "example.pilot-backup"))).toThrow(
    "请选择备份数据目录以外的位置",
  );
  expect(checkExportDestination(profile, archive)).toBe(
    join(realpathSync.native(scratch), basename(archive)),
  );
});

it("rejects a backup inside a data root when the profile is reached through a directory alias", () => {
  const alias = join(scratch, "profile-alias");
  const name = "example.pilot-backup";
  symlinkSync(profile, alias, "junction");
  mkdirSync(join(profile, "skills"));

  expect(() => checkExportDestination(alias, join(alias, "skills", name))).toThrow(
    "请选择备份数据目录以外的位置",
  );
  expect(checkExportDestination(alias, join(alias, name))).toBe(
    join(realpathSync.native(profile), name),
  );
});

it.each([
  ['{"type":"pilot-backup","formatVersion":3}\nend\n', /较新版/],
  [
    '{"type":"pilot-backup","formatVersion":1}\n{"path":"scheduled-tasks.json","size":0,"mode":384}\nend\n',
    /有效的 Pilot 备份/,
  ],
  [
    '{"type":"pilot-backup","formatVersion":1}\n{"path":"unknown/data","size":0,"mode":384}\nend\n',
    /有效的 Pilot 备份/,
  ],
  [
    '{"type":"pilot-backup","formatVersion":1}\n{"path":"skills/demo/entry","size":3,"mode":384}\nYg==\nend\n',
    /有效的 Pilot 备份/,
  ],
])("rejects unsupported or inconsistent backup records", async (contents, message) => {
  put(archive, gzipSync(contents));
  await expect(unpackArchive(archive, incoming)).rejects.toThrow(message);
});

it("recognizes a newer persisted transcript version before replacing live data", () => {
  put(join(incoming, "sessions", "chat.jsonl"), '{"type":"pilot_transcript","formatVersion":2}\n');
  expect(() => inspectProfile(incoming, collectProfileFiles(incoming), true)).toThrow(
    NewerFormatError,
  );
});

it("recognizes a newer persisted queue version before replacing live data", () => {
  const path = join(incoming, "sessions", "chat" + SESSION_NEXT_TURN_QUEUE_EXTENSION);
  put(path, JSON.stringify({ formatVersion: SESSION_FORMAT_VERSION + 1 }));
  expect(() => inspectProfile(incoming, collectProfileFiles(incoming), true)).toThrow(
    NewerFormatError,
  );
});

it("keeps readable encrypted credentials and clears unavailable credentials once per service", async () => {
  const settings: Settings = {
    providers: [
      {
        id: "local",
        name: "Local",
        kind: "openai-compatible",
        modelId: "local",
        apiKey: "readable",
      },
      { id: "remote", name: "Remote", kind: "anthropic", modelId: "remote", apiKey: "unreadable" },
    ],
    activeProviderId: "local",
    mcpServers: [
      {
        id: "remote",
        name: "Remote",
        enabled: true,
        policy: "confirm",
        transport: { type: "http", url: "https://example.test/" },
        encryptedHeaders: "unreadable",
        encryptedImport: "unreadable",
      },
    ],
    mcpOAuth: { remote: { binding: "binding", encryptedState: "unreadable" } },
  };
  await expect(
    prepareRestoredCredentials(settings, async (value) => value === "readable"),
  ).resolves.toEqual({ providers: 1, services: 1 });
  expect(settings.providers.map(({ apiKey }) => apiKey)).toEqual(["readable", undefined]);
  expect(settings.mcpServers?.[0]).toMatchObject({ enabled: false });
  expect(settings.mcpServers?.[0]).not.toHaveProperty("encryptedHeaders");
  expect(settings.mcpOAuth).toEqual({});
});

it("applies only a confirmed backup and replaces absent roots without touching other profile data", () => {
  put(join(profile, "settings.json"), "original");
  put(join(profile, "skills", "only-local", "SKILL.md"), "original");
  put(join(profile, "logs", "pilot.log"), "separate");
  put(join(incoming, "settings.json"), "unconfirmed");
  expect(applyPendingBackup(profile)).toBeUndefined();
  expect(readFileSync(join(profile, "settings.json"), "utf8")).toBe("original");
  expect(existsSync(stage)).toBe(false);

  put(join(incoming, "settings.json"), "from backup");
  armRestore(stage, { phase: "pending", locale: "zh-TW", credentials });
  expect(applyPendingBackup(profile)).toEqual({ status: "applied", locale: "zh-TW", credentials });
  expect(readFileSync(join(profile, "settings.json"), "utf8")).toBe("from backup");
  expect(readFileSync(join(profile, "logs", "pilot.log"), "utf8")).toBe("separate");
  expect(existsSync(join(profile, "skills"))).toBe(false);
  expect(existsSync(stage)).toBe(false);
});

it.each(["saving", "replacing", "rolling-back"] as const)(
  "rolls back an interrupted %s phase",
  (phase) => {
    put(join(profile, "settings.json"), phase === "replacing" ? "incoming" : "local");
    put(join(original, "sessions", "chat.jsonl"), "local chat");
    put(join(incoming, "skills", "incoming", "SKILL.md"), "incoming skill");
    if (phase === "replacing") put(join(original, "settings.json"), "local");
    armRestore(stage, { phase, locale: "zh", credentials });
    expect(applyPendingBackup(profile)?.status).toBe("rolled-back");
    expect(readFileSync(join(profile, "settings.json"), "utf8")).toBe("local");
    expect(readFileSync(join(profile, "sessions", "chat.jsonl"), "utf8")).toBe("local chat");
    expect(existsSync(join(profile, "skills"))).toBe(false);
    expect(existsSync(stage)).toBe(false);
  },
);

it("preserves original data when rollback is blocked and retries on the next start", () => {
  put(join(profile, "settings.json"), "blocking file");
  put(join(original, "settings.json"), "local");
  armRestore(stage, { phase: "rolling-back", locale: "en", credentials });
  expect(applyPendingBackup(profile)?.status).toBe("blocked");
  expect(readFileSync(join(original, "settings.json"), "utf8")).toBe("local");
  renameSync(join(profile, "settings.json"), join(scratch, "blocking file"));
  expect(applyPendingBackup(profile)?.status).toBe("rolled-back");
  expect(readFileSync(join(profile, "settings.json"), "utf8")).toBe("local");
  expect(existsSync(stage)).toBe(false);
});

const immediateRestart = {
  restartForRestore: async (prepare: () => void) => prepare(),
} as DesktopExit;

it.each(["export", "legacy restore"])(
  "excludes pending session deletes from %s without changing the source profile",
  async (mode) => {
    const sessions = join(profile, "sessions");
    const store = new SessionStore(sessions);
    const kept = store.create();
    const deleted = randomUUID();
    const draft = { id: randomUUID(), draft: ["still here"], settings: {} };
    store.save(kept.id, [{ role: "user", content: "Keep this", timestamp: 1 }]);
    const index = join(sessions, "index.json");
    put(
      index,
      JSON.stringify({
        sessions: [kept],
        pendingSessionDeletes: [deleted, kept.id, "index", "new-chat-drafts"],
      }),
    );
    put(index + ".tmp", "previous session titles");
    const removedFiles = [
      deleted + SESSION_TRANSCRIPT_EXTENSION,
      deleted + SESSION_DRAFT_EXTENSION,
      deleted + SESSION_DRAFT_IMAGES_EXTENSION,
      deleted + SESSION_NEXT_TURN_QUEUE_EXTENSION,
    ];
    for (const name of removedFiles) {
      put(join(sessions, name), "[]");
      put(join(sessions, name + ".tmp"), "private attachment");
    }
    for (const domain of ["background-commands", "verification"]) {
      put(join(sessions, domain, deleted, randomUUID() + ".json"), "private output");
      put(join(sessions, domain, kept.id, "saved.json"), "kept output");
    }
    const deletedDraft = {
      id: deleted,
      draft: ["removed"],
      settings: {},
      workingDirectory: scratch,
    };
    const sharedDrafts = (entries: unknown[]): unknown =>
      mode === "export" ? entries : { formatVersion: SESSION_FORMAT_VERSION, entries };
    put(join(sessions, NEW_CHAT_DRAFTS_FILE), JSON.stringify(sharedDrafts([deletedDraft, draft])));
    put(join(sessions, NEW_CHAT_DRAFTS_FILE + ".tmp"), JSON.stringify([deletedDraft]));
    const tabs = [{ sessionId: deleted, workingDirectory: scratch, files: [{ path: "gone.md" }] }];
    put(join(profile, WORKBENCH_TABS_FILE), backupWorkbenchJson(tabs));
    const sourceFiles = collectProfileFiles(profile);
    if (mode === "export") {
      await new ProfileBackup(profile).export(archive, tabs);
      await unpackArchive(archive, incoming);
    } else {
      await writeArchive(profile, sourceFiles, archive, () => {});
    }
    const target = join(scratch, "target");
    mkdirSync(target);
    const backup = new ProfileBackup(target);
    const preview = await backup.preview(archive);
    const filtered = mode === "export" ? incoming : join(target, RESTORE_DIRECTORY, "incoming");
    expect(collectProfileFiles(filtered).map(({ path }) => path)).toEqual(
      [
        `sessions/${kept.id}${SESSION_TRANSCRIPT_EXTENSION}`,
        `sessions/background-commands/${kept.id}/saved.json`,
        `sessions/verification/${kept.id}/saved.json`,
        "sessions/index.json",
        `sessions/${NEW_CHAT_DRAFTS_FILE}`,
        WORKBENCH_TABS_FILE,
      ].sort(),
    );
    expect(
      JSON.parse(readFileSync(join(filtered, "sessions", NEW_CHAT_DRAFTS_FILE), "utf8")),
    ).toEqual(sharedDrafts([draft]));
    expect(JSON.parse(readFileSync(join(filtered, "sessions", "index.json"), "utf8"))).toEqual({
      sessions: [kept],
    });
    expect(readFileSync(join(filtered, WORKBENCH_TABS_FILE), "utf8")).toBe(backupWorkbenchJson([]));
    expect(preview.incoming).toMatchObject({ chats: 1, drafts: 1, fileTabs: 0 });
    await backup.restore(preview.token, "en", immediateRestart);
    expect(applyPendingBackup(target)).toMatchObject({ status: "applied", workbench: [] });
    expect(
      collectProfileFiles(target).some(
        ({ path }) => path.includes(deleted) || path.endsWith(".tmp"),
      ),
    ).toBe(false);
    const restored = new SessionStore(join(target, "sessions"));
    expect(restored.getMeta(deleted)).toBeNull();
    expect(restored.load(kept.id)).toMatchObject([{ content: "Keep this" }]);
    expect(restored.newChatDraft()).toEqual(draft);
    expect(collectProfileFiles(profile)).toEqual(sourceFiles);
  },
);

function expandedFixture(
  directory: string,
  workingDirectory: string,
  name: string,
): {
  session: ReturnType<SessionStore["create"]>;
  task: ScheduledTask;
  tabs: BackupWorkbenchScope[];
} {
  const sessions = new SessionStore(join(directory, "sessions"));
  const session = sessions.create(workingDirectory);
  const task: ScheduledTask = {
    id: randomUUID(),
    title: name,
    prompt: "Read the report.",
    directory: workingDirectory,
    paused: false,
    frequency: "daily",
    start: "2037-06-01T12:00",
    timeZone: "UTC",
    nextAt: 2_127_471_600_000,
    model: { providerId: "provider", modelId: "model" },
    thinkingLevel: "low",
    runs: [
      { id: randomUUID(), at: 10, trigger: "manual", status: "success", sessionId: session.id },
    ],
  };
  put(join(directory, SCHEDULED_TASKS_FILE), JSON.stringify({ formatVersion: 1, tasks: [task] }));
  put(
    join(directory, NOTIFICATION_HISTORY_FILE),
    JSON.stringify({
      formatVersion: 1,
      entries: [
        {
          id: "a".repeat(64),
          sessionId: session.id,
          runId: randomUUID(),
          title: name,
          kind: "success",
          status: "finished",
          workingDirectory,
          createdAt: 1,
          updatedAt: 1,
          availability: "active",
        },
      ],
    }),
  );
  const tabs = [
    {
      sessionId: session.id,
      workingDirectory,
      selectedPath: "report.md",
      files: [
        {
          path: "report.md",
          line: 7,
          scrollTop: 28,
          markdown: { view: "split" as const, scrollTop: 19 },
        },
        { path: "notes/next.md" },
      ],
    },
  ];
  return { session, task, tabs };
}

it("previews ownership and restores schedules paused with notification history and scoped tabs", async () => {
  const source = expandedFixture(profile, join(scratch, "original worktree"), "Source task");
  const targetPath = join(scratch, "target");
  const target = expandedFixture(targetPath, join(scratch, "other worktree"), "Current task");
  const backup = new ProfileBackup(profile);
  await backup.export(archive, [...source.tabs, { ...target.tabs[0]! }]);

  const restore = new ProfileBackup(targetPath);
  const preview = await restore.preview(archive, target.tabs);
  expect(preview.current).toMatchObject({ scheduledTasks: 1, notifications: 1, fileTabs: 2 });
  expect(preview.incoming).toMatchObject({ scheduledTasks: 1, notifications: 1, fileTabs: 2 });
  expect(preview.currentOwnership.scheduledTasks).toEqual([
    {
      id: target.task.id,
      title: target.task.title,
      workingDirectory: target.task.directory,
      paused: false,
    },
  ]);
  expect(preview.incomingOwnership).toEqual({
    scheduledTasks: [
      {
        id: source.task.id,
        title: source.task.title,
        workingDirectory: source.task.directory,
        paused: true,
      },
    ],
    notifications: [
      {
        sessionId: source.session.id,
        title: source.task.title,
        workingDirectory: source.task.directory,
        count: 1,
      },
    ],
    fileTabs: [
      {
        sessionId: source.session.id,
        title: source.session.title,
        workingDirectory: source.task.directory,
        count: 2,
      },
    ],
  });
  expect(readScheduledTasks(join(targetPath, SCHEDULED_TASKS_FILE))).toEqual([target.task]);
  await restore.restore(preview.token, "en", immediateRestart);
  expect(applyPendingBackup(targetPath)).toMatchObject({
    status: "applied",
    restoreId: preview.token,
    workbench: source.tabs,
  });
  expect(readScheduledTasks(join(targetPath, SCHEDULED_TASKS_FILE))).toEqual([
    { ...source.task, paused: true },
  ]);
  expect(readNotificationHistory(join(targetPath, NOTIFICATION_HISTORY_FILE))).toMatchObject([
    { sessionId: source.session.id, workingDirectory: source.task.directory },
  ]);
  expect(new SessionStore(join(targetPath, "sessions")).getMeta(target.session.id)).toBeNull();
});

it("opens a format 1 backup and replaces expanded local data only after confirmation", async () => {
  const current = expandedFixture(profile, join(scratch, "local folder"), "Local task");
  put(archive, gzipSync('{"type":"pilot-backup","formatVersion":1}\nend\n'));
  const restore = new ProfileBackup(profile);
  const first = await restore.preview(archive, current.tabs);
  expect(first.incoming).toMatchObject({ scheduledTasks: 0, notifications: 0, fileTabs: 0 });
  restore.cancel(first.token);
  expect(applyPendingBackup(profile)).toBeUndefined();
  expect(readScheduledTasks(join(profile, SCHEDULED_TASKS_FILE))).toEqual([current.task]);
  expect(readNotificationHistory(join(profile, NOTIFICATION_HISTORY_FILE))).toHaveLength(1);
  const next = await restore.preview(archive, current.tabs);
  await restore.restore(next.token, "en", immediateRestart);
  expect(applyPendingBackup(profile)).toMatchObject({ status: "applied", workbench: [] });
  expect(readScheduledTasks(join(profile, SCHEDULED_TASKS_FILE))).toEqual([]);
  expect(readNotificationHistory(join(profile, NOTIFICATION_HISTORY_FILE))).toEqual([]);
});

it("rejects an archived tab scope that claims another session's directory", async () => {
  const { tabs } = expandedFixture(profile, join(scratch, "project"), "Current task");
  put(
    join(profile, WORKBENCH_TABS_FILE),
    backupWorkbenchJson([{ ...tabs[0]!, workingDirectory: join(scratch, "unrelated") }]),
  );
  await writeArchive(profile, collectProfileFiles(profile), archive, () => {});
  await expect(new ProfileBackup(profile).preview(archive, tabs)).rejects.toThrow(
    "有效的 Pilot 备份",
  );
  expect(existsSync(stage)).toBe(false);
});

it("rolls back a partial replacement of the expanded backup files", () => {
  const local = expandedFixture(original, join(scratch, "local folder"), "Local task");
  const restored = expandedFixture(profile, join(scratch, "restored folder"), "Restored task");
  put(join(original, WORKBENCH_TABS_FILE), backupWorkbenchJson(local.tabs));
  put(join(profile, WORKBENCH_TABS_FILE), backupWorkbenchJson(restored.tabs));
  mkdirSync(incoming);
  armRestore(stage, { phase: "replacing", locale: "en", credentials, restoreId: randomUUID() });
  expect(applyPendingBackup(profile)).toEqual({ status: "rolled-back", locale: "en", credentials });
  expect(readScheduledTasks(join(profile, SCHEDULED_TASKS_FILE))).toEqual([local.task]);
  expect(readNotificationHistory(join(profile, NOTIFICATION_HISTORY_FILE))).toMatchObject([
    { sessionId: local.session.id },
  ]);
  expect(readFileSync(join(profile, WORKBENCH_TABS_FILE), "utf8")).toBe(
    backupWorkbenchJson(local.tabs),
  );
  expect(new SessionStore(join(profile, "sessions")).getMeta(local.session.id)).toBeTruthy();
});
