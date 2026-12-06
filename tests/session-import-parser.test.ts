// @env node
import { expect, it } from "vitest";

import { parseImportedSession } from "../src/main/session-import/parser";

function jsonl(...rows: unknown[]): Buffer {
  return Buffer.from("\uFEFF" + rows.map((row) => JSON.stringify(row)).join("\r\n") + "\r\n");
}

it("merges Codex response items with UI events while keeping repeated messages", () => {
  const start = "2026-04-09T12:00:00.000Z";
  const sent = "2026-04-09T12:01:00.000Z";
  const record = (type: string, payload: unknown, timestamp = sent): unknown => ({
    timestamp,
    type,
    payload,
  });
  const response = (role: "user" | "assistant" | "developer", ...content: unknown[]): unknown =>
    record("response_item", { type: "message", role, content });
  const inputText = { type: "input_text", text: "Look at the fixture" };
  const userEvent = { type: "user_message", message: "Look at the fixture" };
  const imported = parseImportedSession(
    jsonl(
      record("session_meta", {
        id: "fixture-thread",
        cwd: "C:\\projects\\示例",
        timestamp: start,
        title: "Sample\n  session",
      }),
      response("developer", { type: "input_text", text: "Hidden instructions" }),
      response("user", {
        type: "input_text",
        text: "# AGENTS.md instructions for /fixture\nPrivate rules",
      }),
      response("user", {
        type: "input_text",
        text: "<environment_context>\nPrivate workspace state\n</environment_context>",
      }),
      record("event_msg", { ...userEvent, local_images: ["C:\\secret-image.png"] }),
      response("user", inputText, { type: "input_image", image_url: "fixture-image" }),
      response("user", inputText),
      record("event_msg", userEvent),
      record("response_item", { type: "reasoning", summary: [{ text: "Hidden reasoning" }] }),
      record("response_item", { type: "function_call", arguments: "Hidden arguments" }),
      record("response_item", { type: "function_call_output", output: "Hidden output" }),
      response("assistant", { type: "output_text", text: "Answer from both encodings" }),
      record("event_msg", { type: "agent_message", message: "Answer from both encodings" }),
      record("event_msg", { type: "agent_message", message: "Additional visible update" }),
    ),
  );
  expect(imported).toMatchObject({
    source: "codex",
    originalId: "fixture-thread",
    title: "Sample session",
    workingDirectory: "C:\\projects\\示例",
    timestamp: Date.parse(start),
    omittedAttachments: 1,
    omittedTools: 2,
  });
  expect(imported.messages).toEqual([
    { role: "user", text: "Look at the fixture", timestamp: Date.parse(sent) },
    { role: "user", text: "Look at the fixture", timestamp: Date.parse(sent) },
    { role: "assistant", text: "Answer from both encodings", timestamp: Date.parse(sent) },
    { role: "assistant", text: "Additional visible update", timestamp: Date.parse(sent) },
  ]);
});

it("reads paginated Codex ItemCompleted messages, images and tool counts", () => {
  const item = (type: string, fields: Record<string, unknown>): unknown => ({
    timestamp: "2026-07-01T12:00:01Z",
    type: "event_msg",
    payload: { type: "item_completed", turn_id: "fixture-turn", item: { type, ...fields } },
  });
  const imported = parseImportedSession(
    jsonl(
      {
        type: "session_meta",
        payload: { id: "child-thread-id", session_id: "shared-root-id", cwd: "/fixtures/codex" },
      },
      item("UserMessage", {
        content: [
          { type: "text", text: "Inspect the fixture" },
          { type: "local_image", path: "/fixtures/private-image.png" },
          { type: "audio", audio_url: "fixture-audio" },
          { type: "skill", name: "Internal hint", path: "/fixtures/skill.md" },
        ],
      }),
      item("HookPrompt", { fragments: [{ text: "Internal hook instructions" }] }),
      item("CommandExecution", { aggregated_output: "Internal output" }),
      item("AgentMessage", { content: [{ type: "text", text: "Inspected" }] }),
    ),
  );
  expect(imported).toMatchObject({
    source: "codex",
    originalId: "child-thread-id",
    title: "Inspect the fixture",
    workingDirectory: "/fixtures/codex",
    messages: [
      { role: "user", text: "Inspect the fixture" },
      { role: "assistant", text: "Inspected" },
    ],
    omittedAttachments: 2,
    omittedTools: 1,
  });
});

