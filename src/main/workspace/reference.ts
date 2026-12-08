// @env node
import { randomUUID } from "node:crypto";
import { constants, opendirSync, realpathSync, statSync } from "node:fs";
import { copyFile, rename, rm } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

import { z } from "zod";

import type {
  GitDiffReference,
  WorkspaceEntry,
  WorkspaceReferencePreview,
  WorkspaceReferenceRequest,
} from "@shared/contract";

import {
  EDITOR_FILE_UNAVAILABLE,
  GIT_OBJECT_ID,
  MAX_DIRECTORY_PREVIEW_ENTRIES,
  WORKSPACE_LINE_UNAVAILABLE,
} from "./constants";
import { createWorkspaceDiscovery } from "./discovery";
import { readFileSnapshotResult } from "./file-changes";
import { readGit, readOptionalGit } from "./git";
import { readGitBranchState } from "./git-branch-actions";
import { githubRepository } from "./git-pull-request";
import { createToolPathResolver, isWithinDirectory } from "./paths";

const lineNumber = z.number().int().positive();
const lineSpan = z
  .strictObject({ first: lineNumber, last: lineNumber })
  .refine(({ first, last }) => first <= last);

export const gitDiffReferenceSchema = z
  .strictObject({
    area: z.enum(["staged", "unstaged", "untracked"]),
    previousPath: z
      .string()
      .min(1)
      .refine((value) => !value.includes("\0"))
      .optional(),
    before: lineSpan.optional(),
    after: lineSpan.optional(),
    openLine: lineNumber.optional(),
  })
  .refine(
    ({ before, after, openLine, previousPath, area }) =>
      Boolean(before || after) &&
      (!openLine || Boolean(after)) &&
      (!previousPath || Boolean(before)) &&
      (area !== "untracked" || !before),
  ) satisfies z.ZodType<GitDiffReference>;

export function requireWorkspacePreviewLine(text: string | null, line: number): void {
  if (!text || !Number.isSafeInteger(line) || line < 1 || line > text.split(/\r\n?|\n/).length)
    throw new Error(WORKSPACE_LINE_UNAVAILABLE);
}

function requireReferenceDirectory(
  workingDirectory: string | undefined,
  reference: WorkspaceReferenceRequest,
): string {
  if (!workingDirectory) throw new Error("请先选择工作目录。");
  if (reference.workingDirectory && reference.workingDirectory !== workingDirectory) {
    throw new Error("工作目录已变更，请重新选择文件引用。");
  }
  return workingDirectory;
}

export function workspaceFileForEditor(
  workingDirectory: string | undefined,
  reference: WorkspaceReferenceRequest,
): string {
  const workspace = requireReferenceDirectory(workingDirectory, reference);
  try {
    const target = createToolPathResolver(workspace)(reference.path);
    if (statSync(target).isFile()) return target;
  } catch (cause) {
    throw new Error(EDITOR_FILE_UNAVAILABLE, { cause });
  }
  throw new Error(EDITOR_FILE_UNAVAILABLE);
}

export async function workspaceFileGitHubUrl(
  workingDirectory: string | undefined,
  reference: WorkspaceReferenceRequest,
  line?: number,
): Promise<string | null> {
  const directory = requireReferenceDirectory(workingDirectory, reference);
  const file = workspaceFileForEditor(directory, reference);
  try {
    // Git reports the long worktree path on Windows, even when the file was opened by a short name.
    const target = realpathSync.native(file);
    const { root, ref, commit } = await readGitBranchState(directory);
    if (!commit || !GIT_OBJECT_ID.test(commit) || !isWithinDirectory(root, target)) return null;
    const path = relative(root, target).split(sep).join("/");
    const entryType = await readGit(root, ["cat-file", "-t", commit + ":" + path]);
    if (entryType.trimEnd() !== "blob") return null;
    const [configuredRemote, availableRemotes] = await Promise.all([
      ref
        ? readOptionalGit(root, [
            "config",
            "--get",
            "branch." + ref.slice("refs/heads/".length) + ".remote",
          ])
        : Promise.resolve(null),
      readGit(root, ["remote"]),
    ]);

    const remotes = availableRemotes.trimEnd().split(/\r?\n/).filter(Boolean);
    for (const remote of new Set([configuredRemote, "origin", ...remotes])) {
      if (!remote || !remotes.includes(remote)) continue;
      const url = (await readGit(root, ["remote", "get-url", "--", remote])).trimEnd();
      const repository = githubRepository(url);
      if (!repository) continue;
      const encodedPath = path.split("/").map(encodeURIComponent).join("/");
      return (
        "https://github.com/" +
        repository +
        "/blob/" +
        commit +
        "/" +
        encodedPath +
        (line ? "#L" + line : "")
      );
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveWorkspaceFileCopy(
  source: string,
  target: string,
  assertCurrent: () => void,
): Promise<void> {
  const temporary = join(dirname(target), ".pilot-file-" + randomUUID() + ".tmp");
  await copyFile(source, temporary, constants.COPYFILE_EXCL);
  try {
    assertCurrent();
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function previewWorkspaceReference(
  workingDirectory: string | undefined,
  reference: WorkspaceReferenceRequest,
): WorkspaceReferencePreview {
  const workspace = requireReferenceDirectory(workingDirectory, reference);
  try {
    const root = realpathSync.native(workspace);
    // The native path gives tabs the same identity for different accepted spellings on Windows.
    const target = realpathSync.native(createToolPathResolver(workspace)(reference.path));
    if (!isWithinDirectory(root, target)) throw new Error("Reference outside workspace");
    const path = relative(root, target).split(sep).join("/") || ".";
    const file = statSync(target);
    if (file.isFile()) {
      const snapshot = readFileSnapshotResult(target);
      if (reference.line !== undefined) requireWorkspacePreviewLine(snapshot.text, reference.line);
      if (snapshot.text !== null) return { kind: "file", path, text: snapshot.text };
      const unavailable = snapshot.unavailable === "missing" ? "unreadable" : snapshot.unavailable;
      return { kind: "file", path, text: null, unavailable };
    }
    if (!file.isDirectory() || reference.line !== undefined)
      throw new Error("Unsupported workspace entry");

    const entries: WorkspaceEntry[] = [];
    const includes = createWorkspaceDiscovery(root)(target);
    if (!includes) return { kind: "directory", path, entries, truncated: false };
    const directory = opendirSync(target);
    let truncated = false;
    try {
      for (let index = 0; index <= MAX_DIRECTORY_PREVIEW_ENTRIES; index++) {
        const entry = directory.readSync();
        if (!entry) break;
        if (index === MAX_DIRECTORY_PREVIEW_ENTRIES) {
          truncated = true;
          break;
        }
        const kind = entry.isDirectory() ? "directory" : entry.isFile() ? "file" : undefined;
        if (!kind || !includes(entry)) continue;
        entries.push({ path: path === "." ? entry.name : path + "/" + entry.name, kind });
      }
    } finally {
      directory.closeSync();
    }
    entries.sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));
    return { kind: "directory", path, entries, truncated };
  } catch (cause) {
    throw new Error(
      reference.line === undefined
        ? "无法预览该工作目录中的文件或文件夹。"
        : WORKSPACE_LINE_UNAVAILABLE,
      { cause },
    );
  }
}
