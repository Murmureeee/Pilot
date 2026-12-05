// @env browser
import {
  AtomIcon,
  FileArchiveIcon,
  FileAudioIcon,
  FileCodeIcon,
  FileCogIcon,
  FileIcon,
  FileImageIcon,
  FileJsonIcon,
  FileSpreadsheetIcon,
  FileTerminalIcon,
  FileTextIcon,
  FileVideoIcon,
  FolderIcon,
  GitBranchIcon,
  type LucideIcon,
} from "lucide-react";

import { referenceName } from "../workspace-links";

const extensionGroups = [
  [
    FileCodeIcon,
    "c cc cjs cpp cs css cts dart go h hpp html java js kt lua mjs mts php py rb rs sass scss sql svelte swift ts vue",
  ],
  [AtomIcon, "jsx tsx"],
  [FileCogIcon, "cfg conf editorconfig ini lock properties toml xml yaml yml"],
  [FileJsonIcon, "json jsonc jsonl ndjson"],
  [GitBranchIcon, "gitattributes gitconfig gitignore gitkeep gitmodules gitreview"],
  [FileTextIcon, "doc docx log markdown md mdx odt pdf rst rtf txt"],
  [FileImageIcon, "avif bmp gif heic ico jpeg jpg png svg tif tiff webp"],
  [FileVideoIcon, "avi mkv mov mp4 mpeg webm"],
  [FileAudioIcon, "aac flac m4a mp3 ogg wav"],
  [FileArchiveIcon, "7z bz2 gz rar tar xz zip"],
  [FileSpreadsheetIcon, "csv ods parquet tsv xls xlsx"],
  [FileTerminalIcon, "bat cmd exe msi ps1 sh zsh"],
] as const;

const iconsByExtension = new Map<string, LucideIcon>(
  extensionGroups.flatMap(([icon, extensions]) =>
    extensions.split(" ").map((extension) => [extension, icon] as const),
  ),
);

const iconsByName = new Map<string, LucideIcon>([
  [".git", GitBranchIcon],
  [".git-blame-ignore-revs", GitBranchIcon],
  ["dockerfile", FileCodeIcon],
  ["makefile", FileCodeIcon],
  ["license", FileTextIcon],
  ["readme", FileTextIcon],
]);

export function composerFileIcon(relativePath: string, kind: "file" | "directory"): LucideIcon {
  if (kind === "directory") return FolderIcon;
  const name = referenceName(relativePath).toLowerCase();
  if (name === ".env" || name.startsWith(".env.")) return FileCogIcon;
  const dot = name.lastIndexOf(".");
  const extension = dot === -1 ? "" : name.slice(dot + 1);
  return iconsByName.get(name) ?? iconsByExtension.get(extension) ?? FileIcon;
}
