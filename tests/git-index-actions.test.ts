// @env node
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { expect, it, vi } from "vitest";

import { AgentHost } from "../src/main/agent-host/host";
import { McpManager } from "../src/main/agent-host/mcp";
import * as models from "../src/main/agent-host/models";
import { SessionStore } from "../src/main/agent-host/session-store";
import type { Settings } from "../src/main/settings/types";
import type { GitDiffRequest, UiAgentEvent } from "../src/shared/contract";

vi.mock("electron", () => ({ safeStorage: {} }));

function fixture(root: string): {
  project: string;
  index: string;
  host: AgentHost;
  composerId: string;
  git(...args: string[]): string;
  write(path: string, content: string | Buffer): void;
  selection(
    path: string,
    area: GitDiffRequest["area"],
    hunks?: number[],
  ): Promise<{ path: string; revision: string; hunks?: number[] }>;
} {
  const project = join(realpathSync(root), "Project");
  mkdirSync(project);
  const git = (...args: string[]): string =>
    execFileSync("git", ["--no-optional-locks", ...args], {
      cwd: project,
      windowsHide: true,
      encoding: "utf8",
    }).replace(/\n$/, "");
  git("init", "-q", "--initial-branch=review");
  git("config", "user.name", "Pilot Test");
  git("config", "user.email", "pilot@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  git("config", "core.safecrlf", "false");
  const provider = { id: "faux", kind: "faux", name: "Faux", modelId: "faux-default" } as const;
  const settings: Settings = {
    providers: [provider],
    activeProviderId: provider.id,
    approvalMode: "full-access",
  };
  const host = new AgentHost({
    store: new SessionStore(join(root, "sessions")),
    getSettings: () => settings,
    saveSettings: vi.fn<(settings: Settings) => void>(),
    broadcast: vi.fn<(event: UiAgentEvent) => void>(),
    skillsDir: join(root, "skills"),
    mcp: new McpManager(() => settings, "0.0.0"),
  });
  const { composerId } = host.openProject(project);
  return {
    project,
    index: join(project, ".git", "index"),
    host,
    composerId,
    git,
    write(path, content) {
      writeFileSync(join(project, path), content);
    },
    async selection(path, area, hunks) {
      const detail = await host.getGitFileDiff(composerId, { path, area, live: true });
      expect(detail.revision).toBeDefined();
      expect(!hunks || detail.selectableHunks).toBe(true);
      return { path, revision: detail.revision!, hunks };
    },
  };
}

it("returns workspace-relative paths and old line numbers for a deleted file in a Git subfolder", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-select-"));
  const { project, host, git, write } = fixture(temp.path);
  const path = "packages/reports/old # notes.txt";
  mkdirSync(join(project, "packages", "reports"), { recursive: true });
  write(path, "first\nsecond\n");
  git("add", "--", path);
  git("commit", "-qm", "Add a nested report");
  unlinkSync(join(project, path));
  const { composerId } = host.openProject(join(project, "packages", "reports"));
  const view = await host.getGitFileDiff(composerId, { path, area: "unstaged", live: true });
  expect(view.referencePaths).toEqual({ path: "old # notes.txt" });
  expect(view.canOpen).toBe(false);
  expect(view.diff?.hunks.flat()).toMatchObject([
    { kind: "removed", before: 1, text: "first" },
    { kind: "removed", before: 2, text: "second" },
  ]);
});

it("rejects a comparison that finishes after switching chats in the same workspace", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-scope-"));
  const { composerId, host, git, write } = fixture(temp.path);
  write("notes.md", "Committed\n");
  git("add", "notes.md");
  git("commit", "-qm", "Baseline");
  const comparison = host.getGitComparison(composerId, {
    kind: "commit",
    id: git("rev-parse", "HEAD"),
  });
  expect(host.newSession().composerId).not.toBe(composerId);
  await expect(comparison).rejects.toThrow("会话已切换");
});

