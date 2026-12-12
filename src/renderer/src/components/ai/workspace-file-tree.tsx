// @env browser
import { cn } from "cn";
import {
  AtSignIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderOpenIcon,
  LocateFixedIcon,
  SearchIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type Ref } from "react";
import { useStore, type StoreApi } from "zustand";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuTrigger,
} from "@renderer/components/ui/context-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@renderer/components/ui/input-group";
import { useWorkspaceSearch } from "@renderer/hooks/use-workspace-search";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { WorkspaceDirectoryLoad, WorkspaceTreeActions } from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";
import { WORKSPACE_QUERY_LENGTH } from "@shared/constants";
import type { WorkspaceEntry } from "@shared/contract";

import { WorkspaceEntryIcon } from "./workspace-entry-icon";
import { WorkspaceSearchStatus } from "./workspace-search-status";

const TREE_ROW = "h-7 w-full min-w-0 justify-start gap-1.5 font-normal";

export interface WorkspaceFileTreeState {
  expanded: Set<string>;
  filter: string;
  open: boolean;
  scrollTop: number;
}

interface TreeActions {
  workingDirectory: string;
  onOpenFile(path: string, trigger?: HTMLElement): void;
  onAppendFile?(path: string): void;
  selectedPath?: string;
  selectedDirectoryPath?: string;
  expanded: ReadonlySet<string>;
  onDirectoryChange(path: string, open: boolean): void;
  filteredEntries?: ReadonlyMap<string, WorkspaceEntry[]>;
  location?: FileTreeLocation;
  disableCurrentFile?: boolean;
}

function WorkspaceTreeFileRow({
  entry,
  actions,
}: {
  entry: WorkspaceEntry;
  actions: TreeActions;
}): JSX.Element {
  const locale = useLocale();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const appendRequested = useRef(false);
  const current = entry.path === actions.selectedPath;
  const highlighted = current && !actions.selectedDirectoryPath;
  const location = entry.path === actions.location?.path ? actions.location : undefined;
  const addFile = actions.onAppendFile;
  const button = (
    <Button
      ref={(row) => {
        buttonRef.current = row;
        if (row) location?.complete(row);
      }}
      variant={highlighted ? "secondary" : "ghost"}
      size="sm"
      className={TREE_ROW + " ps-7 pe-1.5 disabled:opacity-100"}
      title={entry.path}
      aria-current={highlighted || undefined}
      aria-keyshortcuts={addFile ? "Shift+F10" : undefined}
      data-workspace-breadcrumb-current={highlighted && actions.disableCurrentFile ? "" : undefined}
      disabled={current && actions.disableCurrentFile}
      data-reference-entry={entry.path}
      onClick={(event) => actions.onOpenFile(entry.path, event.currentTarget)}
    >
      <WorkspaceEntryIcon path={entry.path} />
      <span className="truncate">{referenceName(entry.path)}</span>
    </Button>
  );

  return (
    <li className="min-w-0">
      {addFile ? (
        <ContextMenu>
          <ContextMenuTrigger
            asChild
            onKeyDown={(event) => {
              if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
              event.preventDefault();
              const bounds = event.currentTarget.getBoundingClientRect();
              event.currentTarget.dispatchEvent(
                new MouseEvent("contextmenu", {
                  bubbles: true,
                  cancelable: true,
                  clientX: bounds.left,
                  clientY: bounds.bottom,
                }),
              );
            }}
          >
            {button}
          </ContextMenuTrigger>
          <ContextMenuContent
            aria-label={t("文件操作", locale)}
            className="max-w-[min(24rem,calc(100vw-2rem))]"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              buttonRef.current?.focus({ preventScroll: true });
              if (appendRequested.current) {
                appendRequested.current = false;
                addFile(entry.path);
              }
            }}
          >
            <ContextMenuLabel>
              <span className="block truncate" title={entry.path}>
                {entry.path}
              </span>
              <span className="block truncate" title={actions.workingDirectory}>
                {actions.workingDirectory}
              </span>
            </ContextMenuLabel>
            <ContextMenuItem
              data-workspace-tree-add-file
              onSelect={() => (appendRequested.current = true)}
            >
              <AtSignIcon aria-hidden="true" />
              {t("将文件加入草稿", locale)}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ) : (
        button
      )}
    </li>
  );
}

interface FileTreeLocation {
  path: string;
  complete(row?: HTMLButtonElement): void;
}

function parentDirectories(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

function groupMatchingFiles(entries: WorkspaceEntry[]): Map<string, WorkspaceEntry[]> {
  const lists = new Map<string, WorkspaceEntry[]>([[".", []]]);
  for (const file of entries) {
    if (file.kind !== "file") continue;
    let parent = ".";
    for (const path of parentDirectories(file.path)) {
      if (!lists.has(path)) {
        lists.get(parent)!.push({ path, kind: "directory" });
        lists.set(path, []);
      }
      parent = path;
    }
    lists.get(parent)!.push(file);
  }
  for (const list of lists.values()) {
    list.sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));
  }
  return lists;
}

