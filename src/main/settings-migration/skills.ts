// @env node
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

import { scanSkills } from "../agent-host/skills";
import { validArchivePath } from "../backup/files";
import type { Settings } from "../settings/types";
import {
  MIGRATION_INVALID,
  MIGRATION_MAX_BYTES,
  MIGRATION_MAX_FILES,
  MIGRATION_SKILL_CONFLICT,
  MIGRATION_TOO_LARGE,
} from "./constants";
import { migrationName } from "./schema";
import type { MigrationSkill } from "./types";

function checkSkillRoot(path: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    relative(path, realpathSync.native(path)) !== ""
  ) {
    throw new Error(MIGRATION_INVALID);
  }
  return true;
}

export function skillDirectories(root: string): { name: string; safe: boolean; stamp: number[] }[] {
  if (!checkSkillRoot(root)) return [];
  return readdirSync(root)
    .sort()
    .map((name) => {
      const stat = lstatSync(join(root, name));
      return {
        name,
        safe: stat.isDirectory() && !stat.isSymbolicLink(),
        stamp: [stat.ino, stat.mtimeMs, stat.ctimeMs],
      };
    });
}

export function managedSkillNames(settings: Settings): Set<string> {
  return new Set(settings.importedPlugins?.flatMap(({ skillIds }) => skillIds.map(migrationName)));
}

export function exportSkills(root: string, settings: Settings): MigrationSkill[] {
  if (!checkSkillRoot(root)) return [];
  const managed = managedSkillNames(settings);
  let bytes = 0;
  let count = 0;
  const exported: MigrationSkill[] = [];
  for (const skill of scanSkills(root, [])) {
    if (managed.has(migrationName(skill.id))) continue;
    const files: MigrationSkill["files"] = [];
    const visit = (path: string): void => {
      const source = join(skill.directory, ...path.split("/"));
      const stat = lstatSync(source);
      if (!validArchivePath("skills/" + skill.id + "/" + path, stat.isDirectory()))
        throw new Error(MIGRATION_INVALID);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        for (const name of readdirSync(source).sort()) visit(path + "/" + name);
        return;
      }
      if (!stat.isFile() || stat.nlink !== 1) throw new Error(MIGRATION_INVALID);
      count++;
      bytes += stat.size;
      if (count > MIGRATION_MAX_FILES || bytes > MIGRATION_MAX_BYTES)
        throw new Error(MIGRATION_TOO_LARGE);
      const contents = readFileSync(source);
      if (contents.length !== stat.size) throw new Error(MIGRATION_INVALID);
      files.push({
        path,
        bytes: contents.toString("base64"),
        executable: Boolean(stat.mode & 0o111) || undefined,
      });
    };
    for (const name of readdirSync(skill.directory).sort()) visit(name);
    exported.push({ id: skill.id, files });
  }
  return exported;
}

export function prepareSkillUpdates(
  root: string,
  stage: string,
  current: ReturnType<typeof skillDirectories>,
  managed: Set<string>,
  incoming: MigrationSkill[],
  replace: boolean,
): { source: string; target: string; previous?: string; backup: string }[] {
  const updates: ReturnType<typeof prepareSkillUpdates> = [];
  const skillMap = new Map(current.map((entry) => [migrationName(entry.name), entry]));
  for (const skill of incoming) {
    const key = migrationName(skill.id);
    const existing = skillMap.get(key);
    if ((existing || managed.has(key)) && !replace) continue;
    if (
      managed.has(key) ||
      existing?.safe === false ||
      current.filter(({ name }) => migrationName(name) === key).length > 1
    ) {
      throw new Error(MIGRATION_SKILL_CONFLICT);
    }
    const number = String(updates.length);
    const source = join(stage, "incoming", number);
    for (const file of skill.files) {
      const target = join(source, ...file.path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, Buffer.from(file.bytes, "base64"), {
        flag: "wx",
        flush: true,
        mode: file.executable ? 0o700 : 0o600,
      });
    }
    updates.push({
      source,
      target: join(root, existing?.name ?? skill.id),
      previous: existing && join(root, existing.name),
      backup: join(stage, "original", number),
    });
  }
  return updates;
}

export function applySkillUpdates(
  root: string,
  updates: ReturnType<typeof prepareSkillUpdates>,
  undo: (() => void)[],
): void {
  if (!updates.length) return;
  if (!checkSkillRoot(root)) {
    mkdirSync(root);
    undo.push(() => rmdirSync(root));
  }
  for (const { source, target, previous, backup } of updates) {
    if (previous) {
      mkdirSync(dirname(backup), { recursive: true });
      renameSync(previous, backup);
      undo.push(() => renameSync(backup, previous));
    }
    renameSync(source, target);
    undo.push(() => renameSync(target, source));
  }
}
