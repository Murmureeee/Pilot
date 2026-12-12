// @env browser
import { cn } from "cn";
import {
  ArrowLeftIcon,
  BotIcon,
  EllipsisIcon,
  EyeIcon,
  FolderOpenIcon,
  GitCompareArrowsIcon,
  ListChecksIcon,
  MaximizeIcon,
  MinimizeIcon,
  PanelRightCloseIcon,
  PlusIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode,
  type Ref,
} from "react";

import { Button } from "@renderer/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Tabs, TabsList, TabsPanel, TabsTrigger } from "@renderer/components/ui/tabs";
import { REVIEW_PANEL_ID, REVIEW_TABS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import type { ReviewResizeRange, ReviewTab } from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";
import { usePinnedFiles } from "@renderer/stores/pinned-files";
import { closeReview, isFileReviewTab, useReviewStore } from "@renderer/stores/review";
import type { VerificationStatus } from "@shared/contract";

import { ReviewFileSearch } from "./review-file-search";
import { ChangeCount, VerificationMark } from "./review-indicators";
import { ReviewTabContextMenu } from "./review-tab-context-menu";
import { WorkspaceEntryIcon } from "./workspace-entry-icon";

const RESIZE_STEP = 16;

const REVIEW_ICONS = {
  start: PlusIcon,
  files: FolderOpenIcon,
  changes: GitCompareArrowsIcon,
  terminal: TerminalIcon,
  subagents: BotIcon,
  verification: ListChecksIcon,
  preview: EyeIcon,
} satisfies Record<ReviewTab, typeof PlusIcon>;

function ReviewStart({
  composerId,
  workingDirectory,
  searchRef,
  onCancelSearch,
  onOpen,
  onOpenPreview,
}: {
  composerId: string;
  workingDirectory: string | null;
  searchRef: Ref<HTMLInputElement>;
  onCancelSearch(): void;
  onOpen(tab: ReviewTab): void;
  onOpenPreview(address: string): void;
}): JSX.Element {
  const locale = useLocale();
  const more = t("更多打开方式", locale);
  return (
    <div className="@container-size min-h-0 flex-1 overflow-auto px-4">
      <div className="mx-auto w-full max-w-xl pt-[clamp(2.5rem,24cqh,9.5rem)] pb-6 @max-[30rem]:pt-[clamp(1rem,12cqh,5rem)] @min-[30rem]:w-4/5">
        <ReviewFileSearch
          composerId={composerId}
          workingDirectory={workingDirectory}
          focusRef={searchRef}
          onCancel={onCancelSearch}
          onOpenPreview={onOpenPreview}
        />
        <div className="mt-4 mb-2 flex items-center justify-between gap-2">
          <h2 className="text-xs font-medium text-muted-foreground">{t("打开", locale)}</h2>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={more}>
                <EllipsisIcon aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-40">
              <DropdownMenuGroup>
                {REVIEW_TABS.filter(
                  ({ value }) => value === "verification" || value === "preview",
                ).map(({ value, label }) => {
                  const Icon = REVIEW_ICONS[value];
                  return (
                    <DropdownMenuItem
                      key={value}
                      data-review-open={value}
                      onSelect={() => onOpen(value)}
                    >
                      <Icon aria-hidden="true" />
                      {t(label, locale)}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="@container">
          <div className="grid grid-cols-2 gap-2 @min-[440px]:grid-cols-4">
            {REVIEW_TABS.filter(
              ({ value }) => value !== "start" && value !== "verification" && value !== "preview",
            ).map(({ value, label }) => {
              const Icon = REVIEW_ICONS[value];
              return (
                <Button
                  key={value}
                  variant="secondary"
                  data-review-open={value}
                  className="h-auto min-h-16 min-w-0 flex-col items-start gap-2 px-3 py-2.5 text-start whitespace-normal @max-[440px]:min-h-12 @max-[440px]:gap-1 @max-[440px]:py-2"
                  onClick={() => onOpen(value)}
                >
                  <Icon aria-hidden="true" />
                  <span className="max-w-full wrap-anywhere">{t(label, locale)}</span>
                </Button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function ResizeHandle({
  width,
  range,
  onResize,
  onSave,
  onResizing,
}: {
  width: number;
  range: ReviewResizeRange;
  onResize(width: number): void;
  onSave(width: number): void;
  onResizing(resizing: boolean): void;
}): JSX.Element {
  const locale = useLocale();
  const drag = useRef<{ pointerId: number; x: number; width: number; changed?: number }>(null);
  const clamp = (value: number): number => Math.max(range.min, Math.min(range.max, value));
  const label = t("调整标签页区宽度", locale);
  return (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- This keyboard-resizable splitter exposes its current width to assistive technology.
      role="separator"
      aria-label={label}
      title={label}
      aria-controls={REVIEW_PANEL_ID}
      aria-orientation="vertical"
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      aria-valuenow={width}
      tabIndex={0}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none hover:bg-muted-foreground/25 focus-visible:bg-ring/45"
      onKeyDown={(event) => {
        const values: Record<string, number> = {
          ArrowLeft: width + RESIZE_STEP,
          ArrowRight: width - RESIZE_STEP,
          Home: range.min,
          End: range.max,
        };
        const next = values[event.key];
        if (next === undefined) return;
        event.preventDefault();
        const resized = clamp(next);
        if (resized === width) return;
        onResize(resized);
        onSave(resized);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        drag.current = { pointerId: event.pointerId, x: event.clientX, width };
        event.currentTarget.setPointerCapture(event.pointerId);
        onResizing(true);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start?.pointerId !== event.pointerId) return;
        const resized = clamp(Math.round(start.width + start.x - event.clientX));
        if (resized === (start.changed ?? start.width)) return;
        start.changed = resized;
        onResize(resized);
      }}
      onLostPointerCapture={(event) => {
        const start = drag.current;
        if (start?.pointerId !== event.pointerId) return;
        drag.current = null;
        onResizing(false);
        if (start.changed !== undefined) onSave(start.changed);
      }}
    />
  );
}

export function ReviewPanel({
  composerId,
  workingDirectory,
  open,
  overlay,
  fullWidth,
  inert,
  resizingSidebar,
  width,
  range,
  onResize,
  onSave,
  count,
  verificationStatus,
  feedback,
  changes,
  files,
  verification,
  terminal,
  subagents,
  preview,
}: {
  composerId: string;
  workingDirectory: string | null;
  open: boolean;
  overlay: boolean;
  fullWidth: boolean;
  inert: boolean;
  resizingSidebar: boolean;
  width: number;
  range: ReviewResizeRange;
  onResize(width: number): void;
  onSave(width: number): void;
  count?: number;
  verificationStatus?: VerificationStatus;
  feedback: ReactNode;
  changes: ReactNode;
  files: ReactNode;
  verification: ReactNode;
  terminal: ReactNode;
  subagents: ReactNode;
  preview: ReactNode;
}): JSX.Element {
  const locale = useLocale();
  const tab = useReviewStore((state) => state.tab);
  const focusRequest = useReviewStore((state) => state.focusRequest);
  const selectTab = useReviewStore((state) => state.selectTab);
  const tabs = useReviewStore((state) => state.tabs);
  const fileTab = useReviewStore((state) => state.fileTab);
  const fileReferences = useReviewStore((state) => state.fileReferences);
  const openTab = useReviewStore((state) => state.openTab);
  const openPreview = useReviewStore((state) => state.openPreview);
  const closeTabs = useReviewStore((state) => state.closeTabs);
  const pinnedFiles = usePinnedFiles((state) =>
    workingDirectory ? state.directories.get(workingDirectory) : undefined,
  );
  const toggleFullWidth = useReviewStore((state) => state.toggleFullWidth);
  const tabList = useRef<HTMLDivElement>(null);
  const newTabButton = useRef<HTMLButtonElement>(null);
  const returningSearchFocus = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const focusSearch = useRef(false);
  const focusedRequest = useRef(0);
  const [resizing, setResizing] = useState(false);
  const closeLabel = t("隐藏标签页", locale);
  const backLabel = t("返回对话", locale);
  const fillPane = overlay || fullWidth;
  const showStatus =
    verificationStatus &&
    verificationStatus !== "success" &&
    verificationStatus !== "stopped" &&
    verificationStatus !== "interrupted";
  const contents = {
    start: (
      <ReviewStart
        composerId={composerId}
        workingDirectory={workingDirectory}
        searchRef={searchInput}
        onCancelSearch={() => {
          returningSearchFocus.current = true;
          newTabButton.current?.focus({ preventScroll: true });
          returningSearchFocus.current = false;
        }}
        onOpen={openTab}
        onOpenPreview={openPreview}
      />
    ),
    changes,
    verification,
    terminal,
    subagents,
    preview,
  };
  const fileNames = new Map<string, number>();
  for (const { path } of fileReferences.values()) {
    const name = referenceName(path);
    fileNames.set(name, (fileNames.get(name) ?? 0) + 1);
  }
  const panelClassName =
    "flex min-h-0 min-w-0 flex-1 flex-col focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

  useLayoutEffect(() => {
    if (!open || inert || !tabs.includes(tab) || !tabList.current) return;
    const list = tabList.current;
    const selected = list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!selected) return;
    const revealTab = (): void => {
      const listBounds = list.getBoundingClientRect();
      const tabBounds = selected.parentElement!.getBoundingClientRect();
      if (tabBounds.right > listBounds.right) list.scrollLeft += tabBounds.right - listBounds.right;
      else if (tabBounds.left < listBounds.left)
        list.scrollLeft -= listBounds.left - tabBounds.left;
    };
    revealTab();
    const focused = document.activeElement;
    if (focusedRequest.current !== focusRequest || (overlay && focused === document.body)) {
      focusedRequest.current = focusRequest;
      const next = focusSearch.current && tab === "start" ? searchInput.current : selected;
      focusSearch.current = false;
      next?.focus({ preventScroll: true });
    }
    const observer = new ResizeObserver(revealTab);
    observer.observe(list);
    return () => observer.disconnect();
  }, [focusRequest, open, overlay, inert, tab, tabs]);

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape from child controls closes the panel after nested overlays have handled the key.
    <aside
      id={REVIEW_PANEL_ID}
      inert={!open || inert}
      aria-label={t("标签页", locale)}
      data-open={open}
      data-resizing={resizing || resizingSidebar ? "" : undefined}
      data-review-layout={overlay ? "overlay" : fullWidth ? "full" : "split"}
      className={cn(
        "workbench-pane min-h-0 min-w-0 shrink-0 bg-background",
        fillPane ? "workbench-tabs-overlay absolute inset-0 z-10" : "workbench-tabs-split relative",
      )}
      style={{ "--tabs-width": width + "px" } as CSSProperties}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        closeReview();
      }}
    >
      {!fillPane && (
        <ResizeHandle
          width={width}
          range={range}
          onResize={onResize}
          onSave={onSave}
          onResizing={setResizing}
        />
      )}
      <div className="absolute inset-0 overflow-hidden">
        <Tabs
          activationMode="automatic"
          value={tab}
          onValueChange={selectTab}
          className={cn(
            "absolute inset-y-0 right-0 flex min-h-0 flex-col",
            !fillPane && "border-s border-border",
          )}
          style={{ width: fillPane ? "100%" : width }}
        >
          <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border/65 px-2">
            {overlay && (
              <IconButton label={backLabel} side="bottom" onClick={closeReview}>
                <ArrowLeftIcon aria-hidden="true" />
              </IconButton>
            )}
            <TabsList
              ref={tabList}
              aria-label={t("标签页", locale)}
              className="shrink scrollbar-none border-b-0"
            >
              {tabs.map((value, index) => {
                const file = isFileReviewTab(value) ? fileReferences.get(value) : undefined;
                const staticTab = isFileReviewTab(value) ? undefined : value;
                if (!file && !staticTab) return null;
                const name = file ? referenceName(file.path) : undefined;
                const duplicate = name !== undefined && (fileNames.get(name) ?? 0) > 1;
                const label = file
                  ? duplicate
                    ? file.path
                    : name!
                  : t(REVIEW_TABS.find((item) => item.value === staticTab)!.label, locale);
                const Icon = REVIEW_ICONS[staticTab ?? "files"];
                const active = value === tab;
                const dismiss = t("关闭标签页 {0}", locale, [label]);
                const canClose = value !== "start" || tabs.length > 1;
                const trigger = (
                  <TabsTrigger
                    value={value}
                    data-review-tab={staticTab ?? "file"}
                    data-review-file={file?.path}
                    title={file?.path}
                    className="h-7 max-w-48 min-w-0 gap-1.5 rounded-md px-1.5 text-xs after:hidden"
                    onKeyDown={(event) => {
                      if (canClose && event.key === "Delete") {
                        event.preventDefault();
                        closeTabs(value);
                      }
                    }}
                  >
                    {file ? (
                      <WorkspaceEntryIcon path={file.path} className="size-3.5" />
                    ) : (
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{label}</span>
                    {value === "changes" && !active && count !== undefined && count > 0 && (
                      <ChangeCount count={count} />
                    )}
                    {value === "verification" && showStatus && (
                      <VerificationMark status={verificationStatus} />
                    )}
                  </TabsTrigger>
                );
                return (
                  <div
                    key={value}
                    className={cn(
                      "group flex h-7 shrink-0 items-center rounded-md ps-1 pe-0.5",
                      active ? "bg-muted" : "hover:bg-muted/60",
                    )}
                  >
                    {canClose ? (
                      <ReviewTabContextMenu
                        file={file}
                        composerId={composerId}
                        label={label}
                        pinned={file ? pinnedFiles?.includes(file.path) : undefined}
                        onTogglePinned={
                          file && workingDirectory && file.workingDirectory === workingDirectory
                            ? () => usePinnedFiles.getState().toggle(workingDirectory, file.path)
                            : undefined
                        }
                        onClose={() => closeTabs(value)}
                        onCloseOthers={
                          tabs.length > 1 ? () => closeTabs(value, "others") : undefined
                        }
                        onCloseRight={
                          index + 1 < tabs.length ? () => closeTabs(value, "right") : undefined
                        }
                        onCloseAll={() => closeTabs(value, "all")}
                      >
                        {trigger}
                      </ReviewTabContextMenu>
                    ) : (
                      trigger
                    )}
                    {canClose && (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={dismiss}
                        data-review-close-tab={value}
                        tabIndex={active ? 0 : -1}
                        className={cn(
                          "text-muted-foreground",
                          !active &&
                            "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
                        )}
                        onClick={() => closeTabs(value)}
                      >
                        <XIcon aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </TabsList>
            <IconButton
              ref={newTabButton}
              label={t("新标签页", locale)}
              side="bottom"
              data-review-new-tab
              onFocus={(event) => {
                if (returningSearchFocus.current) event.preventDefault();
              }}
              onClick={() => {
                focusSearch.current = true;
                openTab("start");
              }}
            >
              <PlusIcon aria-hidden="true" />
            </IconButton>
            <div className="ms-auto flex shrink-0 items-center gap-1.5">
              {!overlay && (
                <IconButton
                  label={t(fullWidth ? "并排" : "全宽", locale)}
                  side="bottom"
                  aria-pressed={fullWidth}
                  data-review-full-width
                  onClick={toggleFullWidth}
                >
                  {fullWidth ? (
                    <MinimizeIcon aria-hidden="true" />
                  ) : (
                    <MaximizeIcon aria-hidden="true" />
                  )}
                </IconButton>
              )}
              <IconButton
                label={closeLabel}
                side="bottom"
                shortcutAction="toggle-review"
                onClick={closeReview}
              >
                <PanelRightCloseIcon aria-hidden="true" />
              </IconButton>
            </div>
          </header>
          {feedback}
          {tabs.map((value) =>
            value === "files" || isFileReviewTab(value) ? null : (
              <TabsPanel key={value} value={value} keepMounted className={panelClassName}>
                {contents[value]}
              </TabsPanel>
            ),
          )}
          {tabs.includes(fileTab) && (
            <TabsPanel value={fileTab} keepMounted className={panelClassName}>
              {files}
            </TabsPanel>
          )}
        </Tabs>
      </div>
    </aside>
  );
}
