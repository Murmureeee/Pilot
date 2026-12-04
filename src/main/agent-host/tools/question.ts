// @env node
import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { arr, obj, opt, str } from "@earendil-works/pi-schema";

import { ASK_QUESTION_TOOL_NAME } from "../../../shared/constants";
import type { QuestionRequest } from "../../../shared/contract";
import { TOOL_LABELS } from "./constants";

const parameters = obj({
  question: str({ minLength: 1, maxLength: 600 }),
  options: opt(arr(str({ minLength: 1, maxLength: 200 }), { maxItems: 6 })),
});

export function createQuestionTool(
  ask: (
    input: Pick<QuestionRequest, "callId" | "question" | "options">,
  ) => Promise<AgentToolResult>,
): AgentTool<typeof parameters> {
  return {
    name: ASK_QUESTION_TOOL_NAME,
    label: TOOL_LABELS[ASK_QUESTION_TOOL_NAME],
    description:
      "Ask the user to make a decision that materially affects the task. Ask a single plain-text question, optionally with up to six distinct choices. The user can always write their own answer or skip. Call this tool alone, without other tools in the same response.",
    parameters,
    execute: (callId, args, signal): Promise<AgentToolResult> => {
      signal?.throwIfAborted();
      const question = args.question.trim();
      const labels = (args.options ?? []).map((label) => label.trim());
      if (!question || labels.some((label) => !label) || new Set(labels).size !== labels.length)
        throw new Error("Ask one nonempty question with distinct nonempty choices.");
      return ask({
        callId,
        question,
        options: labels.map((label, index) => ({ id: String(index + 1), label })),
      });
    },
  };
}
