// @env node
import { existsSync, mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { StreamFn } from "@earendil-works/pi-agent-core";
import {
  createAssistantMessageEventStream,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import { afterEach, expect, it, vi } from "vitest";

import { MAX_SUBTASK_REQUESTS, SUBTASK_REQUESTS_EXHAUSTED } from "../src/main/agent-host/constants";
import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import { messageText } from "../src/main/agent-host/transcript-messages";
import * as secrets from "../src/main/settings/secrets";
import type { Settings } from "../src/main/settings/types";
import { RUN_SUBTASK_TOOL_NAME } from "../src/shared/constants";
import type { Snapshot, UiAgentEvent } from "../src/shared/contract";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function fixture(profile: string) {
  const project = join(realpathSync(profile), "project");
  mkdirSync(project);
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const model = fauxProvider().getModel()!;
  const events: UiAgentEvent[] = [];
  const reopen = (): AgentHost =>
    new AgentHost({
      store: new SessionStore(join(profile, "sessions")),
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: (event) => events.push(event),
      skillsDir: join(profile, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  return { project, model, events, settings, reopen, host: reopen() };
}

function response(
  content: string | AssistantMessage["content"],
  input = 10,
  stopReason: AssistantMessage["stopReason"] = "stop",
): AssistantMessage {
  const message = fauxAssistantMessage(content, { stopReason });
  return {
    ...message,
    usage: {
      input,
      output: 2,
      cacheRead: 1,
      cacheWrite: 3,
      totalTokens: input + 6,
      cost: { input: 0.02, output: 0.01, cacheRead: 0, cacheWrite: 0, total: 0.03 },
    },
  };
}

function streamOf(message: AssistantMessage): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  stream.end(message);
  return stream;
}

function subtasks(snapshot: Snapshot) {
  return snapshot.messages.flatMap(({ parts }) =>
    parts.filter((part) => part.type === "tool" && part.toolName === RUN_SUBTASK_TOOL_NAME),
  );
}

function asChild(context: Parameters<StreamFn>[1]): boolean {
  return getCurrentSystemPrompt(context.messages).startsWith(
    "You are a read-only research subtask",
  );
}

it("uses the configured provider, credential, and default thinking for the same model id", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-provider-"));
  const { host, project, model, settings, reopen } = fixture(temp.path);
  const providerId = "child-provider";
  settings.thinkingLevel = "high";
  settings.providers[0].modelId = model.id;
  settings.providers[0].apiKey = "parent-ciphertext";
  settings.providers.push({
    id: providerId,
    kind: "openai-compatible",
    baseUrl: "https://example.test/v1",
    name: "Research",
    modelId: model.id,
    apiKey: "child-ciphertext",
  });
  settings.subtaskModel = { providerId, modelId: model.id };
  vi.spyOn(secrets, "decryptSecret").mockImplementation((stored) => stored + "-decrypted");
  const child = vi.fn<StreamFn>((requestModel, context, options) => {
    expect(asChild(context)).toBe(true);
    expect(requestModel.provider).toBe(providerId);
    expect(options?.apiKey).toBe("child-ciphertext-decrypted");
    expect(options?.reasoning).toBeUndefined();
    return streamOf(response("Research finding", 3));
  });
  const resolve = vi.spyOn(models, "resolveModel").mockImplementation((cfg) => {
    expect(cfg.modelId).toBe(model.id);
    if (cfg.id === providerId) {
      return { model: { ...model, provider: providerId }, streamFn: child };
    }
    return {
      model,
      streamFn: (_model, context) => {
        expect(asChild(context)).toBe(false);
        return (
          fixtureTitle(context) ??
          streamOf(
            context.messages.some(({ role }) => role === "toolResult")
              ? response("Final reply")
              : response(
                  [fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: "Research" })],
                  10,
                  "toolUse",
                ),
          )
        );
      },
    };
  });
  host.openProject(project);
  await host.prompt("Ask the researcher");
  const snapshot = host.getSnapshot();
  expect(resolve).toHaveBeenCalledWith(
    expect.objectContaining({
      id: providerId,
      baseUrl: "https://example.test/v1",
      modelId: model.id,
    }),
    "child-ciphertext-decrypted",
    undefined,
  );
  expect(resolve).toHaveBeenCalledWith(
    expect.objectContaining({ id: "faux", modelId: model.id }),
    "parent-ciphertext-decrypted",
    undefined,
  );
  expect(child).toHaveBeenCalledTimes(1);
  expect(snapshot.usage.input).toBe(23);
  expect(subtasks(snapshot)).toMatchObject([
    { subtask: { status: "success", usageModel: { provider: providerId, model: model.id } } },
  ]);
  expect(subtasks(reopen().loadSession(snapshot.sessionId!))).toMatchObject([
    { subtask: { usageModel: { provider: providerId, model: model.id }, usage: { input: 3 } } },
  ]);
});

it.each([
  ["removed provider", undefined, "子代理模型已不可用"],
  ["missing remote credential", "https://example.test/v1", "OpenAI 端点未配置 API key"],
])(
  "reports an unavailable subtask model for %s without switching providers",
  async (_reason, baseUrl, expected) => {
    using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-provider-error-"));
    const { host, project, model, settings } = fixture(temp.path);
    const providerId = "research";
    settings.subtaskModel = { providerId, modelId: model.id };
    if (baseUrl)
      settings.providers.push({
        id: providerId,
        kind: "openai-compatible",
        baseUrl,
        name: "Research",
        modelId: model.id,
      });
    const resolve = models.resolveModel;
    vi.spyOn(models, "resolveModel").mockImplementation((provider, key, request) => {
      if (provider.id === providerId) return resolve(provider, key, request);
      return {
        model,
        streamFn: (_model, context) => {
          expect(asChild(context)).toBe(false);
          return (
            fixtureTitle(context) ??
            streamOf(
              context.messages.some(({ role }) => role === "toolResult")
                ? response("Parent can continue")
                : response(
                    [fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: "Research" })],
                    10,
                    "toolUse",
                  ),
            )
          );
        },
      };
    });
    host.openProject(project);
    await host.prompt("Ask the researcher");
    expect(subtasks(host.getSnapshot())).toMatchObject([
      {
        error: expect.stringContaining(expected),
        subtask: { status: "error", usage: { input: 0 } },
      },
    ]);
  },
);

