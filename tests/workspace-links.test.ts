// @env browser
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultRemarkPlugins, Streamdown, type ExtraProps } from "streamdown";
import { expect, it } from "vitest";

import {
  remarkWorkspaceLinks,
  workspaceLinkFromHref,
  workspaceTextLinks,
} from "../src/renderer/src/lib/workspace-links";

it("keeps Windows file links and workspace-relative references through sanitization", () => {
  const links = [
    { type: "link", url: "E:/temp/test/aa.txt" },
    { type: "link", url: "src/Quarterly%20report%20%5Bdraft%5D.md#L12-L15" },
    { type: "link", url: "file:///E:/temp/test/src/index.ts:6" },
    { type: "link", url: "src/main/ipc/" },
    { type: "link", url: "https://example.org/file.ts#L1" },
    { type: "image", url: "assets/image.png" },
  ];
  remarkWorkspaceLinks()({ children: links });
  for (const link of links.slice(0, 4)) expect(link.url).toMatch(/^#pilot-workspace-reference=/);
  expect(links[4].url).toBe("https://example.org/file.ts#L1");
  expect(links[5].url).toBe("assets/image.png");
  expect(
    links.map((link) => workspaceLinkFromHref(link.type === "link" ? link.url : undefined)),
  ).toEqual([
    { path: "E:/temp/test/aa.txt", kind: "file" },
    { path: "src/Quarterly report [draft].md", kind: "file", line: 12 },
    { path: "E:/temp/test/src/index.ts", kind: "file", line: 6 },
    { path: "src/main/ipc/", kind: "directory" },
    undefined,
    undefined,
  ]);
  for (const url of [
    "#heading",
    "file://server/share/file.txt",
    "//example.org/file.txt",
    "mailto:pilot@example.org",
    "javascript:alert(1)",
    "src/%00.txt",
  ]) {
    expect(workspaceLinkFromHref(url)).toBeUndefined();
  }
});

it("recovers a Windows path from Streamdown's sanitized fragment URL", () => {
  const html = renderToStaticMarkup(
    createElement(
      Streamdown,
      {
        mode: "static",
        remarkPlugins: [...Object.values(defaultRemarkPlugins), remarkWorkspaceLinks],
        components: {
          a: ({ href, children }: ComponentProps<"a"> & ExtraProps) =>
            createElement(
              "span",
              { "data-workspace-path": workspaceLinkFromHref(href)?.path },
              children,
            ),
        },
      },
      "已将文件重命名为 [aa.txt](<E:/temp/test/aa.txt>)。",
    ),
  );
  expect(html).toContain('<span data-workspace-path="E:/temp/test/aa.txt">aa.txt</span>');
  expect(html).not.toContain("[blocked]");
});

it("finds bare, quoted, relative and Windows workspace file paths in sent text", () => {
  const text = String.raw`检查 pilot-acceptance.mjs、src/shared/tool-input.ts:16、README.md。打开 "E:\temp\test\Quarterly report.md#L12"。`;
  expect(
    workspaceTextLinks(text, "e:\\temp\\test").map(({ start, end, reference }) => [
      text.slice(start, end),
      reference,
    ]),
  ).toEqual([
    ["pilot-acceptance.mjs", { path: "pilot-acceptance.mjs", kind: "file" }],
    ["src/shared/tool-input.ts:16", { path: "src/shared/tool-input.ts", kind: "file", line: 16 }],
    ["README.md", { path: "README.md", kind: "file" }],
    [
      String.raw`E:\temp\test\Quarterly report.md#L12`,
      { path: "E:/temp/test/Quarterly report.md", kind: "file", line: 12 },
    ],
  ]);
});

it("leaves outside paths, addresses, protocols and versions as plain text", () => {
  const text = String.raw`../outside.md src/%2e%2e/outside.md E:\temp\other\outside.md E:\temp\test-other\outside.md https://example.net/src/index.ts?q=/x.ts pilot@example.org example.com docs.example.org v0.8.1 1.2.3-beta file://server/share/file.txt`;
  expect(workspaceTextLinks(text, "E:\\temp\\test")).toEqual([]);
  expect(workspaceTextLinks("/repo/index.ts /usr/etc/config.txt", "/repo")).toEqual([
    { start: 0, end: 14, reference: { path: "/repo/index.ts", kind: "file" } },
  ]);
});

it("only rewrites explicit Markdown links when a chat has no working directory", () => {
  expect(workspaceTextLinks("Open README.md and src/example.ts", null)).toEqual([]);
  const children = [
    { type: "text", value: "Open README.md" },
    { type: "inlineCode", value: "src/example.ts" },
    { type: "link", url: "src/example.ts" },
  ];
  const tree = { children };
  remarkWorkspaceLinks()(tree);
  expect(tree.children.slice(0, 2)).toEqual(children.slice(0, 2));
  expect(tree.children[2].url).toMatch(/^#pilot-workspace-reference=/);
});

it("renders inferred references in reply prose and inline code while preserving Markdown", () => {
  const html = renderToStaticMarkup(
    createElement(
      Streamdown,
      {
        mode: "static",
        remarkPlugins: [
          ...Object.values(defaultRemarkPlugins),
          [remarkWorkspaceLinks, "E:/temp/test"],
        ],
        components: {
          a: ({ href, children }: ComponentProps<"a"> & ExtraProps) =>
            createElement(
              "a",
              { href, "data-workspace-path": workspaceLinkFromHref(href)?.path },
              children,
            ),
        },
      },
      [
        "See README.md, `src/tool-input.ts:12`, and [rename](E:/temp/test/aa.txt).",
        "[x.ts](https://example.org/x.ts) and https://example.org/project.md remain external.",
        "```text",
        "src/inside-fence.ts",
        "```",
      ].join("\n\n"),
    ),
  );
  expect(html).toMatch(/data-workspace-path="README\.md">README\.md<\/a>/);
  expect(html).toMatch(
    /data-workspace-path="src\/tool-input\.ts"><code[^>]*>src\/tool-input\.ts:12<\/code><\/a>/,
  );
  expect(html).toMatch(/data-workspace-path="E:\/temp\/test\/aa\.txt">rename<\/a>/);
  expect(html).toContain('href="https://example.org/x.ts"');
  expect(html).toContain('href="https://example.org/project.md"');
  expect(html).toContain("src/inside-fence.ts");
  expect(html).not.toContain('data-workspace-path="src/inside-fence.ts"');
});
