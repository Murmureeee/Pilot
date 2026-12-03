// @env node
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";

import type { ProjectExtensionInfo, ProjectExtensionSource } from "@shared/project-config";

import { fingerprint } from "../external-import/files";
import {
  gitRepositoryKey,
  githubRepository,
  normalizeGitLocation,
} from "../external-import/git-source";
import { gitPluginSourceSchema } from "../settings/schema";
import type { ImportedPlugin, Settings } from "../settings/types";

const extensionSchema = gitPluginSourceSchema
  .omit({ kind: true, ref: true, location: true })
  .extend({
    repository: gitPluginSourceSchema.shape.location,
    sha: gitPluginSourceSchema.shape.sha.unwrap(),
  });

export function parseProjectExtension(input: unknown): ProjectExtensionSource | undefined {
  const item = extensionSchema.safeParse(input);
  if (!item.success) return;
  const { repository, ...source } = item.data;
  try {
    const location = normalizeGitLocation(
      isAbsolute(repository)
        ? pathToFileURL(repository).href
        : (githubRepository(repository) ?? repository),
    );
    return { kind: "git", ...source, location };
  } catch {
    return;
  }
}

export function projectExtensionKey(source: ProjectExtensionSource): string {
  return fingerprint(
    "extension",
    gitRepositoryKey(source.location),
    source.path ?? "",
    source.skill ?? "",
  );
}

export function projectExtensionId(source: ProjectExtensionSource): string {
  return fingerprint(projectExtensionKey(source), source.sha);
}

export function projectExtensionMatches(
  settings: Settings,
  declaration: ProjectExtensionSource,
): ImportedPlugin[] {
  const repository = gitRepositoryKey(declaration.location);
  return (settings.importedPlugins ?? []).filter(({ managed }) => {
    const source = managed?.source;
    return (
      source?.kind === "git" &&
      source.skill === declaration.skill &&
      (declaration.skill && !declaration.path ? true : source.path === declaration.path) &&
      gitRepositoryKey(source.location) === repository
    );
  });
}

export function summarizeProjectExtensions(
  settings: Settings,
  declarations: ProjectExtensionSource[],
): ProjectExtensionInfo[] {
  return declarations.map((source) => {
    const matches = projectExtensionMatches(settings, source);
    const installed = matches.find(({ managed }) => managed?.revision === source.sha);
    return {
      id: projectExtensionId(source),
      source,
      status: installed ? "installed" : matches.length ? "version-mismatch" : "missing",
      installedRevision: (installed ?? matches[0])?.managed?.revision,
    };
  });
}
