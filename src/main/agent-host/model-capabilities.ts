// @env node
import {
  createModels,
  fauxProvider,
  getSupportedThinkingLevels,
  type Api,
  type Model,
} from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { googleProvider } from "@earendil-works/pi-ai/providers/google";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";

import type {
  ModelCapabilities,
  ModelCatalogEntry,
  ProviderFields,
  ThinkingLevel,
} from "@shared/contract";

import {
  GEMINI_THINKING_LEVELS,
  OPENAI_RESPONSES_MIN_TOKENS,
  THINKING_LEVELS,
} from "../../shared/constants";
import { effectiveModelCapabilities, modelTokenLimit } from "../../shared/model-capabilities";
import { effectiveModelThinkingLevels, selectThinkingLevel } from "../../shared/thinking";
import { normalizeModelCatalog } from "../settings/models";
import { DEFAULT_MODEL_CAPABILITIES } from "./constants";

const catalog = createModels();
catalog.setProvider(anthropicProvider());
catalog.setProvider(googleProvider());
catalog.setProvider(openaiProvider());
const demoModel = fauxProvider().getModel();

function directOpenAi(provider: ProviderFields): boolean {
  return Boolean(
    provider.baseUrl && URL.parse(provider.baseUrl)?.origin === "https://api.openai.com",
  );
}

