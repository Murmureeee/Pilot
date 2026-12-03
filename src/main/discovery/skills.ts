// @env node
import { posix } from "node:path";

import type { SkillMarketplaceEntry } from "@shared/discovery";
import type { GitPluginSource } from "@shared/imports";

import { parseSkillMarkdown } from "../agent-host/skills";
import {
  githubRepository,
  openPluginGit,
  withPluginTemporaryDirectory,
} from "../external-import/git-source";
import { object } from "../external-import/sources";
import { gitPluginSourceSchema } from "../settings/schema";
import {
  SKILL_GIT_PATHS,
  SKILL_SOURCE_AMBIGUOUS,
  SKILL_SOURCE_MISSING,
  SKILL_SOURCE_UNAVAILABLE,
  SKILLS_MARKETPLACE_INVALID,
  SKILLS_MARKETPLACE_LIMIT,
  SKILLS_MARKETPLACE_MAX_BYTES,
  SKILLS_MARKETPLACE_TIMEOUT,
  SKILLS_MARKETPLACE_UNAVAILABLE,
  SKILLS_MARKETPLACE_URL,
} from "./skills-constants";

function isLabel(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= limit &&
    !!value.trim() &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
  );
}

function searchEntries(data: unknown): SkillMarketplaceEntry[] {
  const rows = object(data).skills;
  if (!Array.isArray(rows)) throw new Error(SKILLS_MARKETPLACE_INVALID);
  const entries = new Map<string, SkillMarketplaceEntry>();
  for (const row of rows) {
    const { id, name, source, installs } = object(row);
    if (
      !isLabel(id, 500) ||
      !isLabel(name, 200) ||
      !isLabel(source, 180) ||
      !githubRepository(source) ||
      !id.toLowerCase().startsWith(source.toLowerCase() + "/") ||
      typeof installs !== "number" ||
      !Number.isSafeInteger(installs) ||
      installs < 0
    )
      continue;
    const key = id.toLowerCase();
    if (!entries.has(key)) entries.set(key, { id, name, source, installs });
    if (entries.size === SKILLS_MARKETPLACE_LIMIT) break;
  }
  return [...entries.values()];
}

async function readSearchResponse(response: Response): Promise<unknown> {
  if (!response.body) throw new Error(SKILLS_MARKETPLACE_INVALID);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > SKILLS_MARKETPLACE_MAX_BYTES) {
        await reader.cancel();
        throw new Error(SKILLS_MARKETPLACE_INVALID);
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch (cause) {
    throw new Error(SKILLS_MARKETPLACE_INVALID, { cause });
  }
}

export async function searchSkillsMarketplace(
  query: string,
  request: typeof fetch,
): Promise<SkillMarketplaceEntry[]> {
  const term = query.trim();
  if (!term) return [];
  const url = new URL(SKILLS_MARKETPLACE_URL);
  url.searchParams.set("q", term);
  url.searchParams.set("limit", String(SKILLS_MARKETPLACE_LIMIT));
  try {
    const response = await request(url, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(SKILLS_MARKETPLACE_TIMEOUT),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(SKILLS_MARKETPLACE_UNAVAILABLE);
    }
    return searchEntries(await readSearchResponse(response));
  } catch (cause) {
    if (cause instanceof Error && cause.message === SKILLS_MARKETPLACE_INVALID) throw cause;
    throw new Error(SKILLS_MARKETPLACE_UNAVAILABLE, { cause });
  }
}

function skillKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

async function matchingSkills(
  repository: Awaited<ReturnType<typeof openPluginGit>>,
  name: string,
  exact: boolean,
): Promise<Map<string, string>> {
  const { revision, read } = repository;
  const keyword = name.match(/[\p{L}\p{N}]+/u)?.[0] ?? name;
  const files = await read([
    "grep",
    "-l",
    "-z",
    "-I",
    "-i",
    "-F",
    "--no-recurse-submodules",
    "-e",
    keyword,
    revision,
    "--",
    ...SKILL_GIT_PATHS,
  ]).catch((cause: unknown) => {
    if (object(cause).code === 1) return "";
    throw cause;
  });
  const key = skillKey(name);
  const matches = new Map<string, string>();
  for (const entry of files.split("\0")) {
    if (!entry.startsWith(revision + ":")) continue;
    const path = entry.slice(revision.length + 1);
    const markdown = await read(["show", entry]);
    const declared = parseSkillMarkdown("", markdown).name;
    if (exact ? declared === name : skillKey(declared) === key) matches.set(path, declared);
  }
  return matches;
}

export async function resolveSkillMarketplaceSource(
  source: string,
  id: string,
): Promise<GitPluginSource> {
  const repository = source.trim();
  const location = githubRepository(repository);
  const prefix = repository.toLowerCase() + "/";
  const skill = id.toLowerCase().startsWith(prefix) ? id.slice(prefix.length) : "";
  if (!location || !isLabel(skill, 200)) throw new Error(SKILL_SOURCE_UNAVAILABLE);
  return resolveGitSkillSource({ kind: "git", location }, skill);
}

export async function resolveGitSkillSource(
  origin: GitPluginSource,
  skill: string,
  exact = false,
): Promise<GitPluginSource> {
  if (origin.path) return { ...origin, skill };
  let matches: Map<string, string>;
  try {
    matches = await withPluginTemporaryDirectory(async (temp) => {
      const checkout = await openPluginGit(temp, origin, true);
      return matchingSkills(checkout, skill, exact);
    });
  } catch (cause) {
    throw new Error(SKILL_SOURCE_UNAVAILABLE, { cause });
  }
  if (matches.size === 0) throw new Error(SKILL_SOURCE_MISSING);
  if (matches.size > 1) throw new Error(SKILL_SOURCE_AMBIGUOUS);
  const [[file, name]] = matches;
  const path = posix.dirname(file);
  const chosen = { ...origin, skill: name };
  const result = gitPluginSourceSchema.safeParse(path === "." ? chosen : { ...chosen, path });
  if (!result.success) throw new Error(SKILL_SOURCE_UNAVAILABLE, { cause: result.error });
  return result.data;
}
