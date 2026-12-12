// @env node
import { execFileSync } from "node:child_process";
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
} from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import { toUiMessages } from "../src/main/agent-host/transcript-messages";
import type { Settings } from "../src/main/settings/types";
import type { UiAgentEvent } from "../src/shared/contract";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

it("streams and restores a timed trace and reverts a recorded workspace edit", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-reply-trace-"));
  const root = realpathSync(fixture.path);
  const file = join(root, "pilot-demo.txt");
  const original = "Original workspace content\r\n";
  writeFileSync(file, original);
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    approvalMode: "full-access",
    workingDirectory: root,
  };
  const events: UiAgentEvent[] = [];
  const host = new AgentHost({
    getSettings: () => settings,
    saveSettings: vi.fn<(value: Settings) => void>(),
    broadcast: (event) => {
      events.push(event);
    },
    store: new SessionStore(join(root, "sessions")),
    skillsDir: join(root, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });

  await host.prompt("演示");
  const types = events.map(({ type }) => type);
  expect(types.indexOf("thinking_end")).toBeGreaterThan(types.indexOf("thinking_delta"));
  expect(types.indexOf("tool_start")).toBeGreaterThan(types.indexOf("tool_call"));
  expect(types.indexOf("file_change")).toBeGreaterThan(types.indexOf("tool_end"));
  const snapshot = host.getSnapshot();
  const sessionId = snapshot.sessionId;
  const changeEvent = events.find((event) => event.type === "file_change");
  if (!sessionId || !changeEvent) throw new Error("Missing file change");
  const starts = events.filter((event) => event.type === "assistant_start");
  const ends = events.filter((event) => event.type === "assistant_end");
  expect(ends.length).toBeGreaterThan(1);
  expect(starts).toHaveLength(ends.length);
  for (const [index, end] of ends.entries()) {
    expect(end.id).toBe(starts[index].id);
    expect(end.timing).toMatchObject(starts[index].timing);
    expect(end.timing.runId).toBe(end.run.runId);
    expect(end.timing.endedAt).toBeGreaterThanOrEqual(end.timing.startedAt);
  }
  const saved = new SessionStore(join(root, "sessions")).load(sessionId);
  const savedTiming = toUiMessages(saved, "s")
    .filter((message) => message.role === "assistant")
    .map((message) => message.timing);
  expect(savedTiming).toEqual(ends.map((end) => end.timing));
  const { change } = changeEvent;
  expect(change.path).toBe("pilot-demo.txt");
  expect(host.getFileDiff(sessionId, change.id).hunks[0]).toEqual(
    expect.arrayContaining([{ kind: "removed", before: 1, text: original.trim() }]),
  );
  expect(JSON.stringify(snapshot.messages)).not.toContain(original.trim());
  const restored = await host.loadSession(sessionId);
  const parts = restored.messages.flatMap((message) => message.parts);
  expect(parts.find((part) => part.type === "thinking")).toMatchObject({
    durationMs: expect.any(Number),
  });
  expect(parts.find((part) => part.type === "tool")).toMatchObject({
    state: "success",
    fileChange: change,
  });
  settings.workingDirectory = join(root, "sessions");
  host.undoFileChange(sessionId, change.id);
  expect(readFileSync(file, "utf8")).toBe(original);
  expect(
    (await host.loadSession(sessionId)).messages
      .flatMap((message) => message.parts)
      .find((part) => part.type === "tool"),
  ).toMatchObject({ fileChange: { reverted: true } });
});