function heldChild(signal: AbortSignal): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  signal.addEventListener(
    "abort",
    () => stream.end(fauxAssistantMessage("", { stopReason: "aborted" })),
    { once: true },
  );
  return stream;
}

it("runs two isolated subtasks and persists their steps and usage with the parent task", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtasks-"));
  const { host, project, model, events, reopen } = fixture(temp.path);
  writeFileSync(join(project, "AGENTS.md"), "Use the fixture evidence only.");
  writeFileSync(join(project, "first.txt"), "Raw first evidence");
  writeFileSync(join(project, "second.txt"), "Raw second evidence");
  writeFileSync(join(temp.path, "outside.txt"), "Outside private file");
  const waiting = new Map<string, AssistantMessageEventStream>();
  const childResults = new Map<string, ToolResultMessage[]>();
  let parentResults: unknown;
  vi.spyOn(models, "resolveModel").mockReturnValue({
    model,
    streamFn: (_model, context) => {
      const title = fixtureTitle(context);
      if (title) return title;
      const { messages } = context;
      const results = messages.filter((message) => message.role === "toolResult");
      if (!asChild(context)) {
        if (!results.length)
          return streamOf(
            response(
              [
                fauxToolCall(
                  RUN_SUBTASK_TOOL_NAME,
                  { question: "First question" },
                  { id: "first" },
                ),
                fauxToolCall(
                  RUN_SUBTASK_TOOL_NAME,
                  { question: "Second question" },
                  { id: "second" },
                ),
              ],
              10,
              "toolUse",
            ),
          );
        parentResults = results.map(({ content, details }) => ({ content, details }));
        return streamOf(response("Combined conclusion"));
      }
      const user = messages.find(({ role }) => role === "user");
      const first = user && messageText(user) === "First question";
      expect(messages.filter(({ role }) => role === "user").map(messageText)).toEqual([
        first ? "First question" : "Second question",
      ]);
      expect(getCurrentSystemPrompt(messages)).toContain("Use the fixture evidence only.");
      expect(getCurrentTools(messages).map(({ name }) => name)).toEqual([
        "read_file",
        "glob",
        "grep",
      ]);
      if (!results.length) {
        const stream = createAssistantMessageEventStream();
        waiting.set(first ? "first" : "second", stream);
        return stream;
      }
      childResults.set(first ? "first" : "second", results);
      return streamOf(response(first ? "First finding" : "Second finding", first ? 30 : 40));
    },
  });
  const draft = host.openProject(project);
  const run = host.prompt("Parent conversation context");
  try {
    await vi.waitFor(() => expect(waiting.size).toBe(2));
    expect(host.getSnapshot().activeRuns).toHaveLength(1);
    expect(subtasks(host.getSnapshot())).toMatchObject([
      { callId: "first", subtask: { status: "running" } },
      { callId: "second", subtask: { status: "running" } },
    ]);
    waiting
      .get("second")!
      .end(
        response(
          [fauxToolCall("read_file", { path: "second.txt" }, { id: "second-read" })],
          40,
          "toolUse",
        ),
      );
    waiting
      .get("first")!
      .end(
        response(
          [
            fauxToolCall("read_file", { path: "first.txt" }, { id: "first-read" }),
            fauxToolCall("read_file", { path: "../outside.txt" }, { id: "outside" }),
            fauxToolCall(
              "write_file",
              { path: "should-not-exist.txt", content: "No" },
              { id: "write" },
            ),
            fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: "Nested" }, { id: "nest" }),
          ],
          30,
          "toolUse",
        ),
      );
    await run;
  } finally {
    if (host.hasActiveRun()) {
      for (const stream of waiting.values()) stream.end(response("", 0, "aborted"));
      await host.stopForExit();
    }
  }
  expect(existsSync(join(project, "should-not-exist.txt"))).toBe(false);
  expect(childResults.get("first")).toEqual([
    expect.objectContaining({
      content: [{ type: "text", text: expect.stringContaining("Raw first evidence") }],
    }),
    expect.objectContaining({ toolCallId: "outside", isError: true }),
    expect.objectContaining({ toolCallId: "write", isError: true }),
    expect.objectContaining({ toolCallId: "nest", isError: true }),
  ]);
  expect(childResults.get("second")?.[0].content).toContainEqual(
    expect.objectContaining({ text: expect.stringContaining("Raw second evidence") }),
  );
  expect(parentResults).toEqual([
    {
      content: [
        {
          type: "text",
          text: 'First finding\n\nFile locations observed by the subtask:\n- "first.txt":1',
        },
      ],
      details: undefined,
    },
    {
      content: [
        {
          type: "text",
          text: 'Second finding\n\nFile locations observed by the subtask:\n- "second.txt":1',
        },
      ],
      details: undefined,
    },
  ]);
  expect(events.filter(({ type }) => type === "permission_request")).toEqual([]);
  const finished = host.getSnapshot();
  expect(finished.usage).toMatchObject({ input: 160, output: 12, cacheRead: 6, cacheWrite: 18 });
  expect(finished.usage.costTotal).toBeCloseTo(0.18);
  expect(finished.contextTokens).toBe(16);
  const restored = reopen().loadSession(draft.composerId);
  expect(restored.usage).toEqual(finished.usage);
  expect(restored.contextTokens).toBe(finished.contextTokens);
  expect(subtasks(restored)).toMatchObject([
    {
      callId: "first",
      subtask: {
        status: "success",
        conclusion: "First finding",
        evidence: [{ path: "first.txt", startLine: 1, endLine: 1 }],
        usage: { input: 60 },
        steps: [
          { id: "first-read", state: "success" },
          { id: "outside", state: "error" },
          { id: "write", state: "error" },
          { id: "nest", state: "error" },
        ],
      },
    },
    { callId: "second", subtask: { status: "success", usage: { input: 80 } } },
  ]);
});

