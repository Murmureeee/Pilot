// @env browser
import { ChevronRightIcon, FolderIcon, FolderOpenIcon } from "lucide-react";
import { useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { fileChangeFolderPaths } from "@renderer/lib/file-changes";
import { referenceName } from "@renderer/lib/workspace-links";
import type { FileChangeSummary, GitChange } from "@shared/contract";

import { DiffStats } from "./diff-stats";
import { WorkspaceEntryIcon } from "./workspace-entry-icon";

interface GitTreeFile {
  path: string;
  summary?: FileChangeSummary["stats"];
}

type GitTreeNode =
  | { kind: "directory"; path: string; children: GitTreeNode[] }
  | { kind: "file"; file: GitTreeFile };

interface GitTreeProps {
  files: readonly GitTreeFile[];
  area: GitChange["area"] | "checkpoint";
  selectedPath?: string;
  filter?: string;
  onActivate(path: string): void;
}

interface GitTreeRowsProps extends Omit<GitTreeProps, "files" | "filter"> {
  nodes: readonly GitTreeNode[];
  filtering: boolean;
  collapsed: ReadonlySet<string>;
  onDirectoryChange(path: string, open: boolean): void;
}

const TREE_ROW = "h-7 w-full min-w-0 justify-start gap-1.5 text-xs font-normal";

function groupFiles(files: readonly GitTreeFile[]): GitTreeNode[] {
  const root: GitTreeNode[] = [];
  const directories = new Map<string, Extract<GitTreeNode, { kind: "directory" }>>();
  for (const file of files) {
    let siblings = root;
    for (const path of fileChangeFolderPaths(file.path)) {
      let directory = directories.get(path);
      if (!directory) {
        directory = { kind: "directory", path, children: [] };
        directories.set(path, directory);
        siblings.push(directory);
      }
      siblings = directory.children;
    }
    siblings.push({ kind: "file", file });
  }
  return root;
}

function GitTreeRows({ nodes, ...props }: GitTreeRowsProps): JSX.Element {
  return (
    <ul>
      {nodes.map((node) => {
        if (node.kind === "directory") {
          return (
            <Collapsible
              key={"directory:" + node.path}
              asChild
              {...(props.filtering
                ? { defaultOpen: true }
                : {
                    open: !props.collapsed.has(node.path),
                    onOpenChange: (open: boolean) => props.onDirectoryChange(node.path, open),
                  })}
            >
              <li className="min-w-0">
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    data-git-tree-directory={node.path}
                    title={node.path}
                    className={
                      TREE_ROW +
                      " group px-1.5 aria-expanded:bg-transparent aria-expanded:hover:bg-muted"
                    }
                  >
                    <ChevronRightIcon
                      aria-hidden="true"
                      className="text-muted-foreground group-data-[state=open]:rotate-90"
                    />
                    <FolderIcon
                      aria-hidden="true"
                      className="text-muted-foreground group-data-[state=open]:hidden"
                    />
                    <FolderOpenIcon
                      aria-hidden="true"
                      className="hidden text-muted-foreground group-data-[state=open]:block"
                    />
                    <span className="truncate">{referenceName(node.path)}</span>
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="ms-2 min-w-0 border-s border-border/65 ps-1.5">
                  <GitTreeRows nodes={node.children} {...props} />
                </CollapsibleContent>
              </li>
            </Collapsible>
          );
        }
        const { path, summary } = node.file;
        const selected = path === props.selectedPath;
        return (
          <li key={"file:" + path} className="min-w-0">
            <Button
              type="button"
              variant={selected ? "secondary" : "ghost"}
              size="sm"
              data-git-tree-file={path}
              data-git-tree-area={props.area}
              title={path}
              aria-current={selected || undefined}
              className={TREE_ROW + " ps-7 pe-1.5"}
              onClick={() => props.onActivate(path)}
            >
              <WorkspaceEntryIcon path={path} />
              <span className="min-w-0 flex-1 truncate text-start">{referenceName(path)}</span>
              {summary && <DiffStats stats={summary} />}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function GitChangesTree({ files, filter, ...props }: GitTreeProps): JSX.Element {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());

  function setDirectoryOpen(path: string, open: boolean): void {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (open) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  return (
    <GitTreeRows
      key={filter}
      nodes={groupFiles(files)}
      collapsed={collapsed}
      filtering={Boolean(filter)}
      onDirectoryChange={setDirectoryOpen}
      {...props}
    />
  );
}
