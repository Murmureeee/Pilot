// @env all
import type { ModelCapabilities } from "./contract";

export function modelTokenLimit(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function effectiveModelCapabilities(
  automatic: ModelCapabilities,
  overrides?: Partial<ModelCapabilities>,
): ModelCapabilities {
  const contextWindow = overrides?.contextWindow ?? automatic.contextWindow;
  const contextWindowSource =
    overrides?.contextWindow === undefined ? automatic.contextWindowSource : "override";
  const thinkingLevels = overrides?.thinkingLevels ?? automatic.thinkingLevels;
  const supportsThinking =
    overrides?.supportsThinking ??
    (overrides?.thinkingLevels
      ? overrides.thinkingLevels.some((level) => level !== "off")
      : automatic.supportsThinking);
  return {
    contextWindow,
    ...(contextWindowSource && { contextWindowSource }),
    maxTokens: Math.min(overrides?.maxTokens ?? automatic.maxTokens, contextWindow),
    supportsImages: overrides?.supportsImages ?? automatic.supportsImages,
    supportsThinking,
    ...(supportsThinking && thinkingLevels && { thinkingLevels }),
  };
}
