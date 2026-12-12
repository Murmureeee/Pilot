// @env node
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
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
import { expect, it, vi, type MockInstance } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import { prepareMessageRollback } from "../src/main/agent-host/message-rollback";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { RunCheckpoint } from "../src/main/agent-host/types";
import type { Settings } from "../src/main/settings/types";
import * as storage from "../src/main/storage-format";
import { mentionToken } from "../src/shared/mentions";
import { fixtureTitle } from "./model-fixture";

vi.mock("electron", () => ({ safeStorage: {} }));

const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
const settings: Settings = {
  providers: [provider],
  activeProviderId: provider.id,
  approvalMode: "full-access",
};

function hostFor(root: string, configuration: Settings = settings): AgentHost {
  return new AgentHost({
    store: new SessionStore(join(root, "sessions")),
    getSettings: () => configuration,
    saveSettings: () => {},
    broadcast: () => {},
    skillsDir: join(root, "skills"),
    mcp: new McpManager(() => configuration, "0.0.0"),
  });
}

function useFixtureModel(
  responses: ReturnType<typeof fauxAssistantMessage>[],
): MockInstance<typeof models.resolveModel> {
  const fake = fauxProvider({ tokensPerSecond: 100_000 });
  fake.appendResponses(responses);
  const catalog = createModels();
  catalog.setProvider(fake.provider);
  return vi.spyOn(models, "resolveModel").mockReturnValue({
    model: fake.getModel()!,
    streamFn: (model, context, options) =>
      fixtureTitle(context) ?? catalog.streamSimple(model, context, options),
  });
}

it("uses the chosen message boundary for branch, edit, and retry while preserving the original chat", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-message-branch-"));
  const root = realpathSync(fixture.path);
  const directory = join(root, "project");
  mkdirSync(directory);
  writeFileSync(join(directory, "notes.txt"), "Notes\n");
  using model = useFixtureModel([
    fauxAssistantMessage([fauxText("First reply")]),
    fauxAssistantMessage([fauxText("Original second reply")]),
    fauxAssistantMessage([fauxText("Retried reply")]),
  ]);
  const host = hostFor(root);
  host.openProject(directory);
  await host.prompt("First message");
  const mention = {
    type: "file",
    id: "notes.txt",
    label: "Notes",
    meta: { workingDirectory: directory },
  } as const;
  await host.prompt({ text: "Read " + mentionToken(mention), mentions: [mention] });
  const original = host.getSnapshot();
  const id = original.sessionId!;
  const branch = host.branchMessage(id, original.messages[2].id, "fork");
  expect(branch.sessionId).not.toBe(id);
  expect(branch.messages).toEqual(original.messages.slice(0, 3));
  expect(branch.composerDraft).toEqual([]);

  host.loadSession(id);
  const edit = host.branchMessage(id, original.messages[2].id, "edit");
  expect(edit.messages).toEqual(original.messages.slice(0, 2));
  expect(edit.composerDraft).toEqual(["Read ", mention]);
  host.loadSession(id);
  host.branchMessage(id, original.messages[3].id, "retry");
  await vi.waitFor(() => {
    expect(host.getSnapshot().activeRuns).toEqual([]);
    expect(host.getSnapshot().messages.at(-1)?.parts).toContainEqual({
      type: "text",
      text: "Retried reply",
    });
  });
  expect(host.getSnapshot().messages[2].parts).toEqual(original.messages[2].parts);
  expect(host.getSnapshot().composerDraft).toEqual([]);
  expect(host.loadSession(id).messages).toEqual(original.messages);
  expect(model).toHaveBeenCalled();
});

