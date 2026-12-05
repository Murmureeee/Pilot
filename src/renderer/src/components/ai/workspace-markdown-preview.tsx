// @env browser
import {
  createContext,
  useContext,
  useRef,
  type ComponentProps,
  type JSX,
  type RefObject,
} from "react";
import {
  defaultComponents,
  defaultRehypePlugins,
  Streamdown,
  type Components,
  type ExtraProps,
  type UrlTransform,
} from "streamdown";

import { t, useLocale } from "@renderer/lib/i18n";
import type { WorkspaceLink } from "@renderer/lib/types";

const DefaultLink = defaultComponents.a;
const REHYPE_PLUGINS = [defaultRehypePlugins.sanitize, defaultRehypePlugins.undoubleClobberPrefix];
const MARKDOWN_OPTIONS = { allowDangerousHtml: false };
const MARKDOWN_CONTROLS = {
  image: false,
  code: { download: false },
  table: { download: false },
  mermaid: false,
};
const URL_TRANSFORM: UrlTransform = (url, key, node) =>
  key === "href" && node.tagName === "a" ? url : undefined;
const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";

const MarkdownScope = createContext<{
  path: string;
  document: RefObject<HTMLDivElement | null>;
  onOpenReference(reference: WorkspaceLink): void;
} | null>(null);

function openHeading(document: HTMLElement, id: string): void {
  if (!id) {
    document.scrollIntoView({ block: "start" });
    return;
  }
  const explicit = [...document.querySelectorAll<HTMLElement>("[id]")].find(
    (element) => element.id === id || element.id === "user-content-" + id,
  );
  const slugs = new Set<string>();
  const target =
    explicit ??
    [...document.querySelectorAll<HTMLElement>(HEADING_SELECTOR)].find((heading) => {
      const slug = heading.textContent
        .toLowerCase()
        .trim()
        .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
        .replace(/\s+/g, "-");
      let unique = slug;
      let suffix = 1;
      while (slugs.has(unique)) unique = slug + "-" + suffix++;
      slugs.add(unique);
      return unique === id;
    });
  target?.setAttribute("tabindex", "-1");
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}

function workspaceTarget(
  path: string,
  href: string,
):
  | {
      reference: WorkspaceLink;
      heading?: string;
    }
  | undefined {
  const hash = href.indexOf("#");
  const name = hash < 0 ? href : href.slice(0, hash);
  const fragment =
    hash < 0 ? undefined : decodeURIComponent(href.slice(hash + 1).replace(/^user-content-/, ""));
  const lineValue = Number(/^L(\d+)(?:-L?\d+)?$/i.exec(fragment ?? "")?.[1]);
  const line = Number.isSafeInteger(lineValue) && lineValue > 0 ? lineValue : undefined;
  const relativePath = decodeURIComponent(name).replaceAll("\\", "/");
  if (/[:?\u0000-\u001f\u007f]/.test(relativePath) || relativePath.startsWith("//")) return;

  const segments = relativePath.startsWith("/") ? [] : path.split("/").slice(0, -1);
  for (const part of relativePath.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (segments.pop() === undefined) return;
    } else {
      segments.push(part);
    }
  }
  const target = name ? segments.join("/") || "." : path;
  const directory = target === "." || /(?:^|\/)\.\.?$|\/$/.test(relativePath);
  return {
    reference: { path: target, kind: directory ? "directory" : "file", line },
    heading: target === path && line === undefined ? fragment : undefined,
  };
}

function MarkdownLink({
  href,
  id,
  title,
  children,
  "aria-label": label,
}: ComponentProps<"a"> & ExtraProps): JSX.Element {
  const scope = useContext(MarkdownScope);
  if (!scope || !href) return <span>{children}</span>;

  if (/^https?:\/\//i.test(href)) {
    const url = URL.parse(href);
    return url ? (
      <DefaultLink href={url.href} id={id} title={title} aria-label={label}>
        {children}
      </DefaultLink>
    ) : (
      <span>{children}</span>
    );
  }

  let target;
  try {
    target = workspaceTarget(scope.path, href);
  } catch {
    return <span>{children}</span>;
  }
  if (!target) return <span>{children}</span>;
  const { reference, heading } = target;
  return (
    <button
      type="button"
      id={id}
      title={title}
      aria-label={label}
      data-reference-kind={heading === undefined ? reference.kind : undefined}
      className={
        heading === undefined
          ? "workspace-reference workspace-reference-link"
          : "rounded-sm text-brand underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring"
      }
      onClick={() => {
        if (heading === undefined) scope.onOpenReference(reference);
        else if (scope.document.current) openHeading(scope.document.current, heading);
      }}
    >
      {children}
    </button>
  );
}

function MarkdownImage({ alt }: ComponentProps<"img"> & ExtraProps): JSX.Element {
  const locale = useLocale();
  return <span className="text-muted-foreground">{alt || t("图片无法显示", locale)}</span>;
}

const MARKDOWN_COMPONENTS = { a: MarkdownLink, img: MarkdownImage } satisfies Components;

export function WorkspaceMarkdownPreview({
  path,
  content,
  onOpenReference,
}: {
  path: string;
  content: string;
  onOpenReference(reference: WorkspaceLink): void;
}): JSX.Element {
  const document = useRef<HTMLDivElement>(null);

  return (
    <div ref={document} className="min-w-0 wrap-anywhere">
      <MarkdownScope.Provider value={{ document, path, onOpenReference }}>
        <Streamdown
          mode="static"
          skipHtml
          remarkRehypeOptions={MARKDOWN_OPTIONS}
          rehypePlugins={REHYPE_PLUGINS}
          urlTransform={URL_TRANSFORM}
          components={MARKDOWN_COMPONENTS}
          controls={MARKDOWN_CONTROLS}
          codeBlockRawLanguages={["mermaid"]}
        >
          {content}
        </Streamdown>
      </MarkdownScope.Provider>
    </div>
  );
}
