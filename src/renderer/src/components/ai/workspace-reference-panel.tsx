// @env browser
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  AtSignIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  EllipsisIcon,
  FileCodeIcon,
  ListOrderedIcon,
  RotateCwIcon,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from "react";
import { createStore, useStore, type StoreApi } from "zustand";

import { Button } from "@renderer/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@renderer/components/ui/code-block";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Input } from "@renderer/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { highlightCode } from "@renderer/lib/highlighter";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type {
  MarkdownFileView,
  WorkspaceLink,
  WorkspaceReferenceLoad,
  WorkspaceReferenceTab,
} from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";
import { selectWorkingDirectory, useAgentStore } from "@renderer/stores/agent";
import {
  rejectRestoredWorkspaceReference,
  rememberWorkspaceFileReading,
} from "@renderer/stores/review";
import type { PromptMention, WorkspaceReferencePreview } from "@shared/contract";

import { ReadingRegion } from "./reading-region";
import { ResourceRow } from "./resource-row";
import { ReviewFileTreeToggle, ReviewPageToolbar } from "./review-page-toolbar";
import { WorkspaceEntryIcon } from "./workspace-entry-icon";
import { WorkspaceFileBreadcrumb } from "./workspace-file-breadcrumb";
import { WorkspaceFileTree, type WorkspaceFileTreeState } from "./workspace-file-tree";
import { WorkspaceMarkdownPreview } from "./workspace-markdown-preview";

interface DirectoryParent {
  reference: WorkspaceReferenceTab;
  entryPath: string;
  scrollTop: number;
}

interface DirectoryTrail {
  reference: WorkspaceReferenceTab;
  parents: DirectoryParent[];
  restore?: DirectoryParent;
}

interface WorkspaceReadingState {
  tree: StoreApi<WorkspaceFileTreeState>;
  appliedLines: WeakSet<WorkspaceReferenceTab>;
  lineOverrides: WeakMap<WorkspaceReferenceTab, number>;
  directories: WeakMap<WorkspaceReferenceTab, DirectoryTrail>;
}

interface WorkspaceReferencePanelProps {
  composerId: string;
  workingDirectory: string | null;
  reference: WorkspaceReferenceTab | null;
  active: boolean;
  tabId: string;
  scrollPositions: Map<string, number>;
  initialLoad?: WorkspaceReferenceLoad;
  markdownView?: MarkdownFileView;
  onMarkdownViewChange(view: MarkdownFileView): void;
  onOpenReference(reference: WorkspaceLink, workingDirectory?: string): void;
  onAppendFile?(mention: PromptMention): void;
}

const TREE_SIDE_WIDTH = 34 * 16;
const MAX_HIGHLIGHT_CHARACTERS = 64 * 1024;
const MAX_HIGHLIGHT_LINES = 2000;
const MAX_HIGHLIGHT_LINE_LENGTH = 4096;
const MARKDOWN_VIEW_LABELS: Record<MarkdownFileView, string> = {
  source: "查看源代码",
  preview: "预览",
  split: "并排显示",
} as const;
const readingStates = new WeakMap<Map<string, number>, WorkspaceReadingState>();

function getReadingState(scrollPositions: Map<string, number>): WorkspaceReadingState {
  const existing = readingStates.get(scrollPositions);
  if (existing) return existing;
  const state: WorkspaceReadingState = {
    tree: createStore<WorkspaceFileTreeState>(() => ({
      expanded: new Set(),
      filter: "",
      open: true,
      scrollTop: 0,
    })),
    appliedLines: new WeakSet(),
    lineOverrides: new WeakMap(),
    directories: new WeakMap(),
  };
  readingStates.set(scrollPositions, state);
  return state;
}

