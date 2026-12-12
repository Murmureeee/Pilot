// @env browser
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { useStore } from "zustand";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { FILE_CHANGES_TREE_MIN_WIDTH } from "@renderer/lib/constants";
import {
  changesForReply,
  fileChangeLabel,
  fileChangesTree,
  summarizeChanges,
} from "@renderer/lib/file-changes";
import { t, useLocale } from "@renderer/lib/i18n";
import type { FileChangeNode, FileChangesReview } from "@renderer/lib/types";
import { useAgentStore } from "@renderer/stores/agent";
import { useFileChangesStore } from "@renderer/stores/file-changes";
import { LOCALE_DETAILS } from "@shared/constants";
import type { FileChangeSummary } from "@shared/contract";

import { DiffControls } from "./diff-controls";
import { DiffStats } from "./diff-stats";
import { DiffViewProvider } from "./diff-view-context";
import { FileChangesNavigator } from "./file-changes-navigator";
import { FileDiffPreview } from "./file-diff-preview";
import { ReviewFileTreeToggle, ReviewPageToolbar } from "./review-page-toolbar";
import { WorkspaceEntryIcon } from "./workspace-entry-icon";

function fileChangesInTreeOrder(nodes: readonly FileChangeNode[]): FileChangeSummary[] {
  return nodes.flatMap((node) =>
    node.kind === "file" ? [node.change] : fileChangesInTreeOrder(node.children),
  );
}

function ChangedFile({
  change,
  review,
  busy,
  active,
  workingDirectory,
  revision,
}: {
  change: FileChangeSummary;
  review: FileChangesReview;
  busy: boolean;
  active: boolean;
  workingDirectory: string | null;
  revision: number;
}): JSX.Element {
  const locale = useLocale();
  const { directory, name } = fileChangeLabel(change.path);
  const expanded = review.expanded.includes(change.id);
  const selected = review.selectedId === change.id;
  const headerId = "change-file-" + change.id;
  const contentId = headerId + "-diff";

  return (
    <Collapsible
      render={<li />}
      data-change-section={change.id}
      open={expanded}
      onOpenChange={() => useFileChangesStore.getState().toggleFile(change.id)}
      className="min-w-0 border-b border-border/65 last:border-b-0"
    >
      <h3 className={cn("min-w-0 px-2 py-1", selected && "bg-accent/45")}>
        <CollapsibleTrigger
          render={<Button variant="ghost" size="sm" />}
          id={headerId}
          type="button"
          aria-current={selected || undefined}
          aria-controls={contentId}
          title={change.path}
          className="group h-auto min-h-8 w-full min-w-0 justify-start gap-1.5 px-1.5 py-1 text-start aria-expanded:not-hover:bg-transparent"
        >
          <WorkspaceEntryIcon path={change.path} />
          <span className="flex min-w-0 flex-1 items-baseline text-[13px] font-normal">
            {directory && (
              <span dir="rtl" className="min-w-0 shrink-4 truncate text-muted-foreground">
                <bdi dir="ltr">{directory}</bdi>
              </span>
            )}
            <span dir="auto" className="truncate">
              {name}
            </span>
            <ChevronRightIcon
              aria-hidden="true"
              className="ms-2 self-center text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-aria-expanded:rotate-90"
            />
          </span>
          {change.reverted ? (
            <span className="shrink-0 text-xs text-muted-foreground">{t("已撤销", locale)}</span>
          ) : (
            change.stats && <DiffStats stats={change.stats} />
          )}
        </CollapsibleTrigger>
      </h3>
      {expanded && (
        <CollapsibleContent id={contentId} aria-labelledby={headerId}>
          <FileDiffPreview
            key={revision}
            sessionId={review.sessionId}
            change={change}
            busy={busy}
            active={active}
            workingDirectory={workingDirectory}
            confirming={review.undoChangeId === change.id}
          />
        </CollapsibleContent>
      )}
    </Collapsible>
  );
}

