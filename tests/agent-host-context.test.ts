// @env node
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
} from "@earendil-works/pi-ai";
import { obj } from "@earendil-works/pi-schema";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { loadProjectInstructions } from "../src/main/agent-host/project-instructions";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import { MENTION_CONTEXT_HEADING } from "../src/shared/constants";
import type { ComposerDraft, UiAgentEvent } from "../src/shared/contract";
import { promptFromDraft } from "../src/shared/mentions";
import { mcpToolSession } from "./agent-host-fixture";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

it("declares the current MCP tools on the first request and refreshes a resumed prompt", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pi-agent-host-"));
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = { providers: [provider], activeProviderId: provider.id };
  const mcp = new McpManager(() => settings, "0.0.0");
  const externalTool: AgentTool = {
    name: "mcp_fixture_echo",
    description: "A test MCP tool",
    label: "Fixture echo",
    parameters: obj({}),
    execute: async () => ({ content: [], details: undefined }),
  };
  vi.spyOn(mcp, "openToolSession")
    .mockReturnValueOnce(mcpToolSession(Promise.resolve([externalTool])))
    .mockReturnValueOnce(mcpToolSession());
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    store: new SessionStore(join(profile.path, "sessions")),
    skillsDir: join(profile.path, "skills"),
    mcp,
  });
  const original = models.resolveModel(provider, undefined);
  const requests: { tools: string[]; prompt: string }[] = [];
  const resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: original.model,
    streamFn: (model, context, options) => {
      const generated = fixtureTitle(context);
      if (generated) return generated;
      requests.push({
        tools: getCurrentTools(context.messages).map((tool) => tool.name),
        prompt: getCurrentSystemPrompt(context.messages),
      });
      return original.streamFn(model, context, options);
    },
  });

  try {
    await host.prompt("First reply");
    settings.persona = "An updated instruction for the same chat";
    await host.prompt("Second reply");
    expect(requests).toHaveLength(2);
    expect(requests[0].tools).toContain(externalTool.name);
    expect(requests[1].tools).toContain("update_plan");
    expect(requests[1].tools).not.toContain(externalTool.name);
    expect(requests[1].prompt).toContain(settings.persona);
  } finally {
    resolveModel.mockRestore();
  }
});

it("rebuilds the cached model after capability edits for the same saved model", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-capability-host-"));
  const settings: Settings = {
    activeProviderId: "demo",
    providers: [
      {
        id: "demo",
        kind: "faux",
        name: "Demo",
        modelId: "faux-default",
        models: [{ id: "faux-default", name: "Demo" }],
      },
    ],
  };
  const provider = settings.providers[0];
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(settings: Settings) => void>(),
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    store: new SessionStore(join(profile.path, "sessions")),
    skillsDir: join(profile.path, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  await host.prompt("First request");
  const selection = host.getSnapshot();
  expect(selection.contextWindow).toBe(128_000);
  provider.models = [
    {
      id: "faux-default",
      name: "Demo",
      overrides: { contextWindow: 8192, maxTokens: 1024, supportsImages: false },
    },
  ];
  expect(host.getSnapshot().contextWindow).toBe(8192);
  const run = host.prompt("Second request");
  expect(host.getSnapshot().activeRuns[0]?.modelCapabilities).toMatchObject({
    contextWindow: 8192,
    maxTokens: 1024,
    supportsImages: false,
  });
  await run;
  expect(host.getSnapshot().messages.filter((message) => message.role === "user")).toHaveLength(2);
});

