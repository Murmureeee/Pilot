import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { expect, it } from "vitest";

import { createTools } from "../src/main/agent-host/tools";
import { readGit } from "../src/main/workspace/git";
import { previewWorkspaceReference } from "../src/main/workspace/reference";
import { searchWorkspace, workspaceSearchPage } from "../src/main/workspace/search";
import { getCommandShell } from "../src/main/workspace/shell";
import type { WorkspaceReferencePreview } from "../src/shared/contract";

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function directoryPreview(
  root: string,
  path: string,
): Extract<WorkspaceReferencePreview, { kind: "directory" }> {
  const result = previewWorkspaceReference(root, { path, workingDirectory: root });
  if (result.kind !== "directory") throw new Error(`Expected a directory preview for ${path}`);
  return result;
}

function treeFiles(root: string, path = "."): string[] {
  return directoryPreview(root, path).entries.flatMap((entry) =>
    entry.kind === "directory" ? treeFiles(root, entry.path) : [entry.path],
  );
}

function searchTools(workingDirectory: string): Record<"glob" | "grep" | "read", AgentTool> {
  const tools = createTools({ workingDirectory, commandShell: getCommandShell() });
  return {
    glob: tools.find((tool) => tool.name === "glob")!,
    grep: tools.find((tool) => tool.name === "grep")!,
    read: tools.find((tool) => tool.name === "read_file")!,
  };
}

function toolLines(result: AgentToolResult): string[] {
  return result.content.flatMap((block) =>
    block.type === "text" ? block.text.replaceAll("\\", "/").split("\n") : [],
  );
}

it("applies root and nested ignore rules consistently across project discovery", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-project-discovery-"));
  const root = realpathSync(fixture.path);
  const visible = [
    "nested/anchored-check.txt",
    "nested/deeper/local-check.txt",
    "nested/inner-pruned/visible-check.txt",
    "nested/嵌套 可见.marker.txt",
    "root-visible.marker.txt",
    "tree/allowed/visible.marker.txt",
  ].sort();
  const hidden = [
    "#literal-check.txt",
    "!literal-check.txt",
    "anchored-check.txt",
    "cache/rescued.marker.txt",
    "hidden.marker.txt",
    "inner-pruned/hidden-check.txt",
    "nested/local-check.txt",
    "nested/root-visible.marker.txt",
    "node_modules/dependency-check.txt",
    "tree/allowed/hidden.marker.txt",
    "tree/blocked/hidden-check.txt",
  ];
  write(
    root,
    ".gitignore",
    [
      "*.marker.txt",
      "!root-visible.marker.txt",
      "/anchored-check.txt",
      "cache/",
      "!cache/rescued.marker.txt",
      "*-pruned/",
      "tree/**",
      "!tree/allowed/",
      "!tree/allowed/visible.marker.txt",
      "!node_modules/",
      "\\#literal-check.txt",
      "\\!literal-check.txt",
      "",
    ].join("\r\n"),
  );
  write(
    root,
    "nested/.gitignore",
    "!嵌套 可见.marker.txt\nroot-visible.marker.txt\n/local-check.txt\n!inner-pruned/\n",
  );
  for (const path of [...visible, ...hidden]) write(root, path, "Discovery marker\n");
  mkdirSync(join(root, "empty"));

  expect(
    treeFiles(root)
      .filter((path) => path.endsWith(".txt"))
      .sort(),
  ).toEqual(visible);
  expect(directoryPreview(root, ".").entries).toContainEqual({ kind: "directory", path: "empty" });
  expect(directoryPreview(root, "empty").entries).toEqual([]);
  expect((await searchWorkspace(root, ".txt")).entries.map(({ path }) => path).sort()).toEqual(
    visible,
  );

  const { glob, grep } = searchTools(root);
  const names = await glob.execute("glob", { pattern: "*.txt" });
  expect(toolLines(names).sort()).toEqual(visible);
  const matches = await grep.execute("grep", { pattern: "Discovery marker" });
  expect(
    toolLines(matches)
      .map((line) => line.split(":1:")[0])
      .sort(),
  ).toEqual(visible);
  const nested = await glob.execute("nested", { pattern: "*.txt", path: "nested/inner-pruned" });
  expect(toolLines(nested)).toEqual(["visible-check.txt"]);
  await expect(glob.execute("ignored", { pattern: "*.txt", path: "cache" })).rejects.toThrow(
    "未找到匹配",
  );
  await expect(
    grep.execute("ignored", { pattern: "Discovery marker", path: "cache" }),
  ).rejects.toThrow("未找到匹配");
});

