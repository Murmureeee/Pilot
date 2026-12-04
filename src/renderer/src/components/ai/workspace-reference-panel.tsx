// @env browser
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  AtSignIcon,
  ChevronRightIcon,
  FileTextIcon,
  FolderIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { WorkspaceReferenceLoad, WorkspaceReferenceTab } from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";
import type { PromptMention } from "@shared/contract";

import { ResourceRow } from "./resource-row";
import { ReviewObjectHeader } from "./review-object-header";
import { WorkspaceFileTree } from "./workspace-file-tree";

interface ReferenceTrailEntry {
  reference: WorkspaceReferenceTab;
  entryPath: string;
  scrollTop: number;
}

interface ReferenceTrail {
  root: WorkspaceReferenceTab;
  current: WorkspaceReferenceTab;
  parents: ReferenceTrailEntry[];
  restore?: ReferenceTrailEntry;
}

function FileText({ text, line }: { text: string; line?: number }): JSX.Element {
  const lines = useMemo(() => text.replace(/\r\n?/g, "\n").split("\n"), [text]);
  const numbers = useMemo(() => lines.map((_, index) => index + 1).join("\n"), [lines]);
  const target = line && line <= lines.length ? line - 1 : null;
  return (
    <div className="flex w-max min-w-full items-stretch py-2 font-mono text-xs leading-5">
      <pre
        className="sticky left-0 me-3 shrink-0 border-r bg-background px-2.5 text-right text-muted-foreground select-none"
        aria-hidden="true"
      >
        {numbers}
      </pre>
      <pre className="min-w-0 pr-3">
        <code>
          {target === null ? (
            lines.join("\n")
          ) : (
            <>
              {target > 0 && lines.slice(0, target).join("\n") + "\n"}
              <mark
                className="rounded-xs bg-accent px-0.5 text-foreground"
                data-reference-line={line}
              >
                {lines[target] || " "}
              </mark>
              {target < lines.length - 1 && "\n" + lines.slice(target + 1).join("\n")}
            </>
          )}
        </code>
      </pre>
    </div>
  );
}

