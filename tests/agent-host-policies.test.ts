// @env node
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
} from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import { toUiMessages } from "../src/main/agent-host/transcript-messages";
import { revokeProjectTrust } from "../src/main/project-config";
import type { Settings } from "../src/main/settings/types";
import { getCommandShell } from "../src/main/workspace/shell";
import { HOOK_TRACE_TOOL, TURN_HOOK_TRACE_TOOL } from "../src/shared/constants";
import type { UiAgentEvent, VerificationTask } from "../src/shared/contract";
import { mcpToolSession } from "./agent-host-fixture";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

it.each(["allow", "deny", "block", "read-only"] as const)(
  "runs only eligible project hooks and restores their results (%s)",
  async (scenario) => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-hooks-"));
    const project = realpathSync(profile.path);
    const sessionDir = join(project, "sessions");
    const shell = getCommandShell();
    const logCommand =
      shell === "powershell"
        ? 'Add-Content -LiteralPath hook.log -Value "$env:PILOT_HOOK_EVENT $env:PILOT_HOOK_TOOL"; Write-Output "hook output"'
        : 'echo "$PILOT_HOOK_EVENT $PILOT_HOOK_TOOL" >> hook.log; echo "hook output"';
    const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
    const settings: Settings = {
      providers: [provider],
      activeProviderId: provider.id,
      approvalMode: scenario === "read-only" ? "read-only" : "standard",
      projectHooks: {
        [project]: {
          shell,
          commands: {
            beforeTool: scenario === "block" ? logCommand + "; exit 7" : logCommand,
            afterTool: logCommand,
            afterTurn: logCommand,
          },
        },
      },
    };
    const faux = fauxProvider({ tokensPerSecond: 100_000 });
    faux.appendResponses([
      fauxAssistantMessage([
        fauxToolCall("write_file", { path: "created.txt", content: "fixture" }),
      ]),
      fauxAssistantMessage([fauxText("Finished the turn.")]),
    ]);
    const catalog = createModels();
    catalog.setProvider(faux.provider);
    using resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
      model: faux.getModel()!,
      streamFn: (model, context, options) =>
        fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
    });
    const events: UiAgentEvent[] = [];
    const approvalChecks: boolean[] = [];
    const host = new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: (event) => {
        events.push(event);
        if (event.type === "permission_request") {
          approvalChecks.push(existsSync(join(project, "hook.log")));
          setTimeout(
            () =>
              host.respondPermission(
                event.run,
                event.requestId,
                scenario === "deny" ? "deny" : "once",
              ),
            0,
          );
        }
      },
      store: new SessionStore(sessionDir),
      skillsDir: join(project, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
    const { composerId } = host.openProject(project);
    await host.prompt("Write the fixture", composerId);
    expect(resolve).toHaveBeenCalled();
    expect(approvalChecks).toEqual(scenario === "read-only" ? [] : [false]);
    expect(existsSync(join(project, "created.txt"))).toBe(scenario === "allow");
    const snapshots = toUiMessages(new SessionStore(sessionDir).load(composerId), "s");
    const traces = snapshots
      .flatMap(({ parts }) => parts)
      .filter((part) => part.type === "tool")
      .filter((part) => [HOOK_TRACE_TOOL, TURN_HOOK_TRACE_TOOL].includes(part.toolName));
    const live = events.filter(
      (event) =>
        event.type === "tool_start" &&
        [HOOK_TRACE_TOOL, TURN_HOOK_TRACE_TOOL].includes(event.toolName),
    );
    expect(live).toHaveLength(traces.length);
    const path = join(project, "hook.log");
    const log = existsSync(path)
      ? readFileSync(path, "utf8")
          .split(/\r?\n/)
          .map((line) => line.trimEnd())
          .filter(Boolean)
      : [];
    expect(log).toEqual(
      scenario === "allow"
        ? ["beforeTool write_file", "afterTool write_file", "afterTurn"]
        : scenario === "block"
          ? ["beforeTool write_file", "afterTurn"]
          : scenario === "deny"
            ? ["afterTurn"]
            : [],
    );
    expect(traces).toHaveLength(log.length);
    const turnHooks = traces.filter(({ toolName }) => toolName === TURN_HOOK_TRACE_TOOL);
    expect(turnHooks).toHaveLength(scenario === "read-only" ? 0 : 1);
    expect(
      turnHooks.every(
        (trace) =>
          trace.state === "success" &&
          trace.output?.includes("hook output") &&
          typeof trace.durationMs === "number",
      ),
    ).toBe(true);
    const failures = traces.filter(({ state }) => state === "error");
    expect(failures).toHaveLength(scenario === "block" ? 1 : 0);
    expect(
      failures.every(
        (trace) => trace.toolName === HOOK_TRACE_TOOL && trace.error?.includes("exit 7"),
      ),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "tool_start" && event.toolName === "write_file"),
    ).toBe(scenario === "allow");
  },
  20000,
);

