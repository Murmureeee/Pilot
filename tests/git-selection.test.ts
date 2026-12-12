// @env node
import { describe, expect, it } from "vitest";

import { expandedAfterStaging, gitFileKey } from "../src/renderer/src/features/git/selection";
import type { GitStageSelection } from "../src/shared/contract";

describe("Git review selection", () => {
  const change: GitStageSelection = { path: "src/item:1.ts", area: "unstaged", revision: "base" };
  const pending = gitFileKey(change);
  const staged = gitFileKey({ ...change, area: "staged" });
  const historical = gitFileKey({ ...change, area: "comparison" });
  const opened = new Set([pending, historical]);

  it("moves a staged file to the destination without losing the comparison or previous range", () => {
    expect(expandedAfterStaging(opened, change, undefined)).toEqual(new Set([historical, staged]));
    expect(expandedAfterStaging(opened, change, "unstaged")).toEqual(new Set([historical]));
    expect(opened).toEqual(new Set(["unstaged:src/item:1.ts", "comparison:src/item:1.ts"]));
  });

  it("leaves the partially staged source expanded and opens a newly tracked file", () => {
    expect(expandedAfterStaging(opened, { ...change, hunks: [0] }, undefined)).toEqual(opened);
    const untracked = { ...change, area: "untracked" as const };
    expect(expandedAfterStaging(new Set([gitFileKey(untracked)]), untracked, undefined)).toEqual(
      new Set([staged]),
    );
  });
});