it("exports complete Git patches and Markdown for the selected version without updating the index", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-export-"));
  const { project, composerId, host, git, write, index } = fixture(temp.path);
  const path = "notes.md";
  write(path, "# Committed\n");
  git("add", path);
  git("commit", "-qm", "Baseline");
  const selection = { kind: "commit", id: git("rev-parse", "HEAD") } as const;
  const { before, after } = await host.getGitComparison(composerId, selection);
  write(path, "# Staged\n");
  git("add", path);
  write(path, "# Working\n");
  write("-new.bin", Buffer.from([0, 1, 2]));
  const indexBefore = readFileSync(index);
  const revision = { selection, before, after, path };
  expect((await host.getGitComparisonDiff(composerId, revision)).markdown).toBe("# Committed\n");
  for (const area of ["staged", "unstaged"] as const) {
    const file = await host.getGitFileDiff(composerId, { area, path, live: true });
    expect(file.markdown).toBe(area === "staged" ? "# Staged\n" : "# Working\n");
  }
  const rootPatch = await host.getGitPatch(composerId, { range: "comparison", ...revision });
  expect(rootPatch).toContain("+# Committed\n");
  expect(rootPatch).not.toContain("Working");
  const staged = await host.getGitPatch(composerId, { range: "staged" });
  expect(staged).toContain("-# Committed\n+# Staged\n");
  const unstaged = await host.getGitPatch(composerId, { range: "unstaged" });
  expect(unstaged).toContain("-# Staged\n+# Working\n");
  const untracked = await host.getGitPatch(composerId, { range: "untracked" });
  expect(untracked).toContain("GIT binary patch");
  const live = await host.getGitPatch(composerId, { range: "live" });
  expect(live).toContain("-# Committed\n+# Working\n");
  expect(live).toContain(untracked);
  expect(await host.getGitPatch(composerId, { range: "live", path })).not.toContain("-new.bin");
  execFileSync("git", ["apply", "--check", "--reverse", "-"], {
    cwd: project,
    input: live,
    windowsHide: true,
  });
  expect(readFileSync(index)).toEqual(indexBefore);
  await expect(
    host.getGitPatch(composerId, { range: "live", path: "../notes.md" }),
  ).rejects.toThrow("没有可复制");
});

it("limits exported patches to the selected subdirectory and rejects stale base or target IDs", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-export-scope-"));
  const { project, host, git, write } = fixture(temp.path);
  mkdirSync(join(project, "inner"));
  write("outer.txt", "original\n");
  write("inner/file.txt", "original\n");
  git("add", ".");
  git("commit", "-qm", "Baseline");
  git("branch", "base");
  git("mv", "inner/file.txt", "inner/renamed.txt");
  write("outer.txt", "outside\n");
  git("commit", "-am", "Rename and modify");
  write("outer.txt", "local outside\n");
  write("inner/renamed.txt", "local inside\n");
  write("inner/untracked.txt", "untracked\n");
  write("untracked.txt", "local outside\n");
  const { composerId } = host.openProject(join(project, "inner"));
  const selection = { kind: "branch", ref: "refs/heads/base" } as const;
  const { before, after } = await host.getGitComparison(composerId, selection);
  const request = { range: "comparison", selection, before, after } as const;
  const patch = await host.getGitPatch(composerId, request);
  expect(patch).toContain("rename from inner/file.txt\nrename to inner/renamed.txt");
  expect(patch).not.toContain("outside");
  expect(await host.getGitPatch(composerId, { ...request, path: "inner/renamed.txt" })).toEqual(
    patch,
  );
  await expect(host.getGitPatch(composerId, { ...request, path: "outer.txt" })).rejects.toThrow(
    "找不到",
  );
  await expect(host.getGitPatch(composerId, { ...request, after: before! })).rejects.toThrow(
    "比较范围已变更",
  );
  const live = await host.getGitPatch(composerId, { range: "live" });
  expect(live).toContain("+local inside\n");
  expect(live).toContain("+untracked\n");
  expect(live).not.toContain("outside");
  git("branch", "-f", "base", "HEAD");
  await expect(host.getGitPatch(composerId, request)).rejects.toThrow("比较范围已变更");
});

