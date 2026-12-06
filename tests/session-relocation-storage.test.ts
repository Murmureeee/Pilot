// @env node
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished, vi } from "vitest";

import { SessionStore } from "../src/main/agent-host/session-store";
import { NEW_CHAT_DRAFTS_FILE, PROJECT_RELOCATION_JOURNAL_FILE } from "../src/main/constants";
import type { ImageAttachment, ManagedWorktree, PromptMention } from "../src/shared/contract";

vi.mock("node:fs", { spy: true });

function fixture(): {
  root: string;
  sessions: string;
  source: string;
  destination: string;
  store: SessionStore;
} {
  const temporary = fs.mkdtempDisposableSync(join(tmpdir(), "pilot-relocation-store-"));
  onTestFinished(() => temporary.remove());
  const root = fs.realpathSync.native(temporary.path);
  const sessions = join(root, "sessions");
  const source = join(root, "old project");
  const destination = join(root, "新 项目");
  fs.mkdirSync(destination);
  fs.writeFileSync(join(destination, "stable.txt"), "contents");
  return { root, sessions, source, destination, store: new SessionStore(sessions) };
}

function fileMention(id: string, workingDirectory: string): PromptMention {
  return { type: "file", id, label: id, meta: { workingDirectory } };
}

function worktree(directory: string, projectDirectory: string): ManagedWorktree {
  return {
    id: randomUUID(),
    directory,
    projectDirectory,
    branch: "task",
    baseBranch: "main",
    baseCommit: "1".repeat(40),
  };
}

const image: ImageAttachment = {
  type: "image",
  mimeType: "image/png",
  name: "draft.png",
  data: "iVBORw0KGgo=",
};

it("moves only root ownership and verified worktree affiliation while preserving IDs and history", () => {
  const { root, sessions, source, destination, store } = fixture();
  const owning = store.create(source);
  store.save(owning.id, [{ role: "user", content: "Original transcript", timestamp: 1 }]);
  const archived = store.create(source);
  store.setArchived(archived.id, true);
  const unrelated = store.create(join(source, "nested"));
  const standalone = store.create(source, randomUUID(), undefined, { standalone: true });
  const linked = worktree(join(root, "worktree"), source);
  const unavailable = worktree(join(root, "missing worktree"), source);
  store.saveWorktree(linked);
  store.saveWorktree(unavailable);
  const linkedSession = store.create(linked.directory);
  const oldDraft = {
    id: randomUUID(),
    workingDirectory: source,
    draft: [fileMention("stable.txt", source)],
    settings: { approvalMode: "read-only" as const },
  };
  store.saveNewChatDraft(oldDraft);
  store.saveDraft(owning.id, [
    "Edited text",
    fileMention("stable.txt", source),
    fileMention("missing.txt", source),
    fileMention(join(source, "stable.txt"), source),
  ]);
  store.saveDraftImages(owning.id, [image]);
  store.saveDraftImages(oldDraft.id, [image]);
  const transcript = join(sessions, owning.id + ".jsonl");
  const before = fs.readFileSync(transcript, "utf8");
  expect(store.relocationRecords(source, destination).sessions.map(({ id }) => id)).toEqual([
    owning.id,
    archived.id,
  ]);

  store.relocateProject(source, destination, [linked.id]);
  const restarted = new SessionStore(sessions);
  expect(restarted.getMeta(owning.id)).toMatchObject({
    workingDirectory: destination,
    relocatedFrom: [source],
  });
  expect(restarted.getMeta(archived.id)).toMatchObject({
    workingDirectory: destination,
    archived: true,
  });
  expect(restarted.getMeta(unrelated.id)?.workingDirectory).toBe(join(source, "nested"));
  expect(restarted.getMeta(standalone.id)?.workingDirectory).toBe(source);
  expect(restarted.getMeta(linkedSession.id)?.workingDirectory).toBe(linked.directory);
  expect(restarted.projectOf(linked.directory)).toBe(destination);
  expect(restarted.projectOf(unavailable.directory)).toBe(source);
  expect(restarted.listRecentProjects()).toEqual(expect.arrayContaining([source, destination]));
  expect(restarted.newChatDraft(destination)).toEqual({
    ...oldDraft,
    workingDirectory: destination,
    draft: [fileMention("stable.txt", destination)],
  });
  expect(restarted.loadDraft(owning.id)).toEqual([
    "Edited text",
    fileMention("stable.txt", destination),
    fileMention("missing.txt", source),
    fileMention(join(source, "stable.txt"), source),
  ]);
  expect(restarted.loadDraftImages(owning.id)).toEqual([image]);
  expect(restarted.loadDraftImages(oldDraft.id)).toEqual([image]);
  expect(fs.readFileSync(transcript, "utf8")).toBe(before);
});

