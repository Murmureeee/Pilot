// @env node
import { isAbsolute, relative, sep } from "node:path";

import { z } from "zod";

import type { SubtaskEvidence } from "@shared/contract";

import { isWithinDirectory } from "../workspace/paths";
import {
  MAX_SUBTASK_EVIDENCE,
  SUBTASK_EVIDENCE_INDEX_LIMIT,
  SUBTASK_EVIDENCE_PATH_LIMIT,
} from "./constants";

const returnedRange = z.object({
  path: z.string().min(1).max(SUBTASK_EVIDENCE_PATH_LIMIT),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
});

function safeEvidencePath(path: string): boolean {
  return (
    !/^[A-Za-z]:/u.test(path) &&
    !path.includes("\\") &&
    ![...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
    path.split("/").every((segment) => segment && segment !== "." && segment !== "..")
  );
}

function orderedRange(range: SubtaskEvidence): boolean {
  return range.startLine <= range.endLine;
}

export const subtaskEvidenceSchema = returnedRange.refine(
  (range) => orderedRange(range) && safeEvidencePath(range.path),
);

const readLocations = z.object({
  pilotFileRanges: z.array(returnedRange).max(MAX_SUBTASK_EVIDENCE),
});

export function collectSubtaskEvidence(
  workingDirectory: string,
  evidence: readonly SubtaskEvidence[],
  details: unknown,
): SubtaskEvidence[] | undefined {
  const ranges = readLocations.safeParse(details).data?.pilotFileRanges;
  if (!ranges?.length || evidence.length >= MAX_SUBTASK_EVIDENCE) return undefined;
  const collected = [...evidence];
  for (const range of ranges) {
    if (!isAbsolute(range.path) || !isWithinDirectory(workingDirectory, range.path)) continue;
    const path = relative(workingDirectory, range.path).split(sep).join("/");
    const location = { ...range, path };
    if (!subtaskEvidenceSchema.safeParse(location).success) continue;
    const exists = collected.some(
      (previous) =>
        previous.path === path &&
        previous.startLine <= range.startLine &&
        previous.endLine >= range.endLine,
    );
    if (!exists) collected.push(location);
    if (collected.length >= MAX_SUBTASK_EVIDENCE) break;
  }
  return collected.length > evidence.length ? collected : undefined;
}

export function subtaskEvidenceIndex(evidence: readonly SubtaskEvidence[]): string {
  const heading = "\n\nFile locations observed by the subtask:\n";
  let text = heading;
  for (const { path, startLine, endLine } of evidence) {
    const line =
      "- " +
      JSON.stringify(path) +
      ":" +
      startLine +
      (endLine === startLine ? "" : "-" + endLine) +
      "\n";
    if (text.length + line.length > SUBTASK_EVIDENCE_INDEX_LIMIT) continue;
    text += line;
  }
  return text === heading ? "" : text.trimEnd();
}