it("keeps original image data in forks, edits and retries after displaying a thumbnail", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-image-branch-"));
  const root = realpathSync(fixture.path);
  using model = useFixtureModel([
    fauxAssistantMessage([fauxText("First reply")]),
    fauxAssistantMessage([fauxText("Second reply")]),
    fauxAssistantMessage([fauxText("Retried reply")]),
  ]);
  const host = hostFor(root, {
    ...settings,
    providers: [
      {
        ...provider,
        models: [{ id: provider.modelId, name: "Vision", overrides: { supportsImages: true } }],
      },
    ],
  });
  const image = {
    type: "image",
    name: "original.png",
    mimeType: "image/png",
    data: "iVBORw0KGgo=",
  } as const;
  host.openProject(root);
  await host.prompt({ text: "Look", mentions: [], images: [image] });
  await host.prompt("Follow up");
  const snapshot = host.getSnapshot();
  const id = snapshot.sessionId!;
  const [first, reply, next] = snapshot.messages;
  const part = first.parts.find((value) => value.type === "image");
  if (!part || !("digest" in part)) throw new Error("Missing historical image");
  await expect(host.readSessionThumbnail(id, part.digest, () => "AAAA")).resolves.toEqual({
    data: "AAAA",
    original: false,
  });
  const fork = host.branchMessage(id, next.id, "fork");
  expect(fork.sessionId).not.toBe(id);
  await expect(host.readSessionImage(id, part.digest)).resolves.toBeNull();
  await expect(host.readSessionThumbnail(id, part.digest, () => "BBBB")).resolves.toBeNull();
  await expect(host.readSessionImage(fork.sessionId!, part.digest)).resolves.toBe(image.data);
  host.loadSession(id);
  const edit = host.branchMessage(id, first.id, "edit");
  expect(edit.draftImages).toEqual([image]);
  host.loadSession(id);
  host.branchMessage(id, reply.id, "retry");
  await vi.waitFor(() => {
    const retried = host.getSnapshot();
    expect(retried.activeRuns).toEqual([]);
    expect(retried.messages.at(-1)?.parts).toContainEqual({ type: "text", text: "Retried reply" });
    expect(retried.messages[0].parts).toContainEqual(image);
  });
  expect(host.loadSession(id).messages).toEqual(snapshot.messages);
  expect(model).toHaveBeenCalled();
});

// Reopen disk images from both sides of the rename, without running catch or finally handlers.
function captureRewind(dir: string, id: string, destination: string): void {
  mkdirSync(destination, { recursive: true });
  for (const name of ["index.json", id + ".jsonl"]) {
    copyFileSync(join(dir, name), join(destination, name));
  }
}

async function rewindTextChat(
  root: string,
  scenario?: "fail-write" | "fail-index" | "legacy",
): Promise<string> {
  const dir = join(root, "sessions");
  const store = new SessionStore(dir);
  const { id } = store.create();
  const first = [
    { role: "user", content: "Keep", timestamp: 1 } as const,
    fauxAssistantMessage([fauxText("First reply")]),
  ];
  const messages = [
    ...first,
    { role: "user", content: "Remove", timestamp: 2 } as const,
    fauxAssistantMessage([fauxText("Last reply")]),
  ];
  const range = { workingDirectory: null, workspace: { kind: "unknown" } } as const;
  store.save(id, first, undefined, null, {
    task: { taskId: "first", agentRunId: "first-run" },
    result: "success",
    messageRange: { ...range, startIndex: 0 },
  });
  store.save(id, messages, undefined, null, {
    task: { taskId: "last", agentRunId: "last-run" },
    result: "stopped",
    messageRange: { ...range, startIndex: 2 },
    settings: { planMode: { executionMode: "standard", revisionError: "Keep on failure" } },
  });
  const file = join(dir, id + ".jsonl");
  if (scenario === "legacy") {
    writeFileSync(file, readFileSync(file, "utf8").split("\n").slice(1).join("\n"));
  }
  const host = hostFor(root);
  const original = host.loadSession(id);
  const preview = await host.previewMessageRollback(id, original.messages[1].id);
  expect(preview.files).toEqual([]);
  const originalText = readFileSync(file);
  const write = storage.writeStorageAtomic;
  using spy = vi.spyOn(storage, "writeStorageAtomic").mockImplementation((path, text, mode) => {
    if (path === file) {
      captureRewind(dir, id, join(root, "before"));
      if (scenario === "fail-write") throw new Error("transcript unavailable");
    }
    if (
      scenario === "fail-index" &&
      path === join(dir, "index.json") &&
      existsSync(join(root, "after"))
    )
      throw new Error("index unavailable");
    write(path, text, mode);
    if (path === file) captureRewind(dir, id, join(root, "after"));
  });
  const failed = scenario === "fail-write";
  const error = await host.applyMessageRollback(id, preview.token!).then(
    () => undefined,
    (cause: Error) => cause.message,
  );
  expect(error).toBe(failed ? "transcript unavailable" : undefined);
  expect(readFileSync(file).equals(originalText)).toBe(failed);
  expect(host.getSnapshot().messages).toEqual(original.messages.slice(0, failed ? 4 : 2));
  expect(spy).toHaveBeenCalled();
  return id;
}