it("restores a started subtask from a checkpoint and cancels its pending model request on exit", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-stop-"));
  const { host, project, model, reopen } = fixture(temp.path);
  writeFileSync(join(project, "evidence.txt"), "Saved evidence");
  const pending = Promise.withResolvers<AbortSignal>();
  vi.spyOn(models, "resolveModel").mockReturnValue({
    model,
    streamFn: (_model, context, options) => {
      if (!asChild(context))
        return streamOf(
          response(
            [
              fauxToolCall(
                RUN_SUBTASK_TOOL_NAME,
                { question: "Investigate" },
                { id: "stopped-child" },
              ),
            ],
            10,
            "toolUse",
          ),
        );
      if (!context.messages.some(({ role }) => role === "toolResult"))
        return streamOf(
          response(
            [fauxToolCall("read_file", { path: "evidence.txt" }, { id: "saved-read" })],
            30,
            "toolUse",
          ),
        );
      const stream = createAssistantMessageEventStream();
      const { signal } = options!;
      signal!.addEventListener("abort", () => stream.end(response("", 0, "aborted")), {
        once: true,
      });
      pending.resolve(signal!);
      return stream;
    },
  });
  const draft = host.openProject(project);
  const run = host.prompt("Save a stopped subtask");
  try {
    const signal = await pending.promise;
    expect(signal.aborted).toBe(false);
    const during = reopen().loadSession(draft.composerId);
    expect(during.usage.input).toBe(40);
    expect(subtasks(during)).toMatchObject([
      { subtask: { status: "interrupted", steps: [{ id: "saved-read", state: "success" }] } },
    ]);
    await host.stopForExit();
    expect(signal.aborted).toBe(true);
    await run;
    const after = reopen().loadSession(draft.composerId);
    expect(after.interruptedRun).toBeTruthy();
    expect(after.usage.input).toBe(40);
    expect(subtasks(after)).toMatchObject([
      { subtask: { status: "stopped", steps: [{ id: "saved-read", state: "success" }] } },
    ]);
  } finally {
    if (host.hasActiveRun()) await host.stopForExit();
  }
});

