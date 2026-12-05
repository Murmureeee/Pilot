// @env browser
import { create } from "zustand";

interface PinnedFiles {
  directories: ReadonlyMap<string, readonly string[]>;
  toggle(directory: string, path: string): void;
}

const STORAGE_KEY = "pilot-pinned-workspace-files";

function readPinnedFiles(): PinnedFiles["directories"] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return new Map();
    return new Map(
      Object.entries(saved).flatMap(([directory, paths]) => {
        if (!directory || !Array.isArray(paths)) return [];
        const files = [
          ...new Set(paths.filter((path): path is string => typeof path === "string" && !!path)),
        ];
        return files.length ? [[directory, files] as const] : [];
      }),
    );
  } catch {
    return new Map();
  }
}

export const usePinnedFiles = create<PinnedFiles>((set) => ({
  directories: readPinnedFiles(),
  toggle: (directory, path) =>
    set(({ directories }) => {
      const list = directories.get(directory) ?? [];
      const next = list.includes(path) ? list.filter((item) => item !== path) : [...list, path];
      const nextDirectories = new Map(directories);
      if (next.length) nextDirectories.set(directory, next);
      else nextDirectories.delete(directory);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(nextDirectories)));
      } catch {
        // Keep the current pins usable if the local profile cannot save preferences.
      }
      return { directories: nextDirectories };
    }),
}));
