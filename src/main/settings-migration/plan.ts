// @env node
import type { SessionModelSelection } from "../../shared/contract";
import { hasSavedModel } from "../../shared/providers";
import type { ScheduledTask } from "../../shared/scheduled-tasks";
import type {
  SettingsMigrationPolicies,
  SettingsMigrationPreview,
} from "../../shared/settings-migration";
import { getProviderModels } from "../settings/models";
import { promptTemplatesSchema } from "../settings/schema";
import type { McpServerConfig, ProviderConfig, Settings } from "../settings/types";
import { MIGRATION_AMBIGUOUS_CONFLICT, MIGRATION_TEMPLATE_LIMIT } from "./constants";
import { cleanMigrationUrl, migrationName } from "./schema";
import type { MigrationBundle } from "./types";

type Named = { id: string; name: string };

function matches<T extends Named>(current: T[], item: Named): T[] {
  return current.filter(
    ({ id, name }) => id === item.id || migrationName(name) === migrationName(item.name),
  );
}

function combine<T extends Named, I extends Named>(
  current: T[],
  incoming: I[],
  replace: boolean,
  make: (item: I, previous?: T) => T,
): { values: T[]; ids: Map<string, string> } {
  const updated = new Map<T, T>();
  const additions: T[] = [];
  const ids = new Map<string, string>();
  for (const item of incoming) {
    const found = matches(current, item);
    const previous = found.find(({ id }) => item.id === id) ?? found[0];
    if (!previous) {
      additions.push(make(item));
      ids.set(item.id, item.id);
      continue;
    }
    ids.set(item.id, previous.id);
    if (!replace) continue;
    if (found.length !== 1 || updated.has(previous)) throw new Error(MIGRATION_AMBIGUOUS_CONFLICT);
    updated.set(previous, make(item, previous));
  }
  return { values: [...current.map((value) => updated.get(value) ?? value), ...additions], ids };
}

function categorySummary(
  category: SettingsMigrationPreview["categories"][number]["category"],
  entries: { label: string; conflict: boolean; configuration?: boolean }[],
): SettingsMigrationPreview["categories"][number] {
  return {
    category,
    added: entries.filter(({ conflict }) => !conflict).map(({ label }) => label),
    conflicts: entries.filter(({ conflict }) => conflict).map(({ label }) => label),
    needsConfiguration: entries
      .filter(({ configuration }) => configuration)
      .map(({ label }) => label),
  };
}

function taskNames(tasks: readonly Pick<ScheduledTask, "id" | "title">[]): Named[] {
  return tasks.map(({ id, title }) => ({ id, name: title }));
}

export function summarizeMigration(
  bundle: MigrationBundle,
  current: Settings,
  tasks: ScheduledTask[],
  skills: Set<string>,
): SettingsMigrationPreview["categories"] {
  const categories: SettingsMigrationPreview["categories"] = [];
  if (bundle.providers)
    categories.push(
      categorySummary(
        "providers",
        bundle.providers.map((source) => ({
          label: source.name,
          conflict: matches(current.providers, source).length > 0,
          configuration: source.kind !== "faux",
        })),
      ),
    );
  if (bundle.skills)
    categories.push(
      categorySummary(
        "skills",
        bundle.skills.map(({ id }) => ({
          label: id,
          conflict: skills.has(migrationName(id)),
        })),
      ),
    );
  if (bundle.mcp)
    categories.push(
      categorySummary(
        "mcp",
        bundle.mcp.map((source) => ({
          label: source.name,
          conflict: matches(current.mcpServers ?? [], source).length > 0,
          configuration: true,
        })),
      ),
    );
  if (bundle.workflow) {
    const {
      persona,
      thinkingLevel,
      thinkingLevels,
      promptTemplates,
      tasks: sourceTasks,
    } = bundle.workflow;
    const existingTaskNames = taskNames(tasks);
    categories.push(
      categorySummary("workflow", [
        ...(persona === undefined
          ? []
          : [{ label: "助手人设", conflict: current.persona !== undefined }]),
        ...(thinkingLevel === undefined && thinkingLevels === undefined
          ? []
          : [
              {
                label: "思考档位",
                conflict:
                  current.thinkingLevel !== undefined || current.thinkingLevels !== undefined,
              },
            ]),
        ...(promptTemplates ?? []).map(({ name }) => ({
          label: name,
          conflict: current.promptTemplates?.some((template) => template.name === name) ?? false,
        })),
        ...taskNames(sourceTasks).map((source) => ({
          label: source.name,
          conflict: matches(existingTaskNames, source).length > 0,
          configuration: true,
        })),
      ]),
    );
  }
  return categories;
}

