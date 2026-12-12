// @env browser
import type { FileDiffLine } from "@shared/contract";

import { diffSequence } from "../../../shared/diff-sequence";
import { DIFF_WORD_LENGTH_LIMIT, DIFF_WORD_TOKEN_LIMIT } from "./constants";
import type { DiffDisplayLine, DiffDisplayRow, DiffPreferences, DiffWordRange } from "./types";

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

function markWords(before: DiffDisplayLine, after: DiffDisplayLine): void {
  if (before.line.text.length + after.line.text.length > DIFF_WORD_LENGTH_LIMIT) return;
  const tokens = (text: string): string[] =>
    Array.from(segmenter.segment(text), ({ segment }) => segment);
  const oldWords = tokens(before.line.text);
  const newWords = tokens(after.line.text);
  if (oldWords.length + newWords.length > DIFF_WORD_TOKEN_LIMIT) return;
  const edits = diffSequence(oldWords, newWords);
  if (!edits) return;
  const ranges = (words: string[], skip: "added" | "removed"): DiffWordRange[] => {
    const result: DiffWordRange[] = [];
    let offset = 0;
    let index = 0;
    for (const edit of edits) {
      if (edit === skip) continue;
      const end = offset + words[index++].length;
      if (edit !== "context") {
        const last = result.at(-1);
        if (last?.[1] === offset) last[1] = end;
        else result.push([offset, end]);
      }
      offset = end;
    }
    return result;
  };
  before.words = ranges(oldWords, "added");
  after.words = ranges(newWords, "removed");
}

function importIndices(lines: FileDiffLine[], path: string): Set<number> {
  const ignored = new Set<number>();
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  const start = /^(?:[cm]?[jt]sx?|vue|svelte|go|java|kts?|swift)$/.test(extension)
    ? /^import\s/
    : extension === "py"
      ? /^(?:import\s|from\s+[\w.]+\s+import\s)/
      : extension === "cs"
        ? /^(?:global\s+)?using\s+(?:static\s+)?[\w.]+;/
        : extension === "rs"
          ? /^(?:pub\s+)?use\s/
          : /^(?:c|cc|cpp|h|hpp)$/.test(extension)
            ? /^#\s*include\s*[<"]/
            : undefined;
  if (!start) return ignored;
  for (const skip of ["added", "removed"]) {
    let closing: string | undefined;
    for (const [index, line] of lines.entries()) {
      if (line.kind === skip) continue;
      const text = line.text.trim();
      if (!closing && !start.test(text)) continue;
      ignored.add(index);
      if (!closing && /[{(]\s*(?:\/\/.*|#.*)?$/.test(text))
        closing = text.includes("{") ? "}" : ")";
      if (closing && text.includes(closing)) closing = undefined;
    }
  }
  return ignored;
}

function hideWhitespaceChanges(removed: DiffDisplayLine[], added: DiffDisplayLine[]): void {
  const normalize = ({ line }: DiffDisplayLine): string => line.text.replace(/\s/g, "");
  const edits = diffSequence(removed.map(normalize), added.map(normalize));
  if (!edits) return;
  let oldIndex = 0;
  let newIndex = 0;
  for (const edit of edits) {
    if (edit === "context") {
      removed.splice(oldIndex, 1);
      added.splice(newIndex, 1);
    } else if (edit === "removed") oldIndex++;
    else newIndex++;
  }
}

export function diffDisplayRows(
  lines: FileDiffLine[],
  path: string,
  preferences: Pick<DiffPreferences, "hideWhitespace" | "hideImports" | "wordDiff">,
): DiffDisplayRow[] {
  const rows: DiffDisplayRow[] = [];
  const ignored = preferences.hideImports ? importIndices(lines, path) : undefined;
  const removed: DiffDisplayLine[] = [];
  const added: DiffDisplayLine[] = [];
  const flush = (): void => {
    if (!removed.length && !added.length) return;
    if (preferences.hideWhitespace && removed.length && added.length)
      hideWhitespaceChanges(removed, added);
    for (let index = 0; index < Math.max(removed.length, added.length); index++) {
      const before = removed[index];
      const after = added[index];
      if (preferences.wordDiff && before && after) markWords(before, after);
      rows.push({ before, after });
    }
    removed.length = 0;
    added.length = 0;
  };
  for (const [index, line] of lines.entries()) {
    const item = { line, index };
    if (line.kind === "context") {
      flush();
      if (!ignored?.has(index)) rows.push({ before: item, after: item });
    } else if (!ignored?.has(index) && !(preferences.hideWhitespace && !line.text.trim())) {
      (line.kind === "removed" ? removed : added).push(item);
    }
  }
  flush();
  return rows;
}
