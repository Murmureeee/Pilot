// @env node
import { GEMINI_THINKING_LEVELS, THINKING_LEVELS } from "../../shared/constants";
import type { ModelCatalogEntry, ProviderFields, ThinkingLevel } from "../../shared/contract";
import { modelTokenLimit } from "../../shared/model-capabilities";
import { normalizeModelCatalog } from "../settings/models";
import {
  ANTHROPIC_API_VERSION,
  ANTHROPIC_DEFAULT_BASE_URL,
  GEMINI_DEFAULT_BASE_URL,
  NATIVE_CATALOG_MAX_PAGES,
  NATIVE_CATALOG_TIMEOUT_MS,
} from "./constants";
import { bundledModel, capabilitiesFromModel } from "./model-capabilities";

export function nativeProviderBaseUrl(provider: Pick<ProviderFields, "kind" | "baseUrl">): string {
  const anthropic = provider.kind === "anthropic";
  const configured = provider.baseUrl?.trim();
  if (!configured) return anthropic ? ANTHROPIC_DEFAULT_BASE_URL : GEMINI_DEFAULT_BASE_URL;
  const url = new URL(configured);
  const prefix = url.pathname.replace(/\/+$/, "");
  // The Anthropic client supplies /v1, while the Google client uses this base as its full versioned prefix.
  const path = anthropic
    ? prefix.replace(/\/v1$/, "")
    : /\/v\d+(?:(?:alpha|beta)\d*)?$/.test(prefix)
      ? prefix
      : prefix + "/v1beta";
  return url.origin + path;
}

function fields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function flag(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function geminiReasoningLevels(value: unknown): ThinkingLevel[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const reported = value.map((level: unknown) =>
    typeof level === "string" ? level.toLowerCase() : undefined,
  );
  const levels = GEMINI_THINKING_LEVELS.filter((level) => reported.includes(level));
  return levels.length ? levels : undefined;
}

function modelEntry(value: unknown, provider: ProviderFields): ModelCatalogEntry | undefined {
  const model = fields(value);
  const anthropic = provider.kind === "anthropic";
  const name = anthropic ? model.display_name : model.displayName;
  const resource = anthropic ? model.id : model.name;
  if (typeof resource !== "string") return undefined;
  const id = anthropic ? resource.trim() : resource.trim().replace(/^models\//, "");
  if (!id) return undefined;
  if (
    !anthropic &&
    Array.isArray(model.supportedGenerationMethods) &&
    !model.supportedGenerationMethods.includes("generateContent")
  )
    return undefined;

  const bundled = bundledModel(provider, id);
  const known = bundled && capabilitiesFromModel(bundled);
  const contextWindow = modelTokenLimit(anthropic ? model.max_input_tokens : model.inputTokenLimit);
  const maxTokens = modelTokenLimit(anthropic ? model.max_tokens : model.outputTokenLimit);
  const capabilities = fields(model.capabilities);
  const thinking = fields(capabilities.thinking);
  const thinkingTypes = fields(thinking.types);
  const effort = fields(capabilities.effort);
  const geminiLevels = anthropic
    ? undefined
    : geminiReasoningLevels(model.supportedThinkingLevels ?? model.thinkingLevels);
  const supportsThinking = anthropic
    ? (flag(thinking.supported) ?? flag(effort.supported))
    : (flag(model.thinking) ?? geminiLevels?.some((level) => level !== "off"));
  const supportsImages = anthropic
    ? flag(fields(capabilities.image_input).supported)
    : (flag(model.supportsImages) ??
      (Array.isArray(model.inputModalities) &&
      model.inputModalities.some((modality: unknown) => typeof modality === "string")
        ? model.inputModalities.some(
            (modality: unknown) =>
              typeof modality === "string" && modality.toLowerCase() === "image",
          )
        : undefined));
  const reportedLevels =
    anthropic && effort.supported !== false
      ? THINKING_LEVELS.filter((level) => fields(effort[level]).supported === true)
      : [];
  let thinkingLevels: readonly ThinkingLevel[] | undefined = geminiLevels ?? known?.thinkingLevels;
  if (reportedLevels.length) {
    const allowsOff =
      flag(fields(thinkingTypes.disabled).supported) ?? known?.thinkingLevels?.includes("off");
    thinkingLevels = allowsOff ? ["off", ...reportedLevels] : reportedLevels;
  }
  const adaptiveThinking = anthropic && fields(thinkingTypes.adaptive).supported === true;
  const budgetThinking = anthropic && fields(thinkingTypes.enabled).supported === true;
  return {
    id,
    name: typeof name === "string" ? name : (bundled?.name ?? id),
    contextWindow: contextWindow ?? known?.contextWindow,
    contextWindowSource: contextWindow ? "provider" : known ? "catalog" : undefined,
    maxTokens: maxTokens ?? known?.maxTokens,
    supportsImages: supportsImages ?? known?.supportsImages,
    supportsThinking: supportsThinking ?? known?.supportsThinking,
    thinkingLevels: supportsThinking === false || !thinkingLevels ? undefined : [...thinkingLevels],
    anthropicThinkingMode: adaptiveThinking ? "adaptive" : budgetThinking ? "budget" : undefined,
    ...(bundled && { cost: bundled.cost }),
  };
}

export async function fetchNativeProviderCatalog(
  provider: ProviderFields,
  apiKey: string,
  request = globalThis.fetch,
): Promise<ModelCatalogEntry[]> {
  const anthropic = provider.kind === "anthropic";
  const url = new URL(nativeProviderBaseUrl(provider) + (anthropic ? "/v1/models" : "/models"));
  const headers: Record<string, string> = anthropic
    ? { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_API_VERSION }
    : { "x-goog-api-key": apiKey };
  const cursorParam = anthropic ? "after_id" : "pageToken";
  const signal = AbortSignal.timeout(NATIVE_CATALOG_TIMEOUT_MS);
  const cursors = new Set<string>();
  const entries: ModelCatalogEntry[] = [];
  for (let page = 0; page < NATIVE_CATALOG_MAX_PAGES; page++) {
    const response = await request(url.href, { headers, redirect: "error", signal });
    if (!response.ok) throw new Error(`获取模型目录失败：HTTP ${response.status}`);
    const payload = fields(await response.json());
    const models = anthropic ? payload.data : payload.models;
    if (!Array.isArray(models)) throw new Error("端点返回了空模型目录");
    for (const value of models) {
      const entry = modelEntry(value, provider);
      if (entry) entries.push(entry);
    }
    if (anthropic ? payload.has_more !== true : !payload.nextPageToken) {
      if (entries.length === 0) throw new Error("端点返回了空模型目录");
      return normalizeModelCatalog(entries);
    }
    const cursor = anthropic ? payload.last_id : payload.nextPageToken;
    if (typeof cursor !== "string" || !cursor.trim() || cursors.has(cursor)) break;
    cursors.add(cursor);
    url.searchParams.set(cursorParam, cursor);
  }
  throw new Error("模型目录分页无效。");
}
