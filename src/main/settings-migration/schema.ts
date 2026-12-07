// @env node
import { z } from "zod";

import { PROVIDER_KINDS, THINKING_LEVELS } from "../../shared/constants";
import { nextScheduledTime } from "../../shared/scheduled-tasks";
import { validArchivePath } from "../backup/files";
import { scheduledTaskInput } from "../scheduled-tasks/schema";
import { validateSettingsInput } from "../settings";
import { normalizeModelCatalog } from "../settings/models";
import { promptTemplatesSchema } from "../settings/schema";
import { MIGRATION_MAX_FILES } from "./constants";

const name = z.string().trim().min(1).max(1024);

export function migrationName(value: string): string {
  return value.trim().normalize("NFKC").toLowerCase();
}

function portableUrl(value: string): boolean {
  const url = URL.parse(value);
  return Boolean(
    url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash,
  );
}

export function cleanMigrationUrl(value: string): string | undefined {
  const url = URL.parse(value.trim());
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) return undefined;
  if (portableUrl(value.trim())) return value.trim();
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url.href;
}

const provider = z
  .strictObject({
    id: name,
    kind: z.enum(PROVIDER_KINDS),
    name,
    baseUrl: z.string().max(8_192).refine(portableUrl).optional(),
    modelId: z.string().max(1024),
    models: z.array(z.unknown()).max(5_000).transform(normalizeModelCatalog),
  })
  .refine((entry) => !validateSettingsInput({ providers: [entry], activeProviderId: "" }));

const mcp = z.strictObject({
  id: z.uuid(),
  name,
  transport: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("stdio"),
      command: z.string().max(8_192),
      args: z.array(z.string().max(8_192)).max(256),
    }),
    z.strictObject({
      type: z.literal("http"),
      url: z.union([z.literal(""), z.string().max(8_192).refine(portableUrl)]),
    }),
  ]),
});

const skill = z
  .strictObject({
    id: z
      .string()
      .refine((value) => !value.includes("/") && validArchivePath("skills/" + value, true)),
    files: z
      .array(
        z.strictObject({
          path: z.string().refine((path) => validArchivePath("skills/project/" + path)),
          bytes: z.base64(),
          executable: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(MIGRATION_MAX_FILES),
  })
  .superRefine(({ files }, ctx) => {
    const directories = new Map<string, string>();
    const regular = new Set<string>();
    if (!files.some(({ path, bytes }) => path === "SKILL.md" && bytes.length > 0)) {
      ctx.addIssue({ code: "custom", message: "Missing skill definition" });
    }
    for (const { path } of files) {
      const parts = path.split("/");
      while (parts.length > 1) {
        parts.pop();
        const directory = parts.join("/");
        const key = migrationName(directory);
        if (directories.has(key) && directories.get(key) !== directory) {
          ctx.addIssue({ code: "custom", message: "Ambiguous skill directory" });
        }
        directories.set(key, directory);
      }
      const key = migrationName(path);
      if (regular.has(key)) ctx.addIssue({ code: "custom", message: "Duplicate skill file" });
      regular.add(key);
    }
    if ([...directories.keys()].some((path) => regular.has(path))) {
      ctx.addIssue({ code: "custom", message: "Skill file is also a directory" });
    }
  });

const task = scheduledTaskInput
  .omit({ paused: true })
  .extend({ id: z.uuid() })
  .refine((entry) => {
    try {
      nextScheduledTime(entry, Date.now());
      return true;
    } catch {
      return false;
    }
  });

const workflow = z.strictObject({
  persona: z.string().max(100_000).optional(),
  thinkingLevel: z.enum(THINKING_LEVELS).optional(),
  thinkingLevels: z.array(z.enum(THINKING_LEVELS)).min(1).max(THINKING_LEVELS.length).optional(),
  promptTemplates: promptTemplatesSchema.optional(),
  tasks: z.array(task).max(2_000),
});

export const migrationBundle = z
  .strictObject({
    format: z.literal("pilot-settings"),
    version: z.literal(1),
    providers: z.array(provider).max(2_000).optional(),
    skills: z.array(skill).max(2_000).optional(),
    mcp: z.array(mcp).max(2_000).optional(),
    workflow: workflow.optional(),
  })
  .refine((bundle) => {
    if (!bundle.providers && !bundle.skills && !bundle.mcp && !bundle.workflow) return false;
    if (
      (bundle.skills?.reduce((count, { files }) => count + files.length, 0) ?? 0) >
      MIGRATION_MAX_FILES
    )
      return false;
    const unique = (items: readonly string[]): boolean =>
      new Set(items.map(migrationName)).size === items.length;
    return (
      unique(bundle.providers?.map(({ id }) => id) ?? []) &&
      unique(bundle.mcp?.map(({ id }) => id) ?? []) &&
      unique(bundle.skills?.map(({ id }) => id) ?? []) &&
      unique(bundle.workflow?.tasks.map(({ id }) => id) ?? [])
    );
  });
