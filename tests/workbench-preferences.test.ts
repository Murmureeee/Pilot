// @env browser
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { WorkbenchPreferences } from "../src/renderer/src/lib/types";
import {
  loadWorkbenchPreferences,
  saveWorkbenchPreferences,
} from "../src/renderer/src/lib/workbench-preferences";

const key = "pilot-workbench-preferences";

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

it("round-trips ordered file tabs and reading positions for each exact session and directory", () => {
  const preferences: WorkbenchPreferences = [
    {
      sessionId: "session-a",
      workingDirectory: "C:\\项目\\first worktree",
      selectedPath: "docs/说明 文档.md",
      files: [
        { path: "src/entry.ts", line: 7, scrollTop: 18.5 },
        { path: "docs/说明 文档.md", scrollTop: 0, markdown: { view: "split", scrollTop: 245 } },
      ],
    },
    {
      sessionId: "session-a",
      workingDirectory: "C:\\项目\\second worktree",
      files: [{ path: "README.md", markdown: { view: "preview", scrollTop: 95 } }],
    },
    { sessionId: "session-b", workingDirectory: "/project", files: [{ path: ".gitignore" }] },
  ];

  expect(loadWorkbenchPreferences()).toEqual([]);
  saveWorkbenchPreferences(preferences);
  expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual({
    version: 1,
    entries: preferences,
  });
  expect(loadWorkbenchPreferences()).toEqual(preferences);
});

it("recovers valid paths and reading properties from partially damaged entries", () => {
  localStorage.setItem(
    key,
    JSON.stringify({
      version: 1,
      entries: [
        {},
        { sessionId: "a", workingDirectory: "/project", files: [{ path: "/absolute.md" }] },
        {
          sessionId: "a",
          workingDirectory: "/project",
          selectedPath: ".\\docs\\说明 文档.md",
          files: [
            { path: "./docs\\说明 文档.md", line: 10 },
            { path: "docs//说明 文档.md", line: 22 },
            {
              path: "project/./README.md",
              line: 2.5,
              scrollTop: "120",
              markdown: { view: "preview", scrollTop: -12 },
              contents: "Discard non-preference data",
            },
            { path: "notes.txt", line: 0, scrollTop: 1.25, markdown: { view: "unknown" } },
            ...[
              "/etc/passwd",
              "C:\\secret.txt",
              "C:secret.txt",
              "./C:secret.txt",
              "\\\\network\\share\\file.txt",
              "file:///tmp/test.txt",
              "../outside.txt",
              "docs/../../outside.txt",
              "docs\\.. \\outside.txt",
              "bad\0name.txt",
              "invalid\ud800name.txt",
              ".",
              "dir/",
              "dir/.",
            ].map((path) => ({ path })),
          ],
        },
        { sessionId: "a", workingDirectory: "/project", files: [{ path: "duplicate.md" }] },
        {
          sessionId: "a",
          workingDirectory: "/another",
          selectedPath: "missing.md",
          files: [{ path: "present.md" }],
        },
        { sessionId: " ", workingDirectory: "/project", files: [{ path: "ignored.md" }] },
        { sessionId: "a", workingDirectory: "/project\0", files: [{ path: "ignored.md" }] },
      ],
    }),
  );
  expect(loadWorkbenchPreferences()).toEqual([
    {
      sessionId: "a",
      workingDirectory: "/project",
      selectedPath: "docs/说明 文档.md",
      files: [
        { path: "docs/说明 文档.md", line: 10 },
        { path: "project/README.md", markdown: { view: "preview", scrollTop: 0 } },
        { path: "notes.txt", scrollTop: 1.25 },
      ],
    },
    { sessionId: "a", workingDirectory: "/another", files: [{ path: "present.md" }] },
  ]);
});

it("sanitizes file paths and values before persistence, and ignores invalid envelopes", () => {
  for (const value of ["invalid", "null", "[]", '{"version":1}', '{"version":2,"entries":[]}']) {
    localStorage.setItem(key, value);
    expect(loadWorkbenchPreferences()).toEqual([]);
  }

  saveWorkbenchPreferences([
    {
      sessionId: "a",
      workingDirectory: "/project",
      selectedPath: "docs\\guide.md",
      files: [
        {
          path: "./docs\\guide.md",
          line: Number.MAX_SAFE_INTEGER + 1,
          scrollTop: Number.POSITIVE_INFINITY,
          markdown: { view: "source", scrollTop: Number.NaN },
        },
        { path: "../outside.md" },
      ],
    },
    { sessionId: "b", workingDirectory: "/project", files: [] },
  ]);
  expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual({
    version: 1,
    entries: [
      {
        sessionId: "a",
        workingDirectory: "/project",
        selectedPath: "docs/guide.md",
        files: [{ path: "docs/guide.md", markdown: { view: "source", scrollTop: 0 } }],
      },
    ],
  });
});

it("allows later reads and writes after the storage is temporarily inaccessible", () => {
  const preferences = [
    { sessionId: "a", workingDirectory: "/project", files: [{ path: "notes.txt" }] },
  ];
  const storage = localStorage;
  const inaccessible = (): never => {
    throw new Error("Storage unavailable");
  };
  vi.stubGlobal("localStorage", { getItem: inaccessible, setItem: inaccessible });

  expect(loadWorkbenchPreferences()).toEqual([]);
  expect(() => saveWorkbenchPreferences(preferences)).not.toThrow();
  vi.stubGlobal("localStorage", storage);
  saveWorkbenchPreferences(preferences);
  expect(loadWorkbenchPreferences()).toEqual(preferences);
});
