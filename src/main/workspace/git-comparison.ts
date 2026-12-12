// @env node
import { isAbsolute, relative, sep } from "node:path";

import type {
  GitComparisonCommit,
  GitComparisonDiffRequest,
  GitComparisonOptions,
  GitComparisonRequest,
  GitComparisonView,
  GitFileDiff,
} from "@shared/contract";

import {
  DIFF_CONTEXT_LINES,
  GIT_BRANCH_REF_PREFIX,
  GIT_COMPARISON_HISTORY_LIMIT,
  GIT_OBJECT_ID,
  GIT_REMOTE_REF_PREFIX,
  WORKTREE_PATCH_PREVIEW_LIMIT,
} from "./constants";
import { readGit, readGitBuffer, readOptionalGit, resolveGitDirectory } from "./git";
import { readGitBranchState } from "./git-branch-actions";
import { changeKind, parseNumstat } from "./git-changes";
import { displayGitPatch, parseGitPatch } from "./git-patch";
import { editorLineTargets, readGitBlob, readGitWorktreeFile } from "./git-review-files";
import type {
  GitComparisonBase,
  GitComparisonEntry,
  GitComparisonRange,
  SaveGitDiffContext,
} from "./types";

async function comparisonBranches(root: string, exactRef?: string): Promise<GitComparisonBase[]> {
  const output = await readGit(root, [
    "for-each-ref",
    "--format=%(refname)%00%(objectname)%00%(symref)",
    "--",
    ...(exactRef ? [exactRef] : [GIT_BRANCH_REF_PREFIX, GIT_REMOTE_REF_PREFIX]),
  ]);
  return output.split("\n").flatMap((row): GitComparisonBase[] => {
    const [ref, id, symref] = row.split("\0");
    if (symref || !GIT_OBJECT_ID.test(id ?? "") || (exactRef && ref !== exactRef)) return [];
    if (ref.startsWith(GIT_BRANCH_REF_PREFIX))
      return [{ ref, id, name: ref.slice(GIT_BRANCH_REF_PREFIX.length), kind: "local" }];
    if (ref.startsWith(GIT_REMOTE_REF_PREFIX))
      return [{ ref, id, name: ref.slice(GIT_REMOTE_REF_PREFIX.length), kind: "remote" }];
    return [];
  });
}

async function recentCommits(root: string, head: string): Promise<GitComparisonCommit[]> {
  const output = await readGit(root, [
    "log",
    "--no-notes",
    "--no-show-signature",
    "--format=%H%x00%P%x00%s",
    "-z",
    "-n",
    String(GIT_COMPARISON_HISTORY_LIMIT),
    head,
    "--",
  ]);
  const parts = output.split("\0");
  const commits: GitComparisonCommit[] = [];
  for (let i = 0; i + 2 < parts.length; i += 3) {
    const [id, parents, subject] = parts.slice(i, i + 3);
    commits.push({ id, subject, parentCount: parents ? parents.split(" ").length : 0 });
  }
  return commits;
}

export async function readGitComparisonOptions(directory: string): Promise<GitComparisonOptions> {
  const { root, ref, commit } = await readGitBranchState(directory);
  const [branches, commits] = await Promise.all([
    comparisonBranches(root),
    commit ? recentCommits(root, commit) : [],
  ]);
  return {
    head: commit ? { id: commit, branch: ref?.slice(GIT_BRANCH_REF_PREFIX.length) ?? null } : null,
    branches: branches.map((base) => ({ ref: base.ref, name: base.name, kind: base.kind })),
    commits,
  };
}

async function selectedRange(
  directory: string,
  request: GitComparisonRequest,
): Promise<GitComparisonRange> {
  const { root, ref, commit } = await readGitBranchState(directory);
  const scope = relative(root, resolveGitDirectory(directory)).split(sep).join("/");
  const branch = ref?.slice(GIT_BRANCH_REF_PREFIX.length) ?? null;
  const common = { directory, scope, root, request, branch };
  if (request.kind === "branch") {
    if (!commit) throw new Error("当前工作树还没有提交。");
    if (!branch) throw new Error("当前处于游离 HEAD，请先切换到本地分支。");
    const [base] = await comparisonBranches(root, request.ref);
    if (!base) throw new Error("找不到选中的基准分支，请重新选择。");
    const before = await readOptionalGit(root, ["merge-base", base.id, commit]);
    if (!before) throw new Error("当前分支与基准分支没有共同祖先。");
    return { ...common, before, after: commit, baseName: base.name };
  }
  if (!GIT_OBJECT_ID.test(request.id)) throw new Error("找不到选中的提交，请重新选择。");
  const after = await readOptionalGit(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    request.id + "^{commit}",
  ]);
  if (after !== request.id) throw new Error("找不到选中的提交，请重新选择。");
  // A shallow boundary can hide parents from history traversal.
  const metadata = await readGit(root, ["cat-file", "commit", after]);
  const parents = metadata
    .slice(0, metadata.indexOf("\n\n"))
    .split("\n")
    .filter((line) => line.startsWith("parent "))
    .map((line) => line.slice("parent ".length));
  const before = parents[0] ?? null;
  if (
    before &&
    !(await readOptionalGit(root, ["rev-parse", "--verify", "--quiet", before + "^{commit}"]))
  )
    throw new Error("本地没有此提交的第一父提交，无法比较。");
  return { ...common, before, after, parentCount: parents.length };
}

