// @env node
import type { Dirent } from "node:fs";
import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

import ignore from "ignore";

import type { WorkspaceDiscovery } from "./types";

function rulesAt(path: string, prefix: string): string | string[] {
  const file = join(path, ".gitignore");
  let text: string;
  try {
    // Git only reads a regular .gitignore in the directory being scanned.
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return "";
    text = readFileSync(file, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EACCES" || code === "EPERM") return "";
    throw error;
  }
  if (!prefix) return text;

  // Put rules from each directory in one matcher so its negations can restore a parent
  // directory excluded by an earlier scope, before the matcher evaluates descendants.
  const scope = prefix.replaceAll(/[\\*?[\]]/g, "\\$&");
  return text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .flatMap((line) => {
      if (line.startsWith("#")) return [];
      const negative = line.startsWith("!");
      const pattern = negative ? line.slice(1) : line;
      const anchor = pattern.replace(/ +$/, "");
      if (!anchor || anchor === "/") return [];
      const relativePattern = pattern.startsWith("/")
        ? pattern.slice(1)
        : /\/(?!$)/.test(anchor)
          ? pattern
          : `**/${pattern}`;
      return `${negative ? "!" : ""}/${scope}/${relativePattern}`;
    });
}

function excluded(
  rules: ignore.Ignore | null,
  prefix: string,
  name: string,
  directory: boolean,
): boolean {
  if (name === ".git" || (directory && name === "node_modules")) return true;
  const path = prefix ? `${prefix}/${name}` : name;
  return rules?.ignores(directory ? `${path}/` : path) ?? false;
}

export function createWorkspaceDiscovery(root: string): WorkspaceDiscovery {
  const directories = new Map<string, ignore.Ignore | null | undefined>();

  function directoryRules(prefix: string): ignore.Ignore | null | undefined {
    if (directories.has(prefix)) return directories.get(prefix);
    let inherited: ignore.Ignore | null = null;
    if (prefix) {
      const separator = prefix.lastIndexOf("/");
      const parent = separator === -1 ? "" : prefix.slice(0, separator);
      const rules = directoryRules(parent);
      if (rules === undefined || excluded(rules, parent, prefix.slice(separator + 1), true)) {
        directories.set(prefix, undefined);
        return undefined;
      }
      inherited = rules;
    }
    const patterns = rulesAt(join(root, prefix), prefix);
    const rules = patterns.length
      ? ignore({ ignorecase: false })
          .add(inherited ?? "")
          .add(patterns)
      : inherited;
    directories.set(prefix, rules);
    return rules;
  }

  return (directory) => {
    const path = relative(root, directory);
    if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) return undefined;
    const prefix = path.split(sep).join("/");
    const rules = directoryRules(prefix);
    return rules === undefined
      ? undefined
      : (entry: Dirent) => !excluded(rules, prefix, entry.name, entry.isDirectory());
  };
}