it.each([undefined, "legacy", "fail-index"] as const)(
  "keeps the text rewind index and transcript together on either side of the atomic replacement (%s)",
  async (scenario) => {
    using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-text-rewind-"));
    const root = realpathSync(fixture.path);
    const id = await rewindTextChat(root, scenario);
    const saved = JSON.parse(readFileSync(join(root, "sessions", "index.json"), "utf8"));
    expect("pendingMessageRollback" in saved).toBe(scenario === "fail-index");
    for (const name of ["before", "after", "sessions"]) {
      const dir = join(root, name);
      for (let restart = 0; restart < 2; restart++) {
        const store = new SessionStore(dir);
        expect(JSON.parse(readFileSync(join(dir, "index.json"), "utf8"))).not.toHaveProperty(
          "pendingMessageRollback",
        );
        const { messages, messageHistory } = store.read(id);
        const task = messageHistory.tasks.at(-1)!;
        expect(messages).toHaveLength(name === "before" ? 4 : 2);
        expect(task.task.taskId).toBe(name === "before" ? "last" : "first");
        expect(store.getMeta(id)).toMatchObject({
          lastTask: task.task,
          lastRunResult: task.result,
        });
        expect(store.getMeta(id)?.planMode?.revisionError).toBe(
          name === "before" ? "Keep on failure" : undefined,
        );
      }
    }
  },
);

it("keeps the original chat and metadata if the text rewind write throws", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-text-rewind-failure-"));
  const root = realpathSync(fixture.path);
  const id = await rewindTextChat(root, "fail-write");
  const reopened = new SessionStore(join(root, "sessions"));
  expect(reopened.read(id).messages).toHaveLength(4);
  expect(reopened.getMeta(id)).toMatchObject({
    lastTask: { taskId: "last" },
    lastRunResult: "stopped",
    planMode: { revisionError: "Keep on failure" },
  });
});

it("never reapplies a text rewind over a newer or damaged transcript or an invalid marker", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-text-rewind-blocked-"));
  const root = realpathSync(fixture.path);
  const id = await rewindTextChat(root);
  const dir = join(root, "after");
  const index = join(dir, "index.json");
  const transcript = join(dir, id + ".jsonl");
  const original = readFileSync(index, "utf8");
  const parsed = JSON.parse(original);
  const text = readFileSync(transcript, "utf8");
  const later = JSON.stringify({ role: "user", content: "Later edit", timestamp: 3 });
  const marker = (change: object): string =>
    JSON.stringify({
      ...parsed,
      pendingMessageRollback: { ...parsed.pendingMessageRollback, ...change },
    });
  for (const [contents, bytes] of [
    [original, text + later + "\n"],
    [original, text + "broken"],
    [original, '{"type":"pilot_transcript","formatVersion":999}\nnewer\n'],
    [marker({ id: "../other" }), text],
    [marker({ formatVersion: 999 }), text],
    [marker({ before: null }), text],
    [JSON.stringify({ ...parsed, sessions: [{ ...parsed.sessions[0], updatedAt: 123 }] }), text],
    [
      JSON.stringify({ ...parsed, sessions: [{ ...parsed.sessions[0], lastRunResult: "failed" }] }),
      text,
    ],
    [
      JSON.stringify({
        ...parsed,
        sessions: [
          {
            ...parsed.sessions[0],
            planMode: {
              executionMode: "standard",
              proposal: {
                id: "47d1875b-4a30-4dc9-a5d7-3fc422322ef3",
                markdown: "Later plan",
                workingDirectory: null,
              },
            },
          },
        ],
      }),
      text,
    ],
  ]) {
    writeFileSync(index, contents);
    writeFileSync(transcript, bytes);
    const store = new SessionStore(dir);
    expect(() => store.remove(id)).toThrow(/撤销|升级/);
    expect(() => store.writeTranscript(id, [], undefined, null, [], { tasks: [] })).toThrow(
      /撤销|升级/,
    );
    expect(readFileSync(index, "utf8")).toBe(contents);
    expect(readFileSync(transcript, "utf8")).toBe(bytes);
  }
});