function WorkspaceReferencePreviewPanel({
  composerId,
  reference: root,
  active,
  fromTree,
  onBack,
  onAppendFile,
}: {
  composerId: string;
  reference: WorkspaceReferenceTab;
  active: boolean;
  fromTree: boolean;
  onBack(): void;
  onAppendFile?(mention: PromptMention): void;
}): JSX.Element {
  const locale = useLocale();
  const [loaded, setLoaded] = useState<WorkspaceReferenceLoad | null>(null);
  const [retry, setRetry] = useState(0);
  const [savedTrail, setTrail] = useState<ReferenceTrail>();
  const trail = savedTrail?.root === root ? savedTrail : undefined;
  const reference = trail?.current ?? root;
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const lastPreview = useRef<WorkspaceReferenceLoad>(null);
  const { path, line, workingDirectory } = reference;
  const current = loaded?.reference === reference ? loaded : null;
  const preview = current && "preview" in current ? current.preview : null;
  const error = current && "error" in current ? current.error : null;
  const kind = preview?.kind ?? reference.kind;
  const Icon = kind === "directory" ? FolderIcon : FileTextIcon;
  const title = referenceName(path);

  useEffect(() => {
    let active = true;
    void window.pi.previewWorkspaceReference({ path, workingDirectory }).then(
      (preview) => {
        if (active) setLoaded({ reference, preview });
      },
      (error: unknown) => {
        if (active)
          setLoaded({ reference, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [path, reference, retry, workingDirectory]);

  useLayoutEffect(() => {
    const viewport = body.current;
    if (!active || !viewport || !current || lastPreview.current === current) return;
    lastPreview.current = current;
    viewport.scrollTop = trail?.restore?.scrollTop ?? 0;
    viewport.scrollLeft = 0;
    const target = viewport.querySelector("[data-reference-line]");
    if (target)
      viewport.scrollTop =
        target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 24;
    if (trail?.restore) {
      const entry = [
        ...viewport.querySelectorAll<HTMLButtonElement>("[data-reference-entry]"),
      ].find((button) => button.dataset.referenceEntry === trail.restore?.entryPath);
      (entry ?? heading.current)?.focus({ preventScroll: true });
    } else if (trail?.parents.length || fromTree) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [active, current, fromTree, trail]);

  const parent = trail?.parents.at(-1);
  const backLabel = t(parent ? "返回上一级文件夹" : "返回文件树", locale);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ReviewObjectHeader className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={backLabel}
          title={backLabel}
          onClick={() => {
            if (!parent) return onBack();
            setTrail({
              root,
              current: parent.reference,
              parents: trail?.parents.slice(0, -1) ?? [],
              restore: parent,
            });
          }}
        >
          <ArrowLeftIcon aria-hidden="true" />
        </Button>
        <h2
          ref={heading}
          tabIndex={-1}
          title={path}
          className="flex min-w-0 flex-1 items-center gap-2 text-[13px] font-medium"
        >
          <Icon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{title}</span>
        </h2>
        {preview?.kind === "file" && (
          <div className="flex shrink-0 gap-1">
            {onAppendFile && workingDirectory && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("加入消息草稿", locale)}
                title={t("加入消息草稿", locale)}
                onClick={() =>
                  onAppendFile({
                    type: "file",
                    id: preview.path,
                    label: referenceName(preview.path),
                    meta: { workingDirectory },
                  })
                }
              >
                <AtSignIcon aria-hidden="true" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void window.pi
                  .sessionOpenWorkspaceFile(
                    composerId,
                    { path: preview.path, workingDirectory },
                    line,
                  )
                  .catch((error: unknown) => showFeedbackError("无法在编辑器中打开文件。", error))
              }
            >
              <ArrowUpRightIcon data-icon="inline-start" aria-hidden="true" />
              {t("在编辑器中打开", locale)}
            </Button>
          </div>
        )}
      </ReviewObjectHeader>
      <div
        ref={body}
        tabIndex={preview?.kind === "file" && preview.text ? 0 : undefined}
        className="min-h-0 flex-1 [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] overflow-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {!current && (
          <p role="status" className="px-3 py-4 text-xs text-muted-foreground">
            {t("加载中…", locale)}
          </p>
        )}
        {error && (
          <div className="flex flex-col items-start gap-2 px-3 py-4">
            <p role="alert" className="text-xs wrap-anywhere text-destructive">
              {localizeError(error, locale)}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setLoaded(null);
                setRetry((value) => value + 1);
              }}
            >
              {t("重试", locale)}
            </Button>
          </div>
        )}
        {preview?.kind === "file" &&
          (preview.text ? (
            <FileText text={preview.text} line={line} />
          ) : (
            <p className="px-3 py-4 text-xs text-muted-foreground">
              {t(preview.text === null ? "此文件无法在应用内预览。" : "空文件", locale)}
            </p>
          ))}
        {preview?.kind === "directory" && (
          <ul className="px-3">
            {preview.entries.map((entry) => {
              const EntryIcon = entry.kind === "directory" ? FolderIcon : FileTextIcon;
              return (
                <ResourceRow
                  key={entry.path}
                  className="py-1"
                  icon={<EntryIcon />}
                  name={
                    <Button
                      variant="ghost"
                      size="sm"
                      title={entry.path}
                      className="w-full min-w-0 justify-between px-1.5"
                      data-reference-entry={entry.path}
                      onClick={() =>
                        setTrail({
                          root,
                          current: {
                            sessionId: reference.sessionId,
                            workingDirectory,
                            path: entry.path,
                            kind: entry.kind,
                          },
                          parents: [
                            ...(trail?.parents ?? []),
                            {
                              reference,
                              entryPath: entry.path,
                              scrollTop: body.current?.scrollTop ?? 0,
                            },
                          ],
                        })
                      }
                    >
                      <span className="truncate">{referenceName(entry.path)}</span>
                      <ChevronRightIcon aria-hidden="true" className="text-muted-foreground" />
                    </Button>
                  }
                />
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
        )}
      </div>
    </div>
  );
}

function WorkspaceFiles({
  composerId,
  workingDirectory,
  reference,
  active,
  onAppendFile,
}: {
  composerId: string;
  workingDirectory: string;
  reference: WorkspaceReferenceTab | null;
  active: boolean;
  onAppendFile?(mention: PromptMention): void;
}): JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTarget = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [selection, setSelection] = useState<{
    incoming: WorkspaceReferenceTab | null;
    file: WorkspaceReferenceTab | null;
  }>({ incoming: null, file: null });
  const selected = selection.incoming === reference ? selection.file : reference;

  function openFile(path: string, trigger: HTMLButtonElement): void {
    returnTarget.current = trigger;
    setSelection({
      incoming: reference,
      file: { path, kind: "file", workingDirectory, sessionId: composerId },
    });
  }

  useLayoutEffect(() => {
    if (!active || selected || !restoreFocus.current) return;
    restoreFocus.current = false;
    const trigger = returnTarget.current;
    returnTarget.current = null;
    (trigger?.isConnected ? trigger : heading.current)?.focus({ preventScroll: true });
  }, [active, selected]);

  return (
    <>
      <WorkspaceFileTree
        heading={heading}
        hidden={Boolean(selected)}
        workingDirectory={workingDirectory}
        onOpenFile={openFile}
      />
      {selected && (
        <WorkspaceReferencePreviewPanel
          composerId={composerId}
          reference={selected}
          active={active}
          fromTree={selection.incoming === reference}
          onBack={() => {
            if (selection.incoming !== reference) returnTarget.current = null;
            restoreFocus.current = true;
            setSelection({ incoming: reference, file: null });
          }}
          onAppendFile={onAppendFile}
        />
      )}
    </>
  );
}

export function WorkspaceReferencePanel({
  composerId,
  workingDirectory,
  reference,
  active,
  onAppendFile,
}: {
  composerId: string;
  workingDirectory: string | null;
  reference: WorkspaceReferenceTab | null;
  active: boolean;
  onAppendFile?(mention: PromptMention): void;
}): JSX.Element {
  const locale = useLocale();
  return (
    <div data-workspace-reference-panel className="flex min-h-0 min-w-0 flex-1 flex-col">
      {workingDirectory ? (
        <WorkspaceFiles
          key={workingDirectory}
          composerId={composerId}
          workingDirectory={workingDirectory}
          reference={reference}
          active={active}
          onAppendFile={onAppendFile}
        />
      ) : (
        <p className="px-3 py-4 text-xs text-muted-foreground">{t("请先选择工作目录。", locale)}</p>
      )}
    </div>
  );
}
