import { describe, expect, it } from "vitest";

import { chatRows } from "../src/renderer/src/features/chat/chat-rows";
import { completedGoalOrigins } from "../src/renderer/src/features/chat/goal-origins";
import type { UiMessage } from "../src/shared/contract";
import type { SessionGoal } from "../src/shared/goals";
import { applyMessageEvent } from "../src/shared/message-events";

function textMessage(id: string, role: UiMessage["role"]): UiMessage {
  return { id, role, parts: [{ type: "text", text: id }] };
}

describe("chatRows", () => {
  it("keeps the updated plan at its original position across compaction", () => {
    const steps = [{ title: "Review the change", status: "pending" as const }];
    const planned = applyMessageEvent([textMessage("reply", "assistant")], { type: "plan", steps });
    const continued = [
      ...planned,
      textMessage("tool", "toolResult"),
      textMessage("more", "assistant"),
    ];
    const compacted = applyMessageEvent(continued, {
      type: "context_compacted",
      compaction: { id: "split", position: 1, summary: "Earlier work", trimmedTools: 0 },
      contextTokens: 1,
    });
    const completed = applyMessageEvent(compacted, {
      type: "plan",
      steps: [{ ...steps[0], status: "completed" }],
    });
    const plans = chatRows(completed).flatMap((row) =>
      row.role === "assistant"
        ? row.messages.flatMap((message) =>
            message.parts
              .filter((part) => part.type === "plan")
              .map((part) => [row.id, part.steps[0].status]),
          )
        : [],
    );
    expect(plans).toEqual([["reply", "completed"]]);
  });

  it("reuses historical assistant rows when a later reply streams", () => {
    const messages = [
      textMessage("prompt", "user"),
      textMessage("first", "assistant"),
      textMessage("tool", "toolResult"),
      textMessage("follow-up", "assistant"),
      textMessage("next prompt", "user"),
      textMessage("live", "assistant"),
    ];
    const previous = chatRows(messages);
    const streamed = chatRows(
      applyMessageEvent(messages, { type: "assistant_delta", id: "live", delta: " continues" }),
    );

    expect(previous.map(({ id }) => id)).toEqual(["prompt", "first", "next prompt", "live"]);
    expect(streamed[1]).toBe(previous[1]);
    expect(streamed[3]).not.toBe(previous[3]);
    expect(streamed[3]).toMatchObject({ messages: [{ parts: [{ text: "live continues" }] }] });
  });

  it("invalidates a reused row when its continuation changes or a compaction splits it", () => {
    const first = textMessage("start", "assistant");
    const second = textMessage("continuation", "assistant");
    const previous = chatRows([first, second]);
    const replacement = { ...second, parts: [{ type: "text" as const, text: "new continuation" }] };
    const replaced = chatRows([first, replacement]);
    expect(replaced[0]).not.toBe(previous[0]);
    expect(replaced[0]).toMatchObject({ messages: [first, replacement] });

    const compacted = chatRows(
      applyMessageEvent([first, replacement], {
        type: "context_compacted",
        compaction: { id: "split", position: 1, summary: "Retained context", trimmedTools: 0 },
        contextTokens: 1,
      }),
    );
    expect(compacted.map(({ id, role }) => [id, role])).toEqual([
      ["start", "assistant"],
      ["compaction-split", "compaction"],
      ["continuation", "assistant"],
    ]);
    expect(compacted[0]).toMatchObject({ messages: [first] });
    expect(compacted[2]).toMatchObject({ messages: [replacement] });
  });
});

describe("completed goal origins", () => {
  it("uses the successful source proposal or the first scoped confirmation", () => {
    const goal: SessionGoal = {
      id: "goal",
      sessionId: "session",
      proposalId: "proposal",
      workingDirectory: "/project",
      markdown: "Improve the workspace",
      criteria: [],
      status: "completed",
      executionMode: "standard",
      createdAt: 0,
      updatedAt: 1,
      reviews: [],
    };
    const proposal: UiMessage = {
      id: "proposal-reply",
      role: "assistant",
      timing: { runId: goal.proposalId, startedAt: 0, endedAt: 1 },
      parts: [
        { type: "tool", callId: "call", toolName: "propose_plan", label: "Plan", state: "success" },
      ],
    };
    const confirmation: UiMessage = {
      ...textMessage("confirmation", "user"),
      confirmedPlan: {
        proposalId: goal.proposalId,
        sessionId: goal.sessionId,
        taskId: "task",
        workingDirectory: goal.workingDirectory,
        criteria: [],
      },
    };
    const otherDirectory: UiMessage = {
      ...confirmation,
      id: "other-directory",
      confirmedPlan: { ...confirmation.confirmedPlan!, workingDirectory: "/other" },
    };
    const history = [otherDirectory, confirmation, { ...confirmation, id: "follow-up" }];

    expect([
      ...completedGoalOrigins(chatRows([proposal, ...history]), [goal], "session", "/project"),
    ]).toEqual([[proposal.id, [goal]]]);
    expect([...completedGoalOrigins(chatRows(history), [goal], "session", "/project")]).toEqual([
      [confirmation.id, [goal]],
    ]);
    expect(completedGoalOrigins(chatRows(history), [goal], "other-session", "/project").size).toBe(
      0,
    );
  });
});
