import {
  mkdtempDisposableSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { droppedWorkspaceReferences } from "../src/main/agent-host/mentions";
import { SessionImages } from "../src/main/agent-host/session-images";
import { SessionStore } from "../src/main/agent-host/session-store";
import { messageParts, toUiMessages } from "../src/main/agent-host/transcript-messages";
import type { ReferencedUserMessage } from "../src/main/agent-host/types";
import type { ImageAttachment } from "../src/shared/contract";
import { imagesFromMessageParts } from "../src/shared/image-attachments";

const image: ImageAttachment = {
  type: "image",
  name: "Screenshot.png",
  mimeType: "image/png",
  data: "iVBORw0KGgo=",
};

describe("image attachments", () => {
  it("projects only older images and never lets another session claim a displayed image", async () => {
    using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-image-history-"));
    const store = new SessionStore(scratch.path);
    const { id } = store.create();
    const other = store.create();
    const old = { role: "user" as const, content: [image], timestamp: 1 };
    const messages = toUiMessages([old, { ...old, timestamp: 2 }], "s");
    const cache = new SessionImages();
    const projected = cache.project(id, messages);
    const part = projected[0].parts.at(-1)!;
    expect(part).toMatchObject({
      type: "image",
      sessionId: id,
      digest: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    if (!("digest" in part)) throw new Error("Missing reference");
    expect(part).not.toHaveProperty("data");
    expect(imagesFromMessageParts(projected[0].parts)).toEqual([]);
    expect(imagesFromMessageParts(projected[1].parts)).toMatchObject([{ data: image.data }]);
    expect(imagesFromMessageParts(messages[0].parts)).toMatchObject([{ data: image.data }]);
    cache.project(other.id, messages, false);
    await expect(cache.read(store, id, part.digest)).resolves.toBe(image.data);
    await expect(cache.read(store, other.id, part.digest)).resolves.toBeNull();
    await expect(cache.read(store, id, "0".repeat(64))).resolves.toBeNull();
    store.remove(id);
    await expect(cache.read(store, id, part.digest)).resolves.toBeNull();
  });

  it("shares an asynchronous read on cache misses and drops late results after navigation", async () => {
    using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-image-miss-"));
    const store = new SessionStore(scratch.path);
    const { id } = store.create();
    store.save(id, [
      { role: "user", content: [image], timestamp: 1 },
      { role: "user", content: "later", timestamp: 2 },
    ]);
    const read = vi.spyOn(store, "readTranscript");
    const cache = new SessionImages(0);
    const [first] = cache.project(id, toUiMessages(store.load(id), "s"));
    const part = first.parts.at(-1)!;
    if (!("digest" in part)) throw new Error("Missing reference");
    const fetch = (): Promise<string | null> => cache.read(store, id, part.digest);
    await expect(Promise.all([fetch(), fetch()])).resolves.toEqual([image.data, image.data]);
    expect(read).toHaveBeenCalledExactlyOnceWith(id);
    store.save(id, [{ role: "user", content: [{ ...image, data: "different" }], timestamp: 3 }]);
    await expect(fetch()).resolves.toBeNull();
    store.save(id, [{ role: "user", content: [image], timestamp: 4 }]);
    const pending = fetch();
    cache.project(null, []);
    await expect(pending).resolves.toBeNull();
  });

  it("limits thumbnails by encoded bytes, reuses concurrent results and invalidates withdrawn images", async () => {
    using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-thumbnails-"));
    const store = new SessionStore(scratch.path);
    const { id } = store.create();
    const other = store.create();
    const inputs = ["AAAA", "BBBB", "CCCC"].map((text) => ({ ...image, data: text.repeat(3) }));
    const messages = toUiMessages(
      [
        { role: "user", content: inputs, timestamp: 1 },
        { role: "user", content: "later", timestamp: 2 },
      ],
      "s",
    );
    // 64 bytes total reserves 8 for thumbnails, or two four-byte results.
    const cache = new SessionImages(64);
    const [first] = cache.project(id, messages);
    const digests = first.parts.flatMap((part) => ("digest" in part ? [part.digest] : []));
    expect(digests).toHaveLength(3);
    const resize = vi.fn<(source: string) => string>((source) => source.slice(0, 4));
    const request = (index: number): ReturnType<SessionImages["thumbnail"]> =>
      cache.thumbnail(store, id, digests[index], resize);
    const thumbnail = { data: "AAAA", original: false };
    await expect(Promise.all([request(0), request(0)])).resolves.toEqual([thumbnail, thumbnail]);
    expect(resize).toHaveBeenCalledTimes(1);
    await request(1);
    cache.project(id, messages);
    await request(0);
    await request(2);
    await request(0);
    expect(resize).toHaveBeenCalledTimes(3);
    await request(1);
    expect(resize).toHaveBeenCalledTimes(4);
    await expect(cache.read(store, id, digests[1])).resolves.toBe(inputs[1].data);
    await expect(cache.thumbnail(store, other.id, digests[1], resize)).resolves.toBeNull();
    await expect(cache.thumbnail(store, id, "0".repeat(64), resize)).resolves.toBeNull();
    cache.project(id, []);
    await expect(request(1)).resolves.toBeNull();
    cache.project(id, messages);
    await request(1);
    expect(resize).toHaveBeenCalledTimes(5);
    store.remove(id);
    await expect(request(1)).resolves.toBeNull();
  });

  it("shares misses between previews and thumbnails and discards old replies after switching back", async () => {
    using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-thumbnail-session-"));
    const store = new SessionStore(scratch.path);
    const { id } = store.create();
    store.save(id, [
      { role: "user", content: [image], timestamp: 1 },
      { role: "user", content: "later", timestamp: 2 },
    ]);
    const messages = toUiMessages(store.load(id), "s");
    const cache = new SessionImages(0);
    const part = cache.project(id, messages)[0].parts.at(-1)!;
    if (!("digest" in part)) throw new Error("Missing reference");
    const read = vi.spyOn(store, "readTranscript");
    const resize = vi.fn<(source: string) => undefined>(() => undefined);
    const request = (): ReturnType<SessionImages["thumbnail"]> =>
      cache.thumbnail(store, id, part.digest, resize);
    await expect(Promise.all([request(), cache.read(store, id, part.digest)])).resolves.toEqual([
      { data: image.data, original: true },
      image.data,
    ]);
    expect(read).toHaveBeenCalledTimes(1);
    const pending = request();
    cache.project(null, []);
    cache.project(id, messages);
    await expect(pending).resolves.toBeNull();
    expect(resize).toHaveBeenCalledTimes(1);
    await expect(
      cache.thumbnail(store, id, part.digest, (data) => data + "longer"),
    ).resolves.toEqual({
      data: image.data,
      original: true,
    });
  });

  it("keeps drafts and stored image messages recoverable with separate text saves", async () => {
    using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-image-store-"));
    const store = new SessionStore(scratch.path);
    const { id } = store.create();
    const { name, ...block } = image;
    const message: ReferencedUserMessage = {
      role: "user",
      content: [block],
      pilotImageNames: [name],
      timestamp: 1,
    };
    store.saveDraftImages(id, [image]);
    store.saveDraft(id, ["original"]);
    store.save(id, [message]);
    const restored = new SessionStore(scratch.path);
    expect(restored.loadDraft(id)).toEqual(["original"]);
    expect(restored.loadDraftImages(id)).toEqual([image]);
    expect(messageParts(restored.load(id)[0])).toContainEqual(image);
    expect((await restored.searchTranscripts(name)).hits).toHaveLength(1);
    expect(restored.exportMarkdown(id, "en").markdown).toContain("Image attachment · " + name);
    restored.clearDraft(id);
    expect(restored.loadDraftImages(id)).toEqual([]);
    expect(messageParts(restored.load(id)[0])).toContainEqual(image);
    restored.saveDraftImages(id, [image]);
    restored.remove(id);
    expect(restored.loadDraftImages(id)).toEqual([]);
  });

  it("resolves dropped project paths and rejects paths outside the project", () => {
    using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-drop-"));
    const root = realpathSync(scratch.path);
    const project = join(root, "project");
    const folder = join(project, "notes");
    const outside = join(root, "other");
    mkdirSync(folder, { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(folder, "guide.md"), "# Guide");
    writeFileSync(join(outside, "outside.md"), "# Outside");
    symlinkSync(outside, join(project, "link"), "junction");
    const guide = join(folder, "guide.md");
    const files = droppedWorkspaceReferences(project, [
      guide,
      folder,
      guide,
      project,
      join(project, "link", "outside.md"),
      join(outside, "outside.md"),
    ]);
    expect(files).toEqual([
      {
        type: "file",
        id: "notes/guide.md",
        label: "guide.md",
        meta: { workingDirectory: project },
      },
      { type: "directory", id: "notes", label: "notes", meta: { workingDirectory: project } },
    ]);
  });
});
