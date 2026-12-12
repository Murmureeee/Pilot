// @env node
import { mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { ASK_QUESTION_TOOL_NAME } from "../src/shared/constants";
import type { UiAgentEvent } from "../src/shared/contract";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
const settings: Settings = { providers: [provider], activeProviderId: provider.id };
const question = { question: "Which version?", options: ["Short", "Long"] };

function fixture(directory: string) {
  const store = new SessionStore(join(directory, "sessions"));
  const events: UiAgentEvent[] = [];
  const init = (sessionStore: SessionStore): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: (event) => events.push(event),
      store: sessionStore,
      skillsDir: join(directory, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  return { host: init(store), store, events, init };
}

function modelWith(
  ...responses: Parameters<ReturnType<typeof fauxProvider>["appendResponses"]>[0]
) {
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses(responses);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  return vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
}

it.each([
  { response: { kind: "option", optionId: "2" }, text: "Long" },
  { response: { kind: "text", text: "  Custom reply  " }, text: "Custom reply" },
  { response: { kind: "skip" }, text: "用户已跳过问题。" },
] as const)(
  "persists a $response.kind decision before resuming the selected run",
  async ({ response, text }) => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-questions-"));
    const root = realpathSync(profile.path);
    const { host, events } = fixture(root);
    using resolved = modelWith(
      fauxAssistantMessage([fauxToolCall(ASK_QUESTION_TOOL_NAME, question)]),
      fauxAssistantMessage([fauxText("Continued after the question.")]),
    );
    const { composerId } = host.getSnapshot();
    host.setPlanMode(composerId, true);
    const running = host.prompt("Read the user's decision", composerId);
    const [run] = host.getSnapshot().activeRuns;
    try {
      await vi.waitFor(() => expect(host.getSnapshot().pendingQuestion).not.toBeNull());
      const { pendingQuestion } = host.getSnapshot();
      expect(pendingQuestion).toMatchObject({
        question: question.question,
        options: [
          { id: "1", label: "Short" },
          { id: "2", label: "Long" },
        ],
      });
      const { callId, requestId } = pendingQuestion!;
      expect(host.getSnapshot()).toMatchObject({
        status: "waiting_approval",
        activeRuns: [{ approvalKind: "question", questionRequestId: requestId }],
        pendingPermissions: [],
      });
      expect(() => host.respondQuestion({ ...run, runId: "stale" }, requestId, response)).toThrow(
        /失效/,
      );
      expect(() => host.respondQuestion(run, requestId, { kind: "option", optionId: "6" })).toThrow(
        /选项/,
      );
      expect(() => host.respondQuestion(run, requestId, { kind: "text", text: "   " })).toThrow(
        /请输入回答/,
      );
      host.openProject(root);
      expect(host.getSnapshot().pendingQuestion).toBeNull();
      expect(() => host.respondQuestion(run, requestId, response)).toThrow(/失效/);
      expect(host.loadSession(run.sessionId).pendingQuestion).toEqual(pendingQuestion);

      host.respondQuestion(run, requestId, response);
      const read = (): unknown[] =>
        new SessionStore(join(root, "sessions"))
          .load(run.sessionId)
          .filter((message) => message.role === "toolResult" && message.toolCallId === callId);
      expect(read()).toEqual([
        expect.objectContaining({
          content: [{ type: "text", text }],
          isError: false,
        }),
      ]);
      expect(() => host.respondQuestion(run, requestId, response)).toThrow(/失效/);
      await running;
      expect(resolved).toHaveBeenCalled();
      expect(read()).toHaveLength(1);
      expect(events.filter((event) => event.type === "question_resolved")).toEqual([
        {
          type: "question_resolved",
          requestId,
          run: { runId: run.runId, sessionId: run.sessionId },
        },
      ]);
      expect(host.getSnapshot().pendingQuestion).toBeNull();
    } finally {
      host.loadSession(run.sessionId);
      host.abort(run);
      await running;
    }
  },
);

it("validates the whole question group before resuming with one ordered answer", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-questions-"));
  const { host, events, store } = fixture(realpathSync(profile.path));
  using resolved = modelWith(
    fauxAssistantMessage([
      fauxToolCall(ASK_QUESTION_TOOL_NAME, {
        ...question,
        descriptions: ["Summary", "Full detail"],
        recommended: 2,
        followUps: [{ question: "Why?" }, { question: "Anything else?" }],
      }),
    ]),
    fauxAssistantMessage([fauxText("Continued.")]),
  );
  const running = host.prompt("Ask together", host.getSnapshot().composerId);
  const [run] = host.getSnapshot().activeRuns;
  try {
    await vi.waitFor(() => expect(host.getSnapshot().pendingQuestion?.followUps).toHaveLength(2));
    const { requestId, options } = host.getSnapshot().pendingQuestion!;
    expect(options[1]).toMatchObject({ recommended: true, description: "Full detail" });
    const choice = { kind: "option", optionId: "2" } as const;
    expect(() => host.respondQuestion(run, requestId, choice)).toThrow(/失效/);
    expect(() =>
      host.respondQuestion(run, requestId, {
        kind: "answers",
        answers: [choice, choice, { kind: "skip" }],
      }),
    ).toThrow(/选项/);
    expect(events.filter((event) => event.type === "question_resolved")).toHaveLength(0);
    host.respondQuestion(run, requestId, {
      kind: "answers",
      answers: [choice, { kind: "text", text: " context " }, { kind: "skip" }],
    });
    await running;
    expect(resolved).toHaveBeenCalled();
    expect(events.filter((event) => event.type === "question_resolved")).toHaveLength(1);
    expect(store.load(run.sessionId)).toContainEqual(
      expect.objectContaining({
        role: "toolResult",
        content: [
          {
            type: "text",
            text: "1. Which version?\nLong\n\n2. Why?\ncontext\n\n3. Anything else?\n用户已跳过问题。",
          },
        ],
      }),
    );
  } finally {
    host.abort(run);
    await running;
  }
});

