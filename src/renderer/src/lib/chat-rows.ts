// @env browser
import type { PlanStep, UiMessage } from "@shared/contract";

import type { ChatRow } from "./types";

type AssistantRow = Extract<ChatRow, { role: "assistant" }>;

// Transcript updates preserve unchanged message objects, including across streamed deltas.
const assistantRows = new WeakMap<UiMessage, AssistantRow>();

export function activePlan(messages: readonly UiMessage[]): PlanStep[] | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.role === "user") break;
    const plan = message.parts.find((part) => part.type === "plan");
    if (plan)
      return plan.steps.some((step) => step.status !== "completed") ? plan.steps : undefined;
  }
  return undefined;
}

export function chatRows(messages: readonly UiMessage[]): ChatRow[] {
  const rows: ChatRow[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      rows.push({ id: message.id, role: "user", message });
    } else if (message.role === "assistant") {
      const previous = rows.at(-1);
      if (previous?.role === "assistant") previous.messages.push(message);
      else rows.push({ id: message.id, role: "assistant", messages: [message] });
    } else {
      const partIndex = message.parts.findIndex((entry) => entry.type === "compaction");
      const part = message.parts[partIndex];
      if (part?.type === "compaction")
        rows.push({ id: message.id, role: "compaction", partIndex, part });
    }
  }
  return rows.map((row) => {
    if (row.role !== "assistant") return row;
    const first = row.messages[0];
    const cached = assistantRows.get(first);
    if (
      cached?.messages.length === row.messages.length &&
      cached.messages.every((message, index) => message === row.messages[index])
    )
      return cached;
    assistantRows.set(first, row);
    return row;
  });
}
