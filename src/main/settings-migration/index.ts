// @env node
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import type {
  SettingsMigrationCategory,
  SettingsMigrationPolicies,
  SettingsMigrationPreview,
} from "../../shared/settings-migration";
import { SETTINGS_FILE_NAME } from "../constants";
import {
  parseStoredJson,
  readFilePrefix,
  readStoredText,
  writeStorageAtomic,
} from "../storage-format";
import { isWithinDirectory } from "../workspace/paths";
import {
  MIGRATION_CHANGED,
  MIGRATION_EXPIRED,
  MIGRATION_EXPORT_FAILED,
  MIGRATION_FAILED,
  MIGRATION_INVALID,
  MIGRATION_MAX_BYTES,
  MIGRATION_ROLLBACK_FAILED,
  MIGRATION_SKILL_CONFLICT,
  MIGRATION_TOO_LARGE,
} from "./constants";
import { planMigration, readPortableMcp, readPortableProvider, summarizeMigration } from "./plan";
import { migrationBundle, migrationName } from "./schema";
import {
  applySkillUpdates,
  exportSkills,
  managedSkillNames,
  prepareSkillUpdates,
  skillDirectories,
} from "./skills";
import type { MigrationBundle, MigrationDependencies } from "./types";

function removeStage(stage: string): void {
  try {
    rmSync(stage, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch {
    console.warn("[settings] Could not remove the migration staging directory");
  }
}

export class SettingsMigration {
  private previewed?: { token: string; bundle: MigrationBundle; signature: string };

  constructor(private readonly deps: MigrationDependencies) {}

  export(path: string, categories: SettingsMigrationCategory[]): void {
    const { directory, skillsDirectory, scheduledTasks, readSettings } = this.deps;
    const settings = readSettings();
    const bundle: MigrationBundle = { format: "pilot-settings", version: 1 };
    if (categories.includes("providers"))
      bundle.providers = settings.providers.map(readPortableProvider);
    if (categories.includes("skills")) bundle.skills = exportSkills(skillsDirectory, settings);
    if (categories.includes("mcp")) {
      const managed = new Set(settings.importedPlugins?.flatMap(({ serverIds }) => serverIds));
      bundle.mcp = (settings.mcpServers ?? [])
        .filter(({ id, project }) => !project && !managed.has(id))
        .map(readPortableMcp);
    }
    if (categories.includes("workflow")) {
      const { persona, thinkingLevel, thinkingLevels, promptTemplates } = settings;
      bundle.workflow = {
        persona,
        thinkingLevel,
        thinkingLevels,
        promptTemplates,
        tasks: scheduledTasks
          .list()
          .map(({ nextAt: _nextAt, runs: _runs, paused: _paused, ...task }) => task),
      };
    }
    const parsed = migrationBundle.safeParse(bundle);
    if (!parsed.success) throw new Error(MIGRATION_EXPORT_FAILED);
    const payload = JSON.stringify(parsed.data, null, 2);
    if (Buffer.byteLength(payload) > MIGRATION_MAX_BYTES) throw new Error(MIGRATION_TOO_LARGE);
    let stage: string | undefined;
    try {
      const destinationDir = realpathSync.native(dirname(resolve(path)));
      const target = join(destinationDir, basename(path));
      if (isWithinDirectory(realpathSync.native(directory), target))
        throw new Error(MIGRATION_EXPORT_FAILED);
      stage = mkdtempSync(join(destinationDir, ".pilot-settings-"));
      const writePath = join(stage, "migration");
      writeFileSync(writePath, payload, { flush: true, mode: 0o600 });
      renameSync(writePath, target);
    } catch (error) {
      throw new Error(MIGRATION_EXPORT_FAILED, { cause: error });
    } finally {
      if (stage) removeStage(stage);
    }
  }

  private readBundle(path: string): MigrationBundle {
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(MIGRATION_INVALID);
      if (stat.size > MIGRATION_MAX_BYTES) throw new Error(MIGRATION_TOO_LARGE);
      const contents = readFilePrefix(path, stat.size + 1);
      if (contents === undefined || Buffer.byteLength(contents) !== stat.size)
        throw new Error(MIGRATION_INVALID);
      const result = migrationBundle.safeParse(parseStoredJson(contents));
      if (result.success) return result.data;
    } catch (error) {
      if (error instanceof Error && error.message === MIGRATION_TOO_LARGE) throw error;
      throw new Error(MIGRATION_INVALID, { cause: error });
    }
    throw new Error(MIGRATION_INVALID);
  }

  private target(bundle: MigrationBundle): {
    current: ReturnType<MigrationDependencies["readSettings"]>;
    tasks: ReturnType<MigrationDependencies["scheduledTasks"]["list"]>;
    skills: ReturnType<typeof skillDirectories>;
    signature: string;
  } {
    const current = this.deps.readSettings();
    const tasks = bundle.workflow ? this.deps.scheduledTasks.list() : [];
    const skills = bundle.skills ? skillDirectories(this.deps.skillsDirectory) : [];
    const signature = createHash("sha256")
      .update(JSON.stringify([current, tasks, skills]))
      .digest("hex");
    return { current, tasks, skills, signature };
  }

  preview(path: string): SettingsMigrationPreview {
    this.previewed = undefined;
    const bundle = this.readBundle(path);
    const { current, tasks, skills, signature } = this.target(bundle);
    const knownSkills = managedSkillNames(current);
    for (const { name } of skills) knownSkills.add(migrationName(name));
    const token = randomUUID();
    const categories = summarizeMigration(bundle, current, tasks, knownSkills);
    this.previewed = { token, bundle, signature };
    return { token, categories };
  }

  cancel(token: string): void {
    if (this.previewed?.token === token) this.previewed = undefined;
  }

  apply(token: string, policies: SettingsMigrationPolicies): void {
    const preview = this.previewed;
    if (!preview || preview.token !== token) throw new Error(MIGRATION_EXPIRED);
    const { bundle } = preview;
    const { current, tasks, skills, signature } = this.target(bundle);
    if (signature !== preview.signature) throw new Error(MIGRATION_CHANGED);
    const changed = planMigration(bundle, current, tasks, policies);
    const { directory, skillsDirectory, scheduledTasks, saveSettings } = this.deps;
    let stage: string | undefined;
    let preserveStage = false;
    const undo: (() => void)[] = [];
    try {
      if (bundle.skills?.length && policies.skills !== "skip") {
        stage = mkdtempSync(join(directory, ".pilot-settings-"));
        const updates = prepareSkillUpdates(
          skillsDirectory,
          stage,
          skills,
          managedSkillNames(current),
          bundle.skills,
          policies.skills === "replace",
        );
        applySkillUpdates(skillsDirectory, updates, undo);
        if (current.skillsEnabled?.length && updates.length) {
          const imported = new Set(updates.map(({ target }) => migrationName(basename(target))));
          const skillsEnabled = current.skillsEnabled.filter(
            (id) => !imported.has(migrationName(id)),
          );
          if (skillsEnabled.length !== current.skillsEnabled.length) {
            changed.settings = { ...changed.settings, skillsEnabled };
          }
        }
      }
      if (
        changed.tasks.length !== tasks.length ||
        changed.tasks.some((task, index) => task !== tasks[index])
      ) {
        undo.push(scheduledTasks.applyMigration(changed.tasks));
      }
      if (changed.settings !== current) {
        const file = join(directory, SETTINGS_FILE_NAME);
        const previous = readStoredText(file);
        undo.push(() => {
          if (readStoredText(file) === previous) return;
          if (previous === undefined) rmSync(file, { force: true });
          else writeStorageAtomic(file, previous, 0o600);
        });
        saveSettings(changed.settings);
      }
      this.previewed = undefined;
    } catch (error) {
      for (const restore of undo.reverse()) {
        try {
          restore();
        } catch {
          preserveStage = true;
        }
      }
      if (preserveStage) throw new Error(MIGRATION_ROLLBACK_FAILED, { cause: error });
      if (
        error instanceof Error &&
        [MIGRATION_INVALID, MIGRATION_SKILL_CONFLICT].includes(error.message)
      )
        throw error;
      throw new Error(MIGRATION_FAILED, { cause: error });
    } finally {
      if (stage && !preserveStage) removeStage(stage);
    }
  }
}