it("bounds a child loop and returns an actionable tool error to the parent", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-budget-"));
  const { host, project, model } = fixture(temp.path);
  writeFileSync(join(project, "test.txt"), "Fixture");
  let requests = 0;
  let failure: ToolResultMessage | undefined;
  vi.spyOn(models, "resolveModel").mockReturnValue({
    model,
    streamFn: (_model, context) => {
      const title = fixtureTitle(context);
      if (title) return title;
      if (asChild(context))
        return streamOf(
          response(
            [fauxToolCall("glob", { pattern: "*.txt" }, { id: "search-" + ++requests })],
            10,
            "toolUse",
          ),
        );
      const last = context.messages.at(-1);
      if (last?.role === "toolResult") {
        failure = last;
        return streamOf(response("Try a narrower question."));
      }
      return streamOf(
        response([fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: "Search" })], 10, "toolUse"),
      );
    },
  });
  host.openProject(project);
  await host.prompt("Delegate a search");
  expect(requests).toBe(MAX_SUBTASK_REQUESTS);
  expect(failure).toMatchObject({
    isError: true,
    content: [{ type: "text", text: SUBTASK_REQUESTS_EXHAUSTED }],
  });
  expect(subtasks(host.getSnapshot())).toMatchObject([
    { state: "error", error: SUBTASK_REQUESTS_EXHAUSTED, subtask: { status: "error" } },
  ]);
});

