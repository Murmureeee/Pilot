// @env browser
import { cn } from "cn";
import { Popover } from "radix-ui";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type RefObject,
} from "react";

import { Button, buttonVariants } from "@renderer/components/ui/button";
import { t, useLocale } from "@renderer/lib/i18n";
import { referenceName } from "@renderer/lib/workspace-links";

import { WorkspaceDirectoryTree } from "./workspace-file-tree";

const OVERFLOW = Symbol("breadcrumb-overflow");
const PILL_CLASS =
  "flex w-fit max-w-full min-w-0 items-center rounded-full border border-border bg-background px-1.5";
const SEGMENT_CLASS = "min-w-0 justify-start rounded-full border-0 px-0.5 focus-visible:ring-inset";

interface BreadcrumbSegment {
  name: string;
  path: string;
  listing: string;
  expanded?: string;
}

function Separator({ measure = false }: { measure?: boolean }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-workspace-breadcrumb-separator={measure ? undefined : ""}
      className="shrink-0 px-0.5 text-xs text-muted-foreground"
    >
      /
    </span>
  );
}

function BreadcrumbListing({
  segment,
  workingDirectory,
  currentPath,
  viewport: viewportRef,
  onOpenFile,
}: {
  segment: BreadcrumbSegment;
  workingDirectory: string;
  currentPath?: string;
  viewport: RefObject<HTMLDivElement | null>;
  onOpenFile(path: string): void;
}): JSX.Element {
  const [expanded, setExpanded] = useState(
    () => new Set(segment.expanded ? [segment.expanded] : []),
  );
  const parent = currentPath?.slice(0, currentPath.lastIndexOf("/")) || ".";
  const revealCurrent = Boolean(segment.expanded || (currentPath && parent === segment.listing));

  useEffect(() => {
    const container = viewportRef.current;
    if (!container || !revealCurrent) return;
    const reveal = (): void => {
      const row = container.querySelector<HTMLElement>("[data-workspace-breadcrumb-current]");
      if (
        !row?.getClientRects().length ||
        !Number.isFinite(parseFloat(getComputedStyle(container).maxHeight))
      )
        return;
      const bounds = container.getBoundingClientRect();
      const top = bounds.top + container.clientTop;
      const bottom = top + container.clientHeight;
      const target = row.getBoundingClientRect();
      if (target.top < top) container.scrollTop += target.top - top;
      else if (target.bottom > bottom) container.scrollTop += target.bottom - bottom;
      stop();
    };
    const rows = new MutationObserver(reveal);
    const size = new ResizeObserver(reveal);
    const stop = (): void => {
      rows.disconnect();
      size.disconnect();
    };
    rows.observe(container, { childList: true, subtree: true });
    size.observe(container);
    reveal();
    return stop;
  }, [revealCurrent, viewportRef]);

  return (
    <WorkspaceDirectoryTree
      path={segment.listing}
      workingDirectory={workingDirectory}
      selectedPath={currentPath}
      selectedDirectoryPath={segment.expanded}
      disableCurrentFile
      expanded={expanded}
      onDirectoryChange={(path, open) => {
        const next = new Set(expanded);
        if (open) next.add(path);
        else next.delete(path);
        setExpanded(next);
      }}
      onOpenFile={onOpenFile}
    />
  );
}