it("opens an explicitly named ignored file within the workspace boundary", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-project-discovery-open-"));
  const base = realpathSync(fixture.path);
  const root = join(base, "project");
  const path = "hidden/说明 文件.txt";
  write(root, ".gitignore", "hidden/\n");
  write(root, path, "Explicit marker");
  write(base, "outside.txt", "Outside marker");

  expect(previewWorkspaceReference(root, { path })).toEqual({
    kind: "file",
    path,
    text: "Explicit marker",
  });
  const { grep, read } = searchTools(root);
  expect(toolLines(await read.execute("read", { path }))).toEqual(["Explicit marker"]);
  expect(toolLines(await grep.execute("grep", { pattern: "Explicit marker", path }))).toEqual([
    ":1: Explicit marker",
  ]);

  expect(() => previewWorkspaceReference(root, { path: "../outside.txt" })).toThrow("无法预览");
  expect(() => previewWorkspaceReference(root, { path: "hidden/missing.txt" })).toThrow("无法预览");
  expect(() => previewWorkspaceReference(root, { path, workingDirectory: base })).toThrow(
    "工作目录已变更",
  );
  await expect(read.execute("outside", { path: "../outside.txt" })).rejects.toThrow("超出工作目录");
  await expect(
    grep.execute("outside", { pattern: "marker", path: "../outside.txt" }),
  ).rejects.toThrow("超出工作目录");
});

it("uses each linked worktree's own rules and excludes Git metadata from discovery", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-project-discovery-worktree-"));
  const base = realpathSync(fixture.path);
  const project = join(base, "project");
  const worktree = join(base, "worktree");
  write(project, ".gitignore", "!.git\nworktree-check.txt\n");
  await readGit(project, ["init", "-q", "-b", "main", "--template="]);
  await readGit(project, ["add", "--", ".gitignore"]);
  await readGit(project, [
    "-c",
    "user.name=Pilot",
    "-c",
    "user.email=pilot@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "Start",
  ]);
  await readGit(project, ["worktree", "add", "-q", "-b", "feature", worktree]);
  write(worktree, ".gitignore", "!.git\nproject-check.txt\n");
  write(project, ".git/metadata-check.txt", "Metadata marker");
  for (const root of [project, worktree]) {
    write(root, "project-check.txt", "Worktree marker");
    write(root, "worktree-check.txt", "Worktree marker");
  }

  for (const [root, expected] of [
    [project, "project-check.txt"],
    [worktree, "worktree-check.txt"],
    [project, "project-check.txt"],
  ]) {
    const entries = directoryPreview(root, ".").entries.map(({ path }) => path);
    expect(entries.sort()).toEqual([".gitignore", expected]);
    const { entries: mentions } = await searchWorkspace(root, "check.txt");
    expect(mentions).toEqual([{ kind: "file", path: expected }]);
    const { glob, grep } = searchTools(root);
    expect(toolLines(await glob.execute("glob", { pattern: "*-check.txt" }))).toEqual([expected]);
    expect(toolLines(await grep.execute("grep", { pattern: "Worktree marker" }))).toEqual([
      `${expected}:1: Worktree marker`,
    ]);
  }
  await expect(searchTools(worktree).glob.execute("git", { pattern: ".git" })).rejects.toThrow(
    "未找到匹配",
  );
});

it("preserves the separate result limits for directory, mention, Glob and Grep discovery", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-project-discovery-limits-"));
  const root = realpathSync(fixture.path);
  for (let index = 0; index < 205; index++) write(root, `limit-${index}.txt`, "Limit marker");

  const directory = directoryPreview(root, ".");
  expect(directory.entries).toHaveLength(200);
  expect(directory.truncated).toBe(true);
  const results = await searchWorkspace(root, "limit-");
  expect(workspaceSearchPage(results, 0)).toMatchObject({
    matched: 205,
    scanned: 205,
    scanComplete: true,
    nextOffset: 40,
  });
  expect(workspaceSearchPage(results, 0).entries).toHaveLength(40);
  expect(workspaceSearchPage(results, 200).entries).toHaveLength(5);
  const { glob, grep } = searchTools(root);
  expect(toolLines(await glob.execute("glob", { pattern: "limit-*.txt" }))).toHaveLength(200);
  expect(toolLines(await grep.execute("grep", { pattern: "Limit marker" }))).toHaveLength(50);
  expect(
    toolLines(await grep.execute("grep", { pattern: "Limit marker", maxResults: 3 })),
  ).toHaveLength(3);
});