it("stops just the selected child and preserves completed steps and usage across reopen", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-one-stop-"));
  const { host, project, model, reopen } = fixture(temp.path);
  writeFileSync(join(project, "evidence.txt"), "Partial evidence");
  const bothHeld = Promise.withResolvers<void>();
  const held = new Map<string, { signal: AbortSignal; stream: AssistantMessageEventStream }>();
  let parentResults: ToolResultMessage[] = [];
  vi.spyOn(models, "resolveModel").mockReturnValue({
    model,
    streamFn: (_model, context, options) => {
      const title = fixtureTitle(context);
      if (title) return title;
      if (asChild(context)) {
        const question = context.messages.findLast((message) => message.role === "user");
        const name = question ? messageText(question) : "";
        if (!context.messages.some((message) => message.role === "toolResult")) {
          return streamOf(
            response(
              [fauxToolCall("read_file", { path: "evidence.txt" }, { id: name + "-read" })],
              15,
              "toolUse",
            ),
          );
        }
        const signal = options!.signal!;
        const stream = heldChild(signal);
        held.set(name, { signal, stream });
        if (held.size === 2) bothHeld.resolve();
        return stream;
      }
      const results = context.messages.filter((message) => message.role === "toolResult");
      if (results.length) {
        parentResults = results;
        return streamOf(response("The parent continued.", 17));
      }
      return streamOf(
        response(
          ["target", "sibling"].map((name) =>
            fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: name }, { id: name }),
          ),
          10,
          "toolUse",
        ),
      );
    },
  });
  const draft = host.openProject(project);
  const run = host.prompt("Research two independent questions");
  try {
    await bothHeld.promise;
    const ref = host.getSnapshot().activeRuns[0]!;
    const target = held.get("target")!;
    const sibling = held.get("sibling")!;
    expect(host.stopSubtask({ ...ref, runId: "obsolete" }, "target")).toBe(false);
    expect(host.stopSubtask({ ...ref, sessionId: "elsewhere" }, "target")).toBe(false);
    expect(host.stopSubtask(ref, "missing")).toBe(false);
    expect(target.signal.aborted).toBe(false);
    expect(host.stopSubtask(ref, "target")).toBe(true);
    expect(host.stopSubtask(ref, "target")).toBe(false);
    expect(target.signal.aborted).toBe(true);
    expect(sibling.signal.aborted).toBe(false);
    expect(host.hasActiveRun()).toBe(true);

    sibling.stream.end(response("Sibling finding", 19));
    await run;
    expect(host.stopSubtask(ref, "sibling")).toBe(false);
    expect(parentResults).toMatchObject([
      { toolCallId: "target", isError: true },
      {
        toolCallId: "sibling",
        isError: false,
        content: [
          {
            text: 'Sibling finding\n\nFile locations observed by the subtask:\n- "evidence.txt":1',
          },
        ],
      },
    ]);
    const finished = host.getSnapshot();
    expect(finished.usage.input).toBe(76);
    const saved = reopen().loadSession(draft.composerId);
    expect(saved.usage).toEqual(finished.usage);
    expect(subtasks(saved)).toMatchObject([
      {
        callId: "target",
        subtask: {
          status: "stopped",
          startedAt: expect.any(Number),
          endedAt: expect.any(Number),
          evidence: [{ path: "evidence.txt", startLine: 1, endLine: 1 }],
          usage: { input: 15 },
          steps: [
            {
              id: "target-read",
              state: "success",
              output: expect.stringContaining("Partial evidence"),
            },
          ],
        },
      },
      { callId: "sibling", subtask: { status: "success", usage: { input: 34 } } },
    ]);
  } finally {
    if (host.hasActiveRun()) await host.stopForExit();
  }
});

it("times out a held child at two minutes and lets the parent delegate again", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-timeout-"));
  const { host, project, model, reopen } = fixture(temp.path);
  const waiting = Promise.withResolvers<AbortSignal>();
  let timedOutResult: ToolResultMessage | undefined;
  vi.spyOn(models, "resolveModel").mockReturnValue({
    model,
    streamFn: (_model, context, options) => {
      const title = fixtureTitle(context);
      if (title) return title;
      const { messages } = context;
      if (asChild(context)) {
        const last = messages.at(-1);
        if (last?.role === "user" && messageText(last) === "Deadline test") {
          const signal = options!.signal!;
          const stream = heldChild(signal);
          waiting.resolve(signal);
          return stream;
        }
        return streamOf(response("Another child completed.", 12));
      }
      const last = messages.at(-1);
      if (last?.role === "toolResult") {
        if (last.toolCallId !== "deadline") return streamOf(response("Parent continued."));
        timedOutResult = last;
        return streamOf(
          response(
            [fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: "Follow-up" }, { id: "follow-up" })],
            10,
            "toolUse",
          ),
        );
      }
      return streamOf(
        response(
          [fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: "Deadline test" }, { id: "deadline" })],
          10,
          "toolUse",
        ),
      );
    },
  });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const draft = host.openProject(project);
  const run = host.prompt("Determine whether the child has a deadline");
  try {
    const signal = await waiting.promise;
    await vi.advanceTimersByTimeAsync(119_999);
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    await run;
    expect(timedOutResult).toMatchObject({
      toolCallId: "deadline",
      isError: true,
      content: [{ text: expect.stringContaining("超时") }],
    });
    expect(subtasks(reopen().loadSession(draft.composerId))).toMatchObject([
      {
        callId: "deadline",
        subtask: {
          status: "timed_out",
          startedAt: expect.any(Number),
          endedAt: expect.any(Number),
        },
      },
      { callId: "follow-up", subtask: { status: "success" } },
    ]);
  } finally {
    if (host.hasActiveRun()) await host.stopForExit();
  }
});

