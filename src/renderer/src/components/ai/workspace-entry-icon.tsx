// @env browser
import { cn } from "cn";
import { FolderIcon } from "lucide-react";
import type { CSSProperties, JSX } from "react";

import languages from "@renderer/assets/seti/languages.json";
import theme from "@renderer/assets/seti/theme.json";
import { referenceName } from "@renderer/lib/workspace-links";

const iconDefinitions: Record<string, { fontCharacter: string; fontColor?: string }> =
  theme.iconDefinitions;

const extraFileNames: Record<string, string> = {
  ".git": "_git",
  ".git-blame-ignore-revs": "_git",
};

const extraSuffixes: Record<string, string> = {
  ini: "_config",
  lock: "_lock",
  gitreview: "_git",
  log: "_info",
  mdx: "_markdown",
  odt: "_word",
  rst: "_info",
  rtf: "_word",
  bmp: "_image",
  heic: "_image",
  tif: "_image",
  mkv: "_video",
  mpeg: "_video",
  aac: "_audio",
  m4a: "_audio",
  "7z": "_zip",
  bz2: "_zip",
  gz: "_zip",
  rar: "_zip",
  tar: "_zip",
  xz: "_zip",
  ods: "_xls",
  parquet: "_csv",
  tsv: "_csv",
  exe: "_windows",
  msi: "_windows",
};

function entry<T>(entries: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(entries, key) ? entries[key] : undefined;
}

function fileIconId(name: string): string {
  const exact =
    entry(theme.fileNames, name) ??
    entry(theme.languageIds, entry(languages.fileNames, name) ?? "") ??
    entry(extraFileNames, name);
  if (exact) return exact;
  if (name === ".env" || name.startsWith(".env.")) return theme.languageIds.dotenv;

  for (let dot = name.indexOf("."); dot !== -1; dot = name.indexOf(".", dot + 1)) {
    const suffix = name.slice(dot + 1);
    const icon =
      entry(theme.fileExtensions, suffix) ??
      entry(theme.languageIds, entry(languages.fileExtensions, suffix) ?? "") ??
      entry(extraSuffixes, suffix);
    if (icon) return icon;
  }
  return theme.file;
}

export function WorkspaceEntryIcon({
  path,
  kind = "file",
  className,
}: {
  path: string;
  kind?: "file" | "directory";
  className?: string;
}): JSX.Element {
  if (kind === "directory") {
    return (
      <FolderIcon
        className={cn("size-4 shrink-0 text-muted-foreground", className)}
        aria-hidden="true"
      />
    );
  }

  const id = fileIconId(referenceName(path).toLowerCase());
  const icon = entry(iconDefinitions, id) ?? theme.iconDefinitions._default;
  const light = entry(iconDefinitions, id + "_light") ?? icon;
  const style = {
    "--seti-light": light.fontColor ?? "var(--muted-foreground)",
    "--seti-dark": icon.fontColor ?? "var(--muted-foreground)",
  } as CSSProperties;
  return (
    <span
      aria-hidden="true"
      data-workspace-file-icon={id}
      className={cn("workspace-entry-icon grid size-4 shrink-0 place-content-center", className)}
      style={style}
    >
      {String.fromCodePoint(Number.parseInt(icon.fontCharacter.replaceAll("\\", ""), 16))}
    </span>
  );
}
