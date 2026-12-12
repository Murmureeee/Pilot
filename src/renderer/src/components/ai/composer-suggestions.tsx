// @env browser
import { cn } from "cn";
import { CheckIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { Fragment, useLayoutEffect, useRef, type JSX, type ReactNode, type RefObject } from "react";

import type { ComposerSuggestion } from "@renderer/lib/types";
import type { WorkspaceSearchPage } from "@shared/contract";

import { WorkspaceSearchStatus } from "./workspace-search-status";

export function ComposerSuggestionPopover({
  anchor,
  children,
}: {
  anchor: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}): JSX.Element {
  return (
    <Popover.Root open>
      <Popover.Anchor virtualRef={anchor} />
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={7}
          avoidCollisions={false}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          role="presentation"
          data-composer-suggestions
          className="z-50 w-(--radix-popover-trigger-width) overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function ComposerSuggestions({
  id,
  label,
  options,
  onSelect,
  activeIndex,
  setActiveIndex,
  feedback,
  error,
  workspacePage,
  inlineDetails = false,
}: {
  id: string;
  label: string;
  options: readonly ComposerSuggestion[];
  onSelect(action: ComposerSuggestion["action"]): void;
  activeIndex: number;
  setActiveIndex(index: number): void;
  feedback: string;
  error?: string;
  workspacePage?: WorkspaceSearchPage;
  inlineDetails?: boolean;
}): JSX.Element {
  const active = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const activeId = options[activeIndex]?.id;
  useLayoutEffect(() => {
    if (activeIndex < 0 || activeId === undefined || !active.current || !list.current) return;
    const row = active.current.getBoundingClientRect();
    const viewport = list.current.getBoundingClientRect();
    list.current.scrollTop +=
      row.top < viewport.top ? row.top - viewport.top : Math.max(0, row.bottom - viewport.bottom);
  }, [activeIndex, activeId]);

  return (
    <div
      ref={list}
      className="max-h-[min(21rem,50dvh,calc(var(--radix-popover-content-available-height,100dvh)-2px))] overflow-y-auto overscroll-contain p-1"
    >
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The editor retains focus while its active descendant moves through mixed file and command suggestions. */}
      <div id={id} role="listbox" aria-label={label}>
        {options.map(
          (
            {
              id: key,
              label: name,
              detail,
              group,
              shortcut,
              icon,
              attached,
              pagination,
              disabled,
              action,
            },
            index,
          ) => (
            <Fragment key={key}>
              {group && options[index - 1]?.group !== group && (
                <div
                  aria-hidden="true"
                  className="px-2.5 pt-1.5 pb-0.5 text-xs leading-4 text-muted-foreground"
                >
                  {group}
                </div>
              )}
              <div
                id={id + "-" + index}
                ref={index === activeIndex ? active : undefined}
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Reference suggestions need an icon, a path and keyboard selection from the editor.
                role="option"
                tabIndex={-1}
                aria-selected={index === activeIndex}
                aria-disabled={disabled || undefined}
                aria-describedby={group ? id + "-group-" + index : undefined}
                data-workspace-search-more={pagination || undefined}
                className={cn(
                  "flex min-h-7 cursor-pointer gap-2 rounded-md px-2.5 py-1 text-[13px] leading-5",
                  inlineDetails ? "items-center" : "items-start",
                  index === activeIndex && "bg-accent",
                )}
                onMouseMove={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={disabled ? undefined : () => onSelect(action)}
                onKeyDown={(event) => {
                  if (disabled || (event.key !== "Enter" && event.key !== " ")) return;
                  event.preventDefault();
                  onSelect(action);
                }}
              >
                {group && (
                  <span hidden id={id + "-group-" + index}>
                    {group}
                  </span>
                )}
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground [&>svg]:size-full",
                    !inlineDetails && "mt-0.5",
                  )}
                >
                  {icon}
                </span>
                <span
                  className={cn(
                    "flex min-w-0 flex-1",
                    inlineDetails ? "items-baseline gap-2" : "flex-col gap-0.5",
                  )}
                >
                  <span
                    data-composer-suggestion-label
                    className={cn("min-w-0 truncate", inlineDetails && detail && "max-w-[60%]")}
                    title={name}
                  >
                    {name}
                  </span>
                  {detail && (
                    <span
                      data-composer-suggestion-detail
                      className={cn(
                        "text-muted-foreground",
                        inlineDetails
                          ? "min-w-0 flex-1 truncate"
                          : "line-clamp-2 text-xs wrap-anywhere",
                      )}
                      title={detail}
                    >
                      {detail}
                    </span>
                  )}
                </span>
                {shortcut && (
                  <kbd
                    title={shortcut}
                    className={cn(
                      "shrink-0 truncate font-mono text-[11px] text-muted-foreground",
                      inlineDetails ? "max-w-[28%]" : "max-w-[32%]",
                    )}
                  >
                    {shortcut}
                  </kbd>
                )}
                {attached && (
                  <CheckIcon
                    aria-hidden="true"
                    className={cn("size-3.5 shrink-0", !inlineDetails && "mt-0.5")}
                  />
                )}
              </div>
            </Fragment>
          ),
        )}
      </div>
      {workspacePage && (
        <div className="px-2.5 py-1">
          <WorkspaceSearchStatus page={workspacePage} />
        </div>
      )}
      {error && (
        <p role="alert" className="px-2.5 py-1.5 text-xs wrap-anywhere text-destructive">
          {error}
        </p>
      )}
      {!error && options.length === 0 && (
        <output className="block px-2.5 py-1.5 text-xs wrap-anywhere text-muted-foreground">
          {feedback}
        </output>
      )}
    </div>
  );
}
