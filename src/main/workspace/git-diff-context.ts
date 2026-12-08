// @env node
import { randomUUID } from "node:crypto";

import type {
  FileDiffLine,
  GitDiffContext,
  GitDiffContextGap,
  GitDiffContextPage,
  GitDiffContextRequest,
} from "@shared/contract";

import { GIT_DIFF_CONTEXT_PAGE_LINES } from "../../shared/constants";
import { GIT_DIFF_CONTEXT_CAPACITY, MAX_FILE_SNAPSHOT_BYTES } from "./constants";
import { editorLineTargets, readGitWorktreeFile } from "./git-review-files";
import { textLines } from "./text-diff";
import type { GitDiffContextSource, StoredGitDiffContext } from "./types";

function unchangedGaps({ diff, after }: GitDiffContextSource): GitDiffContextGap[] {
  if (diff.truncated || !diff.hunks.length || Buffer.byteLength(after) > MAX_FILE_SNAPSHOT_BYTES)
    return [];
  const gaps: GitDiffContextGap[] = [];
  let before = 1;
  let nextAfter = 1;
  for (const [index, hunk] of diff.hunks.entries()) {
    const firstBefore = hunk.find((line) => line.before !== undefined)?.before ?? before;
    const firstAfter = hunk.find((line) => line.after !== undefined)?.after ?? nextAfter;
    const count = firstAfter - nextAfter;
    if (count > 0 && firstBefore - before === count)
      gaps.push({ index, before, after: nextAfter, count });
    before = 1 + (hunk.findLast((line) => line.before !== undefined)?.before ?? before - 1);
    nextAfter = 1 + (hunk.findLast((line) => line.after !== undefined)?.after ?? nextAfter - 1);
  }
  let lineCount = Number(Boolean(after) && !after.endsWith("\n"));
  for (
    let newline = after.indexOf("\n");
    newline !== -1;
    newline = after.indexOf("\n", newline + 1)
  )
    lineCount++;
  const count = lineCount - nextAfter + 1;
  if (count > 0) gaps.push({ index: diff.hunks.length, before, after: nextAfter, count });
  return gaps;
}

export class GitDiffContextCache {
  private readonly records = new Map<string, StoredGitDiffContext>();

  save(
    composerId: string,
    directory: string,
    source: GitDiffContextSource,
  ): GitDiffContext | undefined {
    const gaps = unchangedGaps(source);
    if (!gaps.length) return;
    const revision = randomUUID();
    const context = { revision, gaps };
    const { root, path, after } = source;
    this.records.set(revision, { composerId, directory, root, path, after, context });
    if (this.records.size > GIT_DIFF_CONTEXT_CAPACITY) {
      const oldest = this.records.keys().next().value;
      if (oldest) this.records.delete(oldest);
    }
    return context;
  }

  page(composerId: string, directory: string, request: GitDiffContextRequest): GitDiffContextPage {
    const { revision, gapIndex, offset, direction } = request;
    const record = this.records.get(revision);
    if (!record || record.composerId !== composerId || record.directory !== directory)
      throw new Error("差异上下文已失效，请重新打开文件差异。");
    const gap = record.context.gaps.find(({ index }) => index === gapIndex);
    if (!gap || !Number.isSafeInteger(offset) || offset < 0 || offset >= gap.count)
      throw new Error("找不到选中的差异上下文。");
    this.records.delete(revision);
    this.records.set(revision, record);

    const length = Math.min(GIT_DIFF_CONTEXT_PAGE_LINES, gap.count - offset);
    const start = direction === "backward" ? gap.count - offset - length : offset;
    const after = gap.after + start;
    const lines = textLines(record.after)
      .slice(after - 1, after - 1 + length)
      .map((text, index): FileDiffLine => ({
        kind: "context",
        text: text.replace(/\r?\n$/, ""),
        before: gap.before + start + index,
        after: after + index,
      }));
    const nextOffset = offset + length < gap.count ? offset + length : undefined;
    const result: GitDiffContextPage = { lines, nextOffset, canOpen: false };
    const live = readGitWorktreeFile(directory, record.root, record.path);
    if (!live) return result;
    const normalize = (text: string): string => text.replaceAll("\r\n", "\n");
    if (normalize(live.text) === normalize(record.after)) return { ...result, canOpen: true };
    const lineTargets = editorLineTargets(
      { hunks: [lines], truncated: false },
      record.after,
      live.text,
    );
    return { ...result, canOpen: Object.keys(lineTargets).length > 0, lineTargets };
  }
}