it("loads the selected project's instructions ahead of personalization and skills", async ({
  onTestFinished,
  signal,
}) => {
  const profile = mkdtempDisposableSync(join(tmpdir(), "pilot-project-instructions-"));
  onTestFinished(() => profile.remove());
  const root = realpathSync(profile.path);
  const alpha = join(root, "alpha");
  const beta = join(root, "beta");
  const skillsDir = join(root, "skills");
  mkdirSync(alpha);
  mkdirSync(beta);
  mkdirSync(join(skillsDir, "review"), { recursive: true });
  const fileA = join(alpha, "AGENTS.md");
  const fileB = join(beta, "CLAUDE.md");
  writeFileSync(fileA, "ALPHA_PROJECT_GUIDANCE");
  writeFileSync(join(alpha, "CLAUDE.md"), "ALPHA_FALLBACK_GUIDANCE");
  writeFileSync(fileB, "BETA_PROJECT_GUIDANCE");
  writeFileSync(
    join(skillsDir, "review", "SKILL.md"),
    "---\nname: Review\ndescription: REVIEW_DESCRIPTION\n---\nSKILL_GUIDANCE",
  );
  const projectSkill = join(alpha, ".agents", "skills", "checklist");
  mkdirSync(projectSkill, { recursive: true });
  writeFileSync(join(projectSkill, "SKILL.md"), "---\nname: Checklist\n---\nALPHA_SKILL_BODY");
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    workingDirectory: alpha,
    persona: "GLOBAL_GUIDANCE",
    skillsEnabled: ["review"],
  };
  const store = new SessionStore(join(root, "sessions"));
  const a = store.create(alpha);
  const b = store.create(beta);
  const unlinked = store.create();
  store.setPersonaOverride(a.id, "ALPHA_CHAT_GUIDANCE");
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    store,
    skillsDir,
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const faux = fauxProvider({});
  faux.appendResponses(
    ["Alpha reply", "Beta reply", "Updated reply", "Legacy reply"].map((reply) =>
      fauxAssistantMessage([fauxText(reply)]),
    ),
  );
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const prompts: string[] = [];
  const resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) => {
      const generated = fixtureTitle(context);
      if (generated) return generated;
      prompts.push(getCurrentSystemPrompt(context.messages));
      return catalog.streamSimple(model, context, options);
    },
  });
  // A timed-out test can keep running after Vitest starts the next test.
  onTestFinished(async () => {
    try {
      await host.stopForExit();
    } finally {
      resolveModel.mockRestore();
    }
  });
  const prompt = async (message: string): Promise<void> => {
    await host.prompt(message);
    signal.throwIfAborted();
  };

  host.loadSession(a.id);
  const running = prompt("Hello from Alpha");
  expect(host.getInstructionSources(a.id)).toEqual({
    project: { status: "loaded", path: fileA },
    personalization: "session",
    enabledSkills: ["Review", "Checklist"],
    running: true,
  });
  await running;
  expect(prompts[0]).toMatch(
    /ALPHA_PROJECT_GUIDANCE[\s\S]*ALPHA_CHAT_GUIDANCE[\s\S]*REVIEW_DESCRIPTION/,
  );
  expect(prompts[0]).toContain(".agents/skills/checklist");
  expect(prompts[0]).not.toMatch(
    /ALPHA_FALLBACK_GUIDANCE|BETA_PROJECT_GUIDANCE|GLOBAL_GUIDANCE|SKILL_GUIDANCE|ALPHA_SKILL_BODY/,
  );
  expect(JSON.stringify(store.load(a.id))).not.toContain("ALPHA_PROJECT_GUIDANCE");

  host.loadSession(b.id);
  expect(() => host.getInstructionSources(a.id)).toThrow("会话已切换");
  expect(host.getInstructionSources(b.id)).toMatchObject({
    project: { status: "loaded", path: fileB },
    personalization: "global",
    running: false,
  });
  await prompt("Hello from Beta");
  expect(prompts[1]).toMatch(
    /BETA_PROJECT_GUIDANCE[\s\S]*GLOBAL_GUIDANCE[\s\S]*REVIEW_DESCRIPTION/,
  );
  expect(prompts[1]).not.toMatch(/ALPHA_PROJECT_GUIDANCE|Checklist/);

  writeFileSync(fileB, "UPDATED_BETA_GUIDANCE");
  await prompt("Read updated instructions");
  expect(prompts[2]).toContain("UPDATED_BETA_GUIDANCE");
  expect(prompts[2]).not.toContain("BETA_PROJECT_GUIDANCE");

  host.loadSession(unlinked.id);
  expect(host.getInstructionSources(unlinked.id).project).toEqual({ status: "unlinked" });
  await prompt("Legacy chat");
  expect(prompts[3]).not.toContain("ALPHA_PROJECT_GUIDANCE");
  expect(prompts[3]).toContain("GLOBAL_GUIDANCE");
});

