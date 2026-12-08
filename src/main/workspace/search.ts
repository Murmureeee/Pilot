// @env node
import { opendir } from "node:fs/promises";

import type { WorkspaceEntry, WorkspaceSearchPage } from "../../shared/contract";
import {
  WORKSPACE_SEARCH_DIRECTORY_BUFFER_SIZE,
  WORKSPACE_SEARCH_PAGE_SIZE,
  WORKSPACE_SEARCH_SCAN_LIMIT,
} from "./constants";
import { createWorkspaceDiscovery } from "./discovery";
import { createToolPathResolver } from "./paths";
import type { WorkspaceSearchSnapshot } from "./types";

export async function searchWorkspace(
  workingDirectory: string | undefined,
  query: string,
  signal?: AbortSignal,
): Promise<WorkspaceSearchSnapshot> {
  signal?.throwIfAborted();
  if (!workingDirectory) return { entries: [], scanned: 0, scanComplete: true };
  const resolvePath = createToolPathResolver(workingDirectory);
  const needle = query.trim().replaceAll("\\", "/").replace(/^\.\//, "").toLowerCase();
  const directories = [""];
  const visited = new Set<string>();
  const matches: { entry: WorkspaceEntry; rank: number }[] = [];
  let scanned = 0;
  let scanComplete = true;

  try {
    const root = resolvePath(".");
    const discovery = createWorkspaceDiscovery(root);
    scan: for (const prefix of directories) {
      signal?.throwIfAborted();
      try {
        const path = prefix ? resolvePath(prefix) : root;
        if (visited.has(path)) continue;
        visited.add(path);
        const includes = discovery(path);
        if (!includes) continue;
        const directory = await opendir(path, {
          bufferSize: WORKSPACE_SEARCH_DIRECTORY_BUFFER_SIZE,
        });
        for await (const item of directory) {
          signal?.throwIfAborted();
          if (scanned === WORKSPACE_SEARCH_SCAN_LIMIT) {
            scanComplete = false;
            break scan;
          }
          scanned++;
          const isDirectory = item.isDirectory();
          if ((!isDirectory && !item.isFile()) || !includes(item)) continue;

          const relativePath = prefix ? prefix + "/" + item.name : item.name;
          if (isDirectory && needle) directories.push(relativePath);
          const lowerPath = relativePath.toLowerCase();
          if (!lowerPath.includes(needle)) continue;
          const name = item.name.toLowerCase();
          const rank =
            name === needle
              ? 0
              : name.startsWith(needle)
                ? 1
                : lowerPath.startsWith(needle)
                  ? 2
                  : 3;
          matches.push({
            entry: { path: relativePath, kind: isDirectory ? "directory" : "file" },
            rank,
          });
        }
      } catch (error) {
        signal?.throwIfAborted();
        if (!prefix) throw error;
        scanComplete = false;
      }
    }
    signal?.throwIfAborted();
  } catch (cause) {
    signal?.throwIfAborted();
    throw new Error("无法搜索工作目录。", { cause });
  }

  const entries = matches
    .sort((a, b) => {
      const left = a.entry.path;
      const right = b.entry.path;
      return (
        a.rank - b.rank || left.localeCompare(right) || (left < right ? -1 : Number(left > right))
      );
    })
    .map(({ entry }) => entry);
  return { entries, scanned, scanComplete };
}

export function workspaceSearchPage(
  snapshot: WorkspaceSearchSnapshot,
  offset: number,
): WorkspaceSearchPage {
  const { entries, scanned, scanComplete } = snapshot;
  const end = offset + WORKSPACE_SEARCH_PAGE_SIZE;
  const page: WorkspaceSearchPage = {
    entries: entries.slice(offset, end),
    scanned,
    matched: entries.length,
    scanComplete,
  };
  if (end < entries.length) page.nextOffset = end;
  return page;
}
