// @env browser
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from "react";

import { DiffStats } from "@renderer/components/ai/diff-stats";
import { WorkspaceEntryIcon } from "@renderer/components/ai/workspace-entry-icon";
import { Button } from "@renderer/components/ui/button";
import { GIT_CHANGE_KIND_LABELS, GIT_CHANGE_ORIGIN_LABELS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import { referenceName } from "@renderer/lib/workspace-links";

import { gitFileKey } from "./selection";
import type { DiffSummary, GitReviewFile } from "./types";

export function DiffNumbers({ summary }: { summary: DiffSummary }): JSX.Element {
  return (
    <span className="flex gap-1.5 font-mono">
      <span className="text-success">+{summary.added}</span>
      <span className="text-destructive">−{summary.removed}</span>
    </span>
  );
}

export function GitReviewFileRow({
  change,
  expanded,
  onToggle,
  summary,
  selectionControl,
  actions,
  children,
}: {
  change: GitReviewFile;
  expanded: boolean;
  onToggle(): void;
  summary?: DiffSummary;
  selectionControl?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const locale = useLocale();
  const name = referenceName(change.path);
  const prefix = change.path.slice(0, change.path.length - name.length);
  const statusId = useId();
  const origin = change.area === "comparison" ? undefined : change.origin;
  const status = [
    t(
      change.area !== "comparison" && change.resolved
        ? "任务期间移出清单"
        : GIT_CHANGE_KIND_LABELS[change.kind],
      locale,
    ),
    change.area !== "comparison"
      ? t(change.taskReverted ? "任务改动已撤销" : GIT_CHANGE_ORIGIN_LABELS[change.origin], locale)
      : null,
    change.previousPath ? t("原路径 {0}", locale, [change.previousPath]) : null,
  ].filter(Boolean);
  return (
    <li
      data-git-file={change.path}
      data-git-origin={origin}
      data-git-key={gitFileKey(change)}
      className="min-w-0 border-b border-border/65"
    >
      <div className="group/file flex min-h-9 min-w-0 items-center gap-1 bg-background ps-2.5 pe-1.5">
        <span id={statusId} className="sr-only">
          {status.join(" · ")}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          aria-label={change.path}
          aria-describedby={statusId}
          onClick={onToggle}
          title={[change.path, ...status].join("\n")}
          data-git-diff-toggle
          className="min-w-0 flex-1 justify-start gap-2 px-1 text-start text-[13px] font-normal aria-expanded:not-hover:bg-transparent"
        >
          <WorkspaceEntryIcon path={change.path} />
          <span className="flex min-w-0 items-baseline">
            {prefix && (
              <span dir="rtl" className="min-w-0 shrink-4 truncate text-muted-foreground">
                <bdi dir="ltr">{prefix}</bdi>
              </span>
            )}
            <span dir="auto" className="min-w-0 truncate">
              {name}
            </span>
          </span>
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground opacity-0 group-focus-within/file:opacity-100 group-hover/file:opacity-100",
              expanded && "rotate-90",
            )}
          />
        </Button>
        {summary && <DiffStats stats={summary} />}
        {selectionControl}
        {actions}
      </div>
      {children}
    </li>
  );
}

export function DeferredDiff({
  defer,
  children,
}: {
  defer: boolean;
  children: ReactNode;
}): JSX.Element {
  const marker = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!defer);
  useEffect(() => {
    if (!marker.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { root: marker.current.closest("[data-git-changes-scroll]"), rootMargin: "480px 0px" },
    );
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, []);
  return visible ? (
    <>{children}</>
  ) : (
    <div ref={marker} className="h-20 bg-muted/20" aria-busy="true" />
  );
}
