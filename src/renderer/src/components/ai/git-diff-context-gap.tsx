// @env browser
import { ChevronDownIcon, ChevronUpIcon, LoaderCircleIcon, Minimize2Icon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { GIT_DIFF_CONTEXT_PAGE_LINES } from "@shared/constants";
import type { FileDiffLine, GitDiffContext, GitDiffContextGap } from "@shared/contract";

import { ReviewDiffRows } from "./diff-line-row";

type Direction = "forward" | "backward";

interface ContextLine {
  line: FileDiffLine;
  target?: number;
}

function GitDiffContextGapRows({
  composerId,
  revision,
  gap,
  first,
  last,
  onOpenFile,
  onOpenLine,
}: {
  composerId: string;
  revision: string;
  gap: GitDiffContextGap;
  first: boolean;
  last: boolean;
  onOpenFile?(line: number): void;
  onOpenLine?(line: number): void;
}): JSX.Element {
  const locale = useLocale();
  const [leading, setLeading] = useState<ContextLine[]>([]);
  const [trailing, setTrailing] = useState<ContextLine[]>([]);
  const [loading, setLoading] = useState<Direction>();
  const [error, setError] = useState<string>();
  const pending = useRef<symbol | undefined>(undefined);
  const controls = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<"expand" | "collapse" | undefined>(undefined);
  const remaining = gap.count - leading.length - trailing.length;
  const batch = Math.min(GIT_DIFF_CONTEXT_PAGE_LINES, remaining);
  const expanded = remaining < gap.count;

  useEffect(
    () => () => {
      pending.current = undefined;
    },
    [],
  );
  useLayoutEffect(() => {
    const target = restoreFocus.current;
    restoreFocus.current = undefined;
    if (target && document.activeElement === document.body) {
      controls.current
        ?.querySelector<HTMLButtonElement>(
          target === "expand" ? "[data-git-context-expand]" : "[data-git-context-collapse]",
        )
        ?.focus({ preventScroll: true });
    }
  }, [remaining]);

  async function expand(direction: Direction, trigger: HTMLButtonElement): Promise<void> {
    if (pending.current || remaining < 1) return;
    const id = Symbol();
    pending.current = id;
    setError(undefined);
    setLoading(direction);
    try {
      const page = await window.pi.sessionGitDiffContext(composerId, {
        revision,
        gapIndex: gap.index,
        offset: direction === "forward" ? leading.length : trailing.length,
        direction,
      });
      if (pending.current !== id) return;
      const slice =
        direction === "forward" ? page.lines.slice(0, remaining) : page.lines.slice(-remaining);
      if (!slice.length) throw new Error("差异上下文已失效，请重新打开文件差异。");
      if (slice.length === remaining && document.activeElement === trigger)
        restoreFocus.current = "collapse";
      const rows = slice.map((line): ContextLine => ({
        line,
        target:
          page.canOpen && line.after !== undefined
            ? page.lineTargets
              ? page.lineTargets[line.after]
              : line.after
            : undefined,
      }));
      if (direction === "forward") setLeading([...leading, ...rows]);
      else setTrailing([...rows, ...trailing]);
    } catch (reason) {
      if (pending.current === id)
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (pending.current === id) {
        pending.current = undefined;
        setLoading(undefined);
      }
    }
  }

  const rows = (lines: ContextLine[]): JSX.Element => (
    <ReviewDiffRows
      rows={lines.map(({ line }, index) => {
        const item = { line, index };
        return { before: item, after: item };
      })}
      locale={locale}
      lineTargets={Object.fromEntries(
        lines.flatMap(({ line, target }) =>
          line.after !== undefined && target !== undefined ? [[line.after, target]] : [],
        ),
      )}
      onOpenFile={onOpenFile}
      onOpenLine={onOpenLine}
      context
    />
  );
  const directions: Direction[] = first
    ? ["backward"]
    : last
      ? ["forward"]
      : ["forward", "backward"];

  return (
    <>
      {rows(leading)}
      <div
        ref={controls}
        data-git-context-gap={gap.index}
        className="flex min-h-8 flex-wrap items-center bg-secondary/65 font-sans text-muted-foreground"
        aria-busy={Boolean(loading)}
      >
        {remaining > 0 &&
          directions.map((direction) => {
            const Icon =
              loading === direction
                ? LoaderCircleIcon
                : direction === "forward"
                  ? ChevronDownIcon
                  : ChevronUpIcon;
            const label = t(
              direction === "forward" ? "向下展开 {0} 行" : "向上展开 {0} 行",
              locale,
              [batch],
            );
            return (
              <Button
                key={direction}
                variant="ghost"
                size="xs"
                aria-label={label}
                title={label}
                className="h-8 w-11 rounded-none border-e-2 border-background"
                data-git-context-expand={direction}
                aria-disabled={Boolean(loading)}
                onClick={(event) => void expand(direction, event.currentTarget)}
              >
                <Icon
                  data-icon="inline-start"
                  aria-hidden="true"
                  className={loading === direction ? "motion-safe:animate-spin" : undefined}
                />
              </Button>
            );
          })}
        {remaining > 0 && <span className="px-2">{t("{0} 行未修改", locale, [remaining])}</span>}
        {expanded && (
          <Button
            variant="ghost"
            size="xs"
            data-git-context-collapse
            aria-disabled={Boolean(loading)}
            onClick={(event) => {
              if (pending.current) return;
              if (event.currentTarget === document.activeElement) restoreFocus.current = "expand";
              setLeading([]);
              setTrailing([]);
              setError(undefined);
            }}
          >
            <Minimize2Icon data-icon="inline-start" aria-hidden="true" />
            {t("收起上下文", locale)}
          </Button>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {localizeError(error, locale)}
          </p>
        )}
      </div>
      {rows(trailing)}
    </>
  );
}

export function gitDiffContextRows(
  context: GitDiffContext | undefined,
  composerId: string,
  hunkCount: number,
  onOpenFile: ((line: number) => void) | undefined,
  onOpenLine: ((line: number) => void) | undefined,
): ((index: number) => JSX.Element | null) | undefined {
  if (!context?.gaps.length) return;
  const gaps = new Map(context.gaps.map((gap) => [gap.index, gap]));
  return (index) => {
    const gap = gaps.get(index);
    return gap ? (
      <GitDiffContextGapRows
        key={context.revision + ":" + index}
        composerId={composerId}
        revision={context.revision}
        gap={gap}
        first={index === 0}
        last={index === hunkCount}
        onOpenFile={onOpenFile}
        onOpenLine={onOpenLine}
      />
    ) : null;
  };
}
