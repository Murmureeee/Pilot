// @env node
import { describe, expect, it } from "vitest";

import {
  GIT_COMPARISON_READING_LIMIT,
  GIT_REVIEW_SCOPE_LIMIT,
} from "../src/renderer/src/features/git/constants";
import { GitReviewCache } from "../src/renderer/src/features/git/review-cache";
import { gitFileKey } from "../src/renderer/src/features/git/selection";
import type { RangeReading } from "../src/renderer/src/features/git/types";

function reading(filter: string, files = 1): RangeReading {
  const expanded = new Set(
    Array.from({ length: files }, (_, i) =>
      gitFileKey({ area: "comparison", path: "src/file-" + i + ".ts" }),
    ),
  );
  return {
    filter,
    expanded,
    reviewed: new Set(["comparison:src/file-0.ts"]),
    treeOpen: true,
    scrollTop: 190,
    treeWidth: 250,
  };
}

function retained(readings: ReadonlyMap<string, RangeReading>): number[] {
  let files = 0;
  for (const { expanded } of readings.values()) files += expanded.size;
  return [readings.size, files];
}

describe("Git review cache", () => {
  it("bounds retained readings for 512 different commits without displacing live changes", () => {
    const scope = new GitReviewCache().open("session", "/project");
    const live = reading("live");
    scope.ranges.set("live", live);
    const baseline = new Map<string, RangeReading>();
    for (let i = 1; i <= 512; i++) {
      const id = i.toString(16).padStart(40, "0");
      const key = JSON.stringify(["session", "/project", "compare-commit", { kind: "commit", id }]);
      const entry = reading(id, 256);
      baseline.set(key, entry);
      scope.comparisons.set(key, entry);
    }
    expect(retained(baseline)).toEqual([512, 131072]);
    expect(retained(scope.comparisons)).toEqual([8, 2048]);
    expect([...scope.comparisons.keys()]).toEqual([...baseline.keys()].slice(-8));
    expect(scope.ranges.get("live")).toBe(live);
  });

  it("keeps a revisited branch comparison even if its state did not change", () => {
    const { comparisons } = new GitReviewCache().open("session", "/project");
    const branch = reading("origin/main");
    comparisons.set("branch", branch);
    for (let i = 1; i < GIT_COMPARISON_READING_LIMIT; i++)
      comparisons.set(String(i), reading("commit"));
    comparisons.touch("branch");
    comparisons.set("new", reading("new"));
    expect(comparisons.size).toBe(GIT_COMPARISON_READING_LIMIT);
    expect(comparisons.get("branch")).toBe(branch);
    expect(comparisons.has("1")).toBe(false);
  });

  it("restores navigation and reading positions per composer and worktree", () => {
    const cache = new GitReviewCache();
    const main = cache.open("a", "/project");
    main.navigation.setState({ gitRange: "staged" });
    main.ranges.set("staged", reading("main"));
    const worktree = cache.open("a", "/worktree");
    worktree.navigation.setState({
      gitRange: "compare-branch",
      comparison: { kind: "branch", ref: "origin/main" },
    });
    worktree.comparisons.set("branch", reading("worktree"));
    expect(cache.open("b", "/project").navigation.getState().gitRange).toBe("live");
    expect(cache.open("a", "/project").ranges.get("staged")).toEqual(reading("main"));
    expect(main.navigation.getState().gitRange).toBe("staged");
    expect(cache.open("a", "/worktree").comparisons.get("branch")).toEqual(reading("worktree"));
    expect(worktree.navigation.getState().comparison).toEqual({
      kind: "branch",
      ref: "origin/main",
    });
  });

  it("removes all worktrees on session deletion, preserving drafts until created and deleted", () => {
    const cache = new GitReviewCache();
    const draft = cache.open("draft", null);
    const session = cache.open("old", "/project");
    const worktree = cache.open("old", "/worktree");
    const other = cache.open("other", "/project");
    const retainedSessions = [{ id: "other" }];
    cache.pruneDeleted([{ id: "old" }, ...retainedSessions], retainedSessions);
    expect(cache.open("old", "/project")).not.toBe(session);
    expect(cache.open("old", "/worktree")).not.toBe(worktree);
    expect(cache.open("other", "/project")).toBe(other);
    expect(cache.open("draft", null)).toBe(draft);
    const created = [{ id: "draft" }, ...retainedSessions];
    cache.pruneDeleted(retainedSessions, created);
    expect(cache.open("draft", null)).toBe(draft);
    cache.pruneDeleted(created, retainedSessions);
    expect(cache.open("draft", null)).not.toBe(draft);
  });

  it("also bounds scopes for drafts which never enter the session list", () => {
    const cache = new GitReviewCache();
    const first = cache.open("first", null);
    const second = cache.open("second", null);
    for (let i = 2; i < GIT_REVIEW_SCOPE_LIMIT; i++) cache.open(String(i), null);
    expect(cache.open("first", null)).toBe(first);
    cache.open("next", null);
    expect(cache.open("first", null)).toBe(first);
    expect(cache.open("second", null)).not.toBe(second);
  });
});
