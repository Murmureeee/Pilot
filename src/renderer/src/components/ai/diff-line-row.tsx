// @env browser
import { cn } from "cn";
import { ArrowUpRightIcon } from "lucide-react";
import { cloneElement, type JSX, type ReactNode } from "react";

import { t } from "@renderer/lib/i18n";
import type { DiffDisplayLine, DiffDisplayRow } from "@renderer/lib/types";
import type { FileDiffLine, Locale } from "@shared/contract";

import { useDiffView } from "./diff-view-context";

function LineTarget({
  line,
  locale,
  target,
  onOpenFile,
  onOpenLine,
  compact,
}: {
  line: FileDiffLine;
  locale: Locale;
  target?: number;
  onOpenFile?(line: number): void;
  onOpenLine?(line: number): void;
  compact?: boolean;
}): JSX.Element {
  return (
    <>
      {target !== undefined && onOpenFile ? (
        <button
          type="button"
          data-diff-open-file-line={target}
          title={t("在文件标签打开第 {0} 行", locale, [target])}
          aria-label={t("在文件标签打开第 {0} 行", locale, [target])}
          className={cn(
            "rounded-sm underline-offset-2 outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring",
            compact ? "hover:underline" : "underline",
          )}
          onClick={() => onOpenFile(target)}
        >
          {line.after}
        </button>
      ) : (
        line.after
      )}
      {target !== undefined && onOpenLine && (
        <button
          type="button"
          title={t("在编辑器中打开第 {0} 行", locale, [target])}
          aria-label={t("在编辑器中打开第 {0} 行", locale, [target])}
          className={cn(
            "inline-flex rounded-sm align-middle outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring",
            compact
              ? "absolute start-0 top-0 h-full items-center bg-background opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100"
              : "ms-1",
          )}
          onClick={() => onOpenLine(target)}
        >
          <ArrowUpRightIcon aria-hidden="true" className="size-3" />
        </button>
      )}
    </>
  );
}

function lineContent({ line, words }: DiffDisplayLine, highlighted?: JSX.Element[]): ReactNode {
  if (!line.text) return " ";
  if (!words?.length) return highlighted ?? line.text;
  const mark = (text: string, offset: number): ReactNode => {
    const parts: ReactNode[] = [];
    let cursor = 0;
    for (const [start, end] of words) {
      if (start >= offset + text.length) break;
      if (end <= offset) continue;
      const from = Math.max(0, start - offset);
      const to = Math.min(text.length, end - offset);
      if (from > cursor) parts.push(text.slice(cursor, from));
      parts.push(
        <span
          key={from}
          data-diff-word
          className={line.kind === "added" ? "bg-success/20" : "bg-destructive/20"}
        >
          {text.slice(from, to)}
        </span>,
      );
      cursor = to;
    }
    if (cursor < text.length) parts.push(text.slice(cursor));
    return parts;
  };
  if (!highlighted) return mark(line.text, 0);
  let offset = 0;
  return highlighted.map((token) => {
    const text: string = token.props.children;
    const content = mark(text, offset);
    offset += text.length;
    return cloneElement(token, undefined, content);
  });
}

