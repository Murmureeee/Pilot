// @env browser
import {
  COMMON_BARE_HOSTNAME,
  SANITIZED_WORKSPACE_LINK_PREFIX,
  WORKSPACE_LINK_PREFIX,
  WORKSPACE_TEXT_TOKEN,
} from "./constants";
import type { WorkspaceLink, WorkspaceMarkdownNode, WorkspaceTextLink } from "./types";

export function referenceName(path: string): string {
  return path.replaceAll("\\", "/").replace(/\/+$/, "").split("/").at(-1) || path;
}

function parseWorkspaceLink(url: string): WorkspaceLink | undefined {
  const slashPath = url.replaceAll("\\", "/");
  const fileUrl = /^file:\/\/(?:localhost)?(\/(?!\/).+)$/i.exec(slashPath);
  const target = fileUrl ? fileUrl[1].replace(/^\/(?=[a-z]:\/)/i, "") : slashPath;
  const fileWithLine = /^(.*?)(?:#L(\d+)(?:-L?\d+)?|:(\d+))$/i.exec(target);
  const encodedPath = fileWithLine?.[1] ?? target;
  if (/[?#]/.test(encodedPath)) return undefined;
  let path: string;
  try {
    path = decodeURIComponent(encodedPath);
  } catch {
    return undefined;
  }
  if (!path || /[\u0000-\u001f\u007f]/.test(path) || path.startsWith("//")) return undefined;
  const drivePath = /^[a-z]:\//i.test(path);
  if (!drivePath && /^[a-z][a-z\d+.-]*:/i.test(path)) return undefined;
  const fileName = referenceName(path);
  if (!fileUrl && !path.includes("/") && !/\.[\w-]+$/.test(fileName)) return undefined;

  const line = fileWithLine && Number(fileWithLine[2] ?? fileWithLine[3]);
  return {
    path,
    kind: path.endsWith("/") ? "directory" : "file",
    ...(line && Number.isSafeInteger(line) ? { line } : {}),
  };
}

export function workspaceLinkFromHref(href: string | undefined): WorkspaceLink | undefined {
  if (!href) return undefined;
  // Streamdown namespaces fragment targets when it sanitizes Markdown.
  const prefix = href.startsWith(SANITIZED_WORKSPACE_LINK_PREFIX)
    ? SANITIZED_WORKSPACE_LINK_PREFIX
    : WORKSPACE_LINK_PREFIX;
  try {
    return parseWorkspaceLink(
      href.startsWith(prefix) ? decodeURIComponent(href.slice(prefix.length)) : href,
    );
  } catch {
    return undefined;
  }
}

function inferredWorkspaceLink(value: string, directory: string): WorkspaceLink | undefined {
  const reference = parseWorkspaceLink(value);
  if (reference?.kind !== "file") return undefined;
  const { path } = reference;
  if (
    !/^(?:[a-z]:)?[\/\p{L}\p{M}\p{N}_.+~% -]+$/iu.test(path) ||
    !/\.[a-z][a-z\d_-]*$/i.test(referenceName(path)) ||
    path.split("/").includes("..") ||
    COMMON_BARE_HOSTNAME.test(path)
  )
    return undefined;

  if (path.startsWith("/") || /^[a-z]:\//i.test(path)) {
    const root = directory.replaceAll("\\", "/").replace(/\/+$/, "");
    const windows = /^[a-z]:/i.test(root);
    const relativeToRoot = windows
      ? path.toLowerCase().startsWith(root.toLowerCase() + "/")
      : path.startsWith(root + "/");
    if (!relativeToRoot) return undefined;
  }
  return reference;
}

export function workspaceTextLinks(text: string, directory: string | null): WorkspaceTextLink[] {
  if (!directory) return [];
  const links: WorkspaceTextLink[] = [];
  for (const match of text.matchAll(WORKSPACE_TEXT_TOKEN)) {
    const [token] = match;
    const quoted = token.startsWith("`") || token.startsWith('"') || token.startsWith("“");
    const value = quoted ? token.slice(1, -1) : token.replace(/[.!?]+$/, "");
    const reference = inferredWorkspaceLink(value, directory);
    if (reference) {
      const start = match.index + Number(quoted);
      links.push({ start, end: start + value.length, reference });
    }
  }
  return links;
}

function workspaceMarkdownLink(url: string, child: WorkspaceMarkdownNode): WorkspaceMarkdownNode {
  return { type: "link", url: WORKSPACE_LINK_PREFIX + encodeURIComponent(url), children: [child] };
}

export function remarkWorkspaceLinks(directory?: string): (tree: WorkspaceMarkdownNode) => void {
  function visit(node: WorkspaceMarkdownNode): WorkspaceMarkdownNode[] {
    if (node.type === "link") {
      // Keep local links through Markdown sanitization as inert fragments.
      if (node.url && parseWorkspaceLink(node.url))
        node.url = WORKSPACE_LINK_PREFIX + encodeURIComponent(node.url);
      return [node];
    }
    if (node.type === "linkReference" || node.type === "image" || node.type === "imageReference")
      return [node];
    if (directory && node.value) {
      if (node.type === "inlineCode" && inferredWorkspaceLink(node.value, directory))
        return [workspaceMarkdownLink(node.value, node)];
      if (node.type === "text") {
        const links = workspaceTextLinks(node.value, directory);
        if (!links.length) return [node];
        const children: WorkspaceMarkdownNode[] = [];
        let end = 0;
        for (const link of links) {
          if (link.start > end)
            children.push({ type: "text", value: node.value.slice(end, link.start) });
          const value = node.value.slice(link.start, link.end);
          children.push(workspaceMarkdownLink(value, { type: "text", value }));
          end = link.end;
        }
        if (end < node.value.length) children.push({ type: "text", value: node.value.slice(end) });
        return children;
      }
    }
    if (node.children) node.children = node.children.flatMap(visit);
    return [node];
  }
  return (tree) => {
    visit(tree);
  };
}
