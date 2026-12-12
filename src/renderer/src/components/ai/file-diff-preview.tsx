// @env browser
import { LoaderCircleIcon, Undo2Icon } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { diffDisplayRows } from "@renderer/lib/diff-lines";
import { loadHighlighter } from "@renderer/lib/highlighter";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useFileChangesStore } from "@renderer/stores/file-changes";
import { openWorkspaceReference } from "@renderer/stores/review";
import type { FileChangeSummary, FileDiff, FileDiffLine } from "@shared/contract";

import { DiffLineRow, ReviewDiffRows } from "./diff-line-row";
import { useDiffView } from "./diff-view-context";
import { ReadingRegion } from "./reading-region";

function hunkHeader(lines: FileDiffLine[]): string {
  const before = lines.find((line) => line.before !== undefined)?.before ?? 0;
  const after = lines.find((line) => line.after !== undefined)?.after ?? 0;
  return (
    "@@ -" +
    before +
    "," +
    lines.filter((line) => line.before !== undefined).length +
    " +" +
    after +
    "," +
    lines.filter((line) => line.after !== undefined).length +
    " @@"
  );
}

async function highlightDiff(diff: FileDiff, path: string): Promise<JSX.Element[][][] | null> {
  const extension = path.match(/\.([a-z\d]+)$/i)?.[1];
  if (!extension) return null;
  const highlighter = await loadHighlighter(extension);
  if (!highlighter) return null;

  return diff.hunks.map((hunk) => {
    const original = hunk.filter((line) => line.kind !== "added");
    const modified = hunk.filter((line) => line.kind !== "removed");
    // Highlight each version separately so deleted text can't change how added lines are parsed.
    const before = highlighter.highlight(original.map((line) => line.text).join("\n")).lines;
    const after = highlighter.highlight(modified.map((line) => line.text).join("\n")).lines;
    let beforeIndex = 0;
    let afterIndex = 0;
    return hunk.map((line) => {
      if (line.kind === "removed") return before[beforeIndex++];
      if (line.kind === "context") beforeIndex++;
      return after[afterIndex++];
    });
  });
}

