// @env browser
import { SearchIcon } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type JSX, type Ref } from "react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@renderer/components/ui/input-group";
import { useWorkspaceSearch } from "@renderer/hooks/use-workspace-search";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { referenceName } from "@renderer/lib/workspace-links";
import { selectWorkingDirectory, useAgentStore } from "@renderer/stores/agent";
import { openWorkspaceReference } from "@renderer/stores/review";
import type { WorkspaceEntry } from "@shared/contract";

import { WorkspaceEntryIcon } from "./workspace-entry-icon";
import { WorkspaceSearchStatus } from "./workspace-search-status";

interface ReviewFileSearchProps {
  composerId: string;
  workingDirectory: string | null;
  focusRef: Ref<HTMLInputElement>;
  onCancel(): void;
  onOpenPreview(address: string): void;
}

function FileSearch({
  composerId,
  workingDirectory,
  focusRef,
  onCancel,
  onOpenPreview,
}: ReviewFileSearchProps): JSX.Element {
  const locale = useLocale();
  const label = t("搜索文件或输入 URL", locale);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState<number>();
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState("");
  const needle = query.trim();
  const isUrl = /^(?:https?:|[a-z][a-z\d+.-]*:\/\/)/i.test(needle);
  const search = editing && !isUrl && Boolean(needle);
  const result = useWorkspaceSearch(composerId, workingDirectory, search ? needle : null);
  const { entries, pending, error } = result;
  const hasMoreAction = Boolean(result.canLoadMore || error);
  const optionCount = entries.length + Number(hasMoreAction);
  const showOptions = search && optionCount > 0;
  const optionId =
    selection === undefined || selection >= optionCount ? undefined : listId + "-" + selection;
  const loadMoreLabel = t(error ? "重试" : result.paging ? "加载中…" : "加载更多", locale);

  function loadMore(): void {
    if (result.paging) return;
    if (error) result.retry();
    else result.loadMore();
  }

  function cancelRequest(): void {
    request.current++;
    setOpening(false);
  }

  function reset(): void {
    cancelRequest();
    setQuery("");
    setSelection(undefined);
    setOpenError("");
  }

  function openEntry(entry: WorkspaceEntry): void {
    const agent = useAgentStore.getState();
    if (agent.composerId !== composerId || selectWorkingDirectory(agent) !== workingDirectory)
      return;
    reset();
    void openWorkspaceReference(entry, workingDirectory ?? undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!isUrl) {
      const entry = entries[selection ?? 0];
      if (entry) openEntry(entry);
      else if (hasMoreAction) loadMore();
      return;
    }
    if (opening) return;
    const form = event.currentTarget;
    const current = ++request.current;
    const isCurrent = (): boolean => {
      const agent = useAgentStore.getState();
      return (
        current === request.current &&
        form.isConnected &&
        !form.closest('[hidden], [inert], [role="tabpanel"][data-state="inactive"]') &&
        agent.composerId === composerId &&
        selectWorkingDirectory(agent) === workingDirectory
      );
    };
    setOpening(true);
    setOpenError("");
    try {
      const address = await window.pi.preparePagePreview(needle);
      if (!isCurrent()) return;
      reset();
      onOpenPreview(address);
    } catch (cause) {
      if (isCurrent()) setOpenError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (current === request.current) setOpening(false);
    }
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape and arrow navigation work across the query and result controls as one search.
    <form
      className="grid min-w-0 gap-1.5"
      onSubmit={(event) => void submit(event)}
      onFocus={() => setEditing(true)}
      onBlur={(event) => {
        if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) return;
        cancelRequest();
        setEditing(false);
        setSelection(undefined);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          reset();
          onCancel();
        }
        if (!showOptions || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
        event.preventDefault();
        const direction = event.key === "ArrowDown" ? 1 : -1;
        const next =
          ((selection ?? (direction === 1 ? -1 : 0)) + direction + optionCount) % optionCount;
        setSelection(next);
        list.current?.children[next]?.scrollIntoView({ block: "nearest" });
      }}
    >
      <InputGroup>
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          ref={focusRef}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The editable path or URL controls an asynchronous file and folder popup.
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={showOptions}
          aria-controls={showOptions ? listId : undefined}
          aria-activedescendant={showOptions ? optionId : undefined}
          aria-invalid={Boolean(openError)}
          aria-describedby={openError ? listId + "-error" : undefined}
          placeholder={label}
          autoComplete="off"
          spellCheck={false}
          maxLength={2048}
          value={query}
          onChange={(event) => {
            cancelRequest();
            setQuery(event.target.value);
            setSelection(undefined);
            setOpenError("");
          }}
        />
        {isUrl && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton type="submit" disabled={opening}>
              {t("打开页面", locale)}
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
      {showOptions && (
        <div
          ref={list}
          id={listId}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The query retains focus while navigating file rows and the load-more row.
          role="listbox"
          aria-label={t("文件搜索结果", locale)}
          className="grid max-h-48 min-w-0 content-start gap-0.5 overflow-auto overscroll-contain rounded-md border p-1 text-xs"
        >
          {entries.map((entry, index) => (
            <button
              type="button"
              key={entry.path}
              id={listId + "-" + index}
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Each path includes its icon and directory and can be selected with Enter in the query.
              role="option"
              tabIndex={-1}
              aria-selected={index === selection}
              title={entry.path}
              className="flex min-w-0 cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-start hover:bg-muted aria-selected:bg-accent aria-selected:text-accent-foreground"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => openEntry(entry)}
            >
              <WorkspaceEntryIcon path={entry.path} kind={entry.kind} className="size-3.5" />
              <span className="min-w-0 flex-1 truncate">{referenceName(entry.path)}</span>
              {entry.path.includes("/") && (
                <span className="max-w-1/2 truncate text-muted-foreground">{entry.path}</span>
              )}
            </button>
          ))}
          {hasMoreAction && (
            <button
              type="button"
              id={listId + "-" + entries.length}
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Load more is reachable by the same arrows as file matches while typing.
              role="option"
              tabIndex={-1}
              aria-selected={selection === entries.length}
              aria-disabled={result.paging || undefined}
              data-workspace-search-more
              className="min-w-0 cursor-pointer rounded-sm px-2 py-1.5 text-start text-muted-foreground hover:bg-muted aria-selected:bg-accent aria-selected:text-accent-foreground"
              onMouseDown={(event) => event.preventDefault()}
              onClick={loadMore}
            >
              {loadMoreLabel}
            </button>
          )}
        </div>
      )}
      {result.page && <WorkspaceSearchStatus page={result.page} />}
      {openError && (
        <p id={listId + "-error"} role="alert" className="text-xs text-destructive">
          {localizeError(openError, locale)}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
      {search && !error && !showOptions && (
        <output className="block text-xs text-muted-foreground">
          {t(
            !workingDirectory
              ? "请先选择工作目录。"
              : pending
                ? "正在搜索文件…"
                : "没有匹配的文件。请调整关键词。",
            locale,
          )}
        </output>
      )}
    </form>
  );
}

export function ReviewFileSearch(props: ReviewFileSearchProps): JSX.Element {
  return <FileSearch key={JSON.stringify([props.composerId, props.workingDirectory])} {...props} />;
}
