// @env node
import { createHash } from "node:crypto";

import type { SessionImageThumbnail, UiMessage } from "@shared/contract";

import { SESSION_IMAGE_CACHE_BYTES, SESSION_THUMBNAIL_CACHE_BYTES } from "./constants";
import { messageImages } from "./image-attachments";
import type { SessionStore } from "./session-store";

function fingerprint(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

export class SessionImages {
  private sessionId: string | null = null;
  private generation = 0;
  private readonly entries = new Map<string, string | undefined>();
  private readonly thumbnails = new Map<string, string>();
  private readonly thumbnailLimit: number;
  private thumbnailBytes = 0;
  private pending?: { requested: Set<string>; result: Promise<Map<string, string>> };

  constructor(private readonly maxBytes = SESSION_IMAGE_CACHE_BYTES) {
    this.thumbnailLimit = Math.min(SESSION_THUMBNAIL_CACHE_BYTES, Math.floor(maxBytes / 8));
  }

  project(sessionId: string | null, messages: UiMessage[], selected = true): UiMessage[] {
    if (selected) {
      if (this.sessionId !== sessionId) {
        this.generation++;
        this.pending = undefined;
        this.thumbnails.clear();
        this.thumbnailBytes = 0;
      }
      this.sessionId = sessionId;
      this.entries.clear();
    }
    if (!sessionId) return messages;
    const lastUser = messages.findLastIndex(({ role }) => role === "user");
    let projected = messages;
    let available = this.maxBytes - this.thumbnailLimit;
    for (let index = lastUser - 1; index >= 0; index--) {
      const message = messages[index];
      if (message.role !== "user" || !message.parts.some((part) => part.type === "image")) continue;
      const parts = message.parts.map((part) => {
        if (part.type !== "image" || !("data" in part)) return part;
        const { data, ...image } = part;
        const digest = fingerprint(data);
        if (selected && !this.entries.has(digest)) {
          const size = Buffer.byteLength(data);
          this.entries.set(digest, size <= available ? data : undefined);
          if (size <= available) available -= size;
        }
        return { ...image, sessionId, digest };
      });
      if (projected === messages) projected = messages.slice();
      projected[index] = { ...message, parts };
    }
    if (selected) {
      for (const digest of this.thumbnails.keys()) {
        if (!this.entries.has(digest)) this.dropThumbnail(digest);
      }
    }
    return projected;
  }

  private dropThumbnail(digest: string): void {
    const data = this.thumbnails.get(digest);
    if (data === undefined) return;
    this.thumbnailBytes -= Buffer.byteLength(data);
    this.thumbnails.delete(digest);
  }

  async thumbnail(
    store: SessionStore,
    id: string,
    digest: string,
    resize: (data: string) => string | undefined,
  ): Promise<SessionImageThumbnail | null> {
    if (id !== this.sessionId || !this.entries.has(digest) || !store.getMeta(id)) return null;
    const cached = this.thumbnails.get(digest);
    if (cached) {
      this.thumbnails.delete(digest);
      this.thumbnails.set(digest, cached);
      return { data: cached, original: false };
    }
    const generation = this.generation;
    const source = await this.read(store, id, digest);
    if (
      !source ||
      generation !== this.generation ||
      !this.entries.has(digest) ||
      !store.getMeta(id)
    )
      return null;
    // Concurrent readers can finish the same transcript read in one turn.
    const shared = this.thumbnails.get(digest);
    if (shared) return { data: shared, original: false };
    const data = resize(source);
    if (!data || data.length >= source.length) return { data: source, original: true };
    const size = Buffer.byteLength(data);
    if (size <= this.thumbnailLimit) {
      for (const key of this.thumbnails.keys()) {
        if (this.thumbnailBytes + size <= this.thumbnailLimit) break;
        this.dropThumbnail(key);
      }
      this.thumbnails.set(digest, data);
      this.thumbnailBytes += size;
    }
    return { data, original: false };
  }

  async read(store: SessionStore, id: string, digest: string): Promise<string | null> {
    if (id !== this.sessionId || !this.entries.has(digest) || !store.getMeta(id)) return null;
    const cached = this.entries.get(digest);
    if (cached !== undefined) return cached;
    const generation = this.generation;
    if (!this.pending) {
      const requested = new Set<string>();
      this.pending = { requested, result: this.readMissing(store, id, requested) };
    }
    this.pending.requested.add(digest);
    const images = await this.pending.result;
    return generation === this.generation && this.entries.has(digest) && store.getMeta(id)
      ? (images.get(digest) ?? null)
      : null;
  }

  private async readMissing(
    store: SessionStore,
    id: string,
    requested: Set<string>,
  ): Promise<Map<string, string>> {
    const images = new Map<string, string>();
    try {
      const { messages, checkpoint } = await store.readTranscript(id);
      if (this.pending?.requested !== requested) return images;
      // A transcript may be much larger than the cache. Retain only requested digests.
      for (const message of [...messages, ...(checkpoint?.pending ?? [])]) {
        if (message.role !== "user") continue;
        for (const { data } of messageImages(message)) {
          const digest = fingerprint(data);
          if (requested.has(digest) && this.entries.has(digest)) images.set(digest, data);
          if (images.size === requested.size) return images;
        }
      }
      return images;
    } finally {
      if (this.pending?.requested === requested) this.pending = undefined;
    }
  }
}