export function DiffLines({
  review,
  diff,
  path,
  onOpenFile,
  onOpenLine,
  lineTargets,
  renderHunkAction,
  renderLineAction,
  hunkGap,
}: {
  review?: boolean;
  diff: FileDiff;
  path: string;
  onOpenFile?(line: number): void;
  onOpenLine?(line: number): void;
  lineTargets?: Record<number, number>;
  renderHunkAction?(index: number): ReactNode;
  renderLineAction?(line: FileDiffLine, index: number): ReactNode;
  hunkGap?(index: number): ReactNode;
}): JSX.Element {
  const locale = useLocale();
  const view = useDiffView();
  const preferences = review ? view : null;
  const [syntax, setSyntax] = useState<{
    diff: FileDiff;
    path: string;
    lines: JSX.Element[][][] | null;
  }>();
  const highlighted = syntax?.diff === diff && syntax.path === path ? syntax.lines : null;
  const { wordDiff, hideImports, hideWhitespace } = preferences ?? {};
  const display = useMemo(
    () =>
      wordDiff !== undefined && hideImports !== undefined && hideWhitespace !== undefined
        ? diff.hunks.map((hunk) =>
            diffDisplayRows(hunk, path, { wordDiff, hideImports, hideWhitespace }),
          )
        : null,
    [diff, path, wordDiff, hideImports, hideWhitespace],
  );

  useEffect(() => {
    if (!diff.hunks.length) return;
    let active = true;
    void highlightDiff(diff, path).then(
      (result) => {
        if (active) setSyntax({ diff, path, lines: result });
      },
      () => {
        if (active) setSyntax(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [diff, path]);

  if (diff.hunks.length === 0) {
    return <p className="px-4 py-5 text-xs text-muted-foreground">{t("没有文本行变更", locale)}</p>;
  }
  if (preferences && display) {
    const visible = display.map((rows) => rows.some(({ before, after }) => before !== after));
    return (
      <div
        data-diff-layout={preferences.layout}
        data-diff-wrap={preferences.wrap}
        className="min-w-0 font-mono text-xs leading-[1.375rem]"
      >
        {visible.some(Boolean) ? (
          <>
            {display.map(
              (rows, index) =>
                visible[index] && (
                  <Fragment key={index}>
                    {preferences.fullFile && hunkGap?.(index)}
                    {(renderHunkAction || !preferences.fullFile) && (
                      <div className="flex flex-wrap items-center gap-x-3 bg-secondary/65 px-3 py-0.5 text-muted-foreground">
                        {hunkHeader(diff.hunks[index])}
                        {renderHunkAction?.(index)}
                      </div>
                    )}
                    <ReviewDiffRows
                      rows={rows}
                      locale={locale}
                      highlighted={highlighted?.[index]}
                      lineTargets={lineTargets}
                      onOpenFile={onOpenFile}
                      onOpenLine={onOpenLine}
                      lineAction={renderLineAction}
                    />
                  </Fragment>
                ),
            )}
            {preferences.fullFile && visible.at(-1) && hunkGap?.(display.length)}
          </>
        ) : (
          <output className="block px-3 py-2 font-sans text-muted-foreground">
            {t("筛选后没有可见变更", locale)}
          </output>
        )}
      </div>
    );
  }
  return (
    <table className="min-w-full border-collapse text-left font-mono text-xs leading-5">
      <caption className="sr-only">{t("逐行差异", locale)}</caption>
      <tbody>
        {diff.hunks.map((hunk, hunkIndex) => (
          <Fragment key={hunkIndex}>
            {hunkGap?.(hunkIndex)}
            <tr className="bg-secondary/65 text-muted-foreground">
              <td colSpan={renderLineAction ? 5 : 4} className="px-3 py-0.5">
                <div className="flex flex-wrap items-center gap-x-3">
                  {hunkHeader(hunk)}
                  {renderHunkAction?.(hunkIndex)}
                </div>
              </td>
            </tr>
            {hunk.map((line, lineIndex) => {
              const target =
                line.after === undefined || !lineTargets ? line.after : lineTargets[line.after];
              return (
                <DiffLineRow
                  key={lineIndex}
                  line={line}
                  locale={locale}
                  target={target}
                  highlighted={highlighted?.[hunkIndex]?.[lineIndex]}
                  withAction={Boolean(renderLineAction)}
                  lineAction={renderLineAction?.(line, lineIndex)}
                  onOpenFile={onOpenFile}
                  onOpenLine={onOpenLine}
                />
              );
            })}
          </Fragment>
        ))}
        {hunkGap?.(diff.hunks.length)}
      </tbody>
    </table>
  );
}

export function FileDiffPreview({
  sessionId,
  workingDirectory,
  change,
  busy,
  confirming,
  active,
}: {
  sessionId: string;
  workingDirectory: string | null;
  change: FileChangeSummary;
  busy: boolean;
  confirming: boolean;
  active: boolean;
}): JSX.Element {
  const locale = useLocale();
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [retry, setRetry] = useState(0);
  const undoButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const confirmUndo = useFileChangesStore((state) => state.confirmUndo);
  const cancelUndo = useFileChangesStore((state) => state.cancelUndo);
  const available = change.stats !== undefined;

  useEffect(() => {
    if (!available) return;
    let mounted = true;
    void window.pi.sessionFileDiff(sessionId, change.id).then(
      (result) => {
        if (mounted) setDiff(result);
      },
      (error: unknown) => {
        if (mounted) setLoadError(String(error instanceof Error ? error.message : error));
      },
    );
    return () => {
      mounted = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry must fetch the same change again after a failed preview.
  }, [available, change.id, retry, sessionId]);

  const undo = async (): Promise<void> => {
    setUndoing(true);
    setUndoError(null);
    try {
      await window.pi.sessionUndoFileChange(sessionId, change.id);
      cancelUndo(change.id);
    } catch (error) {
      setUndoError(error instanceof Error ? error.message : String(error));
    } finally {
      setUndoing(false);
    }
  };

  return (
    <div className="min-w-0 border-t" data-file-diff>
      <ReadingRegion
        className="relative scrollbar-thin overflow-x-auto"
        aria-label={diff ? t("逐行差异", locale) : undefined}
      >
        {diff ? (
          <DiffLines
            review
            diff={diff}
            path={change.path}
            onOpenFile={
              workingDirectory && !change.reverted
                ? (line) =>
                    void openWorkspaceReference(
                      { path: change.path, kind: "file", line },
                      workingDirectory,
                    )
                : undefined
            }
          />
        ) : loadError ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <p role="alert" className="text-xs wrap-anywhere text-destructive">
              {localizeError(loadError, locale)}
            </p>
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setLoadError(null);
                setRetry((value) => value + 1);
              }}
            >
              {t("重试", locale)}
            </Button>
          </div>
        ) : !available ? (
          <p className="px-4 py-5 text-xs text-muted-foreground">
            {t("此文件没有可用的差异预览。", locale)}
          </p>
        ) : (
          <output className="flex items-center gap-2 px-4 py-5 text-xs text-muted-foreground">
            <LoaderCircleIcon aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />
            {t("加载中…", locale)}
          </output>
        )}
      </ReadingRegion>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border px-3 py-2">
        <div className="min-w-0 flex-1 text-xs">
          {change.reverted && (
            <output className="block text-muted-foreground">{t("已撤销", locale)}</output>
          )}
          {diff?.truncated && (
            <p className="text-muted-foreground">{t("仅显示部分差异", locale)}</p>
          )}
        </div>
        {available && !change.reverted && (
          <Dialog
            open={active && confirming}
            onOpenChange={(open) => {
              if (!open && !undoing) cancelUndo(change.id);
            }}
          >
            <Button
              ref={undoButton}
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setUndoError(null);
                confirmUndo(change.id);
              }}
            >
              <Undo2Icon data-icon="inline-start" aria-hidden="true" />
              {t("撤销…", locale)}
            </Button>
            {active && confirming && (
              <DialogContent
                showCloseButton={false}
                initialFocus={cancelButton}
                finalFocus={() =>
                  undoButton.current ?? document.getElementById("change-file-" + change.id)
                }
              >
                <DialogHeader>
                  <DialogTitle>{t("预览撤销范围", locale)}</DialogTitle>
                  <DialogDescription className="wrap-anywhere">
                    {t(
                      change.kind === "created"
                        ? "撤销会删除 Agent 新建的文件。"
                        : "撤销会将文件还原到本次写入之前。",
                      locale,
                    )}
                  </DialogDescription>
                </DialogHeader>
                <p className="font-mono text-sm wrap-anywhere">{change.path}</p>
                {undoError && (
                  <p role="alert" className="text-xs wrap-anywhere text-destructive">
                    {localizeError(undoError, locale)}
                  </p>
                )}
                <DialogFooter>
                  <Button
                    ref={cancelButton}
                    variant="outline"
                    disabled={undoing}
                    onClick={() => cancelUndo(change.id)}
                  >
                    {t("取消", locale)}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={busy || undoing}
                    onClick={() => void undo()}
                  >
                    {t(undoing ? "正在撤销…" : "确认撤销", locale)}
                  </Button>
                </DialogFooter>
              </DialogContent>
            )}
          </Dialog>
        )}
      </div>
    </div>
  );
}
