// @env node
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { SETTINGS_FILE_NAME } from "../src/main/constants";
import { ScheduledTasks } from "../src/main/scheduled-tasks";
import { loadSettings, saveSettings } from "../src/main/settings";
import { SettingsMigration } from "../src/main/settings-migration";
import {
  MIGRATION_CHANGED,
  MIGRATION_EXPIRED,
  MIGRATION_FAILED,
  MIGRATION_INVALID,
  MIGRATION_TEMPLATE_LIMIT,
} from "../src/main/settings-migration/constants";
import type { McpServerConfig, ProviderConfig, Settings } from "../src/main/settings/types";
import { SETTINGS_MIGRATION_CATEGORIES } from "../src/shared/settings-migration";

vi.mock("electron", () => ({ safeStorage: { isEncryptionAvailable: () => false } }));

const provider: ProviderConfig = {
  id: "source-id",
  kind: "openai-compatible",
  name: "Shared provider",
  baseUrl: "https://source.example.test/v1?key=source-query-marker",
  modelId: "model",
  apiKey: "source-api-marker",
};
const server: McpServerConfig = {
  id: "cbf755af-0e37-4dbb-8c61-d915e9e99281",
  name: "Example service",
  transport: { type: "http", url: "https://source.example.test/mcp?key=source-mcp-url-marker" },
  enabled: true,
  policy: "inherit",
  encryptedHeaders: "source-header-marker",
};

function profile(
  root: string,
  name: string,
  fail?: (settings: Settings) => void,
): {
  directory: string;
  skills: string;
  tasks: ScheduledTasks;
  migration: SettingsMigration;
} {
  const directory = join(root, name);
  mkdirSync(directory);
  const skills = join(directory, "skills");
  const tasks = new ScheduledTasks({
    file: join(directory, "scheduled-tasks.json"),
    run: () => Promise.resolve("success"),
    reportError: vi.fn<() => void>(),
  });
  const migration = new SettingsMigration({
    directory,
    skillsDirectory: skills,
    scheduledTasks: tasks,
    readSettings: () => loadSettings(directory),
    saveSettings: (settings) => {
      saveSettings(directory, settings);
      fail?.(settings);
    },
  });
  return { directory, skills, tasks, migration };
}

function skill(root: string, id: string, content: string): void {
  const directory = join(root, id);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, "SKILL.md"),
    `---\nname: ${id}\ndescription: Fixture\n---\n${content}`,
  );
  writeFileSync(join(directory, "example.bin"), Buffer.from([0, 1, 255]));
}

it("moves chosen categories, previews conflicts, and starts imported MCP and schedules disabled", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-migration-"));
  const root = realpathSync.native(scratch.path);
  const source = profile(root, "source");
  const target = profile(root, "target");
  saveSettings(source.directory, {
    providers: [provider],
    activeProviderId: provider.id,
    mcpServers: [server],
    promptTemplates: [{ name: "check-release", text: "Prepare release" }],
    persona: "Source persona",
    projectTrust: { [root]: { fingerprint: "f".repeat(64), trustedAt: 42 } },
    workingDirectory: source.directory,
  });
  saveSettings(target.directory, {
    providers: [
      {
        ...provider,
        id: "target-id",
        baseUrl: "https://target.example.test/v1",
        apiKey: "target-api-marker",
      },
    ],
    activeProviderId: "target-id",
    skillsEnabled: ["release", "keep"],
    persona: "Target persona",
    workingDirectory: target.directory,
  });
  skill(source.skills, "release", "Source instructions");
  skill(target.skills, "release", "Target instructions");
  skill(source.skills, "qa", "QA instructions");
  source.tasks.saveTask({
    title: "Check",
    prompt: "Read report",
    directory: source.directory,
    frequency: "daily",
    start: "2099-03-01T09:00",
    timeZone: "UTC",
    paused: false,
    model: { providerId: provider.id, modelId: "model" },
  });
  const path = join(root, "migration.pilotsettings");
  source.migration.export(path, [...SETTINGS_MIGRATION_CATEGORIES]);
  const contents = readFileSync(path, "utf8");
  expect(contents).not.toContain("source-api-marker");
  expect(contents).not.toContain("source-header-marker");
  expect(contents).not.toContain("source-query-marker");
  expect(contents).not.toContain("source-mcp-url-marker");
  expect(contents).not.toContain("projectTrust");
  expect(contents).not.toContain("workingDirectory");

  const preview = target.migration.preview(path);
  expect(preview.categories).toEqual([
    {
      category: "providers",
      added: [],
      conflicts: [provider.name],
      needsConfiguration: [provider.name],
    },
    { category: "skills", added: ["qa"], conflicts: ["release"], needsConfiguration: [] },
    { category: "mcp", added: [server.name], conflicts: [], needsConfiguration: [server.name] },
    {
      category: "workflow",
      added: ["check-release", "Check"],
      conflicts: ["助手人设", "思考档位"],
      needsConfiguration: ["Check"],
    },
  ]);
  target.migration.apply(preview.token, {
    providers: "merge",
    skills: "replace",
    mcp: "merge",
    workflow: "merge",
  });
  const migrated = loadSettings(target.directory);
  expect(migrated).toMatchObject({
    activeProviderId: "target-id",
    providers: [{ id: "target-id", apiKey: "target-api-marker" }],
    workingDirectory: target.directory,
    persona: "Target persona",
    promptTemplates: [{ name: "check-release", text: "Prepare release" }],
    mcpServers: [
      {
        enabled: false,
        policy: "confirm",
        transport: { type: "http", url: "https://source.example.test/mcp" },
      },
    ],
  });
  expect(migrated.projectTrust).toBeUndefined();
  expect(migrated.skillsEnabled).toEqual(["keep"]);
  expect(migrated.mcpServers?.[0].encryptedHeaders).toBeUndefined();
  expect(target.tasks.list()).toMatchObject([
    {
      title: "Check",
      paused: true,
      nextAt: null,
      runs: [],
      model: { providerId: "target-id", modelId: "model" },
    },
  ]);
  expect(readFileSync(join(target.skills, "release", "SKILL.md"), "utf8")).toContain(
    "Source instructions",
  );
  expect(readFileSync(join(target.skills, "qa", "example.bin"))).toEqual(Buffer.from([0, 1, 255]));

  const retry = target.migration.preview(path);
  target.migration.apply(retry.token, {
    providers: "replace",
    skills: "skip",
    mcp: "skip",
    workflow: "skip",
  });
  expect(loadSettings(target.directory).providers).toMatchObject([
    { id: "target-id", baseUrl: "https://source.example.test/v1" },
  ]);
  expect(loadSettings(target.directory).providers[0].apiKey).toBeUndefined();
});

