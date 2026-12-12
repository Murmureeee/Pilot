// @env browser
import type { FileChangeSummary, UiMessage } from "@shared/contract";

import type { FileChangeNode } from "./types";

function fileLocation(path: string): {
  name: string;
  folders: { name: string; path: string }[];
} {
  const normalized = /^[a-z]:[\\/]|^\\\\/i.test(path) ? path.replaceAll("\\", "/") : path;
  const segments = normalized.split("/").filter(Boolean);
  const name = segments.pop() ?? path;
  if (normalized.startsWith("/")) segments.unshift(normalized.startsWith("//") ? "//" : "/");
  let folderPath = "";
  const folders = segments.map((segment) => {
    folderPath += (folderPath && !folderPath.endsWith("/") ? "/" : "") + segment;
    return { name: segment, path: folderPath };
  });
  return { name, folders };
}

export function fileChangeFolderPaths(path: string): string[] {
  return fileLocation(path).folders.map((folder) => folder.path);
}

export function fileChangeLabel(path: string): { directory: string; name: string } {
  const { name } = fileLocation(path);
  return { directory: path.slice(0, path.length - name.length), name };
}

export function filterFileChanges(
  changes: readonly FileChangeSummary[],
  query: string,
): readonly FileChangeSummary[] {
  const normalize = (value: string): string =>
    value.normalize("NFKC").replaceAll("\\", "/").toLowerCase();
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return changes;
  return changes.filter(({ path }) => {
    const name = normalize(path);
    return terms.every((term) => name.includes(term));
  });
}

export function fileChangesTree(changes: readonly FileChangeSummary[]): FileChangeNode[] {
  const root: FileChangeNode[] = [];
  const folders = new Map<string, Extract<FileChangeNode, { kind: "directory" }>>();
  for (const change of changes) {
    const location = fileLocation(change.path);
    let siblings = root;
    for (const folder of location.folders) {
      let entry = folders.get(folder.path);
      if (!entry) {
        entry = { kind: "directory", ...folder, children: [] };
        folders.set(folder.path, entry);
        siblings.push(entry);
      }
      siblings = entry.children;
    }
    siblings.push({ kind: "file", name: location.name, change });
  }
  return root;
}

export function changesForReply(
  messages: readonly UiMessage[],
  replyId: string,
): FileChangeSummary[] {
  const changes: FileChangeSummary[] = [];
  const start = messages.findIndex(
    (message) => message.id === replyId && message.role === "assistant",
  );
  if (start < 0) return changes;
  for (let index = start; index < messages.length; index++) {
    const message = messages[index];
    if (message.role === "user") break;
    for (const part of message.parts) {
      if (part.type === "tool" && part.fileChange) changes.push(part.fileChange);
    }
  }
  return changes;
}

export function summarizeChanges(changes: readonly FileChangeSummary[]): {
  count: number;
  stats: FileChangeSummary["stats"];
} {
  const paths = new Set<string>();
  let stats: FileChangeSummary["stats"];
  for (const change of changes) {
    paths.add(change.path);
    if (change.stats) {
      stats ??= { added: 0, removed: 0 };
      stats.added += change.stats.added;
      stats.removed += change.stats.removed;
    }
  }
  return { count: paths.size, stats };
}

function latestFileChangesReply(messages: readonly UiMessage[]): string | undefined {
  let replyId: string | undefined;
  let latest: string | undefined;
  for (const message of messages) {
    if (message.role === "user") replyId = undefined;
    if (message.role !== "assistant") continue;
    replyId ??= message.id;
    if (message.parts.some((part) => part.type === "tool" && part.fileChange)) latest = replyId;
  }
  return latest;
}

export function fileChangeOverview(
  replyId: string | undefined,
): (messages: readonly UiMessage[]) => { latestReply?: string; count?: number } {
  let previous: readonly UiMessage[] | undefined;
  let overview: { latestReply?: string; count?: number } = {};
  return (messages) => {
    if (previous === messages) return overview;
    const latestReply = latestFileChangesReply(messages);
    const selected = replyId ?? latestReply;
    const count = selected
      ? summarizeChanges(changesForReply(messages, selected)).count
      : undefined;
    if (overview.latestReply !== latestReply || overview.count !== count)
      overview = { latestReply, count };
    previous = messages;
    return overview;
  };
}