it("rebuilds missing owners even when a rewind is outstanding during index repair", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-rewind-index-"));
  const root = realpathSync(fixture.path);
  const id = await rewindTextChat(root);
  const dir = join(root, "after");
  const path = join(dir, "index.json");
  const index = JSON.parse(readFileSync(path, "utf8"));
  index.sessions.push({ id: "other" });
  writeFileSync(path, JSON.stringify(index));
  writeFileSync(
    join(dir, "other.jsonl"),
    JSON.stringify({ role: "user", content: "Rebuild me", timestamp: 10 }) + "\n",
  );
  const store = new SessionStore(dir);
  expect(store.getMeta("other")?.title).toBe("Rebuild me");
  store.create();
  const restored = new SessionStore(dir);
  expect(restored.getMeta("other")?.title).toBe("Rebuild me");
  expect(restored.getMeta(id)?.lastTask?.taskId).toBe("first");
});

it.runIf(process.platform === "win32" || process.platform === "darwin")(
  "rejects a rewind before touching a transcript with two case aliases",
  async () => {
    using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-rewind-alias-"));
    const root = realpathSync(fixture.path);
    const id = await rewindTextChat(root, "fail-write");
    const dir = join(root, "sessions");
    const path = join(dir, "index.json");
    const file = join(dir, id + ".jsonl");
    const index = JSON.parse(readFileSync(path, "utf8"));
    index.sessions.push({ ...index.sessions[0], id: id.toUpperCase() });
    writeFileSync(path, JSON.stringify(index));
    const bytes = readFileSync(file);
    const host = hostFor(root);
    const chat = host.loadSession(id);
    await expect(host.previewMessageRollback(id, chat.messages[1].id)).rejects.toThrow("撤销");
    expect(readFileSync(file)).toEqual(bytes);
  },
);

it.each(["unavailable", "changed"] as const)(
  "can append to another chat while a text rewind marker is %s",
  async (issue) => {
    using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-text-rewind-unrelated-"));
    const root = realpathSync(fixture.path);
    const other = new SessionStore(join(root, "sessions")).create().id;
    const id = await rewindTextChat(root);
    const dir = join(root, "after");
    const index = join(dir, "index.json");
    const transcript = join(dir, id + ".jsonl");
    const bytes = readFileSync(transcript, "utf8") + (issue === "changed" ? "unexpected\n" : "");
    writeFileSync(transcript, bytes);
    const write = storage.writeStorageAtomic;
    using failure = vi
      .spyOn(storage, "writeStorageAtomic")
      .mockImplementation((path, text, mode) => {
        if (path === index && issue === "unavailable") throw new Error("index unavailable");
        write(path, text, mode);
      });
    const store = new SessionStore(dir);
    store.assertSessionFormat(other);
    expect(() => store.assertRewindAvailable(other)).toThrow(
      issue === "changed" ? "撤销" : "index unavailable",
    );
    const checkpoint: RunCheckpoint = {
      type: "pilot_run_checkpoint",
      runId: "other-run",
      workingDirectory: null,
      startIndex: 0,
      pending: [],
      actions: [],
    };
    store.appendCheckpoint(
      other,
      [{ role: "user", content: "Other chat", timestamp: 3 }],
      checkpoint,
    );
    failure.mockRestore();
    store.rename(other, "Renamed");
    const restarted = new SessionStore(dir);
    expect(restarted.read(other).messages).toHaveLength(1);
    expect(restarted.getMeta(other)?.title).toBe("Renamed");
    expect(readFileSync(transcript, "utf8")).toBe(bytes);
    const saved = JSON.parse(readFileSync(index, "utf8"));
    expect("pendingMessageRollback" in saved).toBe(issue === "changed");
    expect(restarted.getMeta(id)?.lastTask?.taskId).toBe(issue === "changed" ? "last" : "first");
  },
);

