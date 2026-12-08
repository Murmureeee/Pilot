// @env node
import type { Dir, Dirent } from "node:fs";
import { mkdtempDisposableSync, realpathSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "vitest";

import { WORKSPACE_SEARCH_SCAN_LIMIT } from "../src/main/workspace/constants";
import { searchWorkspace, workspaceSearchPage } from "../src/main/workspace/search";

vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  opendir: vi.fn<typeof opendir>(),
}));

const file = (name: string): Dirent =>
  ({ name, isFile: () => true, isDirectory: () => false }) as Dirent;

it("distinguishes an exactly complete scan from a capped scan and pages each sorted path once", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-workspace-search-"));
  const root = realpathSync.native(fixture.path);
  const count = WORKSPACE_SEARCH_SCAN_LIMIT;
  const candidates = Array.from({ length: count - 87 }, (_, index) => file("filler-" + index));
  const matches = Array.from({ length: 85 }, (_, index) =>
    file("报告 " + String(85 - index).padStart(2, "0") + ".md"),
  );
  matches.push(file("old 报告.md"), file("报告"));
  candidates.push(...matches);
  const scanDirectory = (items: Dirent[], closed: () => void): Dir =>
    ({
      async *[Symbol.asyncIterator]() {
        try {
          yield* items;
        } finally {
          closed();
        }
      },
    }) as Dir;
  const closed = vi.fn<() => void>();
  vi.mocked(opendir)
    .mockResolvedValueOnce(scanDirectory(candidates, closed))
    .mockResolvedValueOnce(scanDirectory([...candidates, file("报告 extra.md")], closed));

  const snapshot = await searchWorkspace(root, "报告");
  expect(snapshot).toMatchObject({ scanned: count, scanComplete: true });
  const first = workspaceSearchPage(snapshot, 0);
  const second = workspaceSearchPage(snapshot, first.nextOffset!);
  const last = workspaceSearchPage(snapshot, second.nextOffset!);
  const paths = [first, second, last].flatMap(({ entries }) => entries.map(({ path }) => path));
  expect(paths).toEqual([
    "报告",
    ...Array.from(
      { length: 85 },
      (_, index) => "报告 " + String(index + 1).padStart(2, "0") + ".md",
    ),
    "old 报告.md",
  ]);
  expect(last.nextOffset).toBeUndefined();
  expect(first.matched).toBe(87);
  expect(await searchWorkspace(root, "报告")).toMatchObject({
    scanned: count,
    scanComplete: false,
  });
  expect(closed).toHaveBeenCalledTimes(2);
});

it("closes the directory when a scan is cancelled after opening", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-workspace-search-abort-"));
  const root = realpathSync.native(fixture.path);
  const controller = new AbortController();
  const closed = vi.fn<() => void>();
  vi.mocked(opendir).mockResolvedValueOnce({
    async *[Symbol.asyncIterator]() {
      try {
        yield file("first.txt");
        controller.abort();
        yield file("second.txt");
      } finally {
        closed();
      }
    },
  } as Dir);
  await expect(searchWorkspace(root, ".txt", controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(closed).toHaveBeenCalledOnce();
  await expect(searchWorkspace(root, ".txt", controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(closed).toHaveBeenCalledOnce();
});
