// @env browser
import { cn } from "cn";
import { Popover } from "radix-ui";
import { useLayoutEffect, useMemo, useRef, useState, type JSX } from "react";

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
  onOpenFile,
}: {
  segment: BreadcrumbSegment;
  workingDirectory: string;
  currentPath?: string;
  onOpenFile(path: string): void;
}): JSX.Element {
  const [expanded] = useState(() => new Set(segment.expanded ? [segment.expanded] : []));
  return (
    <WorkspaceDirectoryTree
      path={segment.listing}
      workingDirectory={workingDirectory}
      selectedPath={currentPath}
      disableCurrentFile
      expanded={expanded}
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
  const overflowContent = useRef<HTMLDivElement>(null);
  const [hiddenCount, setHiddenCount] = useState(0);
  const [openSegment, setOpenSegment] = useState<string | typeof OVERFLOW>();
  const [overflowPick, setOverflowPick] = useState<BreadcrumbSegment>();
  const relative = path.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  const { root, middle, file, safePath } = useMemo(() => {
    const parts = relative.split("/");
    const safePath =
      !/^(?:\/|[a-z]:)/i.test(relative) &&
      parts.every((part) => part.length > 0 && part !== "." && part !== "..");
    const root: BreadcrumbSegment = {
      name: referenceName(workingDirectory),
      path: ".",
      listing: ".",
    };
    let parent = ".";
    const segments = (safePath ? parts : [referenceName(path)]).map((name, index, names) => {
      const listing = parent;
      const segmentPath = parent === "." ? name : parent + "/" + name;
      parent = segmentPath;
      return {
        name,
        path: segmentPath,
        listing,
        expanded: index < names.length - 1 ? segmentPath : undefined,
      };
    });
    return { root, middle: segments.slice(0, -1), file: segments.at(-1)!, safePath };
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

  useLayoutEffect(() => {
    if (openSegment === OVERFLOW && overflowPick) overflowContent.current?.focus();
  }, [openSegment, overflowPick]);

  const overflowLabel = t("隐藏的路径段", locale);

  function renderSegment(
    segment: BreadcrumbSegment | undefined,
    placement: "root" | "middle" | "file" | "overflow",
  ): JSX.Element {
    const isFile = placement === "file";
    const anchor = segment?.path ?? OVERFLOW;
    const current = openSegment === anchor;
    const listing = segment ?? overflowPick;
    return (
      <Popover.Root
        open={current}
        onOpenChange={(open) => {
          if (open && anchor === OVERFLOW) setOverflowPick(undefined);
          setOpenSegment((active) => (open ? anchor : active === anchor ? undefined : active));
        }}
      >
        <Popover.Trigger asChild>
          <Button
            size="xs"
            variant="ghost"
            title={
              isFile
                ? path
                : placement === "root"
                  ? workingDirectory
                  : (segment?.path ?? overflowLabel)
            }
            aria-label={segment ? undefined : overflowLabel}
            aria-current={isFile ? "location" : undefined}
            data-workspace-breadcrumb-segment={segment?.path}
            data-workspace-breadcrumb-overflow={segment ? undefined : ""}
            className={cn(
              SEGMENT_CLASS,
              isFile ? "shrink font-medium" : "text-muted-foreground",
              placement === "root" && "shrink-[2]",
            )}
          >
            <span dir="auto" className="truncate">
              {segment?.name ?? "…"}
            </span>
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={5}
            collisionPadding={8}
            ref={anchor === OVERFLOW ? overflowContent : undefined}
            tabIndex={-1}
            aria-label={listing ? t("浏览 {0}", locale, [listing.name]) : overflowLabel}
            data-workspace-breadcrumb-popover={listing?.listing}
            className="z-50 max-h-[min(23rem,var(--radix-popover-content-available-height))] w-72 max-w-[calc(100vw-1rem)] scrollbar-thin overflow-auto overscroll-contain rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg outline-none"
          >
            {listing ? (
              <BreadcrumbListing
                key={listing.path}
                segment={listing}
                workingDirectory={workingDirectory}
                currentPath={safePath ? relative : undefined}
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
      <nav aria-label={t("文件路径", locale)} data-workspace-file-breadcrumb className={PILL_CLASS}>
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
    </div>
  );
}
