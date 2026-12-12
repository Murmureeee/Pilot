// @env node
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import {
  WORKSPACE_SEARCH_PAGE_SIZE,
  WORKSPACE_SEARCH_SCAN_LIMIT,
} from "../src/main/workspace/constants";
import { previewWorkspaceReference } from "../src/main/workspace/reference";
import { searchWorkspace, workspaceSearchPage } from "../src/main/workspace/search";

const filesPerDirectory = 100;
const files = Number(process.env.PILOT_SEARCH_BENCHMARK_FILES ?? 500);
const runs = Number(process.env.PILOT_SEARCH_BENCHMARK_RUNS ?? 1);

function seedWorkspace(root: string): void {
  writeFileSync(join(root, ".gitignore"), "match-ignored.txt\n");
  for (let group = 0; group < files / filesPerDirectory; group++) {
    const directory = join(root, `batch-${String(group).padStart(3, "0")}`);
    mkdirSync(directory);
    for (let index = 0; index < filesPerDirectory; index++) {
      const name =
        index === 1 ? "match-ignored" : `${index % 10 === 0 ? "match" : "other"}-${index}`;
      writeFileSync(join(directory, name + ".txt"), "search fixture");
    }
  }
}

function summarize(samples: number[]): { count: number; medianMs: number; p95Ms: number } {
  const sorted = samples.toSorted((left, right) => left - right);
  const percentile = (fraction: number): number =>
    Number(sorted[Math.ceil(fraction * sorted.length) - 1].toFixed(5));
  return { count: samples.length, medianMs: percentile(0.5), p95Ms: percentile(0.95) };
}

it("scans a real project once, pages sorted visible results, and opens a matching file", async () => {
  expect([500, 5000, 50000]).toContain(files);
  expect(Number.isInteger(runs) && runs > 0 && runs <= 20).toBe(true);
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-search-benchmark-"));
  const root = realpathSync.native(fixture.path);
  seedWorkspace(root);
  const totalEntries = files + files / filesPerDirectory + 1;
  const firstPage: number[] = [];
  const morePages: number[] = [];
  const allPages: number[] = [];
  const openFile: number[] = [];
  let matched = 0;
  for (let run = 0; run < runs; run++) {
    const start = performance.now();
    const snapshot = await searchWorkspace(root, "match-");
    let page = workspaceSearchPage(snapshot, 0);
    let elapsed = performance.now() - start;
    firstPage.push(elapsed);
    expect(page.scanned).toBe(Math.min(totalEntries, WORKSPACE_SEARCH_SCAN_LIMIT));
    expect(page.scanComplete).toBe(totalEntries <= WORKSPACE_SEARCH_SCAN_LIMIT);
    expect(page.entries).toHaveLength(WORKSPACE_SEARCH_PAGE_SIZE);
    const paths = page.entries.map((entry) => entry.path);
    while (page.nextOffset !== undefined) {
      expect(page.nextOffset).toBe(paths.length);
      const moreStart = performance.now();
      page = workspaceSearchPage(snapshot, page.nextOffset);
      const pageTime = performance.now() - moreStart;
      morePages.push(pageTime);
      elapsed += pageTime;
      expect(page.entries.length).toBeGreaterThan(0);
      expect(page.entries.length).toBeLessThanOrEqual(WORKSPACE_SEARCH_PAGE_SIZE);
      paths.push(...page.entries.map((entry) => entry.path));
    }
    allPages.push(elapsed);
    matched = page.matched;
    expect(paths).toHaveLength(matched);
    expect(new Set(paths).size).toBe(matched);
    expect(paths.every((path) => /\/match-\d+\.txt$/.test(path))).toBe(true);
    expect(paths).toEqual(paths.toSorted((left, right) => left.localeCompare(right)));
    const groupsScanned = (page.scanned - files / filesPerDirectory - 1) / filesPerDirectory;
    expect(matched).toBeGreaterThanOrEqual(Math.floor(groupsScanned) * 10);
    expect(matched).toBeLessThanOrEqual(Math.ceil(groupsScanned) * 10);
    const openStart = performance.now();
    const preview = previewWorkspaceReference(root, { path: paths.at(-1)! });
    openFile.push(performance.now() - openStart);
    expect(preview).toMatchObject({ kind: "file", text: "search fixture" });
  }
  if (process.env.PILOT_SEARCH_BENCHMARK_FILES) {
    const report = {
      platform: process.platform,
      arch: process.arch,
      files,
      runs,
      scanned: Math.min(totalEntries, WORKSPACE_SEARCH_SCAN_LIMIT),
      scanComplete: totalEntries <= WORKSPACE_SEARCH_SCAN_LIMIT,
      matched,
      pageSize: WORKSPACE_SEARCH_PAGE_SIZE,
      firstPage: summarize(firstPage),
      morePages: summarize(morePages),
      allPages: summarize(allPages),
      openFile: summarize(openFile),
    };
    console.log("WORKSPACE_PERFORMANCE_RESULT " + JSON.stringify(report));
  }
}, 180_000);