export function FileChangesPanel({
  review,
  active,
  scopeControl,
  workingDirectory = null,
}: {
  review: FileChangesReview;
  active: boolean;
  scopeControl?: ReactNode;
  workingDirectory?: string | null;
}): JSX.Element {
  const locale = useLocale();
  const messages = useAgentStore((state) => state.streamingLayout ?? state.messages);
  const busy = useAgentStore((state) => state.status !== "idle");
  const collapseFiles = useFileChangesStore((state) => state.collapseFiles);
  const { jump, replyId, viewer } = review;
  const changes = useMemo(
    () => fileChangesInTreeOrder(fileChangesTree(changesForReply(messages, replyId))),
    [messages, replyId],
  );
  const { count, stats } = useMemo(() => summarizeChanges(changes), [changes]);
  const startedAt = messages.find(({ id }) => id === replyId)?.timing?.startedAt;
  const date = startedAt === undefined ? null : new Date(startedAt);
  const panel = useRef<HTMLDivElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const changeSections = useRef<HTMLOListElement>(null);
  const lastJump = useRef<typeof jump>(null);
  const restoreScroll = useRef(false);
  const navigatorToggle = useRef<HTMLButtonElement>(null);
  const navigatorFilter = useRef<HTMLInputElement>(null);
  const focusNavigator = useRef(false);
  const navigatorId = useId();
  const [wide, setWide] = useState(false);
  const [revision, setRevision] = useState(0);
  const navigatorOpen = useStore(viewer, (state) =>
    wide ? state.wideTreeOpen : state.narrowTreeOpen,
  );
  const showNavigator = changes.length > 0 && navigatorOpen;
  const navigatorLabel = t(showNavigator ? "隐藏文件目录" : "显示文件目录", locale);

  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    const resize = (): void => setWide(node.clientWidth >= FILE_CHANGES_TREE_MIN_WIDTH);
    const observer = new ResizeObserver(resize);
    resize();
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (showNavigator && focusNavigator.current) {
      focusNavigator.current = false;
      navigatorFilter.current?.focus({ preventScroll: true });
    }
  }, [showNavigator]);

  useLayoutEffect(() => {
    const viewport = scrollArea.current;
    if (!active || !viewport || lastJump.current === jump) return;
    const header = jump.changeId ? document.getElementById("change-file-" + jump.changeId) : null;
    if (header && viewport.contains(header)) {
      const offset = header.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      viewport.scrollTop += offset - 8;
      header.focus({ preventScroll: true });
      lastJump.current = jump;
      return;
    }

    const position = viewer.getState().scrollTop;
    const restore = (): void => {
      if (!restoreScroll.current) return;
      viewport.scrollTop = position;
      if (viewport.scrollTop >= position) {
        restoreScroll.current = false;
        lastJump.current = jump;
      }
    };
    restoreScroll.current = true;
    restore();
    if (!restoreScroll.current || !changeSections.current) return;
    const observer = new ResizeObserver(restore);
    observer.observe(changeSections.current);
    return () => {
      observer.disconnect();
      restoreScroll.current = false;
    };
  }, [active, jump, viewer]);

  function setNavigatorOpen(open: boolean): void {
    viewer.setState(wide ? { wideTreeOpen: open } : { narrowTreeOpen: open });
  }

  function keepScrollPosition(): void {
    if (!restoreScroll.current) return;
    restoreScroll.current = false;
    lastJump.current = jump;
    if (scrollArea.current) viewer.setState({ scrollTop: scrollArea.current.scrollTop });
  }

  const selectFile = (change: FileChangeSummary): void => {
    if (!wide) setNavigatorOpen(false);
    useFileChangesStore.getState().open({
      sessionId: review.sessionId,
      replyId,
      changeId: change.id,
      changePath: change.path,
    });
  };

  return (
    <DiffViewProvider viewport={scrollArea}>
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape from any nested control closes the narrow navigator and restores its trigger. */}
      <div
        ref={panel}
        data-file-changes-panel
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if (
            event.key !== "Escape" ||
            wide ||
            !showNavigator ||
            !event.currentTarget.contains(event.target as Node)
          )
            return;
          setNavigatorOpen(false);
          navigatorToggle.current?.focus({ preventScroll: true });
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <ReviewPageToolbar
          context={
            <>
              {scopeControl}
              <h2 className="text-xs font-medium">{t("变更了 {0} 个文件", locale, [count])}</h2>
              {date && (
                <time dateTime={date.toISOString()} className="text-xs text-muted-foreground">
                  {date.toLocaleString(LOCALE_DETAILS[locale].htmlLang, {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </time>
              )}
              {stats && <DiffStats stats={stats} />}
            </>
          }
          actions={
            <DiffControls
              files={changes.map(({ id, path }) => ({ key: id, path }))}
              expanded={review.expanded.length > 0}
              onJump={(key) => {
                const target = changes.find((change) => change.id === key);
                if (target) selectFile(target);
              }}
              onRefresh={() => setRevision((current) => current + 1)}
              onToggleAll={() =>
                review.expanded.length
                  ? collapseFiles()
                  : useFileChangesStore.getState().expandFiles(changes.map(({ id }) => id))
              }
            />
          }
          treeToggle={
            <ReviewFileTreeToggle
              ref={navigatorToggle}
              disabled={changes.length === 0}
              label={navigatorLabel}
              aria-expanded={showNavigator}
              aria-controls={changes.length ? navigatorId : undefined}
              onClick={() => {
                if (!wide) focusNavigator.current = !showNavigator;
                setNavigatorOpen(!showNavigator);
              }}
            />
          }
        />
        <div
          className={cn(
            "grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)]",
            wide && showNavigator
              ? "grid-cols-[minmax(0,1fr)_clamp(11rem,32%,15rem)]"
              : "grid-cols-[minmax(0,1fr)]",
          )}
        >
          {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Bubbled navigation keys cancel automatic scroll restoration just like wheel movement. */}
          <div
            ref={scrollArea}
            data-file-changes-scroll
            inert={!wide && showNavigator}
            onKeyDown={keepScrollPosition}
            onPointerDown={keepScrollPosition}
            onWheel={keepScrollPosition}
            onScroll={(event) => {
              if (active && !restoreScroll.current)
                viewer.setState({ scrollTop: event.currentTarget.scrollTop });
            }}
            className={cn(
              "col-start-1 row-start-1 min-h-0 min-w-0 scrollbar-thin [scrollbar-color:var(--border)_transparent] overflow-x-hidden overflow-y-auto overscroll-contain",
              !wide && showNavigator && "invisible",
            )}
          >
            {changes.length ? (
              <ol ref={changeSections} className="min-w-0">
                {changes.map((change) => (
                  <ChangedFile
                    revision={revision}
                    key={change.id}
                    change={change}
                    review={review}
                    busy={busy}
                    active={active}
                    workingDirectory={workingDirectory}
                  />
                ))}
              </ol>
            ) : (
              <p className="px-3 py-4 text-xs text-muted-foreground">{t("暂无文件变更", locale)}</p>
            )}
          </div>
          {changes.length > 0 && (
            <FileChangesNavigator
              key={replyId}
              id={navigatorId}
              changes={changes}
              review={review}
              wide={wide}
              hidden={!showNavigator}
              filterRef={navigatorFilter}
              onSelect={selectFile}
            />
          )}
        </div>
      </div>
    </DiffViewProvider>
  );
}
