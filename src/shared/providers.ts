// @env all
import type {
  ComposerModelResolution,
  ModelCapabilities,
  ModelCatalogEntry,
  ProviderInput,
  ProviderKind,
  PublicModelCatalogEntry,
  PublicSettings,
  SessionModelSelection,
} from "./contract";

export const LOCAL_OPENAI_PRESETS = [
  { name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
  { name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
] as const;

export function isOpenAiProvider(kind: ProviderKind): boolean {
  return kind === "openai-compatible" || kind === "openai-responses";
}

export function isHttpProviderBaseUrl(value: string): boolean {
  const url = URL.parse(value.trim());
  return url?.protocol === "http:" || url?.protocol === "https:";
}

export function isLocalOpenAiProvider(provider: Pick<ProviderInput, "kind" | "baseUrl">): boolean {
  if (!isOpenAiProvider(provider.kind) || !provider.baseUrl) return false;
  const url = URL.parse(provider.baseUrl);
  return (
    url !== null &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  );
}

export function hasSavedModel(
  providers: readonly Pick<ProviderInput, "id" | "models" | "modelId">[],
  selection: SessionModelSelection,
): boolean {
  const provider = providers.find(({ id }) => id === selection.providerId);
  return Boolean(
    provider &&
    (provider.models?.length
      ? provider.models.some(({ id }) => id === selection.modelId)
      : provider.modelId === selection.modelId),
  );
}

export function resolveSessionModel(
  settings: {
    providers: readonly Pick<ProviderInput, "id" | "models" | "modelId">[];
    activeProviderId: string;
  },
  selection?: SessionModelSelection,
): SessionModelSelection | undefined {
  const model = resolveComposerModel(settings, selection);
  return model.status === "available" ? model.selection : undefined;
}

export function resolveComposerModel(
  settings: {
    providers: readonly Pick<ProviderInput, "id" | "models" | "modelId">[];
    activeProviderId: string;
  },
  session?: SessionModelSelection,
  project?: SessionModelSelection,
): ComposerModelResolution {
  const selection = session ?? project;
  if (selection) {
    return {
      status: hasSavedModel(settings.providers, selection) ? "available" : "removed",
      source: session ? "session" : "project",
      selection,
    };
  }
  const provider = settings.providers.find(({ id }) => id === settings.activeProviderId);
  if (!provider?.modelId) return { status: "unconfigured", source: "global" };
  const global = { providerId: provider.id, modelId: provider.modelId };
  return {
    status: hasSavedModel([provider], global) ? "available" : "removed",
    source: "global",
    selection: global,
  };
}

export function selectedCatalogModel(
  settings: Pick<PublicSettings, "providers" | "activeProviderId">,
  session?: SessionModelSelection,
  project?: SessionModelSelection,
): PublicModelCatalogEntry | undefined {
  const resolved = resolveComposerModel(settings, session, project);
  if (resolved.status !== "available") return;
  const { providerId, modelId } = resolved.selection;
  return settings.providers
    .find(({ id }) => id === providerId)
    ?.models.find(({ id }) => id === modelId);
}

export function modelCatalogInput(
  models: readonly (ModelCatalogEntry & { automatic?: ModelCapabilities })[],
): ModelCatalogEntry[] {
  return models.map(({ automatic: _automatic, ...entry }) => entry);
}