it("exports unborn branches and inferred worktree renames without adding unrelated untracked files", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-export-new-"));
  const { project, composerId, host, git, write } = fixture(temp.path);
  await expect(host.getGitPatch(composerId, { range: "live" })).rejects.toThrow("没有可复制");
  write("before.markdown", "# Name\n");
  git("add", "before.markdown");
  expect(await host.getGitPatch(composerId, { range: "live" })).toContain("+# Name\n");
  git("commit", "-qm", "Baseline");
  renameSync(join(project, "before.markdown"), join(project, "after.markdown"));
  write("other.txt", "unrelated\n");
  const request = { range: "unstaged", path: "after.markdown" } as const;
  const patch = await host.getGitPatch(composerId, request);
  expect(patch).toContain("--- a/before.markdown");
  expect(patch).toContain("+++ b/after.markdown");
  expect(patch).not.toContain("unrelated");
  expect(await host.getGitPatch(composerId, { range: "untracked" })).not.toContain(
    "after.markdown",
  );
  execFileSync("git", ["apply", "--check", "--reverse", "-"], {
    cwd: project,
    input: patch,
    windowsHide: true,
  });
});

it("does not copy unrelated descendants when a tracked file becomes a directory", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-export-dir-"));
  const { project, composerId, host, git, write } = fixture(temp.path);
  write("entry", "old\n");
  git("add", "entry");
  git("commit", "-qm", "Baseline");
  unlinkSync(join(project, "entry"));
  mkdirSync(join(project, "entry"));
  write("entry/nested", "new\n");
  git("add", "-A");
  await expect(host.getGitPatch(composerId, { range: "staged", path: "entry" })).rejects.toThrow(
    "无法完整导出",
  );
  expect(await host.getGitPatch(composerId, { range: "staged" })).toContain("+++ b/entry/nested");
});

it("pages unchanged lines around Git hunks while keeping staged, unstaged and committed source separate", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-context-"));
  const { composerId, host, git, write, index } = fixture(temp.path);
  const path = "上下文.txt";
  const base = Array.from({ length: 240 }, (_, offset) => "line " + (offset + 1)).join("\n") + "\n";
  write(path, base);
  git("add", "--", path);
  git("commit", "-qm", "Baseline");
  const committed = base
    .replace("line 70\n", "committed 70\n")
    .replace("line 155\n", "committed 155\n");
  write(path, committed);
  git("add", "--", path);
  git("commit", "-qm", "Commit two changes");
  const selection = { kind: "commit", id: git("rev-parse", "HEAD") } as const;
  const { before, after } = await host.getGitComparison(composerId, selection);
  const stagedText = committed.replaceAll("committed ", "staged ");
  write(path, stagedText);
  git("add", "--", path);
  const worktree = "local prefix\n" + stagedText.replace("line 90\n", "working 90\n");
  write(path, worktree);
  const indexBefore = readFileSync(index);

  const review = await host.getGitComparisonDiff(composerId, { selection, before, after, path });
  const staged = await host.getGitFileDiff(composerId, { path, area: "staged", live: true });
  const unstaged = await host.getGitFileDiff(composerId, { path, area: "unstaged", live: true });
  expect(review.context?.gaps).toEqual([
    { index: 0, before: 1, after: 1, count: 66 },
    { index: 1, before: 74, after: 74, count: 78 },
    { index: 2, before: 159, after: 159, count: 82 },
  ]);
  expect(staged.context?.gaps).toEqual(review.context?.gaps);
  expect(staged.diff?.hunks).toHaveLength(2);
  expect(staged.selectableHunks).toBe(true);
  expect(staged.context?.revision).not.toBe(staged.revision);
  expect(unstaged.context?.gaps[0]).toMatchObject({ index: 1, before: 4, after: 5 });

  const leading = {
    revision: review.context!.revision,
    gapIndex: 0,
    direction: "backward",
  } as const;
  const first = host.getGitDiffContext(composerId, { ...leading, offset: 0 });
  expect(first.lines).toHaveLength(40);
  expect(first.lines[0]).toEqual({ kind: "context", text: "line 27", before: 27, after: 27 });
  expect(first.lines.at(-1)).toMatchObject({ before: 66, after: 66 });
  expect(first.lineTargets?.[66]).toBe(67);
  expect(first.nextOffset).toBe(40);
  const rest = host.getGitDiffContext(composerId, { ...leading, offset: first.nextOffset! });
  expect(rest.lines).toHaveLength(26);
  expect(rest.lines.at(-1)).toMatchObject({ before: 26, after: 26 });
  expect(rest.nextOffset).toBeUndefined();

  const middle = host.getGitDiffContext(composerId, {
    revision: staged.context!.revision,
    gapIndex: 1,
    direction: "forward",
    offset: 0,
  });
  expect(middle.lines[0]).toMatchObject({ text: "line 74", before: 74, after: 74 });
  expect(middle.lines.at(-1)).toMatchObject({ before: 113, after: 113 });
  expect(middle.lineTargets?.[89]).toBe(90);
  expect(middle.lineTargets?.[90]).toBeUndefined();
  const trailing = host.getGitDiffContext(composerId, {
    revision: unstaged.context!.revision,
    gapIndex: 2,
    direction: "forward",
    offset: 0,
  });
  expect(trailing.lines[0]).toMatchObject({ before: 94, after: 95, text: "line 94" });
  expect(trailing.canOpen).toBe(true);
  expect(trailing.lineTargets).toBeUndefined();
  expect(readFileSync(index)).toEqual(indexBefore);

  write(path, worktree.replace("line 27\n", "worktree changed after opening diff\n"));
  const repeated = host.getGitDiffContext(composerId, { ...leading, offset: 0 });
  expect(repeated.lines).toEqual(first.lines);
  expect(repeated.lineTargets?.[27]).toBeUndefined();
});