it("loads only the selected instruction file and reports an unusable first choice", () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-instruction-files-"));
  const root = realpathSync(profile.path);
  const agents = join(root, "AGENTS.md");
  const claude = join(root, "CLAUDE.md");
  expect(loadProjectInstructions(root)).toEqual({ source: { path: agents, status: "missing" } });
  writeFileSync(claude, "Fallback guidance");
  expect(loadProjectInstructions(root)).toEqual({
    source: { path: claude, status: "loaded" },
    body: "Fallback guidance",
  });
  writeFileSync(agents, " \n");
  expect(loadProjectInstructions(root)).toEqual({ source: { path: agents, status: "empty" } });
  writeFileSync(agents, Buffer.from([0xff]));
  expect(loadProjectInstructions(root)).toEqual({
    source: { path: agents, status: "unavailable" },
  });
});

it("scopes project instructions to references and tool targets before a file write is approved", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-instruction-scopes-"));
  const root = realpathSync(profile.path);
  const project = join(root, "project");
  const outside = join(root, "outside");
  for (const path of ["features/editor", "notes", "ops", "unrelated"])
    mkdirSync(join(project, path), { recursive: true });
  mkdirSync(outside);
  symlinkSync(outside, join(project, "outside-link"), "junction");
  for (const [path, body] of Object.entries({
    "AGENTS.md": "ROOT_GUIDANCE",
    "features/CLAUDE.md": "FEATURE_GUIDANCE",
    "features/editor/AGENTS.md": "EDITOR_GUIDANCE",
    "features/editor/CLAUDE.md": "SHADOWED_GUIDANCE",
    "features/editor/note.txt": "Editor notes",
    "notes/AGENTS.md": "NOTES_GUIDANCE",
    "notes/input.txt": "Input from the notes folder",
    "ops/AGENTS.md": "OPS_GUIDANCE",
    "unrelated/AGENTS.md": "UNRELATED_GUIDANCE",
  }))
    writeFileSync(join(project, path), body);
  writeFileSync(join(outside, "AGENTS.md"), "OUTSIDE_GUIDANCE");

  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    persona: "PERSONAL_GUIDANCE",
  };
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  const target = "ops/output.txt";
  faux.appendResponses([
    fauxAssistantMessage([
      fauxToolCall("read_file", { path: "notes/input.txt" }),
      fauxToolCall("read_file", { path: "outside-link/AGENTS.md" }),
      fauxToolCall("write_file", { path: target, content: "First attempt" }),
    ]),
    fauxAssistantMessage([fauxToolCall("write_file", { path: target, content: "Reviewed" })]),
    fauxAssistantMessage([fauxText("Done.")]),
    fauxAssistantMessage([fauxText("A separate task.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const requests: { system: string; results: string[] }[] = [];
  using resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) => {
      const generated = fixtureTitle(context);
      if (generated) return generated;
      requests.push({
        system: getCurrentSystemPrompt(context.messages),
        results: context.messages.flatMap((message) =>
          message.role === "toolResult"
            ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : []))
            : [],
        ),
      });
      return catalog.streamSimple(model, context, options);
    },
  });
  const approvedOnRequest: number[] = [];
  const openHost = (): AgentHost => {
    const host = new AgentHost({
      getSettings: () => settings,
      saveSettings: () => {},
      broadcast: (event) => {
        if (event.type !== "permission_request") return;
        approvedOnRequest.push(requests.length);
        setTimeout(() => host.respondPermission(event.run, event.requestId, "once"), 0);
      },
      store: new SessionStore(join(root, "sessions")),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
    return host;
  };
  const host = openHost();
  const { composerId } = host.openProject(project);
  const draft: ComposerDraft = [
    "Implement the change described in ",
    {
      type: "file",
      id: "features/editor/note.txt",
      label: "note.txt",
      meta: { workingDirectory: project },
    },
  ];
  host.saveSessionDraft(composerId, draft);
  const editorScopes = [
    {
      directory: "features/editor",
      source: { path: join(project, "features/editor/AGENTS.md"), status: "loaded" },
    },
    {
      directory: "features",
      source: { path: join(project, "features/CLAUDE.md"), status: "loaded" },
    },
  ];
  expect(host.getInstructionSources(composerId).scopedProject).toEqual(editorScopes);
  expect(host.getSnapshot().sessionId).toBeNull();
  const running = host.prompt(promptFromDraft(draft), composerId, project);
  expect(host.getInstructionSources(composerId)).toMatchObject({
    scopedProject: editorScopes,
    running: true,
  });
  await running;

  expect(requests).toHaveLength(3);
  expect(requests[0].system).toMatch(
    /EDITOR_GUIDANCE[\s\S]*FEATURE_GUIDANCE[\s\S]*ROOT_GUIDANCE[\s\S]*PERSONAL_GUIDANCE/,
  );
  expect(requests[0].system).not.toMatch(/NOTES_GUIDANCE|OPS_GUIDANCE/);
  expect(requests[1].system).toContain("NOTES_GUIDANCE");
  expect(requests[1].system).toContain("OPS_GUIDANCE");
  expect(requests[1].results.join("\n")).toContain("Input from the notes folder");
  expect(requests[1].results.join("\n")).toContain("请按这些指令检查并重试文件操作");
  expect(JSON.stringify(requests)).not.toMatch(
    /OUTSIDE_GUIDANCE|SHADOWED_GUIDANCE|UNRELATED_GUIDANCE/,
  );
  expect(approvedOnRequest).toEqual([2]);
  expect(readFileSync(join(project, target), "utf8")).toBe("Reviewed");

  const reopened = openHost();
  reopened.loadSession(composerId);
  expect(
    reopened.getInstructionSources(composerId).scopedProject?.map(({ directory }) => directory),
  ).toEqual(["features/editor", "features", "notes", "ops"]);
  await reopened.prompt("A separate task with no target path");
  expect(requests[3].system).toContain("ROOT_GUIDANCE");
  expect(requests[3].system).not.toMatch(
    /EDITOR_GUIDANCE|FEATURE_GUIDANCE|NOTES_GUIDANCE|OPS_GUIDANCE/,
  );
  expect(resolve).toHaveBeenCalledTimes(2);
});

