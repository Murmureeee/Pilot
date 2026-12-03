import { mkdirSync, mkdtempDisposableSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  MAX_SUBTASK_EVIDENCE,
  SUBTASK_EVIDENCE_INDEX_LIMIT,
} from "../src/main/agent-host/constants";
import {
  collectSubtaskEvidence,
  subtaskEvidenceIndex,
} from "../src/main/agent-host/subtask-evidence";
import { finishSubtaskTrace, readSubtaskTrace } from "../src/main/agent-host/subtask-record";
import { createReadFileTool } from "../src/main/agent-host/tools/file-tools";
import { createGrepTool } from "../src/main/agent-host/tools/search-tools";
import { createToolPathResolver } from "../src/main/workspace/paths";
import { previewWorkspaceReference } from "../src/main/workspace/reference";
import type { SubtaskTrace } from "../src/shared/contract";

const baseTrace: SubtaskTrace = {
  question: "Find notes",
  status: "running",
  steps: [],
  usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, costTotal: 0 },
};

describe("subtask file evidence", () => {
  it("reports actual read ranges and grep lines from within the working directory", async () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-evidence-"));
    const root = realpathSync(temporary.path);
    mkdirSync(join(root, "nested"));
    const file = join(root, "nested", "notes.txt");
    writeFileSync(file, "first\rneedle: not-a-real-file.ts:99\r\nthird\nlast needle\n");
    const resolver = createToolPathResolver(root);
    const read = createReadFileTool(resolver);
    const grep = createGrepTool(resolver, true);
    const page = await read.execute("read", { path: file, offset: 2, limit: 2 });
    const readEvidence = collectSubtaskEvidence(root, [], page.details);
    expect(readEvidence).toEqual([{ path: "nested/notes.txt", startLine: 2, endLine: 3 }]);
    expect(
      collectSubtaskEvidence(
        root,
        [],
        (await read.execute("beyond-eof", { path: "nested/notes.txt", offset: 5 })).details,
      ),
    ).toBeUndefined();
    const result = await grep.execute("grep", { path: "nested", pattern: "needle" });
    const evidence = collectSubtaskEvidence(root, readEvidence ?? [], result.details);
    expect(evidence).toEqual([
      { path: "nested/notes.txt", startLine: 2, endLine: 3 },
      { path: "nested/notes.txt", startLine: 4, endLine: 4 },
    ]);
    const singleFile = await grep.execute("file", { path: file, pattern: "third" });
    expect(collectSubtaskEvidence(root, [], singleFile.details)).toEqual([
      { path: "nested/notes.txt", startLine: 3, endLine: 3 },
    ]);
    expect(subtaskEvidenceIndex(evidence ?? [])).toBe(
      '\n\nFile locations observed by the subtask:\n- "nested/notes.txt":2-3\n- "nested/notes.txt":4',
    );
  });

  it("restores recorded evidence after interruption and preserves older trace records", () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-restore-"));
    const root = realpathSync(temporary.path);
    const file = join(root, "notes.txt");
    writeFileSync(file, "first\noriginal evidence\n");
    const evidence = [{ path: "notes.txt", startLine: 2, endLine: 2 }];
    const running = { ...baseTrace, workingDirectory: root, evidence };
    const interrupted = finishSubtaskTrace(running, "interrupted");
    expect(readSubtaskTrace(JSON.parse(JSON.stringify({ pilotSubtask: interrupted })))).toEqual(
      interrupted,
    );
    expect(readSubtaskTrace({ pilotSubtask: baseTrace })).toEqual(baseTrace);
    expect(
      readSubtaskTrace({
        pilotSubtask: { ...running, evidence: [{ ...evidence[0], path: "../outside.txt" }] },
      })?.evidence,
    ).toBeUndefined();
    const reference = { path: interrupted.evidence?.[0].path ?? "", workingDirectory: root };
    writeFileSync(file, "first\nchanged evidence\n");
    expect(previewWorkspaceReference(root, reference)).toMatchObject({
      kind: "file",
      text: "first\nchanged evidence\n",
    });
    unlinkSync(file);
    expect(() => previewWorkspaceReference(root, reference)).toThrow(
      "无法预览该工作目录中的文件或文件夹。",
    );
  });

  it("bounds evidence volume and rejects unstructured or out-of-workspace paths", () => {
    using temporary = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-bound-"));
    const root = realpathSync(temporary.path);
    expect(collectSubtaskEvidence(root, [], { text: "path.ts:42: counterfeit" })).toBeUndefined();
    expect(
      collectSubtaskEvidence(root, [], {
        pilotFileRanges: [{ path: join(root, "..", "outside.ts"), startLine: 1, endLine: 1 }],
      }),
    ).toBeUndefined();
    const initial = Array.from({ length: MAX_SUBTASK_EVIDENCE - 1 }, (_, index) => ({
      path: "folder".repeat(10) + "/" + index + ".ts",
      startLine: 1,
      endLine: 1,
    }));
    const collected = collectSubtaskEvidence(root, initial, {
      pilotFileRanges: [
        { path: join(root, "one.txt"), startLine: 2, endLine: 2 },
        { path: join(root, "two.txt"), startLine: 3, endLine: 3 },
      ],
    });
    expect(collected).toHaveLength(MAX_SUBTASK_EVIDENCE);
    expect(collected?.at(-1)?.path).toBe("one.txt");
    const longIndex = subtaskEvidenceIndex([
      { path: "a".repeat(SUBTASK_EVIDENCE_INDEX_LIMIT * 2), startLine: 1, endLine: 1 },
      ...(collected ?? []),
    ]);
    expect(longIndex.length).toBeLessThanOrEqual(SUBTASK_EVIDENCE_INDEX_LIMIT);
    expect(longIndex).toContain('"one.txt":2');
  });
});
