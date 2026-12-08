// @env node
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import {
  readGitComparison,
  readGitComparisonDiff,
  readGitComparisonOptions,
} from "../src/main/workspace/git-comparison";
import type { GitComparisonView } from "../src/shared/contract";

function git(directory: string, ...args: string[]): string {
  return execFileSync("git", ["--no-optional-locks", ...args], {
    cwd: directory,
    encoding: "utf8",
    windowsHide: true,
  }).trimEnd();
}

function init(directory: string): void {
  git(directory, "init", "-q", "--template=", "--initial-branch=main");
  git(directory, "config", "user.name", "Pilot Test");
  git(directory, "config", "user.email", "pilot@example.invalid");
  git(directory, "config", "commit.gpgsign", "false");
  git(directory, "config", "core.autocrlf", "false");
}

function details(directory: string, view: GitComparisonView, path: string) {
  const { request: selection, before, after, changes } = view;
  const previousPath = changes.find((change) => change.path === path)?.previousPath;
  return readGitComparisonDiff(directory, { selection, before, after, path, previousPath });
}

it("compares committed branches at their merge base and leaves both worktrees and indexes untouched", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-git-comparison-"));
  const root = realpathSync.native(fixture.path);
  const project = join(root, "base project");
  const worktree = join(root, "task worktree");
  mkdirSync(join(project, "资料"), { recursive: true });
  init(project);
  writeFileSync(join(project, "same.txt"), "one\ntwo\nthree\n");
  writeFileSync(join(project, "rename.txt"), "retained when moved\n");
  writeFileSync(join(project, "delete.txt"), "delete this\n");
  writeFileSync(join(project, "资料", "二进制.bin"), Buffer.from([0, 1, 2]));
  git(project, "add", ".");
  git(project, "commit", "-qm", "Baseline");
  const ancestor = git(project, "rev-parse", "HEAD");
  git(project, "worktree", "add", "-q", "-b", "task", worktree);
  writeFileSync(join(project, "base-only.txt"), "a separate main commit\n");
  git(project, "add", ".");
  git(project, "commit", "-qm", "Main moved forward");
  git(project, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(project, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  const main = git(project, "rev-parse", "HEAD");
  writeFileSync(join(worktree, "same.txt"), "one\nchanged\nthree\n");
  git(worktree, "mv", "rename.txt", "资料/重命名.txt");
  unlinkSync(join(worktree, "delete.txt"));
  writeFileSync(join(worktree, "资料", "二进制.bin"), Buffer.from([0, 2, 3]));
  git(worktree, "add", ".");
  git(worktree, "commit", "-qm", "Task commit");
  const task = git(worktree, "rev-parse", "HEAD");
  writeFileSync(join(worktree, "same.txt"), "staged\none\nchanged\nthree\n");
  git(worktree, "add", "same.txt");
  writeFileSync(join(worktree, "same.txt"), "unstaged\nstaged\none\nchanged\nthree\n");
  const snapshots = [project, worktree].map((directory) => ({
    directory,
    status: git(directory, "status", "--porcelain=v2", "-z"),
    index: readFileSync(
      git(directory, "rev-parse", "--path-format=absolute", "--git-path", "index"),
    ),
    content: readFileSync(join(directory, "same.txt")),
  }));

  expect(await readGitComparisonOptions(worktree)).toEqual({
    head: { id: task, branch: "task" },
    branches: [
      { ref: "refs/heads/main", name: "main", kind: "local" },
      { ref: "refs/heads/task", name: "task", kind: "local" },
      { ref: "refs/remotes/origin/main", name: "origin/main", kind: "remote" },
    ],
    commits: [
      { id: task, subject: "Task commit", parentCount: 1 },
      { id: ancestor, subject: "Baseline", parentCount: 0 },
    ],
  });
  const selection = { kind: "branch", ref: "refs/remotes/origin/main" } as const;
  const range = await readGitComparison(worktree, selection);
  expect(range).toMatchObject({
    before: ancestor,
    after: task,
    branch: "task",
    baseName: "origin/main",
    directory: worktree,
  });
  expect(range.changes).toEqual([
    { path: "delete.txt", kind: "deleted", stats: { added: 0, removed: 1 } },
    { path: "same.txt", kind: "modified", stats: { added: 1, removed: 1 } },
    { path: "资料/二进制.bin", kind: "modified" },
    {
      path: "资料/重命名.txt",
      previousPath: "rename.txt",
      kind: "renamed",
      stats: { added: 0, removed: 0 },
    },
  ]);
  expect(
    git(worktree, "-c", "core.quotePath=false", "diff", "--name-status", "-M", ancestor, task),
  ).toBe("D\tdelete.txt\nM\tsame.txt\nM\t资料/二进制.bin\nR100\trename.txt\t资料/重命名.txt");
  expect(await details(worktree, range, "same.txt")).toMatchObject({
    canOpen: true,
    lineTargets: { 1: 3, 2: 4, 3: 5 },
    diff: {
      truncated: false,
      hunks: [
        [
          { kind: "context", text: "one", before: 1, after: 1 },
          { kind: "removed", text: "two", before: 2 },
          { kind: "added", text: "changed", after: 2 },
          { kind: "context", text: "three", before: 3, after: 3 },
        ],
      ],
    },
  });
  expect(await details(worktree, range, "delete.txt")).toMatchObject({
    canOpen: false,
    diff: { hunks: [[{ kind: "removed", text: "delete this", before: 1 }]] },
  });
  expect(await details(worktree, range, "资料/二进制.bin")).toMatchObject({
    diff: null,
    canOpen: false,
    patch: expect.stringContaining("Binary files"),
  });
  expect(await details(worktree, range, "资料/重命名.txt")).toMatchObject({
    diff: null,
    canOpen: false,
    patch: expect.stringContaining("similarity index 100%"),
  });
  const reverse = await readGitComparison(project, { kind: "branch", ref: "refs/heads/task" });
  expect(reverse).toMatchObject({
    before: ancestor,
    after: main,
    branch: "main",
    changes: [{ path: "base-only.txt", kind: "added", stats: { added: 1, removed: 0 } }],
  });
  await expect(details(project, range, "same.txt")).rejects.toThrow("比较范围已变更");
  const nested = await readGitComparison(join(worktree, "资料"), selection);
  expect(nested.changes.map(({ path }) => path)).toEqual(["资料/二进制.bin", "资料/重命名.txt"]);
  await expect(details(join(worktree, "资料"), nested, "same.txt")).rejects.toThrow("找不到这条");
  for (const { directory, status, index, content } of snapshots) {
    expect(git(directory, "status", "--porcelain=v2", "-z")).toBe(status);
    expect(
      readFileSync(git(directory, "rev-parse", "--path-format=absolute", "--git-path", "index")),
    ).toEqual(index);
    expect(readFileSync(join(directory, "same.txt"))).toEqual(content);
  }
});

it("reviews roots against the empty tree and merges against their first parent", async () => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "pilot-git-comparison-parents-"));
  const root = realpathSync.native(fixture.path);
  init(root);
  await expect(readGitComparisonOptions(root)).resolves.toEqual({
    head: null,
    branches: [],
    commits: [],
  });
  await expect(readGitComparison(root, { kind: "branch", ref: "refs/heads/main" })).rejects.toThrow(
    "还没有提交",
  );
  writeFileSync(join(root, "root.txt"), "root\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "Root");
  const initial = git(root, "rev-parse", "HEAD");
  git(root, "switch", "-qc", "topic");
  writeFileSync(join(root, "topic.txt"), "topic\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "Topic");
  git(root, "switch", "-q", "main");
  writeFileSync(join(root, "main.txt"), "main\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "Main");
  const main = git(root, "rev-parse", "HEAD");
  git(root, "merge", "-q", "--no-ff", "-m", "Merge topic", "topic");
  const merge = git(root, "rev-parse", "HEAD");
  const tree = git(root, "rev-parse", "HEAD^{tree}");
  git(root, "branch", "unrelated", git(root, "commit-tree", tree, "-m", "Unrelated"));
  await expect(
    readGitComparison(root, { kind: "branch", ref: "refs/heads/unrelated" }),
  ).rejects.toThrow("没有共同祖先");
  await expect(
    readGitComparison(root, { kind: "branch", ref: "refs/heads/main^{commit}" }),
  ).rejects.toThrow("找不到选中的基准分支");
  await expect(readGitComparison(root, { kind: "commit", id: tree })).rejects.toThrow(
    "找不到选中的提交",
  );
  expect((await readGitComparisonOptions(root)).commits[0]).toEqual({
    id: merge,
    subject: "Merge topic",
    parentCount: 2,
  });
  const merged = await readGitComparison(root, { kind: "commit", id: merge });
  expect(merged).toMatchObject({
    before: main,
    after: merge,
    parentCount: 2,
    changes: [{ path: "topic.txt", kind: "added", stats: { added: 1, removed: 0 } }],
  });
  const first = await readGitComparison(root, { kind: "commit", id: initial });
  expect(first).toMatchObject({
    before: null,
    after: initial,
    parentCount: 0,
    changes: [{ path: "root.txt", kind: "added", stats: { added: 1, removed: 0 } }],
  });
  expect(await details(root, first, "root.txt")).toMatchObject({
    canOpen: true,
    diff: { hunks: [[{ kind: "added", text: "root", after: 1 }]] },
  });
  git(root, "switch", "-q", "--detach", merge);
  await expect(
    readGitComparison(root, { kind: "branch", ref: "refs/heads/topic" }),
  ).rejects.toThrow("游离 HEAD");
  await expect(readGitComparison(root, { kind: "commit", id: merge })).resolves.toMatchObject({
    before: main,
    branch: null,
  });
});