it("reads an explicitly selected disabled skill only during the selected task", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-slash-skill-"));
  const skillsDir = join(profile.path, "skills");
  const reviewDir = join(skillsDir, "review");
  const instruction = "Review each heading in order.";
  mkdirSync(reviewDir, { recursive: true });
  writeFileSync(join(reviewDir, "SKILL.md"), `---\nname: Review\n---\n${instruction}`);

  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    skillsEnabled: [],
  };
  const store = new SessionStore(join(profile.path, "sessions"));
  const saveSettings = vi.fn<(value: Settings) => void>();
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings,
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    store,
    skillsDir,
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const read = fauxAssistantMessage([fauxToolCall("read_skill", { skillId: "review" })], {
    stopReason: "toolUse",
  });
  faux.appendResponses([
    read,
    fauxAssistantMessage([fauxText("I read the skill.")]),
    read,
    fauxAssistantMessage([fauxText("The skill was unavailable.")]),
    fauxAssistantMessage([fauxText("The skill is enabled.")]),
  ]);
  const requests: { system: string; last: string }[] = [];
  const resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: (model, context, options) => {
      const generated = fixtureTitle(context);
      if (generated) return generated;
      requests.push({
        system: getCurrentSystemPrompt(context.messages),
        last: JSON.stringify(context.messages.at(-1)),
      });
      return catalog.streamSimple(model, context, options);
    },
  });
  const prompt = {
    text: "Check this with @[skill:review]",
    mentions: [{ type: "skill", id: "review", label: "Review", meta: { description: "" } }],
  } as const;
  const invokeSkill = async (): Promise<void> => {
    await host.prompt({ ...prompt, mentions: [...prompt.mentions] });
  };

  try {
    await invokeSkill();
    await host.prompt("An ordinary message");
    expect(requests).toHaveLength(4);
    expect(requests[0].last).toContain("Skills selected for this request");
    expect(requests[0].last).not.toContain(instruction);
    expect(requests[1].last).toContain(instruction);
    expect(requests[2].system).not.toContain("Available skills");
    expect(requests[3].last).toContain("所选技能已不可用");
    const saved = store.load(host.getSnapshot().sessionId!);
    expect(saved.find((entry) => entry.role === "toolResult")).toMatchObject({
      toolName: "read_skill",
    });
    expect(host.getSnapshot().settings.skillsEnabled).toEqual([]);
    expect(saveSettings).not.toHaveBeenCalled();

    settings.skillsEnabled = ["review"];
    await invokeSkill();
    expect(requests[4].system).toContain("Available skills");
    expect(requests[4].system).not.toContain(instruction);
    expect(requests[4].last).not.toContain("Skills selected for this request");
  } finally {
    resolveModel.mockRestore();
  }
});