it("reads Claude Code text blocks while omitting thinking, tools, and injected context", () => {
  const metadata = {
    sessionId: "fixture-claude",
    cwd: "/fixtures/项目",
    timestamp: "2026-04-09T12:00:00Z",
  };
  const message = (role: "user" | "assistant", uuid: string, content: unknown): unknown => ({
    ...metadata,
    type: role,
    uuid,
    message: { role, id: "same-api-response", content },
  });
  const visible = message("assistant", "assistant-entry", [{ type: "text", text: "Response" }]);
  const imported = parseImportedSession(
    jsonl(
      { type: "summary", leafUuid: "leaf-fixture", summary: "Generated title" },
      {
        type: "user",
        isMeta: true,
        message: { role: "user", content: "Injected tool instructions" },
      },
      {
        type: "assistant",
        isSidechain: true,
        message: { role: "assistant", content: "Subagent message" },
      },
      message("user", "first-entry", "Question\n<system-reminder>Hidden context</system-reminder>"),
      message("user", "second-entry", [
        { type: "text", text: "Follow up" },
        { type: "image", source: { type: "base64", data: "fixture-bytes" } },
        { type: "document", source: { type: "file", file_id: "fixture-document" } },
      ]),
      message(
        "user",
        "local-command",
        "<local-command-stdout>Internal output</local-command-stdout>",
      ),
      message("assistant", "tool-entry", [
        { type: "thinking", thinking: "Unpublished thoughts" },
        { type: "tool_use", name: "Read", input: { file_path: "/fixtures/private" } },
      ]),
      message("user", "result-entry", [{ type: "tool_result", content: "Private file contents" }]),
      visible,
      visible,
      message("assistant", "same-response-distinct-entry", [
        { type: "text", text: "Another visible block in the response" },
      ]),
      { type: "custom-title", sessionId: "fixture-claude", customTitle: "Pinned title" },
    ),
  );
  expect(imported).toMatchObject({
    source: "claude-code",
    originalId: "fixture-claude",
    workingDirectory: "/fixtures/项目",
    title: "Pinned title",
    timestamp: Date.parse(metadata.timestamp),
    omittedAttachments: 2,
    omittedTools: 2,
  });
  expect(imported.messages.map(({ role, text }) => [role, text])).toEqual([
    ["user", "Question"],
    ["user", "Follow up"],
    ["assistant", "Response"],
    ["assistant", "Another visible block in the response"],
  ]);
});

it("provides stable visible title and source fields if an original ID is missing", () => {
  const originalText = "First line\n  second line";
  const imported = parseImportedSession(
    jsonl(
      { type: "turn_context", payload: { cwd: "/fixtures/project" } },
      { type: "event_msg", payload: { type: "user_message", message: originalText } },
    ),
  );
  expect(imported).toMatchObject({
    source: "codex",
    workingDirectory: "/fixtures/project",
    title: "First line second line",
    messages: [{ role: "user", text: originalText }],
  });
  expect(imported.originalId).toBeUndefined();
  expect(imported.timestamp).toBeUndefined();
});

it.each([
  ["unsupported", jsonl({ type: "unrelated", content: "Some other product" })],
  ["malformed", Buffer.from('{"type":"session_meta"}\n{')],
  ["malformed", Buffer.from([0xff])],
  ["empty", Buffer.from("\uFEFF \r\n")],
  ["empty", jsonl({ type: "response_item", payload: { type: "reasoning" } })],
] as const)("reports %s separately for a file with no importable messages", (reason, content) => {
  expect(() => parseImportedSession(content)).toThrow(expect.objectContaining({ reason }));
});