it("rejects malformed files, changed target state, and cancelled previews", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-migration-"));
  const root = realpathSync.native(scratch.path);
  const source = profile(root, "source");
  const target = profile(root, "target");
  const path = join(root, "migration.pilotsettings");
  expressInvalidFile(path);
  expect(() => target.migration.preview(path)).toThrow(MIGRATION_INVALID);
  source.migration.export(path, ["providers"]);
  const cancelled = target.migration.preview(path);
  target.migration.cancel(cancelled.token);
  expect(() => target.migration.apply(cancelled.token, {})).toThrow(MIGRATION_EXPIRED);
  const stale = target.migration.preview(path);
  saveSettings(target.directory, {
    ...loadSettings(target.directory),
    persona: "Edited after preview",
  });
  expect(() => target.migration.apply(stale.token, {})).toThrow(MIGRATION_CHANGED);
  expect(loadSettings(target.directory).persona).toBe("Edited after preview");
});

function expressInvalidFile(file: string): void {
  writeFileSync(
    file,
    JSON.stringify({
      format: "pilot-settings",
      version: 1,
      skills: [{ id: "escape", files: [{ path: "../SKILL.md", bytes: "aGk=" }] }],
    }),
  );
}

it("rolls back skills, task cache, and on-disk settings after a final save failure", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-migration-"));
  const root = realpathSync.native(scratch.path);
  const source = profile(root, "source");
  const target = profile(root, "target", () => {
    throw new Error("Simulated late write failure");
  });
  const path = join(root, "migration.pilotsettings");
  saveSettings(target.directory, { ...loadSettings(target.directory), persona: "Present first" });
  saveSettings(source.directory, { ...loadSettings(source.directory), persona: "Incoming" });
  const settingsPath = join(target.directory, SETTINGS_FILE_NAME);
  const originalSettings = readFileSync(settingsPath);
  skill(target.skills, "release", "Original");
  skill(source.skills, "release", "Replacement");
  skill(source.skills, "new", "New skill");
  source.tasks.saveTask({
    title: "Incoming task",
    prompt: "Read report",
    directory: source.directory,
    frequency: "daily",
    start: "2099-03-01T09:00",
    timeZone: "UTC",
    paused: false,
  });
  source.migration.export(path, ["skills", "workflow"]);
  const { token } = target.migration.preview(path);
  expect(() => target.migration.apply(token, { skills: "replace", workflow: "replace" })).toThrow(
    MIGRATION_FAILED,
  );
  expect(readFileSync(settingsPath)).toEqual(originalSettings);
  expect(target.tasks.list()).toEqual([]);
  expect(existsSync(join(target.directory, "scheduled-tasks.json"))).toBe(false);
  expect(readdirSync(target.skills)).toEqual(["release"]);
  expect(readFileSync(join(target.skills, "release", "SKILL.md"), "utf8")).toContain("Original");
  expect(readdirSync(target.directory).some((name) => name.startsWith(".pilot-settings-"))).toBe(
    false,
  );
});

it("keeps valid local templates when importing would exceed the combined limit", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-migration-"));
  const root = realpathSync.native(scratch.path);
  const source = profile(root, "source");
  const target = profile(root, "target");
  const path = join(root, "migration.pilotsettings");
  saveSettings(source.directory, {
    ...loadSettings(source.directory),
    promptTemplates: [{ name: "incoming", text: "Incoming prompt" }],
  });
  const promptTemplates = Array.from({ length: 50 }, (_, index) => ({
    name: `local-${index}`,
    text: "Local prompt",
  }));
  saveSettings(target.directory, { ...loadSettings(target.directory), promptTemplates });
  source.migration.export(path, ["workflow"]);
  const { token } = target.migration.preview(path);
  expect(() => target.migration.apply(token, {})).toThrow(MIGRATION_TEMPLATE_LIMIT);
  expect(loadSettings(target.directory).promptTemplates).toEqual(promptTemplates);
});