function diffTreeArgs(range: GitComparisonRange, format: string[], paths: string[]): string[] {
  const { before, after } = range;
  return [
    "-c",
    "core.quotePath=true",
    "-c",
    "diff.suppressBlankEmpty=false",
    "--literal-pathspecs",
    "diff-tree",
    "--no-commit-id",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-relative",
    "--ignore-submodules=none",
    "--find-renames=50%",
    "--no-abbrev",
    "-r",
    "-z",
    ...format,
    ...(before ? [before, after] : ["--root", after]),
    "--",
    ...paths,
  ];
}

function comparisonEntries(output: string): GitComparisonEntry[] {
  const fields = output.split("\0");
  const entries: GitComparisonEntry[] = [];
  let i = 0;
  while (fields[i]?.startsWith(":")) {
    const [, afterMode, , afterObject, code] = fields[i++].split(" ");
    const firstPath = fields[i++];
    const renamed = code.startsWith("R");
    entries.push({
      path: renamed ? fields[i++] : firstPath,
      previousPath: renamed ? firstPath : undefined,
      kind: changeKind(code[0]),
      afterObject,
      afterMode,
    });
  }
  const stats = parseNumstat(fields.slice(i).join("\0"));
  for (const entry of entries) {
    const match = stats.get(entry.path);
    if (match && match.previousPath === entry.previousPath) entry.stats = match.stats;
  }
  return entries;
}

export async function gitComparisonEntries(
  directory: string,
  request: GitComparisonRequest,
): Promise<{ range: GitComparisonRange; entries: GitComparisonEntry[] }> {
  const range = await selectedRange(directory, request);
  const { root, scope } = range;
  const args = diffTreeArgs(range, ["--raw", "--numstat"], scope ? [scope] : []);
  return { range, entries: comparisonEntries(await readGit(root, args)) };
}

export async function readGitComparison(
  directory: string,
  request: GitComparisonRequest,
): Promise<GitComparisonView> {
  const { range, entries } = await gitComparisonEntries(directory, request);
  const { root: _root, scope: _scope, ...view } = range;
  return {
    ...view,
    changes: entries.map(({ path, previousPath, kind, stats }) => ({
      path,
      previousPath,
      kind,
      stats,
    })),
  };
}

export function withinGitScope(scope: string, path: string): boolean {
  return (
    !isAbsolute(path) &&
    !(process.platform === "win32" && /[:\\]/.test(path)) &&
    path
      .split("/")
      .every((part) => part && part !== "." && part !== ".." && !/^\.git$/i.test(part)) &&
    (!scope || path.startsWith(scope + "/"))
  );
}

export async function readGitComparisonDiff(
  directory: string,
  request: GitComparisonDiffRequest,
  saveContext?: SaveGitDiffContext,
): Promise<GitFileDiff> {
  const range = await selectedRange(directory, request.selection);
  if (range.before !== request.before || range.after !== request.after)
    throw new Error("比较范围已变更，请刷新后重试。");
  const { path, previousPath } = request;
  const { root, scope } = range;
  const paths = previousPath ? [previousPath, path] : [path];
  if (!paths.every((name) => withinGitScope(scope, name)))
    throw new Error("找不到这条 Git 文件变更。");
  const args = diffTreeArgs(
    range,
    [
      "--raw",
      "--patch",
      "--output-indicator-old=-",
      "--output-indicator-new=+",
      "--output-indicator-context= ",
      "--submodule=short",
      "--unified=" + DIFF_CONTEXT_LINES,
      "--inter-hunk-context=0",
    ],
    paths,
  );
  const output = await readGitBuffer(root, args);
  const separator = output.indexOf("\0\0");
  const entries =
    separator < 0 ? [] : comparisonEntries(output.subarray(0, separator).toString("utf8"));
  const entry = entries.find((item) => item.path === path && item.previousPath === previousPath);
  if (!entry || entries.length !== 1) throw new Error("找不到这条 Git 文件变更。");

  const patch = output.subarray(separator + 2);
  const diff = parseGitPatch(patch)?.diff ?? null;
  const fallback =
    !diff && patch.length
      ? displayGitPatch(patch.subarray(0, WORKTREE_PATCH_PREVIEW_LIMIT))
      : undefined;
  const relativePath = (filename: string): string => filename.slice(scope ? scope.length + 1 : 0);
  const referencePaths = diff?.hunks.length
    ? { path: relativePath(path), previousPath: previousPath && relativePath(previousPath) }
    : undefined;
  const base: GitFileDiff = { diff, canOpen: false, patch: fallback, referencePaths };
  const markdown = /\.(?:md|markdown)$/i.test(path);
  if ((!diff?.hunks.length && !markdown) || !entry.afterMode.startsWith("100")) return base;
  const after = await readGitBlob(root, entry.afterObject);
  if (typeof after !== "string") return base;
  if (markdown) base.markdown = after;
  if (!diff?.hunks.length) return base;
  const context = saveContext?.({ root, path, diff, after });
  if (context) base.context = context;
  const current = readGitWorktreeFile(directory, root, path);
  if (!current) return base;
  const normalize = (text: string): string => text.replaceAll("\r\n", "\n");
  if (normalize(current.text) === normalize(after)) return { ...base, canOpen: true };
  const lineTargets = editorLineTargets(diff, after, current.text);
  return { ...base, canOpen: Object.keys(lineTargets).length > 0, lineTargets };
}