function WorkspaceLoadFeedback({
  loaded,
  retry,
}: {
  loaded: WorkspaceDirectoryLoad | null;
  retry(): void;
}): JSX.Element | null {
  const locale = useLocale();
  if (!loaded)
    return (
      <output className="block px-2 py-2 text-xs text-muted-foreground">
        {t("加载中…", locale)}
      </output>
    );
  if (!("error" in loaded)) return null;
  return (
    <div className="flex flex-col items-start gap-2 px-2 py-2">
      <p role="alert" className="text-xs wrap-anywhere text-destructive">
        {localizeError(loaded.error, locale)}
      </p>
      <Button variant="outline" size="sm" onClick={retry}>
        {t("重试", locale)}
      </Button>
    </div>
  );
}

export function WorkspaceDirectoryTree({
  path,
  ...actions
}: TreeActions & { path: string }): JSX.Element {
  const { workingDirectory, location } = actions;
  const [result, setResult] = useState<{
    path: string;
    workingDirectory: string;
    load: WorkspaceDirectoryLoad;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const refreshedFor = useRef<FileTreeLocation>(null);
  const loaded =
    result?.path === path && result.workingDirectory === workingDirectory ? result.load : null;
  useEffect(() => {
    let obsolete = false;
    const finish = (load: WorkspaceDirectoryLoad): void => {
      if (!obsolete) setResult({ path, workingDirectory, load });
    };
    void window.pi.previewWorkspaceReference({ path, workingDirectory }).then(
      (preview) => {
        finish(
          preview.kind === "directory"
            ? { preview }
            : { error: "无法预览该工作目录中的文件或文件夹。" },
        );
      },
      (error: unknown) => finish({ error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      obsolete = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Refresh a cached directory after retry or when locating a newly created file.
  }, [attempt, path, workingDirectory]);
  const preview = loaded && "preview" in loaded && loaded.preview;
  useLayoutEffect(() => {
    if (!location) {
      refreshedFor.current = null;
      return;
    }
    if (!loaded) return;
    const prefix = path === "." ? "" : path + "/";
    if (!location.path.startsWith(prefix)) return;
    const remaining = location.path.slice(prefix.length);
    const [name, ...descendants] = remaining.split("/");
    const kind = descendants.length ? "directory" : "file";
    if (
      preview &&
      preview.entries.some((entry) => entry.path === prefix + name && entry.kind === kind)
    ) {
      return;
    }
    // A cached directory may predate the file the user just opened.
    if (refreshedFor.current !== location) {
      refreshedFor.current = location;
      setAttempt((value) => value + 1);
      return;
    }
    location.complete();
  }, [loaded, location, path, preview]);
  return (
    <>
      <WorkspaceLoadFeedback
        loaded={loaded}
        retry={() => {
          setResult(null);
          setAttempt((value) => value + 1);
        }}
      />
      {preview && (
        <DirectoryEntries entries={preview.entries} truncated={preview.truncated} {...actions} />
      )}
    </>
  );
}

function DirectoryBranch({ path, ...actions }: TreeActions & { path: string }): JSX.Element {
  const open = actions.expanded.has(path);
  const [visited, setVisited] = useState(open);
  if (open && !visited) setVisited(true);
  const Icon = open ? FolderOpenIcon : FolderIcon;
  const current = path === actions.selectedDirectoryPath;
  const filtered = actions.filteredEntries?.get(path);
  return (
    <Collapsible asChild open={open} onOpenChange={(next) => actions.onDirectoryChange(path, next)}>
      <li className="min-w-0">
        <CollapsibleTrigger asChild>
          <Button
            variant={current ? "secondary" : "ghost"}
            size="sm"
            className={cn(
              TREE_ROW,
              "group px-1.5",
              !current && "aria-expanded:bg-transparent aria-expanded:hover:bg-muted",
            )}
            title={path}
            data-reference-directory={path}
            aria-current={current || undefined}
            data-workspace-breadcrumb-current={current ? "" : undefined}
          >
            <ChevronRightIcon
              aria-hidden="true"
              className="text-muted-foreground group-data-[state=open]:rotate-90"
            />
            <Icon aria-hidden="true" className="text-muted-foreground" />
            <span className="truncate">{referenceName(path)}</span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent
          keepMounted={open || visited}
          className="ms-2 border-s border-border/65 ps-1.5"
        >
          {(open || visited) &&
            (filtered ? (
              <DirectoryEntries entries={filtered} {...actions} />
            ) : (
              <WorkspaceDirectoryTree path={path} {...actions} />
            ))}
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}

function DirectoryEntries({
  entries,
  truncated,
  ...actions
}: TreeActions & {
  entries: WorkspaceEntry[];
  truncated?: boolean;
}): JSX.Element {
  const locale = useLocale();
  return (
    <ul>
      {entries.map((entry) => {
        if (entry.kind === "directory") {
          return <DirectoryBranch key={entry.path} path={entry.path} {...actions} />;
        }
        return <WorkspaceTreeFileRow key={entry.path} entry={entry} actions={actions} />;
      })}
      {entries.length === 0 && !truncated && (
        <li className="px-2 py-2 text-xs text-muted-foreground">{t("空文件夹", locale)}</li>
      )}
      {truncated && (
        <li className="px-2 py-2 text-xs text-muted-foreground">
          {t("仅显示部分目录内容", locale)}
        </li>
      )}
    </ul>
  );
}

export function WorkspaceFileTree({
  compact,
  hidden,
  filterRef,
  state,
  id,
  composerId,
  workingDirectory,
  onOpenFile,
  onAppendFile,
  selectedPath,
}: WorkspaceTreeActions & {
  compact: boolean;
  hidden: boolean;
  filterRef: Ref<HTMLInputElement>;
  state: StoreApi<WorkspaceFileTreeState>;
  id: string;
  composerId: string;
  selectedPath?: string;
}): JSX.Element {
  const locale = useLocale();
  const title = referenceName(workingDirectory);
  const query = useStore(state, (tree) => tree.filter);
  const expanded = useStore(state, (tree) => tree.expanded);
  const [collapsedMatches, setCollapsedMatches] = useState(() => new Set<string>());
  const [location, setLocation] = useState<FileTreeLocation>();
  const [unavailable, setUnavailable] = useState<string>();
  const filter = query.trim();
  const search = useWorkspaceSearch(
    composerId,
    workingDirectory,
    !hidden && filter ? filter : null,
  );
  const filterBar = useRef<HTMLDivElement>(null);
  const returnPaginationFocus = useRef(false);
  const locateButton = useRef<HTMLButtonElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const contents = useRef<HTMLDivElement>(null);
  const filteredViewport = useRef<HTMLDivElement>(null);
  const didRestore = useRef(false);
  const filterLabel = t("筛选文件", locale);
  const filteredEntries = useMemo(() => groupMatchingFiles(search.entries), [search.entries]);
  const matches = filteredEntries.get(".")!;
  const activeLocation = !hidden && location?.path === selectedPath ? location : undefined;

  useLayoutEffect(() => {
    if (search.canLoadMore || search.error || search.pending || !returnPaginationFocus.current)
      return;
    returnPaginationFocus.current = false;
    if (document.activeElement === document.body && !hidden) {
      filterBar.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    }
  }, [hidden, search.canLoadMore, search.error, search.pending]);

  if (location && (hidden || location.path !== selectedPath)) setLocation(undefined);
  if (unavailable && (hidden || unavailable !== selectedPath)) setUnavailable(undefined);

  useLayoutEffect(() => {
    if (hidden || !viewport.current || !contents.current || didRestore.current) return;
    const scroll = viewport.current;
    const target = state.getState().scrollTop;
    const restore = (): void => {
      if (didRestore.current) return;
      scroll.scrollTop = target;
      if (scroll.scrollTop >= target) didRestore.current = true;
    };
    restore();
    if (didRestore.current) return;
    const observer = new ResizeObserver(restore);
    observer.observe(contents.current);
    return () => observer.disconnect();
  }, [hidden, state]);

  function updateFilter(next: string): void {
    state.setState({ filter: next });
    setCollapsedMatches(new Set());
    setUnavailable(undefined);
  }

  function locateCurrentFile(): void {
    if (!selectedPath) return;
    const inResults = search.entries.some(
      ({ kind, path }) => kind === "file" && path === selectedPath,
    );
    const parents = parentDirectories(selectedPath);
    setUnavailable(undefined);
    if (inResults) {
      setCollapsedMatches(
        (current) => new Set([...current].filter((path) => !parents.includes(path))),
      );
    } else {
      didRestore.current = true;
      if (filter) updateFilter("");
      state.setState({ expanded: new Set([...expanded, ...parents]) });
    }
    setLocation({
      path: selectedPath,
      complete(row) {
        setLocation(undefined);
        if (document.activeElement !== locateButton.current) return;
        const scroll = inResults ? filteredViewport.current : viewport.current;
        if (!row || !scroll) {
          setUnavailable(selectedPath);
          return;
        }
        const bounds = scroll.getBoundingClientRect();
        const top = bounds.top + scroll.clientTop;
        const bottom = top + scroll.clientHeight;
        const target = row.getBoundingClientRect();
        if (target.top < top) scroll.scrollTop += target.top - top;
        else if (target.bottom > bottom) scroll.scrollTop += target.bottom - bottom;
        row.focus({ preventScroll: true });
      },
    });
  }

  return (
    <aside
      id={id}
      hidden={hidden}
      aria-label={t("文件树", locale)}
      data-workspace-file-tree
      className={cn(
        "flex min-h-0 min-w-0 flex-col",
        compact ? "flex-1" : "max-w-72 min-w-40 flex-[0_0_34%] border-s",
      )}
    >
      <div
        ref={filterBar}
        className="flex shrink-0 items-center gap-1 border-b border-border/65 px-2 py-2"
      >
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            ref={filterRef}
            type="search"
            aria-label={filterLabel}
            placeholder={filterLabel}
            value={query}
            maxLength={WORKSPACE_QUERY_LENGTH}
            onChange={(event) => updateFilter(event.currentTarget.value)}
          />
        </InputGroup>
        <IconButton
          ref={locateButton}
          className="shrink-0"
          label={t("在文件树中定位已打开的文件", locale)}
          side="bottom"
          disabled={!selectedPath || search.pending}
          onBlur={() => setLocation(undefined)}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            locateCurrentFile();
          }}
        >
          <LocateFixedIcon aria-hidden="true" data-icon="inline-start" />
        </IconButton>
      </div>
      {unavailable && unavailable === selectedPath && (
        <output className="block shrink-0 px-2 py-2 text-xs text-muted-foreground">
          {t("在文件树中找不到当前文件。", locale)}
        </output>
      )}
      <div
        ref={viewport}
        hidden={Boolean(filter)}
        onScroll={(event) => {
          if (didRestore.current) state.setState({ scrollTop: event.currentTarget.scrollTop });
        }}
        onPointerDown={() => {
          didRestore.current = true;
        }}
        onWheel={() => {
          didRestore.current = true;
        }}
        className="min-h-0 flex-1 scrollbar-thin overflow-auto overscroll-contain p-2"
      >
        <div ref={contents}>
          <h2
            title={workingDirectory}
            className="truncate px-1.5 py-1 text-xs font-medium text-muted-foreground"
          >
            {title}
          </h2>
          <WorkspaceDirectoryTree
            path="."
            workingDirectory={workingDirectory}
            onOpenFile={onOpenFile}
            onAppendFile={onAppendFile}
            selectedPath={selectedPath}
            expanded={expanded}
            onDirectoryChange={(path, open) => {
              const next = new Set(expanded);
              if (open) next.add(path);
              else next.delete(path);
              state.setState({ expanded: next });
            }}
            location={filter ? undefined : activeLocation}
          />
        </div>
      </div>
      {filter && (
        <div
          ref={filteredViewport}
          className="min-h-0 flex-1 scrollbar-thin overflow-auto overscroll-contain p-2"
        >
          {matches.length > 0 ? (
            <DirectoryEntries
              entries={matches}
              filteredEntries={filteredEntries}
              workingDirectory={workingDirectory}
              onOpenFile={onOpenFile}
              onAppendFile={onAppendFile}
              selectedPath={selectedPath}
              expanded={
                new Set([...filteredEntries.keys()].filter((path) => !collapsedMatches.has(path)))
              }
              onDirectoryChange={(path, open) => {
                const next = new Set(collapsedMatches);
                if (open) next.delete(path);
                else next.add(path);
                setCollapsedMatches(next);
              }}
              location={activeLocation}
            />
          ) : (
            !search.error && (
              <output className="block px-2 py-2 text-xs text-muted-foreground">
                {t(search.pending ? "正在搜索文件…" : "没有匹配的文件。请调整关键词。", locale)}
              </output>
            )
          )}
        </div>
      )}
      {filter && (search.page || search.error) && (
        <div className="grid shrink-0 justify-items-start gap-1.5 border-t px-2 py-2">
          {search.page && <WorkspaceSearchStatus page={search.page} />}
          {search.error && (
            <p role="alert" className="text-xs wrap-anywhere text-destructive">
              {localizeError(search.error, locale)}
            </p>
          )}
          {(search.canLoadMore || search.error) && (
            <Button
              size="xs"
              variant="outline"
              data-workspace-search-more
              aria-disabled={search.paging || undefined}
              onClick={(event) => {
                if (search.paging) return;
                returnPaginationFocus.current = document.activeElement === event.currentTarget;
                if (search.error) search.retry();
                else search.loadMore();
              }}
            >
              {t(search.error ? "重试" : search.paging ? "加载中…" : "加载更多", locale)}
            </Button>
          )}
        </div>
      )}
    </aside>
  );
}
