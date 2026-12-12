// @env browser
import { useEffect, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@renderer/components/ui/code-block";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { openWorkspaceReference } from "@renderer/stores/review";
import type { GitComparisonDiffRequest, GitFileDiff } from "@shared/contract";

import { DiffMarkdown } from "./diff-markdown";
import { useDiffView } from "./diff-view-context";
import { DiffLines } from "./file-diff-preview";
import { gitDiffContextRows } from "./git-diff-context-gap";
import { ReadingRegion } from "./reading-region";

export function GitComparisonDiff({
  composerId,
  workingDirectory,
  selection,
  before,
  after,
  path,
  previousPath,
}: GitComparisonDiffRequest & { composerId: string; workingDirectory: string }): JSX.Element {
  const locale = useLocale();
  const view = useDiffView();
  const [response, setResponse] = useState<{ data?: GitFileDiff; error?: string }>();
  const [editorError, setEditorError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let disposed = false;
    void window.pi
      .sessionGitComparisonDiff(composerId, { selection, before, after, path, previousPath })
      .then(
        (data) => {
          if (!disposed) setResponse({ data });
        },
        (reason: unknown) => {
          if (!disposed)
            setResponse({ error: reason instanceof Error ? reason.message : String(reason) });
        },
      );
    return () => {
      disposed = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry must re-read a failed comparison without changing its selection.
  }, [after, attempt, before, composerId, path, previousPath, selection]);

  const data = response?.data;
  const target = data?.referencePaths?.path;
  const openFile = target
    ? (line: number): void => {
        void openWorkspaceReference({ path: target, kind: "file", line }, workingDirectory);
      }
    : undefined;
  const openLine = target
    ? (line: number): void => {
        setEditorError(undefined);
        void window.pi
          .sessionOpenWorkspaceFile(composerId, { path: target, workingDirectory }, line)
          .catch((reason: unknown) => {
            setEditorError(reason instanceof Error ? reason.message : String(reason));
          });
      }
    : undefined;
  return (
    <div className="min-w-0 border-t" data-git-diff>
      {view?.preview && data?.markdown !== undefined ? (
        <DiffMarkdown
          text={data.markdown}
          path={target ?? path}
          workingDirectory={workingDirectory}
        />
      ) : data?.patch ? (
        <CodeBlock size="sm" className="rounded-none">
          <CodeBlockContent aria-label={t("逐行差异", locale)}>{data.patch}</CodeBlockContent>
        </CodeBlock>
      ) : data?.diff ? (
        <ReadingRegion
          className="scrollbar-thin overflow-x-auto"
          aria-label={t("逐行差异", locale)}
        >
          <DiffLines
            review
            diff={data.diff}
            path={path}
            lineTargets={data.lineTargets}
            onOpenFile={data.canOpen ? openFile : undefined}
            onOpenLine={data.canOpen ? openLine : undefined}
            hunkGap={gitDiffContextRows(
              data.context,
              composerId,
              data.diff.hunks.length,
              openFile,
              openLine,
            )}
          />
        </ReadingRegion>
      ) : response?.error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <p role="alert" className="text-xs wrap-anywhere text-destructive">
            {localizeError(response.error, locale)}
          </p>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setResponse(undefined);
              setAttempt((previous) => previous + 1);
            }}
          >
            {t("重试", locale)}
          </Button>
        </div>
      ) : (
        <output className="block px-3 py-2 text-xs text-muted-foreground">
          {t(data ? "此文件没有可用的差异预览。" : "加载中…", locale)}
        </output>
      )}
      {data?.diff?.truncated && (
        <output className="block px-3 py-2 text-xs text-muted-foreground">
          {t("仅显示部分差异", locale)}
        </output>
      )}
      {editorError && (
        <p role="alert" className="px-3 py-2 text-xs text-destructive">
          {localizeError(editorError, locale)}
        </p>
      )}
    </div>
  );
}