export function ReviewDiffRows({
  rows,
  highlighted,
  locale,
  lineTargets,
  lineAction,
  context,
  onOpenFile,
  onOpenLine,
}: {
  rows: DiffDisplayRow[];
  highlighted?: JSX.Element[][];
  locale: Locale;
  lineTargets?: Record<number, number>;
  lineAction?(line: FileDiffLine, index: number): ReactNode;
  context?: boolean;
  onOpenFile?(line: number): void;
  onOpenLine?(line: number): void;
}): JSX.Element | null {
  const view = useDiffView();
  if (!rows.length || !view) return null;
  const split = view.layout === "split";
  const column = (side: "before" | "after" | "unified"): JSX.Element => {
    const items =
      side === "unified"
        ? rows
            .flatMap(({ before, after }) => {
              if (!before) return after ? [after] : [];
              return after && before !== after ? [before, after] : [before];
            })
            .sort((left, right) => left.index - right.index)
        : rows.map((row) => row[side]);
    return (
      <div
        data-diff-side={side}
        tabIndex={view.wrap ? undefined : 0}
        aria-label={t(
          side === "before" ? "旧版节选" : side === "after" ? "新版节选" : "逐行差异",
          locale,
        )}
        className={cn(
          "grid min-w-0 scrollbar-thin overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          split && "row-span-full grid-rows-subgrid",
          side === "after" && "border-s-2 border-background",
          view.wrap ? "grid-cols-1" : "grid-cols-[minmax(100%,max-content)]",
        )}
      >
        {items.map((item, rowIndex) => {
          if (!item)
            return (
              <div
                key={"empty" + rowIndex}
                aria-hidden="true"
                className="ms-11 bg-[repeating-linear-gradient(135deg,transparent_0_5px,var(--border)_5px_6px)]"
              />
            );
          const { line, index } = item;
          const original = side === "before" || line.kind === "removed";
          const target =
            line.after === undefined || !lineTargets ? line.after : lineTargets[line.after];
          return (
            <div
              key={index}
              data-diff-line={line.kind}
              data-git-context-line={context && !original ? line.after : undefined}
              className={cn(
                "group/line flex min-w-0 items-start border-s-2 border-transparent",
                line.kind === "added" && "border-s-success bg-success/10",
                line.kind === "removed" && "border-s-destructive bg-destructive/10",
              )}
            >
              {lineAction &&
                !(side === "before" && line.kind === "context") &&
                lineAction(line, index)}
              <span
                className={cn(
                  "relative me-1.5 min-w-11 shrink-0 border-e-2 border-background px-1 text-center text-muted-foreground tabular-nums select-none",
                  line.kind === "added" && "text-success",
                  line.kind === "removed" && "text-destructive",
                )}
              >
                {line.kind !== "context" && (
                  <span className="sr-only">{line.kind === "added" ? "+" : "−"}</span>
                )}
                {original ? (
                  line.before
                ) : (
                  <LineTarget
                    compact
                    line={line}
                    locale={locale}
                    target={target}
                    onOpenFile={onOpenFile}
                    onOpenLine={onOpenLine}
                  />
                )}
              </span>
              <span
                className={cn(
                  "min-w-0 pe-2",
                  view.wrap ? "wrap-anywhere whitespace-pre-wrap" : "whitespace-pre",
                )}
              >
                {lineContent(item, highlighted?.[index])}
                {line.noNewline && (
                  <span className="ms-3 text-muted-foreground select-none">
                    {t("末尾无换行", locale)}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    );
  };
  return split ? (
    <div
      className="grid min-w-0 grid-cols-2"
      style={{ gridTemplateRows: `repeat(${rows.length}, auto)` }}
    >
      {column("before")}
      {column("after")}
    </div>
  ) : (
    column("unified")
  );
}

export function DiffLineRow({
  line,
  locale,
  target,
  highlighted,
  withAction,
  lineAction,
  context,
  onOpenFile,
  onOpenLine,
}: {
  line: FileDiffLine;
  locale: Locale;
  target?: number;
  highlighted?: ReactNode;
  withAction?: boolean;
  lineAction?: ReactNode;
  context?: boolean;
  onOpenFile?(line: number): void;
  onOpenLine?(line: number): void;
}): JSX.Element {
  return (
    <tr
      data-diff-line={line.kind}
      data-git-context-line={context ? line.after : undefined}
      className={cn(
        line.kind === "added" && "bg-success/10 dark:bg-success/15",
        line.kind === "removed" && "bg-destructive/10 dark:bg-destructive/15",
      )}
    >
      {withAction && <td className="w-6 min-w-6">{lineAction}</td>}
      <td className="w-9 min-w-9 px-1.5 text-right text-muted-foreground tabular-nums select-none">
        {line.before}
      </td>
      <td className="w-9 min-w-9 px-1.5 text-right text-muted-foreground tabular-nums select-none">
        <LineTarget
          line={line}
          locale={locale}
          target={target}
          onOpenFile={onOpenFile}
          onOpenLine={onOpenLine}
        />
      </td>
      <td
        className={cn(
          "w-5 min-w-5 text-center select-none",
          line.kind === "added" && "text-success",
          line.kind === "removed" && "text-destructive",
        )}
      >
        {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " "}
      </td>
      <td className="pr-4 whitespace-pre">
        {line.text ? (highlighted ?? line.text) : " "}
        {line.noNewline && (
          <span className="ml-3 text-muted-foreground select-none">{t("末尾无换行", locale)}</span>
        )}
      </td>
    </tr>
  );
}
