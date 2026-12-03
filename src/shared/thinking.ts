// @env all
import { DEFAULT_THINKING_LEVEL, THINKING_LEVELS } from "./constants";
import type { ModelCapabilities, ThinkingLevel } from "./contract";

const DEFAULT_MODEL_THINKING_LEVELS: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
];

export function effectiveModelThinkingLevels(
  capabilities: Pick<ModelCapabilities, "supportsThinking" | "thinkingLevels">,
  enabledLevels: readonly ThinkingLevel[] = THINKING_LEVELS,
): ThinkingLevel[] {
  if (!capabilities.supportsThinking) return [];
  const supported = capabilities.thinkingLevels ?? DEFAULT_MODEL_THINKING_LEVELS;
  return THINKING_LEVELS.filter(
    (level) => supported.includes(level) && enabledLevels.includes(level),
  );
}

export function selectThinkingLevel(
  levels: readonly ThinkingLevel[],
  preferred: ThinkingLevel = DEFAULT_THINKING_LEVEL,
): ThinkingLevel {
  if (levels.includes(preferred)) return preferred;
  return levels.includes(DEFAULT_THINKING_LEVEL)
    ? DEFAULT_THINKING_LEVEL
    : (levels[0] ?? DEFAULT_THINKING_LEVEL);
}