it("reviews built-in tools and shell changes against the run's original Git index and worktree", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-agent-git-"));
  const root = realpathSync(fixture.path);
  const project = join(root, "project");
  mkdirSync(project);
  const git = (...args: string[]): string =>
    execFileSync("git", ["--no-optional-locks", ...args], {
      cwd: project,
      encoding: "utf8",
      windowsHide: true,
    }).trimEnd();
  const write = (path: string, text: string): void => writeFileSync(join(project, path), text);
  const read = (path: string): string => readFileSync(join(project, path), "utf8");
  git("init", "-q");
  git("config", "core.autocrlf", "false");
  write("dual.txt", "base\n");
  write("delete.txt", "delete this file\n");
  write("move.txt", "move this file\n");
  write("untouched.txt", "base text\n");
  write("shell.txt", "base text\n");
  git("add", ".");
  git(
    "-c",
    "user.name=Pilot",
    "-c",
    "user.email=pilot@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "Git test fixture",
  );
  write("dual.txt", "user staged\n");
  git("add", "dual.txt");
  const indexPath = join(project, ".git", "index");
  const originalIndex = readFileSync(indexPath);
  write("dual.txt", "user staged\nuser unstaged\n");
  write("untouched.txt", "user unstaged only\n");
  write("user note.txt", "user untracked\n");

  const command =
    process.platform === "win32"
      ? "$ErrorActionPreference = 'Stop'\nMove-Item -LiteralPath move.txt -Destination 'moved file.txt'\nRemove-Item -LiteralPath delete.txt\nSet-Content -LiteralPath shell.txt -Value 'command edit'"
      : "mv move.txt 'moved file.txt' && rm delete.txt && printf 'command edit\\n' > shell.txt";
  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage(
      [
        fauxToolCall("edit_file", {
          path: "dual.txt",
          oldText: "user unstaged\n",
          newText: "user unstaged\ntask edit\n",
        }),
        fauxToolCall("write_file", { path: "tool.txt", content: "task addition\n" }),
        fauxToolCall("bash", { command }),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("Reviewed the project.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    approvalMode: "full-access",
  };
  const sessions = join(root, "sessions");
  const events: UiAgentEvent[] = [];
  const firstTool = Promise.withResolvers<void>();
  const modelFinishing = Promise.withResolvers<void>();
  // Keep the run open after its tools so the live and persisted views can be checked separately.
  const resolveModel = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: async (model, context, options) => {
      const generated = fixtureTitle(context);
      if (generated) return generated;
      if (context.messages.at(-1)?.role === "toolResult") await modelFinishing.promise;
      return catalog.streamSimple(model, context, options);
    },
  });
  const createHost = (): AgentHost =>
    new AgentHost({
      getSettings: () => settings,
      saveSettings: vi.fn<(value: Settings) => void>(),
      broadcast: (event) => {
        events.push(event);
        if (event.type === "tool_end") firstTool.resolve();
      },
      store: new SessionStore(sessions),
      skillsDir: join(root, "skills"),
      mcp: new McpManager(() => settings, "0.0.0"),
    });
  const host = createHost();
  const { composerId } = host.openProject(project);

  try {
    const baseline = await host.getGitChanges(composerId);
    expect(baseline).toMatchObject({
      phase: "workspace",
      changes: [
        { path: "dual.txt", area: "staged", kind: "modified", origin: "existing" },
        { path: "dual.txt", area: "unstaged", kind: "modified", origin: "existing" },
        { path: "untouched.txt", area: "unstaged", kind: "modified", origin: "existing" },
        { path: "user note.txt", area: "untracked", kind: "added", origin: "existing" },
      ],
    });
    const running = host.prompt("Edit this project", composerId);
    try {
      await Promise.race([firstTool.promise, running]);
      expect(new SessionStore(sessions).checkpoint(composerId)?.gitBaseline).toMatchObject({
        root: realpathSync.native(project),
        entries: expect.arrayContaining([
          expect.objectContaining({
            path: "user note.txt",
            area: "untracked",
            fingerprint: expect.any(String),
          }),
          expect.objectContaining({
            path: "dual.txt",
            area: "staged",
            fingerprint: expect.any(String),
          }),
        ]),
      });
      expect(await host.getGitChanges(composerId)).toMatchObject({ phase: "running" });
    } finally {
      modelFinishing.resolve();
      await running;
    }
    const finished = await host.getGitChanges(composerId);
    expect(finished).toMatchObject({
      phase: "finished",
      changes: [
        { path: "delete.txt", area: "unstaged", kind: "deleted", origin: "task" },
        { path: "dual.txt", area: "staged", kind: "modified", origin: "existing" },
        { path: "dual.txt", area: "unstaged", kind: "modified", origin: "mixed" },
        {
          path: "moved file.txt",
          previousPath: "move.txt",
          area: "unstaged",
          kind: "renamed",
          origin: "task",
        },
        { path: "shell.txt", area: "unstaged", kind: "modified", origin: "task" },
        { path: "tool.txt", area: "untracked", kind: "added", origin: "task" },
        { path: "untouched.txt", area: "unstaged", kind: "modified", origin: "existing" },
        { path: "user note.txt", area: "untracked", kind: "added", origin: "existing" },
      ],
    });
    expect(events.filter((event) => event.type === "tool_end").map(({ state }) => state)).toEqual([
      "success",
      "success",
      "success",
    ]);
    expect(readFileSync(indexPath)).toEqual(originalIndex);
    expect(git("show", ":dual.txt")).toBe("user staged");
    expect(read("dual.txt")).toBe("user staged\nuser unstaged\ntask edit\n");
    expect(read("untouched.txt")).toBe("user unstaged only\n");
    expect(read("user note.txt")).toBe("user untracked\n");
    expect(read("moved file.txt")).toBe("move this file\n");
    expect(existsSync(join(project, "delete.txt"))).toBe(false);

    write("after task.txt", "subsequent user edit\n");
    const restarted = createHost();
    restarted.loadSession(composerId);
    expect(await restarted.getGitChanges(composerId)).toEqual(finished);
    const another = restarted.newSession();
    await expect(restarted.getGitChanges(composerId)).rejects.toThrow("会话已切换");
    expect(await restarted.getGitChanges(another.composerId)).toMatchObject({ phase: "workspace" });
  } finally {
    resolveModel.mockRestore();
  }
}, 20_000);