it("rewinds multiple Git task checkpoints and rejects later edits or index changes", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-message-rewind-"));
  const root = realpathSync(fixture.path);
  const directory = join(root, "project");
  mkdirSync(directory);
  const git = (...args: string[]): string =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8", windowsHide: true });
  git("init", "-q");
  git("config", "user.name", "Pilot fixture");
  git("config", "user.email", "pilot-fixture@example.invalid");
  git("config", "core.autocrlf", "false");
  const shared = join(directory, "tracked.txt");
  const unrelated = join(directory, "user.txt");
  const generated = join(directory, "generated.txt");
  writeFileSync(shared, "baseline\r\n");
  writeFileSync(unrelated, "base\n");
  git("add", ".");
  git("commit", "-qm", "fixture baseline");
  writeFileSync(unrelated, "staged edit\n");
  git("add", "user.txt");
  writeFileSync(unrelated, "unstaged edit\n");
  const indexBefore = git("ls-files", "--stage");
  using model = useFixtureModel([
    fauxAssistantMessage([fauxText("Anchor reply")]),
    fauxAssistantMessage([
      fauxToolCall("edit_file", { path: "tracked.txt", oldText: "baseline", newText: "second" }),
    ]),
    fauxAssistantMessage([fauxText("Second reply")]),
    fauxAssistantMessage([
      fauxToolCall("edit_file", { path: "tracked.txt", oldText: "second", newText: "third" }),
      fauxToolCall("write_file", { path: "generated.txt", content: "generated\n" }),
    ]),
    fauxAssistantMessage([fauxText("Third reply")]),
  ]);
  const first = hostFor(root);
  first.openProject(directory);
  await first.prompt("Keep this reply");
  const id = first.getSnapshot().sessionId!;
  const anchor = first.getSnapshot().messages.at(-1)!.id;
  await first.prompt("Second task");
  await first.prompt("Third task");
  const host = hostFor(root);
  const original = host.loadSession(id);
  const preview = await host.previewMessageRollback(id, anchor);
  expect(preview.conflicts).toEqual([]);
  expect(preview.removedMessages).toBe(6);
  expect(preview.files).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: "generated.txt", operation: "delete" }),
      expect.objectContaining({
        path: "tracked.txt",
        diff: {
          hunks: [
            [
              expect.objectContaining({ text: "third" }),
              expect.objectContaining({ text: "baseline" }),
            ],
          ],
          truncated: false,
        },
      }),
    ]),
  );
  expect(readFileSync(shared, "utf8")).toBe("third\r\n");
  writeFileSync(shared, "external edit\r\n");
  await expect(host.applyMessageRollback(id, preview.token!)).rejects.toThrow("文件已有后续改动");
  expect(readFileSync(shared, "utf8")).toBe("external edit\r\n");
  expect(existsSync(generated)).toBe(true);
  expect(host.getSnapshot().messages).toEqual(original.messages);

  writeFileSync(shared, "third\r\n");
  git("add", "tracked.txt");
  const withStaging = await host.previewMessageRollback(id, anchor);
  expect(withStaging.conflicts).toEqual([{ reason: "文件的暂存内容已变更，无法撤销。" }]);
  expect(withStaging.token).toBeUndefined();
  git("restore", "--staged", "--", "tracked.txt");

  const again = await host.previewMessageRollback(id, anchor);
  expect(again.conflicts).toEqual([]);
  const rewind = await host.applyMessageRollback(id, again.token!);
  expect(rewind.messages).toEqual(original.messages.slice(0, 2));
  expect(readFileSync(shared, "utf8")).toBe("baseline\r\n");
  expect(existsSync(generated)).toBe(false);
  expect(readFileSync(unrelated, "utf8")).toBe("unstaged edit\n");
  expect(git("ls-files", "--stage")).toBe(indexBefore);
  expect(hostFor(root).loadSession(id).messages).toEqual(rewind.messages);
  expect(model).toHaveBeenCalled();
}, 20_000);

it("keeps messages when a built-in edit has no captured Git checkpoint", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-message-ignored-"));
  const root = realpathSync(fixture.path);
  const directory = join(root, "project");
  mkdirSync(directory);
  writeFileSync(join(directory, ".gitignore"), "ignored.txt\n");
  const git = (...args: string[]): string =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8", windowsHide: true });
  git("init", "-q");
  git(
    "-c",
    "user.name=Pilot fixture",
    "-c",
    "user.email=pilot-fixture@example.invalid",
    "commit",
    "-qm",
    "fixture baseline",
    "--allow-empty",
  );
  using model = useFixtureModel([
    fauxAssistantMessage([fauxText("Anchor")]),
    fauxAssistantMessage([
      fauxToolCall("write_file", { path: "ignored.txt", content: "Created\n" }),
    ]),
    fauxAssistantMessage([fauxText("Wrote an ignored file")]),
  ]);
  const host = hostFor(root);
  host.openProject(directory);
  await host.prompt("Keep");
  const { sessionId, messages } = host.getSnapshot();
  await host.prompt("Write");
  const original = host.getSnapshot().messages;
  const preview = await host.previewMessageRollback(sessionId!, messages.at(-1)!.id);
  expect(preview.token).toBeUndefined();
  expect(preview.conflicts).toContainEqual({
    path: "ignored.txt",
    reason: "文件缺少 Git 检查点。请先在审查面板核对后续改动。",
  });
  expect(host.getSnapshot().messages).toEqual(original);
  expect(readFileSync(join(directory, "ignored.txt"), "utf8")).toBe("Created\n");
  expect(model).toHaveBeenCalled();
});

