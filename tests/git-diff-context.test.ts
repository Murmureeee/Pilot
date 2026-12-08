// @env node
import { mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { GIT_DIFF_CONTEXT_CAPACITY } from "../src/main/workspace/constants";
import { GitDiffContextCache } from "../src/main/workspace/git-diff-context";
import { buildTextDiff } from "../src/main/workspace/text-diff";

it("expires context on eviction and rejects a different session, directory or invalid page", () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-context-cache-"));
  const root = realpathSync.native(fixture.path);
  const path = "file.txt";
  const after = Array.from({ length: 80 }, (_, index) => "line " + (index + 1)).join("\n");
  const { diff } = buildTextDiff(after.replace("line 20\n", "previous 20\n"), after);
  writeFileSync(join(root, path), after);
  const cache = new GitDiffContextCache();
  const source = { root, path, after, diff };
  const first = cache.save("session", root, source)!;
  const request = {
    revision: first.revision,
    gapIndex: 0,
    offset: 0,
    direction: "backward",
  } as const;
  expect(() => cache.page("another", root, request)).toThrow("差异上下文已失效");
  expect(() => cache.page("session", join(root, "another"), request)).toThrow("差异上下文已失效");
  expect(() => cache.page("session", root, { ...request, gapIndex: 100 })).toThrow("找不到选中的");
  expect(() => cache.page("session", root, { ...request, offset: 100 })).toThrow("找不到选中的");
  expect(cache.page("session", root, request).lines.at(-1)).toMatchObject({
    before: 16,
    after: 16,
    text: "line 16",
  });
  for (let index = 0; index < GIT_DIFF_CONTEXT_CAPACITY; index++)
    cache.save("session", root, source);
  expect(() => cache.page("session", root, request)).toThrow("差异上下文已失效");
  expect(
    cache.save("session", root, { ...source, diff: { ...diff, truncated: true } }),
  ).toBeUndefined();
});
