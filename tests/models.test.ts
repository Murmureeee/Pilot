import type { TranscriptContext } from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vitest";

import {
  automaticModelCapabilities,
  capabilitiesFromModel,
  selectModelThinkingLevel,
} from "../src/main/agent-host/model-capabilities";
import {
  listModels,
  resolveModel,
  resolveProviderRef,
  testProvider,
} from "../src/main/agent-host/models";
import type { ProviderConfig } from "../src/main/settings/types";
import { LOCAL_OPENAI_PRESETS } from "../src/shared/providers";
import { effectiveModelThinkingLevels } from "../src/shared/thinking";

const fauxCfg: ProviderConfig = {
  id: "f",
  kind: "faux",
  name: "faux",
  modelId: "faux-default",
};

const responsesCfg: ProviderConfig = {
  id: "responses",
  kind: "openai-responses",
  name: "Responses endpoint",
  baseUrl: "https://example.test/v1",
  modelId: "test-model",
};

describe("model catalog (FR-5.2)", () => {
  it("normalizes explicit endpoint capability data and per-token catalog pricing", async () => {
    using request = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        data: [
          {
            id: "vision",
            name: "Vision",
            context_length: 32_768,
            top_provider: { max_completion_tokens: 4096 },
            architecture: { input_modalities: ["text", "image"] },
            supported_parameters: ["reasoning"],
            pricing: { prompt: "0.0000015", completion: "0.000003", input_cache_read: "-1" },
            overrides: { maxTokens: 9999 },
          },
          {
            id: "text",
            context_window: -1,
            max_output_tokens: 1.5,
            supports_images: false,
            supports_thinking: false,
          },
          { id: "legacy" },
        ],
      }),
    );
    const entries = await listModels({ ...responsesCfg, kind: "openai-compatible" }, undefined);
    expect(entries).toEqual([
      {
        id: "vision",
        name: "Vision",
        contextWindow: 32_768,
        maxTokens: 4096,
        supportsImages: true,
        supportsThinking: true,
        cost: { input: 1.5, output: 3 },
      },
      { id: "text", name: "text", supportsImages: false, supportsThinking: false },
      { id: "legacy", name: "legacy" },
    ]);
    expect(request).toHaveBeenCalledOnce();
  });

  it("lists the faux model", async () => {
    const list = await listModels(fauxCfg, undefined);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe("faux-default");
  });

  it("resolves provider context and reasoning metadata through a real request body", async () => {
    const cfg = { ...responsesCfg, modelId: "org/custom-reasoning" };
    const list = await listModels(
      cfg,
      "fixture-key",
      vi.fn(async () =>
        Response.json({
          data: [
            {
              id: cfg.modelId,
              context_window_tokens: "262144",
              max_input_tokens: 131_072,
              limits: { output: 32_768 },
              supported_reasoning_efforts: ["high", { effort: "ultra" }, "unknown"],
            },
          ],
        }),
      ),
    );
    const modelEntry = list[0];
    expect(modelEntry).toMatchObject({
      contextWindow: 262_144,
      maxTokens: 32_768,
      supportsThinking: true,
      thinkingLevels: ["high", "max"],
    });
    const { model, streamFn } = resolveModel({ ...cfg, models: list }, "fixture-key");
    expect(capabilitiesFromModel(model)).toMatchObject({
      contextWindow: 262_144,
      contextWindowSource: "provider",
      thinkingLevels: ["high", "max"],
    });
    expect(selectModelThinkingLevel(model, ["low", "max"], "low")).toBe("max");
    expect(effectiveModelThinkingLevels(capabilitiesFromModel(model), ["low"])).toEqual([]);
    expect(selectModelThinkingLevel(model, ["low"], "low")).toBe("high");
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ error: { message: "Fixture end" } }, { status: 400 }),
    );
    const context = {
      messages: [{ role: "user", content: "ping", timestamp: 0 }],
    } as TranscriptContext;
    const stream = await streamFn(model, context, { fetch, reasoning: "max", maxRetries: 0 });
    await stream.result();
    const request = new Request(...fetch.mock.calls[0]);
    expect(await request.json()).toMatchObject({ reasoning: { effort: "ultra" } });
  });

  it("labels ID-only models by catalog provenance and does not mistake an input limit for a window", async () => {
    const request = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ data: [{ id: "vendor/custom", max_input_tokens: 16_000 }] }),
    );
    const [entry] = await listModels(responsesCfg, "fixture-key", request);
    expect(entry.contextWindow).toBeUndefined();
    expect(automaticModelCapabilities(responsesCfg, entry)).toMatchObject({
      contextWindowSource: "estimated",
      supportsThinking: true,
    });
    const known = automaticModelCapabilities(responsesCfg, {
      id: "vendor/gpt-6.1-terra",
      name: "GPT-6.1 Terra",
    });
    expect(known).toMatchObject({ contextWindowSource: "catalog", supportsThinking: true });
    expect(known.thinkingLevels).toContain("max");
  });

  it("resolves the context windows and reasoning levels in a Codex catalog", async () => {
    const cfg = { ...responsesCfg, modelId: "custom-large" };
    const request = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        models: [
          {
            slug: cfg.modelId,
            display_name: "Custom Large",
            context_window: 272_000,
            max_context_window: 400_000,
            auto_compact_token_limit: 240_000,
            supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }],
            input_modalities: ["text", "image"],
          },
          { slug: "max-only", max_context_window: 400_000 },
          { slug: "input-only", max_input_tokens: 240_000 },
        ],
      }),
    );
    const models = await listModels(cfg, "fixture-key", request);
    expect(models[0]).toMatchObject({
      id: cfg.modelId,
      name: "Custom Large",
      contextWindow: 272_000,
      supportsImages: true,
      supportsThinking: true,
      thinkingLevels: ["low", "high"],
    });
    expect(models[1].contextWindow).toBe(400_000);
    expect(models[2].contextWindow).toBeUndefined();
    const { model } = resolveModel({ ...cfg, models }, "fixture-key");
    expect(capabilitiesFromModel(model)).toMatchObject({
      contextWindow: 272_000,
      contextWindowSource: "provider",
      thinkingLevels: ["low", "high"],
    });
  });

  it("enriches matching Responses model IDs with the versioned catalog", async () => {
    const cfg = { ...responsesCfg, modelId: "gpt-6.2-sol" };
    const request = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        Response.json({ data: [{ id: cfg.modelId, max_output_tokens: 32_768 }, { id: "legacy" }] }),
      )
      .mockResolvedValueOnce(
        Response.json({
          models: [
            {
              slug: cfg.modelId,
              context_window: 500_000,
              max_context_window: 872_000,
              max_output_tokens: 128_000,
              input_modalities: ["text", "image"],
              supported_reasoning_levels: [{ effort: "medium" }, { effort: "xhigh" }],
            },
            { slug: "other-model", context_window: 128_000 },
          ],
        }),
      );
    const models = await listModels(cfg, "fixture-key", request);
    expect(models.map(({ id }) => id)).toEqual([cfg.modelId, "legacy"]);
    const catalogUrl = new URL(String(request.mock.calls[1]?.[0]));
    expect(catalogUrl.origin + catalogUrl.pathname).toBe(cfg.baseUrl + "/models");
    expect(catalogUrl.searchParams.get("client_version")).toMatch(/^\d+\.\d+\.\d+$/);
    expect(request.mock.calls[1]?.[1]?.headers).toEqual({ Authorization: "Bearer fixture-key" });
    expect(
      capabilitiesFromModel(resolveModel({ ...cfg, models }, "fixture-key").model),
    ).toMatchObject({
      contextWindow: 500_000,
      contextWindowSource: "provider",
      maxTokens: 32_768,
      supportsImages: true,
      thinkingLevels: ["medium", "xhigh"],
    });
  });

  it("keeps the ordinary list when the versioned catalog is unavailable", async () => {
    const request = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ data: [{ id: responsesCfg.modelId }] }))
      .mockRejectedValueOnce(new TypeError("catalog not supported"));
    await expect(listModels(responsesCfg, undefined, request)).resolves.toEqual([
      { id: responsesCfg.modelId, name: responsesCfg.modelId },
    ]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("preserves explicit reasoning strengths from a gateway with a standard models envelope", async () => {
    const cfg = { ...responsesCfg, modelId: "picpi/gpt-6.2-sol" };
    const models = await listModels(cfg, "fixture-key", async () =>
      Response.json({
        data: [
          {
            id: cfg.modelId,
            supported_reasoning_levels: [
              { effort: "low" },
              { effort: "medium" },
              { effort: "high" },
              { effort: "xhigh" },
              { effort: "max" },
              { effort: "ultra" },
            ],
          },
        ],
      }),
    );
    expect(models[0]).toMatchObject({
      supportsThinking: true,
      thinkingLevels: ["low", "medium", "high", "xhigh", "max"],
      thinkingEffortMap: { max: "max" },
    });
    const { model } = resolveModel({ ...cfg, models }, "fixture-key");
    expect(selectModelThinkingLevel(model, ["medium", "max"], "max")).toBe("max");
  });

  it("uses global reasoning for a Responses model with an ID-only catalog entry", async () => {
    const models = [{ id: responsesCfg.modelId, name: "Custom" }];
    const { model, streamFn } = resolveModel({ ...responsesCfg, models }, "fixture-key");
    const globalLevels = ["medium", "xhigh"] as const;
    expect(effectiveModelThinkingLevels(capabilitiesFromModel(model), globalLevels)).toEqual(
      globalLevels,
    );
    expect(selectModelThinkingLevel(model, globalLevels, "xhigh")).toBe("xhigh");
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ error: { message: "Fixture end" } }, { status: 400 }),
    );
    const stream = await streamFn(
      model,
      { messages: [{ role: "user", content: "ping", timestamp: 0 }] } as TranscriptContext,
      { fetch, reasoning: "xhigh", maxRetries: 0 },
    );
    await stream.result();
    const request = new Request(...fetch.mock.calls[0]);
    expect(await request.json()).toMatchObject({ reasoning: { effort: "xhigh" } });
  });

  it.each([
    { supportsThinking: false },
    { thinkingLevels: [] },
    { overrides: { supportsThinking: false } },
  ])("keeps reasoning disabled when the model declares %o", (entry) => {
    const models = [{ id: responsesCfg.modelId, name: "Custom", ...entry }];
    const { model } = resolveModel({ ...responsesCfg, models }, "fixture-key");
    expect(model.reasoning).toBe(false);
    expect(selectModelThinkingLevel(model, ["medium", "xhigh"], "xhigh")).toBe("off");
  });

  it("sends the configured reasoning strength for an ID-only Responses model", async () => {
    const modelId = "gpt-6.2-sol";
    const { model, streamFn } = resolveModel(
      {
        ...responsesCfg,
        modelId,
        models: [
          { id: modelId, name: modelId, overrides: { thinkingLevels: ["medium", "xhigh"] } },
        ],
      },
      "fixture-key",
    );
    const reasoning = selectModelThinkingLevel(model, ["medium", "xhigh"], "xhigh");
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ error: { message: "Fixture end" } }, { status: 400 }),
    );
    const stream = await streamFn(
      model,
      { messages: [{ role: "user", content: "ping", timestamp: 0 }] } as TranscriptContext,
      { fetch, reasoning: reasoning === "off" ? undefined : reasoning, maxRetries: 0 },
    );
    await stream.result();
    const request = new Request(...fetch.mock.calls[0]);
    expect(await request.json()).toMatchObject({ model: modelId, reasoning: { effort: "xhigh" } });
  });

  it("lists anthropic models from the pi-ai catalog (offline)", async () => {
    const cfg: ProviderConfig = {
      id: "a",
      kind: "anthropic",
      name: "a",
      modelId: "claude-sonnet-4-6",
    };
    const list = await listModels(cfg, undefined);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((m) => m.id.length > 0 && m.name.length > 0)).toBe(true);
    expect(list.some((m) => (m.contextWindow ?? 0) > 0)).toBe(true);
  });

  it("requires baseUrl for openai-compatible catalog", async () => {
    const cfg: ProviderConfig = { id: "o", kind: "openai-compatible", name: "o", modelId: "q" };
    await expect(listModels(cfg, "k")).rejects.toThrow(/baseUrl/);
  });

  it("reads a Responses provider catalog without duplicates, invalid IDs or echoed secrets", async () => {
    using fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({
        data: [
          { id: "first", name: "First model" },
          { id: "first", name: "Duplicate" },
          { id: "second" },
          { id: " " },
          { id: "test-catalog-key" },
          { id: "private", name: "test-catalog-key" },
        ],
      }),
    );
    await expect(listModels(responsesCfg, "test-catalog-key")).resolves.toEqual([
      { id: "first", name: "First model" },
      { id: "second", name: "second" },
    ]);
    expect(fetch).toHaveBeenNthCalledWith(1, "https://example.test/v1/models", {
      headers: { Authorization: "Bearer test-catalog-key" },
      signal: expect.any(AbortSignal),
    });
  });
});