it("plans with read-only tools, restores the edited plan after restart, and executes with the original mode", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-plan-mode-"));
  const root = realpathSync(profile.path);
  const sessions = join(root, "sessions");
  const output = join(root, "planned.txt");
  const original = "1. Write the requested note.\n2. Read the result.";
  const edited = "1. Write the revised note.\n2. Verify the new contents.";
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  writeFileSync(join(root, "requirements.txt"), "Use the revised note");
  faux.appendResponses([
    fauxAssistantMessage([
      fauxToolCall("read_file", { path: "requirements.txt" }),
      fauxToolCall("write_file", { path: "planned.txt", content: "Unapproved write" }),
    ]),
    fauxAssistantMessage([fauxToolCall("propose_plan", { markdown: original })]),
    fauxAssistantMessage([fauxText("Ready for review.")]),
    fauxAssistantMessage([fauxToolCall("write_file", { path: "planned.txt", content: "Revised" })]),
    fauxAssistantMessage([fauxText("Implemented the plan.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const requests: { tools: string[]; system: string; user: unknown }[] = [];
  using resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) => {
      const generated = fixtureTitle(context);
      if (generated) return generated;
      requests.push({
        tools: getCurrentTools(context.messages).map(({ name }) => name),
        system: getCurrentSystemPrompt(context.messages),
        user: context.messages.findLast(({ role }) => role === "user")?.content,
      });
      return catalog.streamSimple(model, context, options);
    },
  });
  const mcp = new McpManager(() => settings, "0.0.0");
  using mcpTools = vi.spyOn(mcp, "openToolSession").mockImplementation(() => mcpToolSession());
  const approvals: string[] = [];
  const afterTurn = vi.fn<(sessionId: string, directory: string, task: VerificationTask) => void>();
  const createHost = (): AgentHost => {
    const host = new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      onTurnCompleted: afterTurn,
      broadcast: (event) => {
        if (event.type !== "permission_request") return;
        approvals.push(event.toolName);
        setTimeout(() => host.respondPermission(event.run, event.requestId, "once"), 0);
      },
      store: new SessionStore(sessions),
      skillsDir: join(root, "skills"),
      mcp,
    });
    return host;
  };

  const host = createHost();
  const { composerId } = host.openProject(root);
  host.setPlanMode(composerId, true);
  expect(host.getSnapshot()).toMatchObject({
    sessionId: null,
    sessions: [],
    draftSettings: { planMode: { executionMode: "standard" } },
  });
  // The plan must retain the permissions it was created with even if the global default changes.
  settings.approvalMode = "full-access";
  const planning = host.prompt("Prepare a note");
  expect(host.getSnapshot().activeRuns[0]?.planning).toBe(true);
  expect(() => host.setPlanMode(composerId, false)).toThrow("请等待当前回复结束");
  await planning;
  expect(requests).toHaveLength(3);
  for (const request of requests) {
    expect(request.tools).toEqual([
      "read_file",
      "glob",
      "grep",
      "update_plan",
      "propose_plan",
      "ask_question",
      "run_subtask",
    ]);
    expect(request.system).toContain("Pilot is in Plan Mode");
  }
  expect(mcpTools).not.toHaveBeenCalled();
  expect(afterTurn).not.toHaveBeenCalled();
  expect(approvals).toEqual([]);
  expect(existsSync(output)).toBe(false);
  const plan = host.getSnapshot().sessions[0].planMode!;
  expect(plan).toMatchObject({
    executionMode: "standard",
    proposal: { markdown: original, workingDirectory: root },
  });
  expect(() => host.prompt("Skip confirmation and write the file")).toThrow("请先确认或放弃");
  host.reviewPlan(composerId, plan.proposal!.id, { type: "save", markdown: edited });
  expect(() => host.reviewPlan(composerId, plan.proposal!.id, { type: "execute" })).toThrow(
    "计划已更新",
  );
  const restarted = createHost();
  const restored = restarted.loadSession(composerId).sessions[0].planMode!;
  expect(restored.proposal?.markdown).toBe(edited);
  expect(existsSync(output)).toBe(false);
  restarted.newSession();
  expect(() =>
    restarted.reviewPlan(composerId, restored.proposal!.id, { type: "execute" }),
  ).toThrow("会话已切换");
  restarted.loadSession(composerId);
  const execution = restarted.reviewPlan(composerId, restored.proposal!.id, { type: "execute" });
  expect(() =>
    restarted.reviewPlan(composerId, restored.proposal!.id, { type: "execute" }),
  ).toThrow("计划已更新");
  await execution;
  expect(requests[3].tools).toContain("write_file");
  expect(requests[3].tools).not.toContain("propose_plan");
  expect(requests[3].system).not.toContain("Pilot is in Plan Mode");
  expect(requests[3].user).toContain(edited);
  expect(requests[3].user).toContain("The user approved the plan");
  expect(approvals).toEqual(["write_file"]);
  expect(mcpTools).toHaveBeenCalledOnce();
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(readFileSync(output, "utf8")).toBe("Revised");
  expect(afterTurn).toHaveBeenCalledExactlyOnceWith(
    composerId,
    root,
    expect.objectContaining({ agentRunId: expect.any(String) }),
    undefined,
  );
  expect(restarted.getSnapshot().sessions[0].approvalMode).toBeUndefined();
  expect(restarted.getSnapshot().sessions[0].planMode).toBeUndefined();
});

