// @env node
// 把 Provider 配置解析为可用的 (model, streamFn)。
// 直连 pi-ai 的 API 实现模块（绕过 provider 凭据体系），apiKey 由本应用注入 —— 见 pi-ai README「Calling API Implementations Directly」。
import type { AgentMessage, StreamFn } from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type Api,
  type Model,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { streamSimple as anthropicStreamSimple } from "@earendil-works/pi-ai/api/anthropic-messages";
import { streamSimple as geminiStreamSimple } from "@earendil-works/pi-ai/api/google-generative-ai";
import { streamSimple as chatCompletionsStreamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { streamSimple as responsesStreamSimple } from "@earendil-works/pi-ai/api/openai-responses";

import type { ModelCatalogEntry, ProviderInput, ProviderTestResult } from "@shared/contract";

import { visibleMessageText } from "../../shared/mentions";
import { isLocalOpenAiProvider } from "../../shared/providers";
import type { ProviderConfig } from "../settings/types";
import {
  CODEX_CATALOG_CLIENT_VERSION,
  CODEX_CATALOG_TIMEOUT_MS,
  COMPACTION_SUMMARY_PROMPT,
  DEFAULT_MODEL_CAPABILITIES,
  DEFAULT_MODEL_PRICING,
  LOCAL_MODEL_TEST_TIMEOUT_MS,
  MODEL_TEST_TIMEOUT_MS,
  SESSION_TITLE_PROMPT,
} from "./constants";
import { legacyMentionParts } from "./mentions";
import {
  applyModelCapabilities,
  bundledModel,
  bundledModelEntries,
  bundledOpenAiPricing,
  normalizeEndpointModels,
  withBundledModelCapabilities,
} from "./model-capabilities";
import { fetchNativeProviderCatalog, nativeProviderBaseUrl } from "./provider-catalog";
import { PLAN_TOOL_NAME } from "./tools/constants";
import { readPlanSteps } from "./tools/plan";
import { messageText } from "./transcript-messages";

export interface ResolvedModel {
  model: Model<Api>;
  streamFn: StreamFn;
}

function resolveFaux(cfg: ProviderConfig): ResolvedModel {
  // 60 tok/s 限速让流式渲染肉眼可见；每次请求按上下文补一条脚本响应（faux 队列为空会报错）
  const faux = fauxProvider({ tokensPerSecond: 60 });
  const models = createModels();
  models.setProvider(faux.provider);
  const model = faux.getModel();
  if (!model) throw new Error("faux model 不可用");

  const inner = models.streamSimple.bind(models);
  const streamFn: StreamFn = (m, context, options) => {
    const messages = context.messages ?? [];
    const last = messages.at(-1) as AgentMessage | undefined;
    const lastUser = messages.findLast((message) => message.role === "user");
    const text = lastUser ? messageText(lastUser) : "（空输入）";
    const withoutSkillBodies = text.split("\n\n## Skills selected for this request\n\n", 1)[0];
    const parts = legacyMentionParts(withoutSkillBodies);
    const echoed = (parts ? visibleMessageText(parts) : text).slice(0, 200);
    const chinese = /\p{Script=Han}/u.test(echoed);

    if (messages[0]?.role === "system" && messageText(messages[0]) === SESSION_TITLE_PROMPT) {
      const { user } = JSON.parse(text) as { user: string };
      faux.appendResponses([
        fauxAssistantMessage([fauxText(user.split(/\r?\n/, 1)[0]!.slice(0, 24))]),
      ]);
      return inner(m, context, options);
    }

    // Summary requests carry transcript text, including words that trigger tool demos.
    if (messages[0]?.role === "system" && messageText(messages[0]) === COMPACTION_SUMMARY_PROMPT) {
      const excerpt = text.slice(-160).trim();
      const label = /\p{Script=Han}/u.test(excerpt)
        ? "较早对话节选"
        : "Excerpt from earlier messages";
      faux.appendResponses([fauxAssistantMessage([fauxText(label + "\n\n" + excerpt)])]);
      return inner(m, context, options);
    }

    // 工具结果回填后的收尾响应
    if (last?.role === "toolResult") {
      if (last.toolName === PLAN_TOOL_NAME) {
        const steps = readPlanSteps(last.details);
        if (steps?.some((step) => step.status !== "completed")) {
          faux.appendResponses([
            fauxAssistantMessage(
              [
                fauxToolCall(PLAN_TOOL_NAME, {
                  steps: steps.map((step) => ({ ...step, status: "completed" })),
                }),
              ],
              { stopReason: "toolUse" },
            ),
          ]);
        } else {
          faux.appendResponses([
            fauxAssistantMessage([
              fauxText(chinese ? "任务计划演示结束。" : "The task plan demo is complete."),
            ]),
          ]);
        }
        return inner(m, context, options);
      }
      const errorText = last.isError
        ? chinese
          ? "（该调用被拒绝或失败）"
          : "The call was denied or failed."
        : "";
      faux.appendResponses([
        fauxAssistantMessage([
          fauxText(
            chinese ? `**工具演示结束** ${errorText}` : `**Tool demo complete.** ${errorText}`,
          ),
        ]),
      ]);
      return inner(m, context, options);
    }

    if (/计划演示|plan demo/i.test(echoed)) {
      faux.appendResponses([
        fauxAssistantMessage(
          [
            fauxToolCall(PLAN_TOOL_NAME, {
              steps: [
                { title: chinese ? "整理任务步骤" : "Outline the steps", status: "in_progress" },
                { title: chinese ? "更新完成状态" : "Update completion status", status: "pending" },
              ],
            }),
          ],
          { stopReason: "toolUse" },
        ),
      ]);
      return inner(m, context, options);
    }

    // 触发词「演示 / demo」覆盖思考流、工具授权和文件变更。
    if (/演示|demo/i.test(echoed)) {
      faux.appendResponses([
        fauxAssistantMessage(
          [
            fauxThinking(
              chinese
                ? "先在工作目录写入演示文件，再确认工具返回与文件差异。"
                : "Write the demo file in the workspace, then check the tool result and file changes.",
            ),
            fauxToolCall("write_file", {
              path: "pilot-demo.txt",
              content: "由 faux 工具演示写入\n时间戳占位",
            }),
          ],
          { stopReason: "toolUse" },
        ),
      ]);
      return inner(m, context, options);
    }

    faux.appendResponses([
      fauxAssistantMessage([
        fauxText(
          chinese
            ? `（faux 演示回复）你说的是：「${echoed}」。\n\n发送 **演示** 可体验工具调用，发送 **计划演示** 可查看任务计划。`
            : `(Faux demo) You said: “${echoed}”\n\nSend **demo** to try a tool call or **plan demo** to see a task plan.`,
        ),
      ]),
    ]);
    return inner(m, context, options);
  };
  return { model: applyModelCapabilities(cfg, model), streamFn };
}

function resolveNativeModel(
  cfg: ProviderConfig,
  apiKey: string,
  request?: typeof globalThis.fetch,
): ResolvedModel {
  const known = bundledModel(cfg);
  const baseUrl = nativeProviderBaseUrl(cfg);
  const model = {
    reasoning: false,
    input: ["text"] as Model<Api>["input"],
    cost: DEFAULT_MODEL_PRICING,
    contextWindow: DEFAULT_MODEL_CAPABILITIES.contextWindow,
    maxTokens: DEFAULT_MODEL_CAPABILITIES.maxTokens,
    ...known,
    id: cfg.kind === "gemini" ? cfg.modelId.replace(/^models\//, "") : cfg.modelId,
    name: known?.name ?? cfg.modelId,
    provider: known?.provider ?? cfg.id,
    baseUrl,
  };
  if (cfg.kind === "gemini") {
    const streamFn: StreamFn = (m, context, options) => {
      // The pi Gemini SDK uses its own transport and rejects injected fetch functions.
      const { fetch: _fetch, ...geminiOptions } = options ?? {};
      return geminiStreamSimple(m as Model<"google-generative-ai">, context, {
        ...geminiOptions,
        apiKey,
      });
    };
    const gemini: Model<"google-generative-ai"> = {
      ...model,
      api: "google-generative-ai",
      compat: undefined,
    };
    return { model: applyModelCapabilities(cfg, gemini), streamFn };
  }
  const streamFn: StreamFn = (m, context, options) =>
    anthropicStreamSimple(m as Model<"anthropic-messages">, context, {
      ...options,
      apiKey,
      fetch: options?.fetch ?? request,
    });
  const anthropic = { ...model, api: "anthropic-messages" } as Model<"anthropic-messages">;
  const mode = cfg.models?.find(({ id }) => id === cfg.modelId)?.anthropicThinkingMode;
  if (mode) {
    anthropic.compat = { ...anthropic.compat, forceAdaptiveThinking: mode === "adaptive" };
  }
  return { model: applyModelCapabilities(cfg, anthropic), streamFn };
}

function resolveOpenAi(
  cfg: ProviderConfig,
  apiKey: string,
  request?: typeof globalThis.fetch,
): ResolvedModel {
  const baseUrl = cfg.baseUrl?.trim();
  if (!baseUrl) throw new Error("OpenAI 端点必须提供 baseUrl");
  const common: Omit<Model<Api>, "api" | "compat"> = {
    id: cfg.modelId,
    name: cfg.modelId,
    provider: cfg.id,
    baseUrl,
    reasoning: false,
    input: ["text"],
    cost: bundledOpenAiPricing(cfg) ?? DEFAULT_MODEL_PRICING,
    contextWindow: DEFAULT_MODEL_CAPABILITIES.contextWindow,
    maxTokens: DEFAULT_MODEL_CAPABILITIES.maxTokens,
  };
  const known = bundledModel(cfg);
  if (cfg.kind === "openai-responses") {
    const model: Model<"openai-responses"> = {
      ...common,
      api: "openai-responses",
      thinkingLevelMap: known?.thinkingLevelMap,
      compat: { supportsDeveloperRole: false },
    };
    const streamFn: StreamFn = (m, context, options) =>
      responsesStreamSimple(m as Model<"openai-responses">, context, {
        ...options,
        apiKey,
        fetch: options?.fetch ?? request,
      });
    return { model: applyModelCapabilities(cfg, model), streamFn };
  }
  const model: Model<"openai-completions"> = {
    ...common,
    api: "openai-completions",
    thinkingLevelMap: known?.thinkingLevelMap,
    compat: {
      // Compatible endpoints can differ in how they accept reasoning settings.
      supportsDeveloperRole: false,
    },
  };
  const streamFn: StreamFn = (m, context, options) =>
    chatCompletionsStreamSimple(m as Model<"openai-completions">, context, {
      ...options,
      apiKey,
      fetch: options?.fetch ?? request,
    });
  return { model: applyModelCapabilities(cfg, model), streamFn };
}

/**
 * 解析 catalog/test 的目标：字符串 = 已保存 provider id（key 从存储解密）；
 * 对象 = 未保存的草稿（FR-5.7 向导用，apiKey 为用户刚输入的明文）。
 */
export async function resolveProviderRef(
  ref: string | ProviderInput,
  findSaved: (id: string) => ProviderConfig | undefined,
  readKey: (stored: string | undefined) => string | undefined | Promise<string | undefined>,
): Promise<{ cfg: ProviderConfig; key: string | undefined }> {
  if (typeof ref === "string") {
    const saved = findSaved(ref);
    if (!saved) throw new Error(`provider 不存在: ${ref}`);
    return { cfg: saved, key: await readKey(saved.apiKey) };
  }
  if (!ref || typeof ref !== "object" || !ref.kind) {
    throw new Error("invalid provider draft");
  }
  const draftKey = typeof ref.apiKey === "string" && ref.apiKey.length > 0 ? ref.apiKey : undefined;
  const saved = typeof ref.id === "string" ? findSaved(ref.id) : undefined;
  // 从草稿测试新端点时，只能使用本次输入的 key。
  const key =
    draftKey ??
    (saved?.kind === ref.kind && saved.baseUrl?.trim() === ref.baseUrl?.trim()
      ? await readKey(saved.apiKey)
      : undefined);
  return {
    cfg: { ...ref, apiKey: undefined },
    key,
  };
}

export function resolveModel(
  cfg: ProviderConfig,
  apiKey: string | undefined,
  request?: typeof globalThis.fetch,
): ResolvedModel {
  switch (cfg.kind) {
    case "faux":
      return resolveFaux(cfg);
    case "anthropic":
    case "gemini":
      if (!apiKey) throw new Error(`${cfg.kind} provider 未配置 API key`);
      return resolveNativeModel(cfg, apiKey, request);
    case "openai-compatible":
    case "openai-responses": {
      // The OpenAI client requires a nonempty key even for servers with authentication disabled.
      const key = apiKey || (isLocalOpenAiProvider(cfg) ? "local" : undefined);
      if (!key) throw new Error("OpenAI 端点未配置 API key");
      return resolveOpenAi(cfg, key, request);
    }
    default:
      throw new Error(`未知 provider kind: ${String(cfg.kind)}`);
  }
}

/** Some Responses gateways only report model capabilities on the versioned catalog. */
async function enrichResponsesCatalog(
  entries: ModelCatalogEntry[],
  url: string,
  headers: Record<string, string> | undefined,
  request: typeof globalThis.fetch,
): Promise<ModelCatalogEntry[]> {
  const catalogUrl = new URL(url);
  catalogUrl.searchParams.set("client_version", CODEX_CATALOG_CLIENT_VERSION);
  let additional: ModelCatalogEntry[];
  try {
    const response = await request(catalogUrl.href, {
      headers,
      signal: AbortSignal.timeout(CODEX_CATALOG_TIMEOUT_MS),
    });
    if (!response.ok) return entries;
    additional = normalizeEndpointModels(await response.json());
  } catch {
    return entries;
  }
  const byId = new Map(additional.map((entry) => [entry.id, entry]));
  return entries.map((entry) => {
    const details = byId.get(entry.id);
    if (!details) return entry;
    return {
      ...details,
      ...entry,
      ...(details.cost && { cost: { ...details.cost, ...entry.cost } }),
    };
  });
}

/** 模型目录（FR-5.2）：Anthropic 走 pi-ai catalog；OpenAI 兼容端点探测 GET /models。 */
export async function listModels(
  cfg: ProviderConfig,
  apiKey: string | undefined,
  request = globalThis.fetch,
): Promise<ModelCatalogEntry[]> {
  switch (cfg.kind) {
    case "faux":
      return bundledModelEntries(cfg).map((entry) => ({
        ...entry,
        id: "faux-default",
        name: "Faux 演示（无需 key）",
      }));
    case "anthropic":
    case "gemini": {
      if (!apiKey && !cfg.baseUrl?.trim()) return bundledModelEntries(cfg);
      if (!apiKey) throw new Error(`${cfg.kind} provider 未配置 API key`);
      const entries = (await fetchNativeProviderCatalog(cfg, apiKey, request)).filter(
        ({ id, name }) => !id.includes(apiKey) && !name.includes(apiKey),
      );
      if (entries.length === 0) throw new Error("端点返回了空模型目录");
      return entries;
    }
    case "openai-compatible":
    case "openai-responses": {
      const baseUrl = cfg.baseUrl?.trim();
      if (!baseUrl) throw new Error("OpenAI 端点必须提供 baseUrl");
      const url = `${baseUrl.replace(/\/+$/, "")}/models`;
      const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined;
      const response = await request(url, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        throw new Error(`获取模型目录失败：HTTP ${response.status}`);
      }
      const payload: unknown = await response.json();
      const entries = normalizeEndpointModels(payload).filter(
        ({ id, name }) => !apiKey || (!id.includes(apiKey) && !name.includes(apiKey)),
      );
      if (entries.length === 0) throw new Error("端点返回了空模型目录");
      const codexFormat =
        payload !== null &&
        typeof payload === "object" &&
        "models" in payload &&
        Array.isArray(payload.models);
      if (
        cfg.kind === "openai-responses" &&
        !codexFormat &&
        entries.some((entry) => entry.contextWindow === undefined)
      ) {
        const enriched = await enrichResponsesCatalog(entries, url, headers, request);
        return enriched.map((entry) => withBundledModelCapabilities(cfg, entry));
      }
      return entries.map((entry) => withBundledModelCapabilities(cfg, entry));
    }
    default:
      throw new Error(`未知 provider kind: ${String(cfg.kind)}`);
  }
}

/** 连通性测试（FR-5.1）使用最小流式请求，并关闭自动重试。 */
export async function testProvider(
  cfg: ProviderConfig,
  apiKey: string | undefined,
  request?: typeof globalThis.fetch,
): Promise<ProviderTestResult> {
  const startedAt = Date.now();
  try {
    const { model, streamFn } = resolveModel(cfg, apiKey, request);
    // TranscriptContext 带 brand，只能断言构造
    const context = {
      messages: [{ role: "user", content: "ping", timestamp: Date.now() }],
    } as TranscriptContext;
    const stream = await streamFn(model, context, {
      maxTokens: 1,
      maxRetries: 0,
      signal: AbortSignal.timeout(
        isLocalOpenAiProvider(cfg) ? LOCAL_MODEL_TEST_TIMEOUT_MS : MODEL_TEST_TIMEOUT_MS,
      ),
    });
    for await (const event of stream) {
      if (event.type === "error") {
        throw new Error(event.error.errorMessage ?? "流式请求失败");
      }
    }
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: apiKey ? message.replaceAll(apiKey, "••••") : message,
      latencyMs: Date.now() - startedAt,
    };
  }
}