export function bundledModel(
  provider: ProviderFields,
  id = provider.modelId,
): Model<Api> | undefined {
  if (provider.kind === "faux") return demoModel;
  if (provider.kind === "anthropic") return catalog.getModel("anthropic", id);
  if (provider.kind === "gemini") return catalog.getModel("google", id.replace(/^models\//, ""));
  return catalog.getModel("openai", id) ?? catalog.getModel("openai", id.split("/").at(-1) ?? id);
}

export function capabilitiesFromModel(
  model: Model<Api> & Pick<ModelCapabilities, "contextWindowSource">,
): ModelCapabilities {
  return {
    contextWindow: model.contextWindow,
    ...(model.contextWindowSource && { contextWindowSource: model.contextWindowSource }),
    maxTokens: model.maxTokens,
    supportsImages: model.input.includes("image"),
    supportsThinking: model.reasoning,
    ...(model.reasoning && { thinkingLevels: getSupportedThinkingLevels(model) }),
  };
}

export function selectModelThinkingLevel(
  model: Model<Api>,
  enabledLevels?: readonly ThinkingLevel[],
  preferred?: ThinkingLevel,
): ThinkingLevel {
  const capabilities = capabilitiesFromModel(model);
  const preferredLevels = effectiveModelThinkingLevels(capabilities, enabledLevels);
  const supported = preferredLevels.length
    ? preferredLevels
    : effectiveModelThinkingLevels(capabilities);
  return supported.length ? selectThinkingLevel(supported, preferred) : "off";
}

export function automaticModelCapabilities(
  provider: ProviderFields,
  entry?: ModelCatalogEntry,
): ModelCapabilities {
  const fallback = bundledModel(provider, entry?.id);
  const defaults = fallback ? capabilitiesFromModel(fallback) : DEFAULT_MODEL_CAPABILITIES;
  const minimum = provider.kind === "openai-responses" ? OPENAI_RESPONSES_MIN_TOKENS : 1;
  const reportedWindow = entry?.contextWindow;
  const hasReportedWindow = reportedWindow !== undefined && reportedWindow >= minimum;
  const thinkingLevels =
    entry?.thinkingLevels ??
    defaults.thinkingLevels ??
    (provider.kind === "gemini" ? [...GEMINI_THINKING_LEVELS] : undefined);
  const supportsThinking =
    entry?.supportsThinking ??
    (entry?.thinkingLevels
      ? entry.thinkingLevels.some((level) => level !== "off")
      : (fallback?.reasoning ?? provider.kind === "openai-responses"));
  return {
    contextWindow: hasReportedWindow ? reportedWindow : defaults.contextWindow,
    contextWindowSource: hasReportedWindow
      ? (entry?.contextWindowSource ?? "provider")
      : fallback
        ? "catalog"
        : "estimated",
    maxTokens:
      entry?.maxTokens && entry.maxTokens >= minimum ? entry.maxTokens : defaults.maxTokens,
    supportsImages: entry?.supportsImages ?? defaults.supportsImages,
    supportsThinking,
    ...(supportsThinking && thinkingLevels && { thinkingLevels }),
  };
}

export function applyModelCapabilities<TApi extends Api>(
  provider: ProviderFields,
  model: Model<TApi>,
): Model<TApi> & Pick<ModelCapabilities, "contextWindowSource"> {
  const entry = provider.models?.find(({ id }) => id === provider.modelId);
  const capabilities = effectiveModelCapabilities(
    automaticModelCapabilities(provider, entry),
    entry?.overrides,
  );
  const input = model.input.filter((modality) => modality !== "image");
  const thinkingLevelMap = { ...model.thinkingLevelMap, ...entry?.thinkingEffortMap };
  if (capabilities.supportsThinking) {
    const levels: readonly ThinkingLevel[] =
      capabilities.thinkingLevels ??
      (provider.kind === "gemini" ? GEMINI_THINKING_LEVELS : THINKING_LEVELS);
    const protocolLevels: readonly ThinkingLevel[] =
      provider.kind === "gemini" ? GEMINI_THINKING_LEVELS : THINKING_LEVELS;
    for (const level of THINKING_LEVELS) {
      if (!levels.includes(level) || !protocolLevels.includes(level))
        thinkingLevelMap[level] = null;
      else
        thinkingLevelMap[level] ??=
          level === "off" && model.api !== "anthropic-messages" ? "none" : level;
    }
  }
  return {
    ...model,
    contextWindow: capabilities.contextWindow,
    contextWindowSource: capabilities.contextWindowSource,
    maxTokens: capabilities.maxTokens,
    input: capabilities.supportsImages ? [...input, "image"] : input,
    reasoning: capabilities.supportsThinking,
    thinkingLevelMap,
    cost: { ...model.cost, ...entry?.cost },
  };
}

export function bundledModelEntries(provider: ProviderFields): ModelCatalogEntry[] {
  const models = (() => {
    switch (provider.kind) {
      case "anthropic":
        return catalog.getModels("anthropic");
      case "gemini":
        return catalog.getModels("google");
      default:
        return demoModel ? [demoModel] : [];
    }
  })();
  return models.map((model) => ({
    id: model.id,
    name: model.name,
    ...capabilitiesFromModel(model),
    contextWindowSource: "catalog",
    cost: model.cost,
  }));
}

export function withBundledModelCapabilities(
  provider: ProviderFields,
  entry: ModelCatalogEntry,
): ModelCatalogEntry {
  const known = bundledModel(provider, entry.id);
  if (!known) return entry;
  return {
    ...capabilitiesFromModel(known),
    ...entry,
    contextWindowSource:
      entry.contextWindow === undefined ? "catalog" : (entry.contextWindowSource ?? "provider"),
  };
}

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function firstLimit(...values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    const limit = modelTokenLimit(parsed);
    if (limit !== undefined) return limit;
  }
}

function endpointThinkingEfforts(input: unknown[]): Partial<Record<ThinkingLevel, string>> {
  const map: Partial<Record<ThinkingLevel, string>> = {};
  for (const value of input) {
    const effort =
      typeof value === "string" ? value : (fields(value).effort ?? fields(value).level);
    if (typeof effort !== "string") continue;
    const wire = effort.trim().toLowerCase();
    const normalized = wire === "none" ? "off" : wire === "ultra" ? "max" : wire;
    const level = THINKING_LEVELS.find((known) => known === normalized);
    if (level && (map[level] === undefined || wire === level)) map[level] = wire;
  }
  return map;
}

function firstFlag(...values: unknown[]): boolean | undefined {
  return values.find((value): value is boolean => typeof value === "boolean");
}

function pricePerMillion(value: unknown): number | undefined {
  const rate = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof rate === "number" && Number.isFinite(rate * 1_000_000) && rate >= 0
    ? rate * 1_000_000
    : undefined;
}

export function normalizeEndpointModels(input: unknown): ModelCatalogEntry[] {
  const response = fields(input);
  const openAiEntries = Array.isArray(input) ? input : response.data;
  const codexCatalog = !Array.isArray(openAiEntries);
  const entries = codexCatalog ? response.models : openAiEntries;
  if (!Array.isArray(entries)) return [];
  return normalizeModelCatalog(
    entries.map((value: unknown) => {
      const entry = fields(value);
      const architecture = fields(entry.architecture);
      const modalitiesSpec = fields(entry.modalities);
      const topProvider = fields(entry.top_provider);
      const capabilities = fields(entry.capabilities);
      const limits = fields(entry.limits ?? entry.limit);
      const reasoning = fields(entry.reasoning ?? capabilities.reasoning);
      const effortList = [
        entry.supported_reasoning_efforts,
        entry.reasoning_efforts,
        entry.thinkingLevels,
        entry.thinking_levels,
        entry.supported_thinking_levels,
        entry.supported_reasoning_levels,
        capabilities.reasoning_efforts,
        capabilities.thinking_levels,
        reasoning.supported_efforts,
        reasoning.efforts,
      ].find(Array.isArray);
      const thinkingEffortMap = effortList && endpointThinkingEfforts(effortList);
      const thinkingLevels =
        thinkingEffortMap && THINKING_LEVELS.filter((level) => level in thinkingEffortMap);
      const modalities = [
        entry.input,
        entry.input_modalities,
        architecture.input_modalities,
        modalitiesSpec.input,
      ].find(Array.isArray);
      const parameters = Array.isArray(entry.supported_parameters)
        ? entry.supported_parameters
        : [];
      const pricing = fields(entry.pricing);
      const cost = fields(entry.cost);
      return {
        id: entry.id ?? (codexCatalog ? entry.slug : undefined),
        name: entry.name ?? (codexCatalog ? entry.display_name : undefined),
        contextWindow: firstLimit(
          entry.contextWindow,
          entry.context_window,
          entry.context_length,
          topProvider.context_length,
          entry.context_window_tokens,
          entry.max_model_len,
          limits.context,
          // Codex uses this ceiling when the catalog omits its default context window.
          codexCatalog ? entry.max_context_window : undefined,
        ),
        maxTokens: firstLimit(
          entry.maxTokens,
          entry.max_output_tokens,
          entry.max_completion_tokens,
          entry.max_tokens,
          topProvider.max_completion_tokens,
          limits.output,
        ),
        supportsImages: firstFlag(
          entry.supportsImages,
          entry.supports_images,
          entry.supports_vision,
          capabilities.vision,
          modalities?.includes("image"),
        ),
        supportsThinking: firstFlag(
          entry.supportsThinking,
          entry.supports_thinking,
          entry.reasoning,
          capabilities.reasoning,
          thinkingLevels?.some((level) => level !== "off") || undefined,
          parameters.some(
            (parameter) => parameter === "reasoning" || parameter === "reasoning_effort",
          ) || undefined,
        ),
        thinkingLevels,
        thinkingEffortMap,
        cost: {
          input: cost.input ?? pricePerMillion(pricing.prompt),
          output: cost.output ?? pricePerMillion(pricing.completion),
          cacheRead: cost.cacheRead ?? pricePerMillion(pricing.input_cache_read),
          cacheWrite: cost.cacheWrite ?? pricePerMillion(pricing.input_cache_write),
        },
      };
    }),
  );
}

export function bundledOpenAiPricing(provider: ProviderFields): Model<Api>["cost"] | undefined {
  return directOpenAi(provider) ? bundledModel(provider)?.cost : undefined;
}
