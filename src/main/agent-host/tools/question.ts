// @env node
import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { arr, int, obj, opt, str } from "@earendil-works/pi-schema";

import { ASK_QUESTION_TOOL_NAME, QUESTION_GROUP_LIMIT } from "../../../shared/constants";
import type { QuestionItem, QuestionRequest } from "../../../shared/contract";
import { TOOL_LABELS } from "./constants";

const questionFields = {
  question: str({ minLength: 1, maxLength: 600 }),
  options: opt(arr(str({ minLength: 1, maxLength: 200 }), { maxItems: 6 })),
  descriptions: opt(
    arr(str({ maxLength: 300 }), {
      maxItems: 6,
      description: "One brief explanation per option, in order.",
    }),
  ),
  recommended: opt(
    int({
      minimum: 1,
      maximum: 6,
      description: "1-based index of the recommended option, if any.",
    }),
  ),
};
const parameters = obj({
  ...questionFields,
  followUps: opt(arr(obj(questionFields), { maxItems: QUESTION_GROUP_LIMIT - 1 })),
});

function questionItem(input: {
  question: string;
  options?: string[];
  descriptions?: string[];
  recommended?: number;
}): QuestionItem {
  const question = input.question.trim();
  const labels = (input.options ?? []).map((label) => label.trim());
  if (!question || labels.some((label) => !label) || new Set(labels).size !== labels.length)
    throw new Error("Ask a nonempty question with distinct nonempty choices.");
  if (input.descriptions && input.descriptions.length !== labels.length)
    throw new Error("Provide one description per option or omit descriptions.");
  if (input.recommended !== undefined && !labels[input.recommended - 1])
    throw new Error("The recommended option must be one of the choices.");
  return {
    question,
    options: labels.map((label, index) => ({
      id: String(index + 1),
      label,
      ...(input.descriptions?.[index]?.trim() && { description: input.descriptions[index].trim() }),
      ...(input.recommended === index + 1 && { recommended: true }),
    })),
  };
}

export function createQuestionTool(
  ask: (input: Omit<QuestionRequest, "type" | "requestId">) => Promise<AgentToolResult>,
): AgentTool<typeof parameters> {
  return {
    name: ASK_QUESTION_TOOL_NAME,
    label: TOOL_LABELS[ASK_QUESTION_TOOL_NAME],
    description:
      "Ask for a decision that materially affects the task. Ask a plain-text question with up to six distinct choices. Use descriptions for tradeoffs and recommended for a justified recommendation. Include up to two related, independent followUps if needed. The user can write their own answer or skip. Call this tool alone, without other tools in the same response.",
    parameters,
    execute: (callId, args, signal): Promise<AgentToolResult> => {
      signal?.throwIfAborted();
      return ask({
        callId,
        ...questionItem(args),
        ...(args.followUps?.length && { followUps: args.followUps.map(questionItem) }),
      });
    },
  };
}
