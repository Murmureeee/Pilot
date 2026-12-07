// @env browser
import type { BackupRestoreResult } from "@shared/backup";

import type { MarkdownFileReading, WorkbenchFilePreference, WorkbenchPreferences } from "./types";

const STORAGE_KEY = "pilot-workbench-preferences";
const RESTORE_KEY = "pilot-workbench-restore";
const VERSION = 1;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function validString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Boolean(value.trim()) &&
    !value.includes("\0") &&
    value.isWellFormed()
  );
}

function relativeFile(value: unknown): string | undefined {
  if (!validString(value)) return;
  const path = value.replaceAll("\\", "/");
  if (path.startsWith("/") || path.endsWith("/") || path.endsWith("/.")) return;
  const segments = path.split("/").filter((segment) => segment && segment !== ".");
  if (
    !segments.length ||
    /^[a-z][a-z\d+.-]*:/i.test(segments[0]) ||
    segments.some((segment) => segment === ".." || /^\.{1,2} +$/.test(segment))
  )
    return;
  return segments.join("/");
}

function scrollPosition(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function markdownReading(value: unknown): MarkdownFileReading | undefined {
  const { view, scrollTop } = record(value);
  if (view === "source" || view === "preview" || view === "split")
    return { view, scrollTop: scrollPosition(scrollTop) ?? 0 };
}

function normalizeFiles(values: unknown[]): WorkbenchFilePreference[] {
  const files = new Map<string, WorkbenchFilePreference>();
  for (const value of values) {
    const raw = record(value);
    const path = relativeFile(raw.path);
    if (!path || files.has(path)) continue;
    const file: WorkbenchFilePreference = { path };
    const { line } = raw;
    if (typeof line === "number" && Number.isSafeInteger(line) && line > 0) file.line = line;
    const scrollTop = scrollPosition(raw.scrollTop);
    if (scrollTop !== undefined) file.scrollTop = scrollTop;
    const markdown = markdownReading(raw.markdown);
    if (markdown) file.markdown = markdown;
    files.set(path, file);
  }
  return [...files.values()];
}

function normalizePreferences(values: unknown[]): WorkbenchPreferences {
  const entries: WorkbenchPreferences = [];
  const scopes = new Set<string>();
  for (const value of values) {
    const raw = record(value);
    const { sessionId, workingDirectory } = raw;
    if (!validString(sessionId) || !validString(workingDirectory) || !Array.isArray(raw.files))
      continue;
    const scope = JSON.stringify([sessionId, workingDirectory]);
    if (scopes.has(scope)) continue;
    const files = normalizeFiles(raw.files);
    if (!files.length) continue;
    const selectedPath = relativeFile(raw.selectedPath);
    entries.push({
      sessionId,
      workingDirectory,
      files,
      ...(selectedPath && files.some(({ path }) => path === selectedPath) && { selectedPath }),
    });
    scopes.add(scope);
  }
  return entries;
}

export function loadWorkbenchPreferences(): WorkbenchPreferences {
  try {
    const { version, entries } = record(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
    if (version === VERSION && Array.isArray(entries)) return normalizePreferences(entries);
  } catch {
    // A damaged or inaccessible preference must not prevent opening the workbench.
  }
  return [];
}

export function saveWorkbenchPreferences(value: WorkbenchPreferences): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: VERSION, entries: normalizePreferences(value) }),
    );
  } catch {
    // The current workbench remains usable when the profile cannot save preferences.
  }
}

export function consumeWorkbenchRestore(result: BackupRestoreResult | null): void {
  if (result?.status !== "applied" || !result.restoreId || !result.workbench) return;
  try {
    if (localStorage.getItem(RESTORE_KEY) === result.restoreId) return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: VERSION, entries: normalizePreferences(result.workbench) }),
    );
    localStorage.setItem(RESTORE_KEY, result.restoreId);
  } catch {
    // Normal workbench access is still available if the browser storage is inaccessible.
  }
}