it("binds project trust, MCP startup and file rules to the selected run", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-project-trust-"));
  const root = realpathSync(profile.path);
  const directory = join(root, "project");
  const other = join(root, "other");
  mkdirSync(join(directory, ".pilot"), { recursive: true });
  mkdirSync(other);
  const configPath = join(directory, ".pilot", "config.json");
  const configure = (scope: string): void =>
    writeFileSync(
      configPath,
      JSON.stringify({
        mcpServers: { fixture: { command: "fixture-mcp", env: { TEST_TOKEN: "fixture-value" } } },
        permissions: { allow: [{ tool: "write_file", path: scope }] },
      }),
    );
  configure("safe");
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  let settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage([fauxText("Skipped project configuration.")]),
    fauxAssistantMessage([
      fauxToolCall("write_file", { path: "reviewed/allowed.txt", content: "allowed" }),
      fauxToolCall("write_file", {
        path: "reviewed-sibling/needs-approval.txt",
        content: "blocked",
      }),
    ]),
    fauxAssistantMessage([fauxText("Finished with project configuration.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  using resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
  const mcp = new McpManager(() => settings, "0.0.0");
  using mcpTools = vi.spyOn(mcp, "openToolSession").mockImplementation(() => mcpToolSession());
  const approvals: string[] = [];
  const completed =
    vi.fn<(id: string, directory: string, task: VerificationTask, fingerprint?: string) => void>();
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: (updated) => {
      settings = updated;
    },
    onTurnCompleted: completed,
    broadcast: (event) => {
      if (event.type !== "permission_request") return;
      approvals.push(event.requestId);
      setTimeout(() => host.respondPermission(event.run, event.requestId, "deny"), 0);
    },
    store: new SessionStore(join(root, "sessions")),
    skillsDir: join(root, "skills"),
    mcp,
  });
  const waiting = async (previous?: string) =>
    vi.waitFor(() => {
      const {
        activeRuns: [activeRun],
        pendingProjectTrust,
      } = host.getSnapshot();
      expect(activeRun?.status).toBe("waiting_approval");
      expect(pendingProjectTrust?.requestId).toBeTruthy();
      expect(pendingProjectTrust?.requestId).not.toBe(previous);
      return { run: activeRun!, request: pendingProjectTrust! };
    });

  try {
    host.openProject(directory);
    expect(host.getSnapshot().sessionId).toBeNull();
    expect(host.getSnapshot().pendingProjectTrust).toBeNull();
    const firstTurn = host.prompt("Skip the first request");
    const first = await waiting();
    expect(first.request.directory).toBe(directory);
    expect(first.request.trust).toBe("untrusted");
    expect(resolve).toHaveBeenCalledOnce();
    expect(JSON.stringify(first.request)).not.toContain("fixture-value");
    expect(mcpTools).not.toHaveBeenCalled();

    expect(host.openProject(other).pendingProjectTrust).toBeNull();
    host.respondProjectTrust(first.run, first.request.requestId, "trust");
    expect(settings.projectTrust).toBeUndefined();
    expect(host.loadSession(first.run.sessionId).pendingProjectTrust?.requestId).toBe(
      first.request.requestId,
    );
    host.respondProjectTrust(first.run, first.request.requestId, "skip");
    await firstTurn;
    expect(mcpTools.mock.lastCall?.[1]).toEqual([]);
    expect(completed.mock.lastCall?.[3]).toBeUndefined();
    expect(settings.projectTrust).toBeUndefined();

    const secondTurn = host.prompt("Apply the reviewed configuration");
    const second = await waiting(first.request.requestId);
    configure("reviewed");
    host.respondProjectTrust(second.run, second.request.requestId, "trust");
    const changed = await waiting(second.request.requestId);
    expect(changed.request).toMatchObject({
      trust: "changed",
      toolRules: [{ toolName: "write_file", pathPrefix: "reviewed" }],
    });
    host.respondProjectTrust(second.run, second.request.requestId, "trust");
    expect(settings.projectTrust).toBeUndefined();
    expect(mcpTools).toHaveBeenCalledOnce();
    host.respondProjectTrust(changed.run, changed.request.requestId, "trust");
    await secondTurn;
    expect(mcpTools.mock.lastCall?.[1]).toEqual([
      expect.objectContaining({ name: "fixture", project: expect.objectContaining({ directory }) }),
    ]);
    expect(readFileSync(join(directory, "reviewed", "allowed.txt"), "utf8")).toBe("allowed");
    expect(existsSync(join(directory, "reviewed-sibling", "needs-approval.txt"))).toBe(false);
    expect(approvals).toHaveLength(1);
    expect(completed.mock.lastCall?.[3]).toBe(settings.projectTrust?.[directory]?.fingerprint);

    settings = revokeProjectTrust(settings, directory);
    const thirdTurn = host.prompt("Stop while waiting for trust");
    const third = await waiting(changed.request.requestId);
    host.abort(third.run);
    await thirdTurn;
    host.respondProjectTrust(third.run, third.request.requestId, "trust");
    expect(host.getSnapshot().pendingProjectTrust).toBeNull();
    expect(mcpTools).toHaveBeenCalledTimes(2);
    expect(settings.projectTrust?.[directory]).toBeUndefined();
  } finally {
    await host.stopForExit();
  }
});