it("restores an interrupted unanswered tool call and clears it when the live run stops", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-question-stop-"));
  const root = realpathSync(profile.path);
  const { host, init } = fixture(root);
  using resolved = modelWith(
    fauxAssistantMessage([fauxToolCall(ASK_QUESTION_TOOL_NAME, question)]),
  );
  const running = host.prompt("Ask a question", host.getSnapshot().composerId);
  const [run] = host.getSnapshot().activeRuns;
  try {
    await vi.waitFor(() => expect(host.getSnapshot().pendingQuestion).not.toBeNull());
    const { pendingQuestion } = host.getSnapshot();
    const restored = init(new SessionStore(join(root, "sessions"))).loadSession(run.sessionId);
    expect(restored).toMatchObject({ pendingQuestion: null, interruptedRun: { runId: run.runId } });
    expect(restored.messages.flatMap(({ parts }) => parts)).toContainEqual(
      expect.objectContaining({
        type: "tool",
        toolName: ASK_QUESTION_TOOL_NAME,
        state: "error",
        error: "提问已中断。",
      }),
    );
    host.abort(run);
    await running;
    expect(resolved).toHaveBeenCalled();
    expect(host.getSnapshot()).toMatchObject({ pendingQuestion: null, activeRuns: [] });
    expect(() => host.respondQuestion(run, pendingQuestion!.requestId, { kind: "skip" })).toThrow(
      /失效/,
    );
  } finally {
    host.abort(run);
    await running;
  }
});

it("keeps a failed checkpoint answer from reaching the model", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-question-failure-"));
  const root = realpathSync(profile.path);
  const { host, store } = fixture(root);
  using resolved = modelWith(
    fauxAssistantMessage([fauxToolCall(ASK_QUESTION_TOOL_NAME, question)]),
  );
  const running = host.prompt("Ask a question", host.getSnapshot().composerId);
  const [run] = host.getSnapshot().activeRuns;
  try {
    await vi.waitFor(() => expect(host.getSnapshot().pendingQuestion).not.toBeNull());
    const { pendingQuestion } = host.getSnapshot();
    using append = vi.spyOn(store, "appendCheckpoint").mockImplementationOnce(() => {
      throw new Error("fixture disk failure");
    });
    expect(() =>
      host.respondQuestion(run, pendingQuestion!.requestId, {
        kind: "text",
        text: "Unsaved answer",
      }),
    ).toThrow("无法保存回答。");
    await running;
    expect(append).toHaveBeenCalled();
    expect(resolved).toHaveBeenCalled();
    expect(host.getSnapshot()).toMatchObject({ pendingQuestion: null, activeRuns: [] });
    const reopened = new SessionStore(join(root, "sessions")).load(run.sessionId);
    expect(JSON.stringify(reopened)).not.toContain("Unsaved answer");
  } finally {
    host.abort(run);
    await running;
  }
});

it("blocks a batched question while letting the other tool follow its usual policy", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-question-batch-"));
  const root = realpathSync(profile.path);
  const { host, store, events } = fixture(root);
  writeFileSync(join(root, "note.txt"), "Fixture contents");
  using resolved = modelWith(
    fauxAssistantMessage([
      fauxToolCall(ASK_QUESTION_TOOL_NAME, question),
      fauxToolCall("read_file", { path: "note.txt" }),
    ]),
    fauxAssistantMessage([fauxText("Batch handled.")]),
  );
  const { composerId } = host.openProject(root);
  await host.prompt("Read the file", composerId);
  expect(resolved).toHaveBeenCalled();
  expect(events.some(({ type }) => type === "question_request")).toBe(false);
  expect(store.load(composerId)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        role: "toolResult",
        toolName: ASK_QUESTION_TOOL_NAME,
        isError: true,
      }),
      expect.objectContaining({ role: "toolResult", toolName: "read_file", isError: false }),
    ]),
  );
});
