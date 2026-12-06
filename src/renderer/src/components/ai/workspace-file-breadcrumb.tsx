// @env browser
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { t, useLocale } from "@renderer/lib/i18n";
import { referenceName } from "@renderer/lib/workspace-links";

import { WorkspaceEntryIcon } from "./workspace-entry-icon";
import { WorkspaceDirectoryTree } from "./workspace-file-tree";

interface BreadcrumbSegment {
  name: string;
  path: string;
  listing: string;
  expanded?: string;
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
  const [openSegment, setOpenSegment] = useState<string>();
  const relative = path.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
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
  const middle = segments.slice(0, -1);
  const file = segments.at(-1)!;

  function renderSegment(
    segment: BreadcrumbSegment,
    placement: "root" | "middle" | "file",
  ): JSX.Element {
    const isFile = placement === "file";
    const current = openSegment === segment.path;
    return (
      <Popover.Root
        key={segment.path}
        open={current}
        onOpenChange={(open) =>
          setOpenSegment((active) =>
            open ? segment.path : active === segment.path ? undefined : active,
          )
        }
      >
        <Popover.Trigger asChild>
          <Button
            size="xs"
            variant="ghost"
            title={isFile ? path : placement === "root" ? workingDirectory : segment.path}
            aria-current={isFile ? "location" : undefined}
            data-workspace-breadcrumb-segment={segment.path}
            className={cn(
              "min-w-0 justify-start rounded-full px-1.5 focus-visible:ring-inset",
              placement === "root" && "max-w-[35%] text-muted-foreground",
              placement === "middle" && "shrink-0 text-muted-foreground",
              isFile && "shrink font-medium",
            )}
          >
            {isFile && <WorkspaceEntryIcon path={path} className="size-3.5" />}
            <span dir="auto" className="truncate">
              {segment.name}
            </span>
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={5}
            collisionPadding={8}
            aria-label={t("浏览 {0}", locale, [segment.name])}
            data-workspace-breadcrumb-popover={segment.listing}
            className="z-50 max-h-[min(23rem,var(--radix-popover-content-available-height))] w-72 max-w-[calc(100vw-1rem)] scrollbar-thin overflow-auto overscroll-contain rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg outline-none"
          >
            <BreadcrumbListing
              segment={segment}
              workingDirectory={workingDirectory}
              currentPath={safePath ? relative : undefined}
              onOpenFile={(nextPath) => {
                setOpenSegment(undefined);
                onOpenFile(nextPath);
              }}
            />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    );
  }

  const separator = (
    <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
  );
  return (
    <nav
      aria-label={t("文件路径", locale)}
      data-workspace-file-breadcrumb
      className="flex max-w-full min-w-0 items-center gap-0.5 rounded-full border border-border bg-background px-0.5"
    >
      {renderSegment(root, "root")}
      {separator}
      {middle.length > 0 && (
        <div className="flex max-w-2/5 min-w-0 [scrollbar-width:none] items-center gap-0.5 overflow-x-auto">
          {middle.map((segment) => (
            <div key={segment.path} className="flex shrink-0 items-center gap-0.5">
              {renderSegment(segment, "middle")}
              {separator}
            </div>
          ))}
        </div>
      )}
      {renderSegment(file, "file")}
    </nav>
  );
}
