// @env node
import { spawnSync } from "node:child_process";
import { mkdtempDisposableSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

const timing = { count: 3, medianMs: 12, p95Ms: 25 };
const conversation = {
  longMessages: 1200,
  sessions: 8,
  attachmentCount: 8,
  coldRuns: 6,
  switches: 8,
};

function report(
  directory: string,
  input: string,
  mode = "performance",
): { status: number | null; stdout: string } {
  return spawnSync(process.execPath, ["scripts/report-engineering.mjs", mode], {
    input,
    encoding: "utf8",
    env: { ...process.env, RUNNER_TEMP: directory, GITHUB_STEP_SUMMARY: "" },
  });
}

it("reads Windows release metadata and fails closed on an empty catalog", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-releases-"));
  const release = {
    tag_name: "v1.0.0",
    published_at: "2026-01-01",
    assets: [{ name: "pilot-1.0.0-x64-setup.exe", size: 123 }],
  };
  expect(report(scratch.path, "[]", "releases").status).toBe(1);
  expect(
    report(scratch.path, JSON.stringify([{ ...release, draft: true }]), "releases").status,
  ).toBe(1);
  expect(report(scratch.path, "\uFEFF" + JSON.stringify([release]), "releases").status).toBe(0);
  expect(readFileSync(join(scratch.path, "pilot-metrics", "releases.json"), "utf8")).toContain(
    "x64-setup.exe",
  );
});

it("keeps the local toolchain in sync with each CI job", () => {
  const node = readFileSync(".node-version", "utf8").trim();
  const { packageManager } = JSON.parse(readFileSync("package.json", "utf8"));
  expect(node).toMatch(/^\d+\.\d+\.\d+$/);
  expect(packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
  for (const file of readdirSync(".github/workflows").filter((name) => /\.ya?ml$/.test(name))) {
    const contents = readFileSync(join(".github/workflows", file), "utf8");
    for (const pin of contents.matchAll(/node-version:\s*['"]?([\d.]+)/g)) {
      expect(pin[1]).toBe(node);
    }
    for (const pin of contents.matchAll(
      /uses: pnpm\/action-setup@[^\n]+\n\s+with:\s+version:\s*['"]?([\d.]+)/g,
    )) {
      expect("pnpm@" + pin[1]).toBe(packageManager);
    }
  }
});

it("keeps separate performance samples for each fixture and profiling build", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-metrics-"));
  const metrics = join(scratch.path, "pilot-metrics");
  for (const change of [{}, { attachmentCount: 0 }, { sessions: 1000 }, { longMessages: 5000 }]) {
    const data = {
      version: "0.28.0",
      platform: "win32",
      arch: "x64",
      artifact: "electron-vite build",
      fixture: { ...conversation, ...change },
      durations: { firstOpenLong: timing },
    };
    const result = report(scratch.path, "CONVERSATION_PERFORMANCE_RESULT " + JSON.stringify(data));
    expect(result.status).toBe(0);
  }
  for (const profiled of [false, true]) {
    const data = {
      fixture: { messageCount: 1200, coldRuns: 3, switches: 60 },
      durations: { longFindOpen: { ...timing, chatRender: profiled ? timing : undefined } },
    };
    const result = report(scratch.path, "ENDURANCE_PERFORMANCE_RESULT " + JSON.stringify(data));
    expect(result.status).toBe(0);
  }
  expect(readdirSync(metrics).sort()).toEqual([
    "conversations-1200-1000-8-6-8.json",
    "conversations-1200-8-0-6-8.json",
    "conversations-5000-8-8-6-8.json",
    "conversations.json",
    "endurance-profile.json",
    "endurance.json",
  ]);
  expect(JSON.parse(readFileSync(join(metrics, "conversations.json"), "utf8"))).toMatchObject({
    data: { fixture: conversation, durations: { firstOpenLong: timing } },
  });
});

it("rejects unexpected text and ambiguous measurements without copying them to CI summaries", () => {
  using scratch = mkdtempDisposableSync(join(tmpdir(), "pilot-metrics-"));
  const line =
    "WORKSPACE_PERFORMANCE_RESULT " + JSON.stringify({ files: 5000, runs: 3, firstPage: timing });
  const privateLine =
    "WORKSPACE_PERFORMANCE_RESULT " +
    JSON.stringify({
      files: 5000,
      runs: 3,
      firstPage: timing,
      details: [{ file: "private-fixture.txt" }],
    });
  for (const input of [privateLine, line + "\n" + line, "not a result"]) {
    const result = report(scratch.path, input);
    expect(result.status).toBe(1);
    expect(result.stdout).not.toContain("private-fixture");
  }
  expect(readdirSync(scratch.path)).toEqual([]);
});
