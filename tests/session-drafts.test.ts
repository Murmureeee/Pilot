// @env node
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { SessionDrafts } from "../src/main/agent-host/session-drafts";
import { SessionFiles } from "../src/main/agent-host/session-files";
import type { NewChatDraft } from "../src/main/agent-host/types";
import { NEW_CHAT_DRAFTS_FILE, SESSION_FORMAT_VERSION } from "../src/main/constants";

it("prepares a draft relocation without publishing it and retains unrecognized data", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pi-relocate-drafts-"));
  const path = join(temp.path, NEW_CHAT_DRAFTS_FILE);
  const source = join(temp.path, "old");
  const destination = join(temp.path, "new");
  const draft: NewChatDraft = {
    id: randomUUID(),
    workingDirectory: source,
    draft: ["keep"],
    settings: {},
  };
  const unrecognized = { unknown: true };
  const original = {
    formatVersion: SESSION_FORMAT_VERSION,
    futureField: 42,
    entries: [{ ...draft, previousData: "retained" }, unrecognized],
  };
  writeFileSync(path, JSON.stringify(original));
  const drafts = new SessionDrafts(temp.path, () => undefined);
  drafts.restore();
  const { writes, commit } = drafts.prepareRelocation([], [draft], source, destination);
  expect(drafts.entries[0].workingDirectory).toBe(source);
  expect(writes).toHaveLength(1);
  expect(writes[0].before).toBe(JSON.stringify(original));
  expect(JSON.parse(writes[0].after)).toEqual({
    ...original,
    entries: [{ ...original.entries[0], workingDirectory: destination }, unrecognized],
  });
  expect(readFileSync(path, "utf8")).toBe(writes[0].before);
  writeFileSync(path, writes[0].after);
  commit();
  expect(drafts.entries[0].workingDirectory).toBe(destination);
});

it("keeps the previous shared draft in memory and on disk when a replacement cannot commit", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pi-draft-write-"));
  const path = join(temp.path, NEW_CHAT_DRAFTS_FILE);
  const draft: NewChatDraft = { id: randomUUID(), draft: ["before"], settings: {} };
  const original = JSON.stringify([draft]);
  writeFileSync(path, original);
  const drafts = new SessionDrafts(temp.path, () => undefined);
  drafts.restore();
  mkdirSync(path + ".tmp");
  expect(() => drafts.saveNewChatDraft({ ...draft, draft: ["after"] })).toThrow(
    /EISDIR|EPERM|EACCES/,
  );
  expect(drafts.loadDraft(draft.id)).toEqual(["before"]);
  expect(readFileSync(path, "utf8")).toBe(original);
});

it("only removes confirmed unowned files and retries when verification cleanup fails", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pi-cleanup-"));
  const drafts = new SessionDrafts(temp.path, () => undefined);
  const history = vi.fn<(id: string) => void>().mockImplementationOnce(() => {
    throw new Error("locked");
  });
  const files = new SessionFiles(temp.path, drafts, history);
  const id = randomUUID();
  const owner = { id: randomUUID(), title: "owner", createdAt: 1, updatedAt: 1 };
  const index = { sessions: [owner], pendingSessionDeletes: [id, owner.id] };
  const targets = [
    files.filePath(id),
    drafts.draftPath(id),
    drafts.draftImagesPath(id),
    files.nextTurnQueuePath(id),
  ];
  writeFileSync(files.filePath(owner.id), "");
  for (const path of targets) {
    writeFileSync(path, "");
    writeFileSync(path + ".tmp", "");
  }
  expect(files.finishPendingDeletes(index)).toEqual([id]);
  expect(history).toHaveBeenCalledExactlyOnceWith(id);
  for (const path of targets) expect(existsSync(path)).toBe(true);
  expect(files.finishPendingDeletes(index)).toEqual([]);
  expect(existsSync(files.filePath(owner.id))).toBe(true);
  for (const path of targets) {
    expect(existsSync(path)).toBe(false);
    expect(existsSync(path + ".tmp")).toBe(false);
  }
});
