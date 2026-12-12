// @env node
import { isUtf8 } from "node:buffer";
import type { ExecFileException } from "node:child_process";
import { lstatSync } from "node:fs";
import { relative, sep } from "node:path";

import type { GitPatchRequest } from "@shared/contract";

import { GIT_STATUS_MAX_BYTES, GIT_STATUS_TIMEOUT_MS } from "./constants";
import { readGit, resolveGitDirectory } from "./git";
import { captureGitSnapshot, compareGitSnapshots } from "./git-changes";
import { gitComparisonEntries, withinGitScope } from "./git-comparison";
import { readGitPatch } from "./git-patch";
import { gitFilePath } from "./git-review-files";

async function baseTree(root: string, commit: string | null): Promise<string> {
  if (commit && commit !== "(initial)") return commit;
  return (await readGit(root, ["hash-object", "-t", "tree", "--stdin"])).trim();
}

function checkSingleFile(patch: Buffer, path?: string): void {
  if (path && patch.includes("\ndiff --git ")) throw new Error("无法完整导出此范围的 Git 补丁。");
}

async function untrackedPatch(root: string, path: string, timeout: number): Promise<Buffer> {
  try {
    return await readGitPatch(
      root,
      ["--no-index", "--", "/dev/null", path === "-" ? "./-" : path],
      { timeout },
    );
  } catch (cause) {
    const error = cause as ExecFileException & { stdout?: Buffer };
    if (error.code === 1 && !error.killed && error.stdout?.length) return error.stdout;
    throw cause;
  }
}

async function workingPatch(
  directory: string,
  request: Exclude<GitPatchRequest, { range: "comparison" }>,
): Promise<Buffer> {
  const snapshot = await captureGitSnapshot(directory);
  if (!snapshot || !("root" in snapshot)) throw new Error("无法完整导出此范围的 Git 补丁。");
  const { root, head } = snapshot;
  const scope = relative(root, resolveGitDirectory(directory)).split(sep).join("/");
  const changes = compareGitSnapshots(undefined, snapshot, "workspace")?.changes ?? [];
  const selected = changes.filter(
    ({ area, path }) =>
      (request.range === "live" || request.range === area) &&
      (request.path === undefined || request.path === path) &&
      withinGitScope(scope, path),
  );
  if (!selected.length) return Buffer.alloc(0);
  if (
    selected.some(
      ({ kind, previousPath }) =>
        kind === "conflicted" || (previousPath && !withinGitScope(scope, previousPath)),
    )
  )
    throw new Error("无法完整导出此范围的 Git 补丁。");
  const paths = new Set(
    selected.flatMap(({ path, previousPath }) => (previousPath ? [previousPath, path] : [path])),
  );
  const chunks: Buffer[] = [];
  let size = 0;
  if (request.range !== "untracked") {
    const base =
      request.range === "staged"
        ? ["--cached"]
        : request.range === "live"
          ? [await baseTree(root, head)]
          : [];
    const patch = await readGitPatch(root, [
      ...base,
      "--ita-invisible-in-index",
      "--find-renames=50%",
      "--",
      ...(request.path !== undefined ? paths : scope ? [scope] : []),
    ]);
    checkSingleFile(patch, request.path);
    chunks.push(patch);
    size += patch.length;
  }
  if (request.range !== "staged") {
    const deadline = Date.now() + GIT_STATUS_TIMEOUT_MS;
    for (const entry of snapshot.entries) {
      if (entry.area !== "untracked" || !paths.has(entry.path)) continue;
      if (entry.worktree?.mode !== "file") throw new Error("无法完整导出此范围的 Git 补丁。");
      const stat = lstatSync(gitFilePath(directory, root, entry.path), { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.nlink !== 1) throw new Error("无法完整导出此范围的 Git 补丁。");
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error("Git 操作超时，请重试。");
      const patch = await untrackedPatch(root, entry.path, remaining);
      size += patch.length;
      if (size > GIT_STATUS_MAX_BYTES) throw new Error("补丁过大，无法复制。");
      chunks.push(patch);
    }
  }
  return Buffer.concat(chunks, size);
}

async function comparisonPatch(
  directory: string,
  request: Extract<GitPatchRequest, { range: "comparison" }>,
): Promise<Buffer> {
  const { range, entries } = await gitComparisonEntries(directory, request.selection);
  const { root, scope, before, after } = range;
  if (before !== request.before || after !== request.after)
    throw new Error("比较范围已变更，请刷新后重试。");
  let paths = scope ? [scope] : [];
  if (request.path !== undefined) {
    const entry = entries.find(({ path }) => path === request.path);
    if (!entry) throw new Error("找不到这条 Git 文件变更。");
    paths = entry.previousPath ? [entry.previousPath, entry.path] : [entry.path];
    if (!paths.every((path) => withinGitScope(scope, path)))
      throw new Error("找不到这条 Git 文件变更。");
  }
  const patch = await readGitPatch(root, [
    "--find-renames=50%",
    await baseTree(root, before),
    after,
    "--",
    ...paths,
  ]);
  checkSingleFile(patch, request.path);
  return patch;
}

export async function exportGitPatch(directory: string, request: GitPatchRequest): Promise<string> {
  try {
    const patch =
      request.range === "comparison"
        ? await comparisonPatch(directory, request)
        : await workingPatch(directory, request);
    if (!patch.length) throw new Error("当前范围没有可复制的补丁。");
    if (!isUtf8(patch) || patch.includes(0)) throw new Error("无法完整导出此范围的 Git 补丁。");
    return patch.toString("utf8");
  } catch (cause) {
    if ((cause as ExecFileException).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      throw new Error("补丁过大，无法复制。", { cause });
    throw cause;
  }
}