export function readPortableProvider({
  id,
  kind,
  name,
  baseUrl,
  modelId,
  models,
}: ProviderConfig): NonNullable<MigrationBundle["providers"]>[number] {
  return {
    id,
    kind,
    name: name.trim() || id,
    baseUrl: baseUrl ? cleanMigrationUrl(baseUrl) : undefined,
    modelId,
    models: getProviderModels({ modelId, models }),
  };
}

export function readPortableMcp({
  id,
  name,
  transport,
}: McpServerConfig): NonNullable<MigrationBundle["mcp"]>[number] {
  const config =
    transport.type === "http"
      ? { type: "http" as const, url: cleanMigrationUrl(transport.url) ?? "" }
      : { type: "stdio" as const, command: transport.command, args: transport.args };
  return { id, name, transport: config };
}

export function planMigration(
  bundle: MigrationBundle,
  current: Settings,
  tasks: ScheduledTask[],
  policies: SettingsMigrationPolicies,
): { settings: Settings; tasks: ScheduledTask[] } {
  let settings = current;
  let providerIds = new Map<string, string>();
  if (bundle.providers?.length && policies.providers !== "skip") {
    const imported = combine(
      current.providers,
      bundle.providers,
      policies.providers === "replace",
      (provider, previous): ProviderConfig => ({
        ...provider,
        id: previous?.id ?? provider.id,
        apiKey:
          previous?.kind === provider.kind && previous.baseUrl === provider.baseUrl
            ? previous.apiKey
            : undefined,
      }),
    );
    providerIds = imported.ids;
    const providers = imported.values;
    const activeProviderId = providers.some(
      ({ id, modelId }) => id === current.activeProviderId && modelId,
    )
      ? current.activeProviderId
      : (providers.find(({ modelId }) => modelId)?.id ?? "");
    const keepSelection = (selection?: SessionModelSelection): SessionModelSelection | undefined =>
      selection && hasSavedModel(providers, selection) ? selection : undefined;
    settings = {
      ...settings,
      providers,
      activeProviderId,
      auxiliaryModel: keepSelection(current.auxiliaryModel),
      subtaskModel: keepSelection(current.subtaskModel),
    };
  }
  if (bundle.mcp?.length && policies.mcp !== "skip") {
    const locked = new Set(current.importedPlugins?.flatMap(({ serverIds }) => serverIds));
    const mcpServers = combine(
      current.mcpServers ?? [],
      bundle.mcp,
      policies.mcp === "replace",
      (server, previous): McpServerConfig => {
        if (previous && locked.has(previous.id)) throw new Error(MIGRATION_AMBIGUOUS_CONFLICT);
        return {
          id: previous?.id ?? server.id,
          name: server.name,
          transport: server.transport,
          enabled: false,
          policy: "confirm",
        };
      },
    ).values;
    settings = { ...settings, mcpServers };
  }
  if (bundle.workflow && policies.workflow !== "skip") {
    const {
      persona,
      thinkingLevel,
      thinkingLevels,
      promptTemplates,
      tasks: sourceTasks,
    } = bundle.workflow;
    const replace = policies.workflow === "replace";
    const templates = new Map(current.promptTemplates?.map((entry) => [entry.name, entry]));
    for (const template of promptTemplates ?? []) {
      if (replace || !templates.has(template.name)) templates.set(template.name, template);
    }
    const mergedTemplates = [...templates.values()];
    if (promptTemplates?.length && !promptTemplatesSchema.safeParse(mergedTemplates).success) {
      throw new Error(MIGRATION_TEMPLATE_LIMIT);
    }
    settings = {
      ...settings,
      persona: replace && persona !== undefined ? persona : (current.persona ?? persona),
      thinkingLevel:
        replace && thinkingLevel !== undefined
          ? thinkingLevel
          : (current.thinkingLevel ?? thinkingLevel),
      thinkingLevels:
        replace && thinkingLevels !== undefined
          ? thinkingLevels
          : (current.thinkingLevels ?? thinkingLevels),
      promptTemplates: promptTemplates?.length ? mergedTemplates : current.promptTemplates,
    };
    if (sourceTasks.length) {
      const remapModel = (model?: SessionModelSelection): SessionModelSelection | undefined =>
        model && { ...model, providerId: providerIds.get(model.providerId) ?? model.providerId };
      const localTasks = tasks.map((value) => ({ id: value.id, name: value.title, value }));
      tasks = combine(
        localTasks,
        sourceTasks.map((value) => ({ id: value.id, name: value.title, value })),
        replace,
        (incoming, previous) => {
          const id = previous?.id ?? incoming.id;
          return {
            id,
            name: incoming.name,
            value: {
              ...incoming.value,
              id,
              model: remapModel(incoming.value.model),
              paused: true,
              nextAt: null,
              runs: previous?.value.runs ?? [],
            },
          };
        },
      ).values.map(({ value }) => value);
    }
  }
  return { settings, tasks };
}
