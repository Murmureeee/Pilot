// @env browser
import { createStore } from "zustand/vanilla";

import type { SessionMeta } from "@shared/contract";

import type { GitReviewNavigation } from "../../lib/types";
import { GIT_COMPARISON_READING_LIMIT, GIT_REVIEW_SCOPE_LIMIT } from "./constants";
import type { RangeReading } from "./types";

class RecentEntries<Value> extends Map<string, Value> {
  constructor(private readonly limit: number) {
    super();
  }

  override set(key: string, value: Value): this {
    this.delete(key);
    super.set(key, value);
    if (this.size > this.limit) {
      const oldest = this.keys().next().value;
      if (oldest !== undefined) this.delete(oldest);
    }
    return this;
  }

  touch(key: string): void {
    const value = this.get(key);
    if (value !== undefined) this.set(key, value);
  }
}

export class GitReviewScope {
  readonly navigation = createStore<GitReviewNavigation>(() => ({ gitRange: "live" }));
  // Keep the fixed ranges independent of comparisons, which can have a new key for every commit.
  readonly ranges = new Map<string, RangeReading>();
  readonly comparisons = new RecentEntries<RangeReading>(GIT_COMPARISON_READING_LIMIT);

  constructor(readonly composerId: string) {}
}

export class GitReviewCache {
  private readonly scopes = new RecentEntries<GitReviewScope>(GIT_REVIEW_SCOPE_LIMIT);

  open(composerId: string, workingDirectory: string | null): GitReviewScope {
    const key = JSON.stringify([composerId, workingDirectory]);
    const scope = this.scopes.get(key) ?? new GitReviewScope(composerId);
    this.scopes.set(key, scope);
    return scope;
  }

  pruneDeleted(
    previous: readonly Pick<SessionMeta, "id">[],
    current: readonly Pick<SessionMeta, "id">[],
  ): void {
    if (!this.scopes.size) return;
    // Draft IDs only appear in the session list after the first message.
    const missing = new Set([...this.scopes.values()].map(({ composerId }) => composerId));
    for (const { id } of current) {
      missing.delete(id);
      if (!missing.size) return;
    }
    for (const { id } of previous) {
      if (!missing.has(id)) continue;
      for (const [key, scope] of this.scopes) {
        if (scope.composerId === id) this.scopes.delete(key);
      }
    }
  }
}

export const gitReviewCache = new GitReviewCache();