function FileText({
  path,
  lines,
  line,
  active,
}: {
  path: string;
  lines: string[];
  line?: number;
  active: boolean;
}): JSX.Element {
  const numbers = useMemo(() => lines.map((_, index) => index + 1).join("\n"), [lines]);
  const [highlight, setHighlight] = useState<{
    path: string;
    source: string[];
    tokens: JSX.Element[][];
  }>();
  const highlighted =
    highlight?.path === path && highlight.source === lines ? highlight.tokens : undefined;
  const target = line && line <= lines.length ? line - 1 : null;

  useEffect(() => {
    if (!active || highlighted || lines.length > MAX_HIGHLIGHT_LINES) return;
    const language = referenceName(path)
      .match(/\.([a-z\d]+)$/i)?.[1]
      .toLowerCase();
    if (
      !language ||
      language === "ansi" ||
      lines.some((text) => text.length > MAX_HIGHLIGHT_LINE_LENGTH)
    )
      return;
    const code = lines.join("\n");
    if (code.length > MAX_HIGHLIGHT_CHARACTERS) return;

    let cancelled = false;
    void highlightCode(code, language).then(
      (tokens) => {
        if (tokens && !cancelled) setHighlight({ path, source: lines, tokens });
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [active, highlighted, lines, path]);

  function markReference(content: ReactNode): JSX.Element {
    return (
      <mark className="rounded-xs bg-accent px-0.5 text-foreground" data-reference-line={line}>
        {content}
      </mark>
    );
  }

  return (
    <span className="flex w-max min-w-full items-stretch leading-5">
      <span
        className="sticky left-0 me-3 shrink-0 border-r bg-background pe-2.5 text-right text-muted-foreground select-none"
        aria-hidden="true"
      >
        {numbers}
      </span>
      <span className="min-w-0 pe-3" data-workspace-file-highlighted={highlighted ? "" : undefined}>
        {highlighted ? (
          lines.map((text, index) => {
            const content = highlighted[index] ?? text;
            return (
              <Fragment key={index}>
                {index === target ? markReference(text ? content : " ") : content}
                {index < lines.length - 1 && "\n"}
              </Fragment>
            );
          })
        ) : target === null ? (
          lines.join("\n")
        ) : (
          <>
            {target > 0 && lines.slice(0, target).join("\n") + "\n"}
            {markReference(lines[target] || " ")}
            {target < lines.length - 1 && "\n" + lines.slice(target + 1).join("\n")}
          </>
        )}
      </span>
    </span>
  );
}

function filePreviewMessage(preview: Extract<WorkspaceReferencePreview, { kind: "file" }>): string {
  if (preview.text === "") return "空文件";
  if (preview.unavailable === "binary") return "二进制文件无法预览。";
  if (preview.unavailable === "too-large") return "此文件超出 256 KiB 预览上限。";
  return "此文件无法在应用内预览。";
}

function WorkspaceFiles({
  composerId,
  workingDirectory,
  reference: root,
  active,
  tabId,
  scrollPositions,
  initialLoad,
  markdownView: selectedMarkdownView,
  onMarkdownViewChange,
  onOpenReference,
  onAppendFile,
}: WorkspaceReferencePanelProps & { workingDirectory: string }): JSX.Element {
  const locale = useLocale();
  const [reading] = useState(() => getReadingState(scrollPositions));
  const treeOpen = useStore(reading.tree, (state) => state.open);
  const [compact, setCompact] = useState(true);
  const [compactTree, setCompactTree] = useState<{ reference: WorkspaceReferenceTab | null }>();
  const [treeAllowedEmpty, setTreeAllowedEmpty] = useState(true);
  const [directoryTrail, setDirectoryTrail] = useState<{
    root: WorkspaceReferenceTab;
    trail: DirectoryTrail;
  }>();
  const trail =
    root && (directoryTrail?.root === root ? directoryTrail.trail : reading.directories.get(root));
  const reference = trail?.reference ?? root;
  const treeOnly = compact && (root ? compactTree?.reference === root : treeAllowedEmpty);
  const showTree = compact ? treeOnly : treeOpen;
  const treeId = useId();
  const jumpId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const filterInput = useRef<HTMLInputElement>(null);
  const moreActions = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const fileScroll = useRef<HTMLPreElement>(null);
  const bindFileScroll = useCallback(
    (viewport: HTMLPreElement | null): (() => void) | undefined => {
      fileScroll.current = viewport;
      if (!viewport) return;
      return () => {
        if (viewport.getClientRects().length && scrollPositions.get(tabId) !== viewport.scrollTop) {
          scrollPositions.set(tabId, viewport.scrollTop);
          rememberWorkspaceFileReading(scrollPositions);
        }
        fileScroll.current = null;
      };
    },
    [scrollPositions, tabId],
  );
  const restoredFile = useRef<HTMLElement>(null);
  const markdownScroll = useRef<HTMLElement>(null);
  const restoredMarkdown = useRef<HTMLElement>(null);
  const directoryFocus = useRef<DirectoryTrail>(null);
  const appliedJump = useRef(0);
  const jumpReturnToFile = useRef(false);
  const [jumpMode, setJumpMode] = useState<"locate" | "attach">();
  const [jumpValue, setJumpValue] = useState("");
  const [jumpError, setJumpError] = useState<string>();
  const [attachingLine, setAttachingLine] = useState(false);
  const pendingLineMention = useRef<PromptMention>(null);
  const lineRequest = useRef(0);
  const [jumpRequest, setJumpRequest] = useState(0);
  const [reload, setReload] = useState<{ reference: WorkspaceReferenceTab; count: number }>();
  const [loaded, setLoaded] = useState<{ data: WorkspaceReferenceLoad; count: number }>();
  const reloadCount = reload && reload.reference === reference ? reload.count : 0;
  const prepared =
    reloadCount === 0 && initialLoad?.reference === reference ? initialLoad : undefined;
  const completed =
    loaded?.data.reference === reference && loaded.count === reloadCount ? loaded.data : undefined;
  const current = completed ?? prepared;
  const preview = current && "preview" in current ? current.preview : undefined;
  const error = current && "error" in current ? current.error : undefined;
  const path = preview?.path ?? reference?.path;
  const kind = preview?.kind ?? (reference?.kind === "directory" ? "directory" : "file");
  const line = reference ? (reading.lineOverrides.get(reference) ?? reference.line) : undefined;
  const text = preview?.kind === "file" ? preview.text : null;
  const lines = useMemo(() => (text ? text.replace(/\r\n?/g, "\n").split("\n") : []), [text]);
  const canRenderMarkdown = Boolean(text && path && /\.(?:md|markdown)$/i.test(path));
  const markdownView = canRenderMarkdown ? (selectedMarkdownView ?? "source") : "source";
  const showSource = markdownView !== "preview";
  const showMarkdown = markdownView !== "source";
  const referenceDirectory = reference?.workingDirectory;
  const openMarkdownReference = useCallback(
    (next: WorkspaceLink): void => onOpenReference(next, referenceDirectory),
    [onOpenReference, referenceDirectory],
  );

  useLayoutEffect(() => {
    const element = panel.current;
    if (!element || !active) return;
    const update = (): void => setCompact(element.getBoundingClientRect().width < TREE_SIDE_WIDTH);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);

  useEffect(() => {
    if (!active || !reference || prepared || completed) return;
    let obsolete = false;
    void window.pi
      .previewWorkspaceReference({
        path: reference.path,
        workingDirectory: reference.workingDirectory,
        line: reference.validateLine ? reference.line : undefined,
      })
      .then(
        (result) => {
          if (obsolete) return;
          if (reference.restored && result.kind !== "file") {
            rejectRestoredWorkspaceReference(reference, "路径已变为文件夹。");
            return;
          }
          setLoaded({ data: { reference, preview: result }, count: reloadCount });
        },
        (cause: unknown) => {
          if (obsolete) return;
          if (reference.restored) {
            rejectRestoredWorkspaceReference(reference, cause);
            return;
          }
          setLoaded({
            data: { reference, error: cause instanceof Error ? cause.message : String(cause) },
            count: reloadCount,
          });
        },
      );
    return () => {
      obsolete = true;
    };
  }, [active, completed, prepared, reference, reloadCount]);

  useLayoutEffect(() => {
    if (!active || treeOnly || !current || !showSource || !reference || !fileScroll.current) return;
    const viewport = fileScroll.current;
    const freshViewport = restoredFile.current !== viewport;
    const target = viewport.querySelector<HTMLElement>("[data-reference-line]");
    if (reference.restored && scrollPositions.has(tabId)) reading.appliedLines.add(reference);
    if (target && (!reading.appliedLines.has(reference) || appliedJump.current !== jumpRequest)) {
      viewport.scrollTop +=
        target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 24;
      reading.appliedLines.add(reference);
      scrollPositions.set(tabId, viewport.scrollTop);
      rememberWorkspaceFileReading(scrollPositions);
    } else if (freshViewport) {
      viewport.scrollTop = scrollPositions.get(tabId) ?? 0;
    }
    restoredFile.current = viewport;
    appliedJump.current = jumpRequest;
  }, [
    active,
    treeOnly,
    reference,
    current,
    tabId,
    jumpRequest,
    reading,
    scrollPositions,
    showSource,
  ]);

  useLayoutEffect(() => {
    const viewport = markdownScroll.current;
    if (
      !active ||
      treeOnly ||
      !current ||
      !showMarkdown ||
      !viewport ||
      restoredMarkdown.current === viewport
    )
      return;
    viewport.scrollTop = scrollPositions.get(`markdown:${tabId}`) ?? 0;
    restoredMarkdown.current = viewport;
  }, [active, treeOnly, current, showMarkdown, scrollPositions, tabId]);

  useLayoutEffect(() => {
    if (
      !active ||
      treeOnly ||
      !trail ||
      !body.current ||
      preview?.kind !== "directory" ||
      directoryFocus.current !== trail
    )
      return;
    directoryFocus.current = null;
    body.current.scrollTop = trail.restore?.scrollTop ?? 0;
    const entry = [
      ...body.current.querySelectorAll<HTMLButtonElement>("[data-reference-entry]"),
    ].find((button) => button.dataset.referenceEntry === trail.restore?.entryPath);
    (entry ?? heading.current)?.focus({ preventScroll: true });
  }, [active, preview, trail, treeOnly]);

  function openFile(filePath: string): void {
    setCompactTree(undefined);
    onOpenReference({ path: filePath, kind: "file" });
  }

  function toggleTree(): void {
    if (compact) {
      if (root) setCompactTree(treeOnly ? undefined : { reference: root });
      else setTreeAllowedEmpty(!treeOnly);
    } else {
      reading.tree.setState({ open: !treeOpen });
    }
    if (!showTree) requestAnimationFrame(() => filterInput.current?.focus({ preventScroll: true }));
  }

  function changeDirectory(next: DirectoryTrail): void {
    if (!root) return;
    directoryFocus.current = next;
    reading.directories.set(root, next);
    setDirectoryTrail({ root, trail: next });
  }

  function reloadFile(): void {
    if (!reference) return;
    setReload({ reference, count: reloadCount + 1 });
  }

  const editorLabel = t("在编辑器中打开", locale);
  const jumpLabel = t("定位行", locale);
  const attachLineLabel = t("将行号加入草稿", locale);
  const parent = trail?.parents.at(-1);
  const previewPath = preview?.kind === "file" ? preview.path : undefined;
  const selectedPath = reference?.workingDirectory === workingDirectory ? previewPath : undefined;
  const name = path ? referenceName(path) : t("文件", locale);
  const directory = path ? path.slice(0, Math.max(0, path.lastIndexOf("/"))) : undefined;
  const pathPrefix = path && (directory || referenceName(workingDirectory));

  async function prepareFileMention(
    filePath: string,
    sourceDirectory: string,
    sourceLine?: number,
  ): Promise<PromptMention | undefined> {
    const scopeMatches = (state: ReturnType<typeof useAgentStore.getState>): boolean =>
      state.composerId === composerId &&
      state.view === "chat" &&
      selectWorkingDirectory(state) === sourceDirectory;
    if (!scopeMatches(useAgentStore.getState()))
      throw new Error("工作目录已变更，请重新选择文件引用。");
    let currentScope = true;
    const unsubscribe = useAgentStore.subscribe((state) => {
      if (!scopeMatches(state)) currentScope = false;
    });
    try {
      const result = await window.pi.previewWorkspaceReference({
        path: filePath,
        workingDirectory: sourceDirectory,
        line: sourceLine,
      });
      if (!currentScope || !panel.current?.isConnected) return;
      if (result.kind !== "file") throw new Error("路径已变为文件夹。");
      const label = referenceName(result.path);
      return {
        type: "file",
        id: result.path,
        label: sourceLine === undefined ? label : label + ":" + sourceLine,
        meta: {
          workingDirectory: sourceDirectory,
          ...(sourceLine === undefined ? {} : { line: sourceLine }),
        },
      };
    } finally {
      unsubscribe();
    }
  }

  function addFile(filePath: string, sourceDirectory: string): void {
    void prepareFileMention(filePath, sourceDirectory).then(
      (mention) => {
        if (mention) onAppendFile?.(mention);
      },
      (cause: unknown) => {
        if (useAgentStore.getState().composerId === composerId)
          showFeedbackError("无法将文件加入草稿。", cause);
      },
    );
  }

  function showLineDialog(mode: "locate" | "attach"): void {
    jumpReturnToFile.current = false;
    setJumpError(undefined);
    setJumpValue(line?.toString() ?? (mode === "attach" ? "1" : ""));
    setJumpMode(mode);
  }

  async function addLine(
    filePath: string,
    sourceDirectory: string,
    sourceLine: number,
  ): Promise<void> {
    if (attachingLine) return;
    const request = ++lineRequest.current;
    setAttachingLine(true);
    setJumpError(undefined);
    try {
      const mention = await prepareFileMention(filePath, sourceDirectory, sourceLine);
      if (!mention || request !== lineRequest.current) return;
      pendingLineMention.current = mention;
      setJumpMode(undefined);
    } catch (cause) {
      if (request === lineRequest.current)
        setJumpError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (request === lineRequest.current) setAttachingLine(false);
    }
  }

  return (
    <div
      ref={panel}
      data-workspace-file-layout={compact ? "compact" : "side"}
      className="@container flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <ReviewPageToolbar
        context={
          <>
            {parent && !treeOnly && (
              <IconButton
                label={t("返回上一级文件夹", locale)}
                className="rounded-full"
                onClick={() =>
                  changeDirectory({
                    reference: parent.reference,
                    parents: trail?.parents.slice(0, -1) ?? [],
                    restore: parent,
                  })
                }
              >
                <ArrowLeftIcon aria-hidden="true" />
              </IconButton>
            )}
            <div className="flex min-w-0 flex-1">
              {path && kind === "file" && !treeOnly ? (
                <>
                  <h2 className="sr-only">{name}</h2>
                  <WorkspaceFileBreadcrumb
                    key={path}
                    path={path}
                    workingDirectory={referenceDirectory ?? workingDirectory}
                    onOpenFile={(next) =>
                      onOpenReference({ path: next, kind: "file" }, referenceDirectory)
                    }
                  />
                </>
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <h2
                      ref={heading}
                      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- A focused title reveals the full path even when the visible heading is truncated.
                      tabIndex={path ? 0 : -1}
                      aria-label={name}
                      className="flex h-7 min-w-0 items-center gap-1.5 rounded-full border border-border bg-background px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {path && kind === "directory" && (
                        <WorkspaceEntryIcon path={path} kind={kind} className="size-3.5" />
                      )}
                      {pathPrefix && (
                        <span
                          aria-hidden="true"
                          className="flex max-w-1/2 min-w-0 gap-1 text-muted-foreground"
                        >
                          <span className="truncate">{pathPrefix}</span>
                          <span>/</span>
                        </span>
                      )}
                      <span dir="auto" className="truncate">
                        {name}
                      </span>
                    </h2>
                  </TooltipTrigger>
                  {path && (
                    <TooltipContent side="bottom" align="start" className="wrap-anywhere">
                      {path}
                    </TooltipContent>
                  )}
                </Tooltip>
              )}
            </div>
          </>
        }
        actions={
          !treeOnly &&
          reference &&
          kind === "file" && (
            <>
              {onAppendFile && previewPath && referenceDirectory && (
                <IconButton
                  label={t("加入消息草稿", locale)}
                  className="rounded-full"
                  variant="outline"
                  onClick={() => addFile(previewPath, referenceDirectory)}
                >
                  <AtSignIcon aria-hidden="true" />
                </IconButton>
              )}
              {canRenderMarkdown && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      aria-label={t("Markdown 视图", locale)}
                      title={t(MARKDOWN_VIEW_LABELS[markdownView], locale)}
                      data-workspace-markdown-view
                    >
                      <FileCodeIcon data-icon="inline-start" aria-hidden="true" />
                      <span className="@max-lg:sr-only">
                        {t(MARKDOWN_VIEW_LABELS[markdownView], locale)}
                      </span>
                      <ChevronDownIcon data-icon="inline-end" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuRadioGroup value={markdownView}>
                      {(Object.keys(MARKDOWN_VIEW_LABELS) as MarkdownFileView[]).map((view) => (
                        <DropdownMenuRadioItem
                          key={view}
                          value={view}
                          onSelect={() => onMarkdownViewChange(view)}
                        >
                          {t(MARKDOWN_VIEW_LABELS[view], locale)}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {previewPath && (
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  aria-label={editorLabel}
                  onClick={() =>
                    void window.pi
                      .sessionOpenWorkspaceFile(
                        composerId,
                        { path: previewPath, workingDirectory: reference.workingDirectory },
                        line,
                      )
                      .catch((cause: unknown) =>
                        showFeedbackError("无法在编辑器中打开文件。", cause),
                      )
                  }
                >
                  <ArrowUpRightIcon data-icon="inline-start" aria-hidden="true" />
                  <span className="@max-lg:sr-only">{editorLabel}</span>
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    ref={moreActions}
                    label={t("更多操作", locale)}
                    variant="outline"
                    className="rounded-full"
                  >
                    <EllipsisIcon aria-hidden="true" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    disabled={!previewPath}
                    onSelect={() => {
                      if (!previewPath) return;
                      void navigator.clipboard.writeText(previewPath).then(
                        () => showFeedback("已复制路径"),
                        (cause: unknown) => showFeedbackError("无法复制路径。", cause),
                      );
                    }}
                  >
                    <CopyIcon aria-hidden="true" />
                    {t("复制路径", locale)}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={lines.length === 0}
                    onSelect={() => showLineDialog("locate")}
                  >
                    <ListOrderedIcon aria-hidden="true" />
                    {jumpLabel}
                  </DropdownMenuItem>
                  {onAppendFile && (
                    <DropdownMenuItem
                      disabled={!previewPath || !referenceDirectory || lines.length === 0}
                      data-workspace-add-line-action
                      onSelect={() => showLineDialog("attach")}
                    >
                      <AtSignIcon aria-hidden="true" />
                      {t("将行号加入草稿…", locale)}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={reloadFile}>
                    <RotateCwIcon aria-hidden="true" />
                    {t("重新读取文件", locale)}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )
        }
        treeToggle={
          <ReviewFileTreeToggle
            label={t("文件树", locale)}
            tooltip={t(showTree ? "隐藏文件树" : "显示文件树", locale)}
            aria-controls={treeId}
            aria-expanded={showTree}
            onClick={toggleTree}
          />
        }
      />
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          ref={body}
          hidden={treeOnly}
          className="@container flex min-h-0 min-w-0 flex-1 scrollbar-thin flex-col overflow-auto overscroll-contain"
        >
          {!reference && (
            <p className="px-3 py-4 text-xs text-muted-foreground">
              {t("请选择要预览的文件。", locale)}
            </p>
          )}
          {reference && !current && (
            <output className="block px-3 py-4 text-xs text-muted-foreground">
              {t("加载中…", locale)}
            </output>
          )}
          {error && (
            <div className="flex flex-col items-start gap-2 px-3 py-4">
              <p role="alert" className="text-xs wrap-anywhere text-destructive">
                {localizeError(error, locale)}
              </p>
              <Button variant="outline" size="sm" onClick={reloadFile}>
                {t("重试", locale)}
              </Button>
            </div>
          )}
          {preview?.kind === "file" &&
            (text ? (
              <div
                key={tabId}
                data-markdown-split={markdownView === "split" ? "" : undefined}
                className="group flex min-h-0 min-w-0 flex-1 flex-col data-markdown-split:grid data-markdown-split:grid-rows-2 @[40rem]:data-markdown-split:grid-cols-2 @[40rem]:data-markdown-split:grid-rows-1"
              >
                {showSource && (
                  <CodeBlock
                    size="sm"
                    className="min-h-0 min-w-0 flex-1 rounded-none bg-background ring-0"
                  >
                    <CodeBlockContent
                      ref={bindFileScroll}
                      data-workspace-file-scroll
                      aria-label={t("文件内容", locale)}
                      className="min-h-0 flex-1 overscroll-contain focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                      onScroll={(event) => {
                        const scrollTop = event.currentTarget.scrollTop;
                        if (active && !treeOnly && scrollPositions.get(tabId) !== scrollTop) {
                          scrollPositions.set(tabId, scrollTop);
                          rememberWorkspaceFileReading(scrollPositions);
                        }
                      }}
                    >
                      <FileText
                        path={preview.path}
                        lines={lines}
                        line={line}
                        active={active && !treeOnly}
                      />
                    </CodeBlockContent>
                  </CodeBlock>
                )}
                {showMarkdown && (
                  <ReadingRegion
                    ref={markdownScroll}
                    data-workspace-markdown-preview
                    aria-label={t("预览", locale)}
                    className="min-h-0 min-w-0 flex-1 scrollbar-thin overflow-auto overscroll-contain bg-background px-4 py-3 outline-none group-data-markdown-split:border-t focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @[40rem]:group-data-markdown-split:border-s @[40rem]:group-data-markdown-split:border-t-0"
                    onScroll={(event) => {
                      if (
                        active &&
                        !treeOnly &&
                        selectedMarkdownView &&
                        scrollPositions.get(`markdown:${tabId}`) !== event.currentTarget.scrollTop
                      ) {
                        scrollPositions.set(`markdown:${tabId}`, event.currentTarget.scrollTop);
                        rememberWorkspaceFileReading(scrollPositions);
                      }
                    }}
                  >
                    <WorkspaceMarkdownPreview
                      path={preview.path}
                      content={text}
                      onOpenReference={openMarkdownReference}
                    />
                  </ReadingRegion>
                )}
              </div>
            ) : (
              <p className="px-3 py-4 text-xs text-muted-foreground">
                {t(filePreviewMessage(preview), locale)}
              </p>
            ))}
          {preview?.kind === "directory" && reference && (
            <ul key={reference.path} className="px-3">
              {preview.entries.map((entry) => {
                return (
                  <ResourceRow
                    key={entry.path}
                    className="py-1"
                    icon={<WorkspaceEntryIcon path={entry.path} kind={entry.kind} />}
                    name={
                      <Button
                        variant="ghost"
                        size="sm"
                        title={entry.path}
                        className="w-full min-w-0 justify-between px-1.5"
                        data-reference-entry={entry.path}
                        onClick={() => {
                          if (entry.kind === "file") {
                            openFile(entry.path);
                            return;
                          }
                          changeDirectory({
                            reference: { ...reference, path: entry.path, kind: "directory" },
                            parents: [
                              ...(trail?.parents ?? []),
                              {
                                reference,
                                entryPath: entry.path,
                                scrollTop: body.current?.scrollTop ?? 0,
                              },
                            ],
                          });
                        }}
                      >
                        <span className="truncate">{referenceName(entry.path)}</span>
                        <ChevronRightIcon aria-hidden="true" className="text-muted-foreground" />
                      </Button>
                    }
                  />
                );
              })}
              {!preview.entries.length && !preview.truncated && (
                <li className="px-2 py-2 text-xs text-muted-foreground">{t("空文件夹", locale)}</li>
              )}
              {preview.truncated && (
                <li className="px-2 py-2 text-xs text-muted-foreground">
                  {t("仅显示部分目录内容", locale)}
                </li>
              )}
            </ul>
          )}
        </div>
        <WorkspaceFileTree
          composerId={composerId}
          id={treeId}
          compact={compact}
          hidden={!showTree || !active}
          filterRef={filterInput}
          workingDirectory={workingDirectory}
          state={reading.tree}
          selectedPath={selectedPath}
          onOpenFile={openFile}
          onAppendFile={
            onAppendFile ? (filePath) => addFile(filePath, workingDirectory) : undefined
          }
        />
      </div>
      <Dialog
        open={Boolean(jumpMode && active && !treeOnly)}
        onOpenChange={(open) => {
          if (open) return;
          lineRequest.current++;
          setAttachingLine(false);
          setJumpMode(undefined);
        }}
      >
        <DialogContent
          className="max-w-xs"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const mention = pendingLineMention.current;
            pendingLineMention.current = null;
            if (mention) {
              onAppendFile?.(mention);
              return;
            }
            (jumpReturnToFile.current ? fileScroll.current : moreActions.current)?.focus({
              preventScroll: true,
            });
            jumpReturnToFile.current = false;
          }}
        >
          <DialogHeader>
            <DialogTitle>{jumpMode === "attach" ? attachLineLabel : jumpLabel}</DialogTitle>
            {jumpMode === "attach" && reference && (
              <DialogDescription className="grid gap-0.5 wrap-anywhere">
                <bdi>{previewPath}</bdi>
                <bdi>{reference.workingDirectory}</bdi>
              </DialogDescription>
            )}
          </DialogHeader>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const next = Number(jumpValue);
              if (!reference || !Number.isInteger(next) || next < 1 || next > lines.length) return;
              if (jumpMode === "attach") {
                if (previewPath && referenceDirectory)
                  void addLine(previewPath, referenceDirectory, next);
                return;
              }
              reading.lineOverrides.set(reference, next);
              rememberWorkspaceFileReading(scrollPositions, reference, next);
              if (markdownView === "preview") onMarkdownViewChange("source");
              jumpReturnToFile.current = true;
              setJumpRequest((value) => value + 1);
              setJumpMode(undefined);
            }}
          >
            <div className="grid gap-2">
              <label htmlFor={jumpId} className="text-xs font-medium">
                {t("行号（1–{0}）", locale, [lines.length])}
              </label>
              <Input
                id={jumpId}
                type="number"
                min={1}
                max={lines.length}
                value={jumpValue}
                required
                onChange={(event) => setJumpValue(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button
                type="submit"
                data-workspace-confirm-line={jumpMode === "attach" || undefined}
                aria-disabled={attachingLine || undefined}
              >
                {jumpMode === "attach" ? attachLineLabel : jumpLabel}
              </Button>
            </DialogFooter>
            {jumpError && (
              <p role="alert" className="text-xs wrap-anywhere text-destructive">
                {localizeError(jumpError, locale)}
              </p>
            )}
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function WorkspaceReferencePanel(props: WorkspaceReferencePanelProps): JSX.Element {
  const locale = useLocale();
  return (
    <div data-workspace-reference-panel className="flex min-h-0 min-w-0 flex-1 flex-col">
      {props.workingDirectory ? (
        <WorkspaceFiles
          {...props}
          key={JSON.stringify([props.composerId, props.workingDirectory])}
          workingDirectory={props.workingDirectory}
        />
      ) : (
        <p className="px-3 py-4 text-xs text-muted-foreground">{t("请先选择工作目录。", locale)}</p>
      )}
    </div>
  );
}