it("sends mention context to the provider and restores the same user parts from disk", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-referenced-message-"));
  const root = realpathSync(fixture.path);
  writeFileSync(join(root, "example file.txt"), "sample\r\nsecond line");
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    workingDirectory: root,
  };
  const store = new SessionStore(join(root, "sessions"));
  const broadcast = vi.fn<(event: UiAgentEvent) => void>();
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast,
    store,
    skillsDir: join(root, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const original = models.resolveModel(provider, undefined);
  const requests: string[] = [];
  const resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: original.model,
    streamFn: (model, context, options) => {
      const generated = fixtureTitle(context);
      if (generated) return generated;
      requests.push(JSON.stringify(context.messages));
      return original.streamFn(model, context, options);
    },
  });
  const text = "Review @[line:example file.txt:2].";
  try {
    await host.prompt({
      text,
      mentions: [
        {
          type: "file",
          id: "example file.txt",
          label: "example file.txt:2",
          offset: "Review ".length,
          meta: { workingDirectory: root, line: 2 },
        },
      ],
    });
    const snapshot = host.getSnapshot();
    const id = snapshot.sessionId!;
    const parts = [
      { type: "text", text: "Review " },
      {
        type: "mention",
        kind: "file",
        id: "example file.txt",
        label: "example file.txt:2",
        line: 2,
        workingDirectory: root,
      },
      { type: "text", text: "." },
    ];
    expect(
      broadcast.mock.calls.find(([event]) => event.type === "user_message")?.[0],
    ).toMatchObject({
      message: { role: "user", parts },
    });
    expect(requests[0]).toContain(MENTION_CONTEXT_HEADING);
    expect(requests[0]).toContain('File \\"example file.txt\\" line 2');
    expect(requests[0]).not.toContain("pilotReference");
    expect(store.load(id).find(({ role }) => role === "user")).toMatchObject({ content: text });
    expect((await host.loadSession(id)).messages[0].parts).toEqual(parts);
    const copied = host.copySession(id);
    expect(copied.split("\n\n")[0]).toBe("【用户】Review @example file.txt:2.");
  } finally {
    resolveModel.mockRestore();
  }
});
