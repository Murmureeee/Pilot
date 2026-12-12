// @env node
import { createHash } from "node:crypto";

import type { UiMessage } from "@shared/contract";

import { SESSION_IMAGE_CACHE_BYTES } from "./constants";
import { messageImages } from "./image-attachments";
import type { SessionStore } from "./session-store";

function fingerprint(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

export class SessionImages {
  private sessionId: string | null = null;
  private readonly entries = new Map<string, string | undefined>();
  private pending?: Promise<Map<string, string>>;

  constructor(private readonly maxBytes = SESSION_IMAGE_CACHE_BYTES) {}

  project(sessionId: string | null, messages: UiMessage[], selected = true): UiMessage[] {
    if (selected) {
      if (this.sessionId !== sessionId) this.pending = undefined;
      this.sessionId = sessionId;
      this.entries.clear();
    }
    if (!sessionId) return messages;
    const lastUser = messages.findLastIndex(({ role }) => role === "user");
    let projected = messages;
    let available = this.maxBytes;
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
    return projected;
  }

  async read(store: SessionStore, id: string, digest: string): Promise<string | null> {
    if (id !== this.sessionId || !this.entries.has(digest) || !store.getMeta(id)) return null;
    const cached = this.entries.get(digest);
    if (cached !== undefined) return cached;
    const read = (this.pending ??= this.readMissing(store, id));
    try {
      const images = await read;
      return id === this.sessionId && this.entries.has(digest) && store.getMeta(id)
        ? (images.get(digest) ?? null)
        : null;
    } finally {
      if (this.pending === read) this.pending = undefined;
    }
  }

  private async readMissing(store: SessionStore, id: string): Promise<Map<string, string>> {
    const { messages, checkpoint } = await store.readTranscript(id);
    const images = new Map<string, string>();
    for (const message of [...messages, ...(checkpoint?.pending ?? [])]) {
      if (message.role !== "user") continue;
      for (const { data } of messageImages(message)) {
        const digest = fingerprint(data);
        if (this.entries.has(digest)) images.set(digest, data);
      }
    }
    return images;
  }
}
