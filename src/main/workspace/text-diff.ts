// @env node
import type { FileChangeSummary, FileDiff, FileDiffLine } from "@shared/contract";

import { diffSequence } from "../../shared/diff-sequence";
import { DIFF_CONTEXT_LINES, MAX_DIFF_PREVIEW_LINES } from "./constants";

export function textLines(text: string | null): string[] {
  return text?.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

export function buildTextDiff(
  before: string | null,
  after: string,
): { stats: NonNullable<FileChangeSummary["stats"]>; diff: FileDiff } {
  const original = textLines(before);
  const modified = textLines(after);
  let prefix = 0;
  let suffix = 0;
  const common = Math.min(original.length, modified.length);
  while (prefix < common && original[prefix] === modified[prefix]) prefix++;
  while (prefix + suffix < common && original.at(-1 - suffix) === modified.at(-1 - suffix))
    suffix++;

  const oldMiddle = original.slice(prefix, original.length - suffix);
  const newMiddle = modified.slice(prefix, modified.length - suffix);
  const kinds: FileDiffLine["kind"][] = diffSequence(oldMiddle, newMiddle) ?? [
    ...oldMiddle.map(() => "removed" as const),
    ...newMiddle.map(() => "added" as const),
  ];
  const leading = Math.min(prefix, DIFF_CONTEXT_LINES);
  const trailing = Math.min(suffix, DIFF_CONTEXT_LINES);
  const rows: FileDiffLine["kind"][] = [
    ...Array.from({ length: leading }, () => "context" as const),
    ...kinds,
    ...Array.from({ length: trailing }, () => "context" as const),
  ];
  const ranges: { start: number; end: number }[] = [];
  const stats = { added: 0, removed: 0 };
  for (const [index, kind] of rows.entries()) {
    if (kind === "context") continue;
    if (kind === "added") stats.added++;
    else stats.removed++;
    const start = Math.max(0, index - DIFF_CONTEXT_LINES);
    const end = Math.min(rows.length, index + 1 + DIFF_CONTEXT_LINES);
    const last = ranges.at(-1);
    if (last && start <= last.end) last.end = end;
    else ranges.push({ start, end });
  }

  const hunks: FileDiffLine[][] = [];
  let remaining = MAX_DIFF_PREVIEW_LINES;
  let oldIndex = prefix - leading;
  let newIndex = oldIndex;
  let cursor = 0;
  for (const { start, end } of ranges) {
    // The gaps between hunks contain only unchanged lines.
    oldIndex += start - cursor;
    newIndex += start - cursor;
    const lines: FileDiffLine[] = [];
    for (cursor = start; cursor < end && remaining > 0; cursor++, remaining--) {
      const kind = rows[cursor];
      const content = kind === "removed" ? original[oldIndex] : modified[newIndex];
      const line: FileDiffLine = {
        kind,
        text: content.replace(/\r?\n$/, ""),
      };
      if (kind !== "context" && !content.endsWith("\n")) line.noNewline = true;
      if (kind !== "added") line.before = ++oldIndex;
      if (kind !== "removed") line.after = ++newIndex;
      lines.push(line);
    }
    if (lines.length) hunks.push(lines);
    if (remaining === 0) break;
  }
  const truncated = remaining === 0 && cursor < (ranges.at(-1)?.end ?? 0);
  return { stats, diff: { hunks, truncated } };
}