it("recovers a partially applied plain folder rewind after restarting", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-message-recovery-"));
  const root = realpathSync(fixture.path);
  const directory = join(root, "project");
  mkdirSync(directory);
  const file = join(directory, "notes.txt");
  const created = join(directory, "new.txt");
  writeFileSync(file, "Old\n");
  using model = useFixtureModel([
    fauxAssistantMessage([fauxText("Anchor")]),
    fauxAssistantMessage([
      fauxToolCall("edit_file", { path: "notes.txt", oldText: "Old", newText: "New" }),
      fauxToolCall("write_file", { path: "new.txt", content: "Created\n" }),
    ]),
    fauxAssistantMessage([fauxText("Wrote two files")]),
  ]);
  const original = hostFor(root);
  original.openProject(directory);
  await original.prompt("Keep");
  const { sessionId, messages: anchorMessages } = original.getSnapshot();
  const firstTurn = new SessionStore(join(root, "sessions")).read(sessionId!);
  await original.prompt("Write");
  const id = sessionId!;
  const anchor = anchorMessages.at(-1)!.id;
  const store = new SessionStore(join(root, "sessions"));
  const record = store.read(id);
  const { journal, preview: prepared } = await prepareMessageRollback(record, anchor, directory);
  expect(prepared.conflicts).toEqual([]);
  expect(journal?.files).toHaveLength(2);
  store.writeTranscript(id, record.messages, undefined, null, record.compactions, {
    ...record.messageHistory,
    rollback: journal,
  });
  writeFileSync(file, "Old\n");

  const restarted = hostFor(root);
  expect(restarted.loadSession(id).messages).toEqual(original.getSnapshot().messages);
  const preview = await restarted.previewMessageRollback(id, anchor);
  expect(preview.conflicts).toEqual([]);
  expect(readFileSync(file, "utf8")).toBe("New\n");
  expect(readFileSync(created, "utf8")).toBe("Created\n");
  expect(new SessionStore(join(root, "sessions")).read(id).messageHistory.rollback).toBeUndefined();
  const dir = join(root, "sessions");
  const write = storage.writeStorageAtomic;
  using spy = vi.spyOn(storage, "writeStorageAtomic").mockImplementation((path, text, mode) => {
    const finalWrite =
      path === join(dir, id + ".jsonl") && !text.includes("pilot_message_rollback");
    if (finalWrite) captureRewind(dir, id, join(root, "before", "sessions"));
    write(path, text, mode);
    if (finalWrite) captureRewind(dir, id, join(root, "after", "sessions"));
  });
  expect((await restarted.applyMessageRollback(id, preview.token!)).messages).toEqual(
    anchorMessages,
  );
  spy.mockRestore();
  expect(readFileSync(file, "utf8")).toBe("Old\n");
  expect(existsSync(created)).toBe(false);
  expect(model).toHaveBeenCalled();

  for (const side of ["after", "before"]) {
    const snapshotDir = join(root, side, "sessions");
    for (let restart = 0; restart < 2; restart++) {
      const reopened = new SessionStore(snapshotDir);
      const saved = reopened.read(id);
      expect(saved.messageHistory.rollback).toEqual(side === "before" ? journal : undefined);
      expect(reopened.getMeta(id)?.lastTask?.taskId).toBe(
        saved.messageHistory.tasks.at(-1)?.task.taskId,
      );
      expect(saved.messages).toEqual(side === "before" ? record.messages : firstTurn.messages);
      expect(readFileSync(file, "utf8")).toBe("Old\n");
      expect(existsSync(created)).toBe(false);
    }
  }
  const retry = hostFor(join(root, "before"));
  retry.loadSession(id);
  expect((await retry.previewMessageRollback(id, anchor)).conflicts).toEqual([]);
  expect(readFileSync(file, "utf8")).toBe("New\n");
  expect(readFileSync(created, "utf8")).toBe("Created\n");
});