describe("provider connectivity test (FR-5.1)", () => {
  it("streams a catalog model from a custom Anthropic Messages endpoint", async () => {
    const cfg: ProviderConfig = {
      ...responsesCfg,
      kind: "anthropic",
      baseUrl: "https://claude.example.test/v1",
      modelId: "relay-claude",
      models: [
        {
          id: "relay-claude",
          name: "Relay Claude",
          contextWindow: 200_000,
          maxTokens: 4096,
          supportsImages: true,
          supportsThinking: true,
          thinkingLevels: ["high"],
          anthropicThinkingMode: "adaptive",
        },
      ],
    };
    const request = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ error: { message: "Fixture end" } }, { status: 400 }),
    );
    const { model, streamFn } = resolveModel(cfg, "fixture-key", request);
    const context = {
      messages: [{ role: "user", content: "ping", timestamp: 0 }],
    } as TranscriptContext;
    const stream = await streamFn(model, context, { maxRetries: 0, reasoning: "high" });
    await stream.result();
    const sent = new Request(...request.mock.calls[0]);
    expect(sent.url).toBe("https://claude.example.test/v1/messages?beta=true");
    expect(sent.headers.get("x-api-key")).toBe("fixture-key");
    expect(await sent.json()).toMatchObject({
      model: "relay-claude",
      max_tokens: 4096,
      thinking: { type: "adaptive" },
      output_config: { effort: "high" },
    });
    expect(capabilitiesFromModel(model)).toMatchObject({
      contextWindow: 200_000,
      supportsImages: true,
    });
  });

  it("streams Gemini GenerateContent using the pi adapter and native capability limits", async () => {
    const cfg: ProviderConfig = {
      ...responsesCfg,
      kind: "gemini",
      baseUrl: "https://gemini.example.test/v1beta",
      modelId: "gemini-3.1-pro-preview",
    };
    using request = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"pong"}]},"finishReason":"STOP"}]}\n\n',
          { headers: { "Content-Type": "text/event-stream" } },
        ),
      );
    const { model, streamFn } = resolveModel(cfg, "fixture-key");
    const context = {
      messages: [{ role: "user", content: "ping", timestamp: 0 }],
    } as TranscriptContext;
    const stream = await streamFn(model, context, { reasoning: "high", maxTokens: 1024 });
    const result = await stream.result();
    expect(result.content).toMatchObject([{ type: "text", text: "pong" }]);
    const sent = new Request(...request.mock.calls[0]);
    expect(new URL(sent.url).pathname).toBe(
      "/v1beta/models/gemini-3.1-pro-preview:streamGenerateContent",
    );
    expect(sent.headers.get("x-goog-api-key")).toBe("fixture-key");
    expect(await sent.json()).toMatchObject({
      generationConfig: { maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: "HIGH" } },
    });
    expect(capabilitiesFromModel(model)).toMatchObject({
      contextWindow: 1_048_576,
      contextWindowSource: "catalog",
      supportsImages: true,
      thinkingLevels: ["low", "medium", "high"],
    });
  });

  it("applies output, image and thinking capabilities to the compatible request", async () => {
    const cfg: ProviderConfig = {
      ...responsesCfg,
      kind: "openai-compatible",
      modelId: "vision",
      models: [
        {
          id: "vision",
          name: "Vision",
          contextWindow: 32_768,
          maxTokens: 4096,
          supportsImages: true,
          supportsThinking: false,
          cost: { input: 1.5 },
          overrides: { maxTokens: 320, supportsThinking: true },
        },
      ],
    };
    const { model, streamFn } = resolveModel(cfg, "test-key");
    expect(model).toMatchObject({
      contextWindow: 32_768,
      maxTokens: 320,
      reasoning: true,
      input: ["text", "image"],
      cost: { input: 1.5 },
    });
    const context = {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "ping" },
            { type: "image", mimeType: "image/png", data: "AA==" },
          ],
          timestamp: 0,
        },
      ],
    } as TranscriptContext;
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ error: { message: "Fixture end" } }, { status: 400 }),
    );
    const stream = await streamFn(model, context, { fetch, reasoning: "medium", maxRetries: 0 });
    await stream.result();
    const request = new Request(...fetch.mock.calls[0]);
    expect(await request.json()).toMatchObject({
      max_completion_tokens: 320,
      reasoning_effort: "medium",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "ping" },
            { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } },
          ],
        },
      ],
    });
  });

  it("uses Pi reasoning metadata for a known Responses model", () => {
    const { model } = resolveModel({ ...responsesCfg, modelId: "gpt-6.1-terra" }, "test-key");
    expect(model.reasoning).toBe(true);
    expect(model.thinkingLevelMap?.max).toBe("max");
  });
  it("streams Responses text over the configured endpoint with a bounded output", async () => {
    const { model, streamFn } = resolveModel(responsesCfg, "test-key");
    const context = {
      messages: [{ role: "user", content: "ping", timestamp: 0 }],
    } as TranscriptContext;
    const events = [
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { id: "msg_1", type: "message", role: "assistant", content: [] },
      },
      { type: "response.output_text.delta", output_index: 0, delta: "pong" },
      {
        type: "response.completed",
        response: { id: "resp_1", status: "completed", output: [] },
      },
    ];
    const body = events
      .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      .join("");
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(body, { headers: { "Content-Type": "text/event-stream" } }),
    );
    const stream = await streamFn(model, context, { fetch, maxTokens: 1, maxRetries: 0 });
    const deltas: string[] = [];
    for await (const event of stream) {
      if (event.type === "text_delta") deltas.push(event.delta);
    }
    const result = await stream.result();

    expect(result.stopReason).toBe("stop");
    expect(deltas).toEqual(["pong"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const request = new Request(...fetch.mock.calls[0]);
    expect(request.url).toBe("https://example.test/v1/responses");
    expect(request.method).toBe("POST");
    expect(request.headers.get("Authorization")).toBe("Bearer test-key");
    expect(await request.json()).toMatchObject({
      model: "test-model",
      stream: true,
      store: false,
      max_output_tokens: 16,
    });
  });

  it("reports a provider error with the key redacted and does not retry", async () => {
    using timeout = vi.spyOn(AbortSignal, "timeout");
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        Response.json({ error: { message: "Rejected test-key" } }, { status: 429 }),
      );
    try {
      const result = await testProvider(responsesCfg, "test-key");
      expect(result.ok).toBe(false);
      expect(result.error).toContain("Rejected ••••");
      expect(result.error).not.toContain("test-key");
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(timeout).toHaveBeenCalledWith(20_000);
    } finally {
      fetch.mockRestore();
    }
  });

  it.each(LOCAL_OPENAI_PRESETS)(
    "allows $name to load the model on the first connection test",
    async ({ baseUrl }) => {
      using timeout = vi.spyOn(AbortSignal, "timeout");
      const provider: ProviderConfig = {
        id: "compatible",
        kind: "openai-compatible",
        name: "Compatible endpoint",
        modelId: "local-model",
        baseUrl,
      };
      const request = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({ error: { message: "Model not found" } }, { status: 404 }),
      );

      await testProvider(provider, undefined, request);

      expect(request).toHaveBeenCalledTimes(1);
      expect(timeout).toHaveBeenCalledWith(60_000);
    },
  );

  it("accepts local endpoints without credentials and requires keys for remote compatible endpoints", () => {
    const provider: ProviderConfig = {
      id: "compatible",
      kind: "openai-compatible",
      name: "Compatible endpoint",
      modelId: "local-model",
    };
    for (const { baseUrl } of LOCAL_OPENAI_PRESETS) {
      expect(resolveModel({ ...provider, baseUrl }, undefined).model.baseUrl).toBe(baseUrl);
    }
    expect(() =>
      resolveModel({ ...provider, baseUrl: "https://example.test/v1" }, undefined),
    ).toThrow(/API key/);
  });

  it("reuses a saved key only for previews of the same provider endpoint", async () => {
    const saved: ProviderConfig = {
      id: "compatible",
      kind: "openai-compatible",
      name: "compatible",
      modelId: "model-a",
      baseUrl: "https://example.test/v1",
      apiKey: "encrypted",
    };
    const { apiKey: _apiKey, ...draft } = saved;
    const find = (id: string): ProviderConfig | undefined => (id === saved.id ? saved : undefined);
    const read = (key: string | undefined): string | undefined =>
      key === "encrypted" ? "test-key" : undefined;

    expect((await resolveProviderRef(saved.id, find, read)).key).toBe("test-key");
    expect((await resolveProviderRef({ ...draft, modelId: "model-b" }, find, read)).key).toBe(
      "test-key",
    );
    const newEndpoint = { ...draft, baseUrl: "https://other.test/v1" };
    expect((await resolveProviderRef(newEndpoint, find, read)).key).toBeUndefined();
    expect(
      (await resolveProviderRef({ ...newEndpoint, apiKey: "draft-key" }, find, read)).key,
    ).toBe("draft-key");
  });

  it("faux provider passes with latency reported", async () => {
    const result = await testProvider(fauxCfg, undefined);
    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("anthropic without a key reports failure instead of throwing", async () => {
    const cfg: ProviderConfig = {
      id: "a",
      kind: "anthropic",
      name: "a",
      modelId: "claude-sonnet-4-6",
    };
    const result = await testProvider(cfg, undefined);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/API key/);
  });
});