it("commits only the selected task hunk and preserves the other staged and worktree edits in the same file", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-select-"));
  const { project, index, host, composerId, git, write, selection } = fixture(temp.path);
  const path = "mixed # file.txt";
  const file = join(project, path);
  const source = Array.from({ length: 100 }, (_, offset) => "source " + (offset + 1)).join("\r\n");
  const staged = source.replace("source 5\r\n", "user staged one\r\nuser staged two\r\n");
  const user = staged.replace("source 27\r\n", "user worktree one\r\nuser worktree two\r\n");
  const task = user
    .replace("source 54\r\n", "task to commit\r\n")
    .replace("source 83\r\n", "task kept\r\n");
  git("config", "core.autocrlf", "true");
  write(path, source);
  write("other.txt", "original\n");
  git("add", ".");
  git("commit", "-qm", "Fixture");
  write(path, staged);
  write("other.txt", "unrelated staged\n");
  git("add", "--", path, "other.txt");
  write(path, user);
  write("untracked.txt", "unrelated untracked\n");

  const faux = fauxProvider({ tokensPerSecond: 100_000 });
  faux.appendResponses([
    fauxAssistantMessage([fauxToolCall("write_file", { path, content: task })], {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage([fauxText("Edited the shared file.")]),
  ]);
  const catalog = createModels();
  catalog.setProvider(faux.provider);
  const resolve = vi.spyOn(models, "resolveModel").mockReturnValue({
    model: faux.getModel()!,
    streamFn: catalog.streamSimple.bind(catalog),
  });
  try {
    await host.prompt("Edit the shared file", composerId);
    const history = await host.getGitChanges(composerId);
    expect(history?.changes).toContainEqual(
      expect.objectContaining({ path, area: "unstaged", origin: "mixed" }),
    );
    expect(await host.getGitChanges(composerId, true)).toMatchObject({
      hasHistory: true,
      checkpoint: { id: history?.checkpoint?.id },
    });

    await host.stageGit(composerId, {
      ...(await selection(path, "unstaged", [1])),
      area: "unstaged",
    });
    const stagedWithTask = staged
      .replace("source 54\r\n", "task to commit\r\n")
      .replaceAll("\r\n", "\n");
    expect(git("show", ":" + path)).toBe(stagedWithTask);
    const reviewed = await host.previewGitCommit(composerId, [
      await selection(path, "staged", [1]),
    ]);
    expect(reviewed.branch).toBe("review");
    expect(reviewed.patch).toContain("+task to commit");
    expect(reviewed.patch).not.toMatch(/user staged|user worktree|task kept|other\.txt/);

    const indexBeforeCommit = readFileSync(index);
    const result = await host.commitGit(
      composerId,
      reviewed.token,
      "feat: select a task hunk\n\nReview body",
    );
    expect(result).toEqual({ commit: git("rev-parse", "HEAD"), branch: "review" });
    expect(
      git("show", "--format=", "--full-index", "--binary", "--find-renames", "HEAD") + "\n",
    ).toBe(reviewed.patch);
    expect(git("log", "-1", "--format=%B").trimEnd()).toBe(
      "feat: select a task hunk\n\nReview body",
    );
    expect(git("show", "HEAD:" + path)).toBe(
      source.replace("source 54\r\n", "task to commit\r\n").replaceAll("\r\n", "\n"),
    );
    expect(readFileSync(file, "utf8")).toBe(task);
    expect(readFileSync(index)).toEqual(indexBeforeCommit);
    expect(git("diff", "--cached")).toContain("+user staged one");
    expect(git("diff", "--cached")).toContain("+unrelated staged");
    expect(git("diff", "--cached")).not.toContain("+task to commit");
    expect(git("diff")).toContain("+user worktree one");
    expect(git("diff")).toContain("+task kept");
    expect(readFileSync(join(project, "untracked.txt"), "utf8")).toBe("unrelated untracked\n");
    expect(await host.getGitChanges(composerId)).toEqual(history);
    expect(
      (await host.getGitChanges(composerId, true))?.changes
        ?.filter((change) => change.path === path)
        .map((change) => change.area),
    ).toEqual(["staged", "unstaged"]);
  } finally {
    resolve.mockRestore();
  }
}, 20_000);

it("stages and commits whole files including binary additions, deletions, and renames", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-whole-"));
  const { project, index, host, composerId, git, write, selection } = fixture(temp.path);
  const binary = "asset # copy.bin";
  const from = "old name.txt";
  const to = "new name.txt";
  const deleted = "removed.txt";
  const unrelated = "keep.txt";
  const bytes = Buffer.from([0, 1, 2, 255]);
  write(from, "renamed content\n");
  write(deleted, "deleted content\n");
  write(unrelated, "base\n");
  git("add", ".");
  git("commit", "-qm", "Fixture");
  renameSync(join(project, from), join(project, to));
  unlinkSync(join(project, deleted));
  write(binary, bytes);
  write(unrelated, "staged locally\n");
  git("add", unrelated);

  for (const [path, area] of [
    [to, "unstaged"],
    [deleted, "unstaged"],
    [binary, "untracked"],
  ] as const) {
    await host.stageGit(composerId, { ...(await selection(path, area)), area });
  }
  const reviewed = await host.previewGitCommit(
    composerId,
    await Promise.all([to, deleted, binary].map((path) => selection(path, "staged"))),
  );
  expect(reviewed.patch).toContain("rename from " + from);
  expect(reviewed.patch).toContain("deleted file mode");
  expect(reviewed.patch).toContain("GIT binary patch");
  const saved = readFileSync(index);
  await host.commitGit(composerId, reviewed.token, "Selected files");
  expect(
    git("show", "--format=", "--full-index", "--binary", "--find-renames", "HEAD") + "\n",
  ).toBe(reviewed.patch);
  expect(git("diff", "--cached", "--name-only")).toBe(unrelated);
  expect(readFileSync(index)).toEqual(saved);
  expect(readFileSync(join(project, binary))).toEqual(bytes);
}, 15_000);

