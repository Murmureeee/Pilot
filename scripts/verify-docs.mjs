// @env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.md"],
  {
    cwd: root,
    encoding: "utf8",
  },
)
  .split("\0")
  .filter(Boolean);
const documents = new Map();
const errors = [];
let links = 0;
let fragments = 0;

function parseDocument(file) {
  const anchors = new Set();
  const targets = [];
  let fence;
  const lines = readFileSync(resolve(root, file), "utf8").split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = undefined;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const heading = line.match(/^ {0,3}#{1,6}\s+(.+)/)?.[1];
    if (heading) {
      const slug = heading
        .trim()
        .toLowerCase()
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[^\p{L}\p{M}\p{N} _-]/gu, "")
        .replaceAll(" ", "-");
      let anchor = slug;
      for (let suffix = 1; anchors.has(anchor); suffix++) anchor = `${slug}-${suffix}`;
      anchors.add(anchor);
    }
    const markup = line.replace(/(`+).*?\1/g, "");
    for (const match of markup.matchAll(/<[^>]+\b(?:name|id)=["']([^"']+)["']/gi)) {
      if (anchors.has(match[1])) errors.push(`${file}:${index + 1}: duplicate anchor #${match[1]}`);
      anchors.add(match[1]);
    }
    for (const match of markup.matchAll(
      /\]\(\s*(?:<([^>]+)>|((?:[^\s()]|\([^()]*\))+))|\b(?:href|src|srcset)=["']([^"']+)["']|^ {0,3}\[[^\]]+\]:\s+(\S+)/gi,
    )) {
      targets.push({ line: index + 1, link: match[1] ?? match[2] ?? match[3] ?? match[4] });
    }
  }
  return { anchors, targets };
}

function checkLink(file, link) {
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(link)) return;
  links++;
  const [path, hash] = link.split("#", 2);
  const name = decodeURIComponent(path.split("?")[0]);
  const target = name ? resolve(dirname(file), name) : file;
  const local = relative(root, target);
  if (isAbsolute(local) || local === ".." || local.startsWith(`..${sep}`))
    return "outside repository";
  if (!existsSync(target)) return "missing file";
  if (hash && target.endsWith(".md")) {
    fragments++;
    if (!documents.get(target)?.anchors.has(decodeURIComponent(hash))) return "missing anchor";
  }
}

for (const file of files) {
  const absolute = resolve(root, file);
  if (existsSync(absolute)) documents.set(absolute, parseDocument(file));
}
for (const [file, { targets }] of documents) {
  for (const { line, link } of targets) {
    let failure;
    try {
      failure = checkLink(file, link);
    } catch (error) {
      failure = error.message;
    }
    if (failure) errors.push(`${relative(root, file)}:${line}: ${failure}: ${link}`);
  }
}
console.log(
  `Checked ${documents.size} Markdown files, ${links} local links, ${fragments} fragments.`,
);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
