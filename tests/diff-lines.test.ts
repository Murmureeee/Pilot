// @env node
import { describe, expect, it } from "vitest";

import { diffDisplayRows } from "../src/renderer/src/lib/diff-lines";
import type { DiffDisplayLine } from "../src/renderer/src/lib/types";
import type { FileDiffLine } from "../src/shared/contract";

const settings = { wordDiff: true, hideImports: false, hideWhitespace: false };

function highlights(item?: DiffDisplayLine): string[] | undefined {
  return item?.words?.map(([start, end]) => item.line.text.slice(start, end));
}

describe("review diff display", () => {
  it("pairs changes between shared lines and preserves original offsets and line numbers", () => {
    const lines: FileDiffLine[] = [
      { kind: "removed", text: "old", before: 20 },
      { kind: "removed", text: "gone", before: 21 },
      { kind: "added", text: "new", after: 20 },
      { kind: "context", text: "same", before: 22, after: 21 },
      { kind: "added", text: "added", after: 22, noNewline: true },
    ];
    const original = structuredClone(lines);
    const rows = diffDisplayRows(lines, "code.ts", settings);
    expect(rows.map(({ before, after }) => [before?.index, after?.index])).toEqual([
      [0, 2],
      [1, undefined],
      [3, 3],
      [undefined, 4],
    ]);
    expect(rows[2].before).toBe(rows[2].after);
    expect(rows[3].after?.line).toEqual(lines[4]);
    expect(lines).toEqual(original);
  });

  it("highlights each changed word without splitting UTF-16 pairs or styling shared words", () => {
    const lines: FileDiffLine[] = [
      { kind: "removed", text: "𠮷 选择 old 和 red 参数" },
      { kind: "added", text: "𠮷 选择 new 和 blue 参数" },
    ];
    const [row] = diffDisplayRows(lines, "README.md", settings);
    expect(highlights(row.before)).toEqual(["old", "red"]);
    expect(highlights(row.after)).toEqual(["new", "blue"]);
    const [plain] = diffDisplayRows(lines, "README.md", { ...settings, wordDiff: false });
    expect(plain.before?.words).toBeUndefined();
    expect(plain.after?.words).toBeUndefined();
  });

  it("keeps long or token-heavy replacements readable without computing word highlights", () => {
    for (const text of ["x".repeat(4097), "x ".repeat(150)]) {
      const [row] = diffDisplayRows(
        [
          { kind: "removed", text },
          { kind: "added", text: "short" },
        ],
        "code.ts",
        settings,
      );
      expect(row.before?.line.text).toBe(text);
      expect(row.before?.words).toBeUndefined();
      expect(row.after?.words).toBeUndefined();
    }
  });

  it("ignores formatting-only pairs even when additions shift real edits", () => {
    const lines: FileDiffLine[] = [
      { kind: "removed", text: "const count = 1" },
      { kind: "removed", text: "  calc()" },
      { kind: "removed", text: "\t" },
      { kind: "added", text: "init()" },
      { kind: "added", text: "const count=1" },
      { kind: "added", text: "calc( )" },
      { kind: "added", text: "" },
    ];
    const rows = diffDisplayRows(lines, "code.ts", { ...settings, hideWhitespace: true });
    expect(rows).toEqual([{ after: { line: lines[3], index: 3 } }]);
    expect(diffDisplayRows(lines, "code.ts", settings)).toHaveLength(4);
  });

  it("filters multi-line imports in both versions without swallowing the next edit", () => {
    const lines: FileDiffLine[] = [
      { kind: "context", text: "import {" },
      { kind: "removed", text: "  oldValue," },
      { kind: "added", text: "  newValue," },
      { kind: "context", text: "} from './values';" },
      { kind: "removed", text: "const value = oldValue;" },
      { kind: "added", text: "const value = newValue;" },
    ];
    const filters = { ...settings, hideImports: true };
    const rows = diffDisplayRows(lines, "src/code.tsx", filters);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ before: { index: 4 }, after: { index: 5 } });
    expect(diffDisplayRows(lines, "README.md", filters)).toHaveLength(4);
    expect(diffDisplayRows(lines, "src/code.tsx", settings)).toHaveLength(4);
  });

  it.each([
    ["sample.ts", "import { foo } from 'foo'"],
    ["sample.py", "from package import foo"],
    ["sample.cpp", "#include <stdio.h>"],
    ["sample.rs", "pub use crate::foo;"],
    ["sample.cs", "using System.Linq;"],
  ])("hides import-only changes in %s", (path, text) => {
    expect(
      diffDisplayRows([{ kind: "added", text }], path, { ...settings, hideImports: true }),
    ).toEqual([]);
  });
});
