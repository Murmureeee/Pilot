// @env browser
import { FileSearchIcon, SearchIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { useId, useMemo, useRef, useState, type JSX } from "react";

import { IconButton } from "@renderer/components/ui/icon-button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@renderer/components/ui/input-group";
import { t, useLocale } from "@renderer/lib/i18n";
import type { DiffJumpFile } from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";

export function DiffJump({
  files,
  onJump,
}: {
  files: DiffJumpFile[];
  onJump(key: string): void;
}): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const destination = useRef<string | null>(null);
  const listId = useId();
  const label = t("跳转到文件", locale);
  const matches = useMemo(() => {
    if (!open) return [];
    const needle = query.trim().replaceAll("\\", "/").toLowerCase();
    return files
      .filter(({ path }) => path.toLowerCase().includes(needle))
      .map((file) => ({ ...file, name: referenceName(file.path) }))
      .sort(
        (left, right) => left.name.localeCompare(right.name) || left.path.localeCompare(right.path),
      );
  }, [files, open, query]);
  const selected = Math.min(index, matches.length - 1);
  const choose = (key: string): void => {
    destination.current = key;
    setOpen(false);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setQuery("");
          setIndex(0);
        }
        setOpen(next);
      }}
    >
      <Popover.Trigger asChild>
        <IconButton label={label} data-diff-jump disabled={!files.length} className="rounded-full">
          <FileSearchIcon aria-hidden="true" />
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={label}
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 flex max-h-[min(16rem,var(--radix-popover-content-available-height))] w-[min(22.5rem,calc(100vw-1rem))] flex-col rounded-2xl border bg-popover p-1 text-popover-foreground shadow-lg"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            if (!destination.current) return;
            event.preventDefault();
            onJump(destination.current);
            destination.current = null;
          }}
        >
          <InputGroup className="h-7 shrink-0 border-0 bg-transparent shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-1">
            <InputGroupAddon>
              <SearchIcon aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              data-diff-jump-input
              ref={input}
              autoComplete="off"
              aria-label={label}
              placeholder={label}
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Keep typing in the path query while routing selection through active descendants.
              role="combobox"
              aria-autocomplete="list"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={selected < 0 ? undefined : `${listId}-${selected}`}
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setIndex(0);
                document.getElementById(listId)?.scrollTo(0, 0);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || !matches.length) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  choose(matches[selected].key);
                } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const next =
                    (selected + (event.key === "ArrowDown" ? 1 : -1) + matches.length) %
                    matches.length;
                  setIndex(next);
                  document
                    .getElementById(`${listId}-${next}`)
                    ?.scrollIntoView({ block: "nearest" });
                }
              }}
            />
          </InputGroup>
          <div
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- This filtered popup shares keyboard focus with the jump field and renders two path columns.
            role="listbox"
            id={listId}
            aria-label={label}
            className="min-h-0 scrollbar-thin overflow-y-auto overscroll-contain"
          >
            {matches.map(({ key, path, name, detail }, position) => (
              <button
                key={key}
                id={`${listId}-${position}`}
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Each match is activated by click or Enter in the jump field and includes a path and detail.
                role="option"
                type="button"
                tabIndex={-1}
                aria-selected={selected === position}
                title={path}
                onPointerMove={() => setIndex(position)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(key)}
                className="flex h-7 w-full items-center justify-between gap-3 rounded-xl px-2 text-left text-[13px] aria-selected:bg-accent"
              >
                <bdi className="min-w-0 truncate">{name}</bdi>
                <span className="flex max-w-[48%] shrink-0 gap-1 text-xs text-muted-foreground">
                  <bdi dir="rtl" className="min-w-0 truncate">
                    <bdi dir="ltr">{path.slice(0, -name.length).replace(/\/$/, "")}</bdi>
                  </bdi>
                  {detail && <span className="shrink-0">{detail}</span>}
                </span>
              </button>
            ))}
          </div>
          {!matches.length && (
            <output className="block px-2 py-3 text-xs text-muted-foreground">
              {t("没有匹配的文件", locale)}
            </output>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
