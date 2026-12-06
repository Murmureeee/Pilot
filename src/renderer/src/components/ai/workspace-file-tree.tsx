// @env browser
import { cn } from "cn";
import { ChevronRightIcon, FolderIcon, FolderOpenIcon, SearchIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type Ref } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@renderer/components/ui/input-group";
import { useWorkspaceSearch } from "@renderer/hooks/use-workspace-search";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type {
  WorkspaceDirectoryLoad,
  WorkspaceDirectoryPreview,
  WorkspaceTreeActions,
} from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";
import { WORKSPACE_QUERY_LENGTH } from "@shared/constants";

import { WorkspaceEntryIcon } from "./workspace-entry-icon";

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
  selectedPath?: string;
  selectedDirectoryPath?: string;
  expanded: Set<string>;
  disableCurrentFile?: boolean;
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
      <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
        {t("加载中…", locale)}
      </p>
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
  const { workingDirectory } = actions;
  const [result, setResult] = useState<{
    path: string;
    workingDirectory: string;
    load: WorkspaceDirectoryLoad;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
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
  }, [attempt, path, workingDirectory]);
  const preview = loaded && "preview" in loaded && loaded.preview;
  return (
    <>
      <WorkspaceLoadFeedback
        loaded={loaded}
        retry={() => {
          setResult(null);
          setAttempt((value) => value + 1);
        }}
      />
      {preview && <DirectoryEntries preview={preview} {...actions} />}
    </>
  );
}

function DirectoryBranch({ path, ...actions }: TreeActions & { path: string }): JSX.Element {
  const [open, setOpen] = useState(() => actions.expanded.has(path));
  const [visited, setVisited] = useState(open);
  const Icon = open ? FolderOpenIcon : FolderIcon;
  const current = path === actions.selectedDirectoryPath;
  return (
    <Collapsible
      asChild
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          actions.expanded.add(path);
          setVisited(true);
        } else {
          actions.expanded.delete(path);
        }
      }}
    >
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
        <CollapsibleContent keepMounted={visited} className="ms-2 border-s border-border/65 ps-1.5">
          {visited && <WorkspaceDirectoryTree path={path} {...actions} />}
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}

function DirectoryEntries({
  preview,
  ...actions
}: TreeActions & {
  preview: WorkspaceDirectoryPreview;
}): JSX.Element {
  const locale = useLocale();
  return (
    <ul>
      {preview.entries.map((entry) => {
        if (entry.kind === "directory") {
          return <DirectoryBranch key={entry.path} path={entry.path} {...actions} />;
        }
        const current = entry.path === actions.selectedPath;
        const highlighted = current && !actions.selectedDirectoryPath;
        return (
          <li key={entry.path} className="min-w-0">
            <Button
              variant={highlighted ? "secondary" : "ghost"}
              size="sm"
              className={TREE_ROW + " ps-7 pe-1.5 disabled:opacity-100"}
              title={entry.path}
              aria-current={highlighted || undefined}
              data-workspace-breadcrumb-current={
                highlighted && actions.disableCurrentFile ? "" : undefined
              }
              disabled={current && actions.disableCurrentFile}
              data-reference-entry={entry.path}
              onClick={(event) => actions.onOpenFile(entry.path, event.currentTarget)}
            >
              <WorkspaceEntryIcon path={entry.path} />
              <span className="truncate">{referenceName(entry.path)}</span>
            </Button>
          </li>
        );
      })}
      {preview.entries.length === 0 && !preview.truncated && (
        <li className="px-2 py-2 text-xs text-muted-foreground">{t("空文件夹", locale)}</li>
      )}
      {preview.truncated && (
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
  workingDirectory,
  onOpenFile,
  selectedPath,
}: WorkspaceTreeActions & {
  compact: boolean;
  hidden: boolean;
  filterRef: Ref<HTMLInputElement>;
  state: WorkspaceFileTreeState;
  id: string;
  selectedPath?: string;
}): JSX.Element {
  const locale = useLocale();
  const title = referenceName(workingDirectory);
  const [query, setQuery] = useState(state.filter);
  const filter = query.trim();
  const search = useWorkspaceSearch(workingDirectory, !hidden && filter ? filter : null);
  const viewport = useRef<HTMLDivElement>(null);
  const contents = useRef<HTMLDivElement>(null);
  const didRestore = useRef(false);
  const filterLabel = t("筛选文件", locale);
  const results = search.entries.filter(({ kind }) => kind === "file");

  useLayoutEffect(() => {
    if (hidden || !viewport.current || !contents.current || didRestore.current) return;
    const scroll = viewport.current;
    const target = state.scrollTop;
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
      <div className="shrink-0 border-b border-border/65 px-2 py-2">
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
            onChange={(event) => {
              state.filter = event.currentTarget.value;
              setQuery(state.filter);
            }}
          />
        </InputGroup>
      </div>
      <div
        ref={viewport}
        hidden={Boolean(filter)}
        onScroll={(event) => {
          if (didRestore.current) state.scrollTop = event.currentTarget.scrollTop;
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
            selectedPath={selectedPath}
            expanded={state.expanded}
          />
        </div>
      </div>
      {filter && (
        <div className="min-h-0 flex-1 scrollbar-thin overflow-auto overscroll-contain p-2">
          {search.error ? (
            <p role="alert" className="px-2 py-2 text-xs text-destructive">
              {localizeError(search.error, locale)}
            </p>
          ) : results.length > 0 ? (
            <ul>
              {results.map(({ path, kind }) => (
                <li key={path}>
                  <Button
                    size="sm"
                    variant={path === selectedPath ? "secondary" : "ghost"}
                    title={path}
                    aria-current={path === selectedPath || undefined}
                    data-reference-entry={path}
                    className={TREE_ROW + " px-1.5"}
                    onClick={(event) => onOpenFile(path, event.currentTarget)}
                  >
                    <WorkspaceEntryIcon path={path} kind={kind} />
                    <span className="truncate">{path}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
              {t(search.pending ? "正在搜索文件…" : "没有匹配的文件。请调整关键词。", locale)}
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