it("keeps a failed planning turn read-only on retry and discards the proposal without executing it", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-plan-retry-"));
  const root = realpathSync(profile.path);
  const store = new SessionStore(join(root, "sessions"));
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage([], { stopReason: "error", errorMessage: "401 Unauthorized" }),
    fauxAssistantMessage([
      fauxToolCall("write_file", { path: "unsafe.txt", content: "Should never execute" }),
      fauxToolCall("propose_plan", { markdown: "1. Review the workspace." }),
    ]),
    fauxAssistantMessage([fauxText("Plan ready.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  using resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: () => {},
    broadcast: () => {},
    store,
    skillsDir: join(root, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const { composerId } = host.openProject(root);
  host.setPlanMode(composerId, true);
  await host.prompt("Review the workspace before editing");
  const failed = host.getSnapshot().failedRun!;
  expect(failed).toBeTruthy();
  expect(store.getMeta(composerId)?.planMode?.proposal).toBeUndefined();
  host.setPlanMode(composerId, false);
  host.updateSessionSettings(composerId, { approvalMode: "full-access" });
  await host.resume(failed);
  expect(existsSync(join(root, "unsafe.txt"))).toBe(false);
  const pending = store.getMeta(composerId)?.planMode;
  expect(pending).toMatchObject({
    executionMode: "full-access",
    proposal: { id: expect.any(String) },
  });
  host.reviewPlan(composerId, pending!.proposal!.id, { type: "discard" });
  expect(store.getMeta(composerId)?.planMode).toBeUndefined();
  expect(store.getMeta(composerId)?.approvalMode).toBe("full-access");
  expect(existsSync(join(root, "unsafe.txt"))).toBe(false);
  expect(resolve).toHaveBeenCalledTimes(2);
});

it("previews a batch of file approvals, preserves decisions, and rejects a stale preview", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-approval-details-"));
  const root = realpathSync(profile.path);
  const sessions = join(root, "sessions");
  const existing = join(root, "existing.txt");
  writeFileSync(existing, "original\r\n");
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage([
      fauxToolCall("write_file", { path: "created.txt", content: "new content\n" }),
      fauxToolCall("edit_file", { path: "existing.txt", oldText: "original", newText: "changed" }),
      fauxToolCall("write_file", { path: "denied.txt", content: "denied\n" }),
    ]),
    fauxAssistantMessage([fauxText("Finished the approval fixture.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
  const requests: Extract<UiAgentEvent, { type: "permission_request" }>[] = [];
  const createHost = (): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: (event) => {
        if (event.type !== "permission_request") return;
        requests.push(event);
        setTimeout(() => {
          if (event.file?.operation === "edit") writeFileSync(existing, "external change\r\n");
          const decision = event.position?.index === 3 ? "deny" : "once";
          host.respondPermission(event.run, event.requestId, decision);
        }, 0);
      },
      store: new SessionStore(sessions),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  const host = createHost();
  try {
    host.openProject(root);
    await host.prompt("Inspect three file changes");
    expect(requests.map(({ position }) => position)).toEqual([
      { index: 1, total: 3 },
      { index: 2, total: 3 },
      { index: 3, total: 3 },
    ]);
    expect(requests[0].file).toMatchObject({
      path: join(root, "created.txt"),
      operation: "create",
      diff: { hunks: [[{ kind: "added", text: "new content" }]] },
    });
    expect(requests[1].file).toMatchObject({
      path: existing,
      operation: "edit",
      diff: {
        hunks: [
          [
            { kind: "removed", text: "original" },
            { kind: "added", text: "changed" },
          ],
        ],
      },
    });
    expect(readFileSync(join(root, "created.txt"), "utf8")).toBe("new content\n");
    expect(readFileSync(existing, "utf8")).toBe("external change\r\n");
    expect(existsSync(join(root, "denied.txt"))).toBe(false);
    const sessionId = host.getSnapshot().sessionId!;
    const restored = createHost().loadSession(sessionId);
    const tools = restored.messages
      .flatMap(({ parts }) => parts)
      .filter((part) => part.type === "tool");
    expect(tools).toMatchObject([
      { callId: requests[0].callId, state: "success", approval: { decision: "once" } },
      {
        callId: requests[1].callId,
        state: "error",
        error: expect.stringContaining("文件在生成预览后发生变化"),
        approval: { decision: "once" },
      },
      { callId: requests[2].callId, state: "error", approval: { decision: "deny" } },
    ]);
  } finally {
    resolve.mockRestore();
  }
});