it("rejects stale worktree, index, and branch selections without changing the current state", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-stale-"));
  const { index, host, composerId, git, write, selection } = fixture(temp.path);
  const path = "tracked.txt";
  write(path, "base\n");
  write("other.txt", "base\n");
  git("add", ".");
  git("commit", "-qm", "Fixture");
  const head = git("rev-parse", "HEAD");
  write(path, "first\n");
  const stale = await selection(path, "unstaged", [0]);
  write(path, "second\n");
  const saved = readFileSync(index);
  await expect(host.stageGit(composerId, { ...stale, area: "unstaged" })).rejects.toThrow(
    "重新查看差异",
  );
  expect(readFileSync(index)).toEqual(saved);

  const stage = await selection(path, "unstaged");
  await host.stageGit(composerId, { ...stage, area: "unstaged" });
  const commitSelection = await selection(path, "staged");
  const oldIndex = await host.previewGitCommit(composerId, [commitSelection]);
  write("other.txt", "unrelated stage after preview\n");
  git("add", "other.txt");
  const changed = readFileSync(index);
  await expect(host.commitGit(composerId, oldIndex.token, "Wrong index")).rejects.toThrow(
    "重新预览提交",
  );
  expect(git("rev-parse", "HEAD")).toBe(head);
  expect(readFileSync(index)).toEqual(changed);

  const oldBranch = await host.previewGitCommit(composerId, [commitSelection]);
  git("switch", "-qc", "switched");
  await expect(host.commitGit(composerId, oldBranch.token, "Wrong branch")).rejects.toThrow(
    "重新预览提交",
  );
  expect(git("rev-parse", "HEAD")).toBe(head);
  expect(git("rev-parse", "review")).toBe(head);
}, 15_000);

