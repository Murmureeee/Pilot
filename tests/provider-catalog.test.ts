// @env node
import { expect, it, vi } from "vitest";

import { fetchNativeProviderCatalog } from "../src/main/agent-host/provider-catalog";
import { normalizeModelCatalog } from "../src/main/settings/models";
import type { ProviderFields } from "../src/shared/contract";

const anthropic = {
  id: "anthropic",
  kind: "anthropic",
  modelId: "claude-custom",
  name: "Anthropic",
} satisfies ProviderFields;

const gemini = {
  id: "gemini",
  kind: "gemini",
  modelId: "gemini-custom",
  name: "Gemini",
} satisfies ProviderFields;

it("reads Anthropic's cursor and persists its reported model capabilities", async () => {
  const request = vi.fn<typeof fetch>();
  request
    .mockResolvedValueOnce(
      Response.json({
        data: [
          {
            id: anthropic.modelId,
            display_name: "Claude Custom",
            max_input_tokens: 300_000,
            max_tokens: 32_000,
            capabilities: {
              image_input: { supported: true },
              thinking: { supported: true, types: { adaptive: { supported: true } } },
              effort: { supported: true, low: { supported: true }, high: { supported: false } },
            },
          },
        ],
        has_more: true,
        last_id: anthropic.modelId,
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ data: [{ id: "claude-legacy", display_name: "Claude Legacy" }] }),
    );
  const baseUrl = "https://gateway.example/anthropic/v1/";
  const entries = await fetchNativeProviderCatalog(
    { ...anthropic, baseUrl },
    "fixture-key",
    request,
  );
  expect(entries).toEqual([
    {
      id: anthropic.modelId,
      name: "Claude Custom",
      contextWindow: 300_000,
      contextWindowSource: "provider",
      maxTokens: 32_000,
      supportsImages: true,
      supportsThinking: true,
      thinkingLevels: ["low"],
      anthropicThinkingMode: "adaptive",
    },
    { id: "claude-legacy", name: "Claude Legacy" },
  ]);
  expect(normalizeModelCatalog(entries)).toEqual(entries);
  const options = expect.objectContaining({
    headers: { "x-api-key": "fixture-key", "anthropic-version": "2023-06-01" },
    redirect: "error",
  });
  expect(request).toHaveBeenNthCalledWith(
    1,
    "https://gateway.example/anthropic/v1/models",
    options,
  );
  expect(request).toHaveBeenNthCalledWith(
    2,
    "https://gateway.example/anthropic/v1/models?after_id=claude-custom",
    options,
  );
});

it("reads Gemini's cursor without inferring image input or reasoning levels for an unknown model", async () => {
  const request = vi.fn<typeof fetch>();
  request
    .mockResolvedValueOnce(
      Response.json({
        models: [
          {
            name: "models/gemini-embedding",
            supportedGenerationMethods: ["embedContent"],
          },
          {
            name: "models/gemini-custom",
            displayName: "Gemini Custom",
            inputTokenLimit: 1_000_000,
            outputTokenLimit: 30_000,
            supportedGenerationMethods: ["generateContent"],
            thinking: true,
          },
        ],
        nextPageToken: "cursor+/=",
      }),
    )
    .mockResolvedValueOnce(
      Response.json({ models: [{ name: "models/gemini-other", thinking: false }] }),
    );
  const entries = await fetchNativeProviderCatalog(gemini, "fixture-key", request);
  expect(entries).toEqual([
    {
      id: "gemini-custom",
      name: "Gemini Custom",
      contextWindow: 1_000_000,
      contextWindowSource: "provider",
      maxTokens: 30_000,
      supportsThinking: true,
    },
    { id: "gemini-other", name: "gemini-other", supportsThinking: false },
  ]);
  const options = expect.objectContaining({
    headers: { "x-goog-api-key": "fixture-key" },
    redirect: "error",
  });
  expect(request).toHaveBeenNthCalledWith(
    1,
    "https://generativelanguage.googleapis.com/v1beta/models",
    options,
  );
  expect(request).toHaveBeenNthCalledWith(
    2,
    "https://generativelanguage.googleapis.com/v1beta/models?pageToken=cursor%2B%2F%3D",
    options,
  );
});

it("reports cyclic cursors and gateway failures through the catalog request", async () => {
  const repeated = vi.fn<typeof fetch>(async () =>
    Response.json({ models: [{ name: "models/gemini-custom" }], nextPageToken: "repeat" }),
  );
  await expect(fetchNativeProviderCatalog(gemini, "fixture-key", repeated)).rejects.toThrow(
    "模型目录分页无效。",
  );
  expect(repeated).toHaveBeenCalledTimes(2);
  const failed = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 403 }));
  await expect(
    fetchNativeProviderCatalog(
      { ...anthropic, baseUrl: "https://gateway.example" },
      "fixture-key",
      failed,
    ),
  ).rejects.toThrow("HTTP 403");
});