export function WorkspaceFileBreadcrumb({
  path,
  workingDirectory,
  onOpenFile,
}: {
  path: string;
  workingDirectory: string;
  onOpenFile(path: string): void;
}): JSX.Element {
  const locale = useLocale();
  const available = useRef<HTMLDivElement>(null);
  const measurements = useRef<HTMLDivElement>(null);
  const breadcrumb = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(true);
  const contentId = useId();
  const [hiddenCount, setHiddenCount] = useState(0);
  const [openSegment, setOpenSegment] = useState<string | typeof OVERFLOW>();
  const [overflowPick, setOverflowPick] = useState<BreadcrumbSegment>();
  const relative = path.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  const { root, middle, file, safePath } = useMemo(() => {
    const parts = relative.split("/");
    const validPath =
      !/^(?:\/|[a-z]:)/i.test(relative) &&
      parts.every((part) => part.length > 0 && part !== "." && part !== "..");
    const base: BreadcrumbSegment = {
      name: referenceName(workingDirectory),
      path: ".",
      listing: ".",
    };
    const names = validPath ? parts : [referenceName(path)];
    const segments: BreadcrumbSegment[] = [];
    for (const [index, name] of names.entries()) {
      const listing = segments.at(-1)?.path ?? ".";
      const segmentPath = listing === "." ? name : listing + "/" + name;
      segments.push({
        name,
        path: segmentPath,
        listing,
        expanded: index < names.length - 1 ? segmentPath : undefined,
      });
    }
    return {
      root: base,
      middle: segments.slice(0, -1),
      file: segments.at(-1)!,
      safePath: validPath,
    };
  }, [relative, path, workingDirectory]);

  useLayoutEffect(() => {
    const host = available.current;
    const sizes = measurements.current;
    if (!host || !sizes || !middle.length) return;
    const update = (): void => {
      const width = host.getBoundingClientRect().width;
      if (!width) return;
      const [overflow, ...directoryWidths] = [...sizes.children].map(
        (element) => element.getBoundingClientRect().width,
      );
      const full = sizes.getBoundingClientRect().width - overflow;
      let count = 0;
      if (full > width) {
        // Leave room for the overflow trigger before choosing which directories fit.
        let shown = full + overflow;
        while (shown > width && count < directoryWidths.length) {
          shown -= directoryWidths[count];
          count += 1;
        }
      }
      setHiddenCount(count);
      setOpenSegment((active) => {
        if (active === OVERFLOW && count === 0) return undefined;
        return middle.slice(0, count).some((segment) => segment.path === active)
          ? undefined
          : active;
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(host);
    observer.observe(sizes);
    return () => observer.disconnect();
  }, [middle]);

  const overflowLabel = t("隐藏的路径段", locale);
  const listing =
    openSegment === OVERFLOW
      ? overflowPick
      : [root, ...middle, file].find((segment) => segment.path === openSegment);

  useLayoutEffect(() => {
    if (openSegment === undefined || !content.current) return;
    content.current.scrollTop = 0;
    content.current.focus({ preventScroll: true });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Picking a hidden breadcrumb replaces the contents of the same open popover.
  }, [openSegment, overflowPick]);

  function renderSegment(
    segment: BreadcrumbSegment | undefined,
    placement: "root" | "middle" | "file" | "overflow",
  ): JSX.Element {
    const isFile = placement === "file";
    const key = segment?.path ?? OVERFLOW;
    const current = openSegment === key;
    return (
      <Button
        size="xs"
        variant="ghost"
        title={
          isFile ? path : placement === "root" ? workingDirectory : (segment?.path ?? overflowLabel)
        }
        aria-label={segment ? undefined : overflowLabel}
        aria-current={isFile ? "location" : undefined}
        aria-haspopup="dialog"
        aria-expanded={current}
        aria-controls={current ? contentId : undefined}
        data-workspace-breadcrumb-segment={segment?.path}
        data-workspace-breadcrumb-overflow={segment ? undefined : ""}
        className={cn(
          SEGMENT_CLASS,
          isFile ? "shrink font-medium" : "text-muted-foreground",
          placement === "root" && "shrink-2",
        )}
        onClick={(event) => {
          anchor.current = event.currentTarget;
          restoreFocus.current = true;
          if (current) {
            setOpenSegment(undefined);
            return;
          }
          setOverflowPick(undefined);
          setOpenSegment(key);
        }}
      >
        <span dir="auto" className="truncate">
          {segment?.name ?? "…"}
        </span>
      </Button>
    );
  }

  const measureSegment = cn(buttonVariants({ size: "xs", variant: "ghost" }), SEGMENT_CLASS);
  return (
    <div ref={available} className="relative w-full min-w-0">
      {middle.length > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none invisible absolute inset-0 overflow-hidden"
        >
          <div ref={measurements} className={cn(PILL_CLASS, "absolute w-max max-w-none")}>
            <span className="flex items-center">
              <span className={measureSegment}>…</span>
              <Separator measure />
            </span>
            {middle.map((segment) => (
              <span key={segment.path} className="flex items-center">
                <span className={measureSegment}>{segment.name}</span>
                <Separator measure />
              </span>
            ))}
            <span className={measureSegment}>{root.name}</span>
            <Separator measure />
            <span className={cn(measureSegment, "font-medium")}>{file.name}</span>
          </div>
        </div>
      )}
      <Popover.Root
        open={openSegment !== undefined}
        onOpenChange={(open) => {
          if (!open) setOpenSegment(undefined);
        }}
      >
        <Popover.Anchor virtualRef={anchor} />
        <nav
          ref={breadcrumb}
          aria-label={t("文件路径", locale)}
          data-workspace-file-breadcrumb
          className={PILL_CLASS}
        >
          {renderSegment(root, "root")}
          <Separator />
          {hiddenCount > 0 && (
            <>
              {renderSegment(undefined, "overflow")}
              <Separator />
            </>
          )}
          {middle.slice(hiddenCount).map((segment) => (
            <span key={segment.path} className="flex shrink-0 items-center">
              {renderSegment(segment, "middle")}
              <Separator />
            </span>
          ))}
          {renderSegment(file, "file")}
        </nav>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={5}
            collisionPadding={8}
            id={contentId}
            ref={content}
            tabIndex={-1}
            aria-label={listing ? t("浏览 {0}", locale, [listing.name]) : overflowLabel}
            data-workspace-breadcrumb-popover={listing?.listing}
            className="z-50 max-h-[min(23rem,var(--radix-popover-content-available-height))] w-72 max-w-[calc(100vw-1rem)] scrollbar-thin overflow-auto overscroll-contain rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg outline-none"
            onInteractOutside={(event) => {
              const target = event.target;
              if (
                target instanceof Element &&
                breadcrumb.current?.contains(target) &&
                target.closest("button")
              ) {
                event.preventDefault();
              } else {
                restoreFocus.current = false;
              }
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (restoreFocus.current) anchor.current?.focus({ preventScroll: true });
            }}
          >
            {listing ? (
              <BreadcrumbListing
                key={listing.path}
                segment={listing}
                workingDirectory={workingDirectory}
                currentPath={safePath ? relative : undefined}
                viewport={content}
                onOpenFile={(nextPath) => {
                  setOpenSegment(undefined);
                  onOpenFile(nextPath);
                }}
              />
            ) : (
              <ul data-workspace-breadcrumb-overflow-list>
                {middle.slice(0, hiddenCount).map((hidden) => (
                  <li key={hidden.path}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full justify-start"
                      title={hidden.path}
                      data-workspace-breadcrumb-segment={hidden.path}
                      onClick={() => setOverflowPick(hidden)}
                    >
                      <span className="truncate">{hidden.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