it("bounds sequential delegations to six per parent run and resets on the next turn", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-run-budget-"));
  const { host, project, model } = fixture(temp.path);
  let childRequests = 0;
  let rejected: ToolResultMessage | undefined;
  vi.spyOn(models, "resolveModel").mockReturnValue({
    model,
    streamFn: (_model, context) => {
      const title = fixtureTitle(context);
      if (title) return title;
      if (asChild(context)) {
        childRequests++;
        return streamOf(response("A child completed."));
      }
      const { messages } = context;
      const last = messages.at(-1);
      if (last?.role === "toolResult" && last.toolCallId === "delegation-7") {
        rejected = last;
        return streamOf(response("First run finished."));
      }
      if (last?.role === "toolResult" && last.toolCallId === "new-turn")
        return streamOf(response("Second run finished."));
      const callId =
        last?.role === "user" && messageText(last) === "Start another turn"
          ? "new-turn"
          : "delegation-" +
            (messages.filter((message) => message.role === "toolResult").length + 1);
      const tool = fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: callId }, { id: callId });
      return streamOf(response([tool], 10, "toolUse"));
    },
  });
  host.openProject(project);
  await host.prompt("Run a sequence of delegated questions");
  expect(childRequests).toBe(6);
  expect(rejected).toMatchObject({ toolCallId: "delegation-7", isError: true });
  await host.prompt("Start another turn");
  expect(childRequests).toBe(7);
  expect(subtasks(host.getSnapshot()).at(-1)).toMatchObject({
    callId: "new-turn",
    subtask: { status: "success" },
  });
});

it("redacts model credentials from a subtask error before reporting or saving it", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-error-"));
  const { host, project, model, events, reopen } = fixture(temp.path);
  const apiKey = "fixture-model-secret";
  const detail = "Provider returned unauthorized for ••••";
  let childApiKey: string | undefined;
  let parentResult: string | undefined;
  vi.spyOn(secrets, "decryptSecret").mockReturnValue(apiKey);
  vi.spyOn(models, "resolveModel").mockReturnValue({
    model,
    streamFn: (_model, context, options) => {
      const title = fixtureTitle(context);
      if (title) return title;
      if (asChild(context)) {
        childApiKey = options?.apiKey;
        return streamOf({
          ...response("", 0, "error"),
          errorMessage: "Provider returned unauthorized for " + apiKey,
        });
      }
      const last = context.messages.at(-1);
      if (last?.role === "toolResult") {
        parentResult = messageText(last);
        return streamOf(response("Check the model credentials."));
      }
      return streamOf(
        response([fauxToolCall(RUN_SUBTASK_TOOL_NAME, { question: "Research" })], 10, "toolUse"),
      );
    },
  });
  const draft = host.openProject(project);
  await host.prompt("Delegate a task that receives a model error");
  expect(childApiKey).toBe(apiKey);
  expect(parentResult).toContain(detail);
  expect(parentResult).not.toContain(apiKey);
  const restored = subtasks(reopen().loadSession(draft.composerId));
  expect(restored).toMatchObject([{ state: "error", output: expect.stringContaining(detail) }]);
  expect(JSON.stringify([restored, events])).not.toContain(apiKey);
});
