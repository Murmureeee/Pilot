// @env browser
import { ChevronRightIcon, FileTextIcon, FolderIcon } from "lucide-react";
import { useEffect, useState, type JSX, type RefObject } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type {
  WorkspaceDirectoryLoad,
  WorkspaceDirectoryPreview,
  WorkspaceTreeActions,
} from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";

import { ReviewObjectHeader } from "./review-object-header";

const TREE_ROW = "h-7 w-full min-w-0 justify-start gap-1.5 font-normal";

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

function WorkspaceDirectory({
  path,
  workingDirectory,
  onOpenFile,
}: WorkspaceTreeActions & { path: string }): JSX.Element {
  const [loaded, setLoaded] = useState<WorkspaceDirectoryLoad | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let obsolete = false;
    void window.pi.previewWorkspaceReference({ path, workingDirectory }).then(
      (preview) => {
        if (obsolete) return;
        setLoaded(
          preview.kind === "directory"
            ? { preview }
            : { error: "无法预览该工作目录中的文件或文件夹。" },
        );
      },
      (error: unknown) => {
        if (!obsolete) setLoaded({ error: error instanceof Error ? error.message : String(error) });
      },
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
          setLoaded(null);
          setAttempt((value) => value + 1);
        }}
      />
      {preview && (
        <DirectoryEntries
          preview={preview}
          workingDirectory={workingDirectory}
          onOpenFile={onOpenFile}
        />
      )}
    </>
  );
}

function DirectoryBranch({
  path,
  workingDirectory,
  onOpenFile,
}: WorkspaceTreeActions & { path: string }): JSX.Element {
  const [visited, setVisited] = useState(false);
  return (
    <Collapsible asChild onOpenChange={(open) => open && setVisited(true)}>
      <li className="min-w-0">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className={TREE_ROW + " group px-1.5"} title={path}>
            <ChevronRightIcon
              aria-hidden="true"
              className="text-muted-foreground group-data-[state=open]:rotate-90"
            />
            <FolderIcon aria-hidden="true" className="text-muted-foreground" />
            <span className="truncate">{referenceName(path)}</span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted={visited} className="ms-2 border-s border-border/65 ps-1.5">
          {visited && (
            <WorkspaceDirectory
              path={path}
              workingDirectory={workingDirectory}
              onOpenFile={onOpenFile}
            />
          )}
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}

function DirectoryEntries({
  preview,
  workingDirectory,
  onOpenFile,
}: WorkspaceTreeActions & {
  preview: WorkspaceDirectoryPreview;
}): JSX.Element {
  const locale = useLocale();
  return (
    <ul>
      {preview.entries.map((entry) =>
        entry.kind === "directory" ? (
          <DirectoryBranch
            key={entry.path}
            path={entry.path}
            workingDirectory={workingDirectory}
            onOpenFile={onOpenFile}
          />
        ) : (
          <li key={entry.path} className="min-w-0">
            <Button
              variant="ghost"
              size="sm"
              className={TREE_ROW + " ps-7 pe-1.5"}
              title={entry.path}
              data-reference-entry={entry.path}
              onClick={(event) => onOpenFile(entry.path, event.currentTarget)}
            >
              <FileTextIcon aria-hidden="true" className="text-muted-foreground" />
              <span className="truncate">{referenceName(entry.path)}</span>
            </Button>
          </li>
        ),
      )}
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
  hidden,
  heading,
  workingDirectory,
  onOpenFile,
}: WorkspaceTreeActions & {
  hidden: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
}): JSX.Element {
  const locale = useLocale();
  const title = referenceName(workingDirectory);
  return (
    <div hidden={hidden} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ReviewObjectHeader className="flex items-center gap-2">
        <h2
          ref={heading}
          tabIndex={-1}
          title={workingDirectory}
          aria-label={t("文件树", locale) + " " + title}
          className="flex min-w-0 items-center gap-2 text-[13px] font-medium"
        >
          <FolderIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{title}</span>
        </h2>
      </ReviewObjectHeader>
      <div className="min-h-0 flex-1 [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] overflow-auto overscroll-contain px-2 py-2">
        <WorkspaceDirectory path="." workingDirectory={workingDirectory} onOpenFile={onOpenFile} />
      </div>
    </div>
  );
}