it("only accepts the latest of two concurrent commit previews for the same selection", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-previews-"));
  const { host, composerId, git, write, selection, index } = fixture(temp.path);
  write("first.txt", "first\n");
  git("add", "first.txt");
  const selected = await selection("first.txt", "staged");
  const original = readFileSync(index);
  const stale = host.previewGitCommit(composerId, [selected]);
  const latest = host.previewGitCommit(composerId, [selected]);
  const [, preview] = await Promise.all([expect(stale).rejects.toThrow("重新查看差异"), latest]);
  expect(readFileSync(index)).toEqual(original);
  const result = await host.commitGit(composerId, preview.token, "Latest");
  expect(result.commit).toBe(git("rev-parse", "HEAD"));
}, 15_000);

it("previews the initial commit and honors a commit hook that rejects it", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "pilot-git-initial-"));
  const { project, index, host, composerId, git, write, selection } = fixture(temp.path);
  write("first.txt", "first\n");
  write("remaining.txt", "remaining\n");
  git("add", ".");
  const hookDir = join(project, ".git", "test-hooks");
  mkdirSync(hookDir);
  git("config", "core.hooksPath", hookDir);
  const hook = join(hookDir, "commit-msg");
  writeFileSync(hook, "#!/bin/sh\nprintf 'Fixture hook rejected the message\\n' >&2\nexit 1\n", {
    mode: 0o755,
  });

  const selected = await selection("first.txt", "staged");
  const preview = await host.previewGitCommit(composerId, [selected]);
  expect(preview.patch).toContain("+first");
  expect(preview.patch).not.toContain("remaining");
  const original = readFileSync(index);
  await expect(host.commitGit(composerId, preview.token, "Rejected")).rejects.toThrow(
    "Fixture hook rejected the message",
  );
  expect(git("status", "--porcelain=v2", "--branch")).toContain("# branch.oid (initial)");
  expect(readFileSync(index)).toEqual(original);

  unlinkSync(hook);
  const again = await host.previewGitCommit(composerId, [selected]);
  const result = await host.commitGit(composerId, again.token, "First commit");
  expect(result.branch).toBe("review");
  expect(git("diff", "--cached", "--name-only")).toBe("remaining.txt");
  expect(readFileSync(index)).toEqual(original);
}, 15_000);