it("restores raw drafts and permits retry after the final index replacement fails", async () => {
  const { sessions, source, destination, store } = fixture();
  const id = store.create(source).id;
  const draftId = randomUUID();
  const draft = [fileMention("stable.txt", source)];
  store.saveDraft(id, draft);
  store.saveNewChatDraft({ id: draftId, workingDirectory: source, draft, settings: {} });
  const paths = ["index.json", NEW_CHAT_DRAFTS_FILE, id + ".draft.json"].map((name) =>
    join(sessions, name),
  );
  const original = paths.map((path) => fs.readFileSync(path, "utf8"));
  const actual = await vi.importActual<typeof fs>("node:fs");
  let fail = true;
  const rename = vi.mocked(fs.renameSync).mockImplementation((from, to) => {
    if (to === paths[0] && fail) {
      fail = false;
      throw new Error("Index replacement failed");
    }
    actual.renameSync(from, to);
  });
  try {
    expect(() => store.relocateProject(source, destination, [])).toThrow(
      "Index replacement failed",
    );
  } finally {
    rename.mockRestore();
  }
  expect(paths.map((path) => fs.readFileSync(path, "utf8"))).toEqual(original);
  expect(
    fs
      .readdirSync(sessions)
      .filter((name) => name.endsWith(".tmp") || name === PROJECT_RELOCATION_JOURNAL_FILE),
  ).toEqual([]);
  const reopened = new SessionStore(sessions);
  expect(reopened.getMeta(id)?.workingDirectory).toBe(source);
  expect(reopened.newChatDraft(source)?.id).toBe(draftId);
  reopened.relocateProject(source, destination, []);
  expect(reopened.listRecentProjects()).toEqual([destination]);
  expect(reopened.loadDraft(id)).toEqual([fileMention("stable.txt", destination)]);
});

it("recovers uncommitted writes on restart and clears the journal of an accepted index", () => {
  const { sessions, source, destination, store } = fixture();
  const id = store.create(source).id;
  store.saveDraft(id, [fileMention("stable.txt", source)]);
  const name = id + ".draft.json";
  const path = join(sessions, name);
  const journalPath = join(sessions, PROJECT_RELOCATION_JOURNAL_FILE);
  const before = fs.readFileSync(path, "utf8");
  fs.writeFileSync(journalPath, JSON.stringify({ id: randomUUID(), drafts: [{ name, before }] }));
  fs.writeFileSync(path, JSON.stringify([fileMention("stable.txt", destination)]));
  const interrupted = new SessionStore(sessions);
  expect(interrupted.getMeta(id)?.workingDirectory).toBe(source);
  expect(fs.readFileSync(path, "utf8")).toBe(before);
  expect(fs.existsSync(journalPath)).toBe(false);

  interrupted.relocateProject(source, destination, []);
  const { lastProjectRelocation } = JSON.parse(
    fs.readFileSync(join(sessions, "index.json"), "utf8"),
  );
  fs.writeFileSync(
    journalPath,
    JSON.stringify({ id: lastProjectRelocation, drafts: [{ name, before }] }),
  );
  const committed = new SessionStore(sessions);
  expect(committed.getMeta(id)?.workingDirectory).toBe(destination);
  expect(committed.loadDraft(id)).toEqual([fileMention("stable.txt", destination)]);
  expect(fs.existsSync(journalPath)).toBe(false);
});
