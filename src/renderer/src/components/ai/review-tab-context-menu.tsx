// @env browser
import {
  ArrowUpRightIcon,
  ClipboardIcon,
  CopyIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
  GitForkIcon,
  PinIcon,
  PinOffIcon,
  SaveIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type JSX, type ReactElement } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@renderer/components/ui/context-menu";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";
import type { WorkspaceReferenceTab } from "@renderer/lib/types";
import type { WorkspaceFileOpener } from "@shared/contract";

const EDITORS = [
  ["vscode", "VS Code"],
  ["cursor", "Cursor"],
  ["jetbrains", "JetBrains"],
] as const;

interface ReviewTabContextMenuProps {
  children: ReactElement;
  composerId: string;
  label: string;
  file?: WorkspaceReferenceTab;
  pinned?: boolean;
  onTogglePinned?(): void;
  onClose?(): void;
  onCloseOthers?(): void;
  onCloseRight?(): void;
  onCloseAll?(): void;
}

export function ReviewTabContextMenu({
  children,
  composerId,
  label,
  file,
  pinned,
  onTogglePinned,
  onClose,
  onCloseOthers,
  onCloseRight,
  onCloseAll,
}: ReviewTabContextMenuProps): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [githubUrl, setGitHubUrl] = useState<string | null>(null);
  const closingTabs = useRef(false);
  const path = file?.path;
  const workingDirectory = file?.workingDirectory;
  const line = file?.line;
  const reference = useMemo(
    () => (path ? { path, workingDirectory } : undefined),
    [path, workingDirectory],
  );

  useEffect(() => {
    if (!open || !reference) return;
    let listening = true;
    void window.pi.sessionWorkspaceFileGitHubUrl(composerId, reference, line).then(
      (url) => {
        if (listening) setGitHubUrl(url);
      },
      () => {
        if (listening) setGitHubUrl(null);
      },
    );
    return () => {
      listening = false;
    };
  }, [composerId, line, open, reference]);

  function closeTabs(close?: () => void): void {
    if (!close) return;
    closingTabs.current = true;
    close();
  }

  function openEditor(opener?: WorkspaceFileOpener): void {
    if (!reference) return;
    void window.pi
      .sessionOpenWorkspaceFile(composerId, reference, line, opener)
      .catch((cause: unknown) => showFeedbackError("无法在编辑器中打开文件。", cause));
  }

  function copyFileContent(): void {
    if (!reference) return;
    void window.pi
      .previewWorkspaceReference(reference)
      .then((preview) => {
        if (preview.kind !== "file" || preview.text === null)
          throw new Error("此文件无法在应用内预览。");
        return navigator.clipboard.writeText(preview.text);
      })
      .then(
        () => showFeedback("已复制文件内容"),
        (cause: unknown) => showFeedbackError("无法复制文件内容。", cause),
      );
  }

  const Pin = pinned ? PinOffIcon : PinIcon;
  return (
    <ContextMenu
      onOpenChange={(next) => {
        if (next) {
          setGitHubUrl(null);
          closingTabs.current = false;
        }
        setOpen(next);
      }}
    >
      <ContextMenuTrigger
        asChild
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
          event.preventDefault();
          const bounds = event.currentTarget.getBoundingClientRect();
          event.currentTarget.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: bounds.left,
              clientY: bounds.bottom,
            }),
          );
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={label}
        data-review-tab-context-menu
        className="min-w-52"
        onCloseAutoFocus={(event) => {
          if (closingTabs.current) event.preventDefault();
        }}
      >
        {reference && (
          <>
            <ContextMenuGroup>
              <ContextMenuItem
                disabled={!onTogglePinned}
                data-review-tab-menu-action="pin"
                onSelect={onTogglePinned}
              >
                <Pin aria-hidden="true" />
                {t(pinned ? "从侧边栏取消固定" : "固定到侧边栏", locale)}
              </ContextMenuItem>
              <ContextMenuItem data-review-tab-menu-action="editor" onSelect={() => openEditor()}>
                <ArrowUpRightIcon aria-hidden="true" />
                {t("在编辑器中打开", locale)}
              </ContextMenuItem>
              <ContextMenuSub>
                <ContextMenuSubTrigger data-review-tab-menu-action="open-with" className="gap-2">
                  <ExternalLinkIcon aria-hidden="true" />
                  {t("打开方式", locale)}
                </ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  <ContextMenuGroup>
                    {EDITORS.map(([opener, name]) => (
                      <ContextMenuItem key={opener} onSelect={() => openEditor(opener)}>
                        {name}
                      </ContextMenuItem>
                    ))}
                    <ContextMenuSeparator />
                    <ContextMenuItem onSelect={() => openEditor("system")}>
                      {t("使用系统默认应用打开", locale)}
                    </ContextMenuItem>
                  </ContextMenuGroup>
                </ContextMenuSubContent>
              </ContextMenuSub>
              <ContextMenuItem
                disabled={!githubUrl}
                data-review-tab-menu-action="github"
                onSelect={() => {
                  if (githubUrl) window.open(githubUrl, "_blank", "noopener,noreferrer");
                }}
              >
                <GitForkIcon aria-hidden="true" />
                {t("在 GitHub 中打开", locale)}
              </ContextMenuItem>
            </ContextMenuGroup>
            <ContextMenuSeparator />
            <ContextMenuGroup>
              <ContextMenuItem
                data-review-tab-menu-action="save-as"
                onSelect={() => {
                  void window.pi
                    .sessionSaveWorkspaceFileAs(composerId, reference, locale)
                    .catch((cause: unknown) => showFeedbackError("无法另存文件。", cause));
                }}
              >
                <SaveIcon aria-hidden="true" />
                {t("另存为…", locale)}
              </ContextMenuItem>
              <ContextMenuItem
                data-review-tab-menu-action="copy-path"
                onSelect={() => {
                  void navigator.clipboard.writeText(reference.path).then(
                    () => showFeedback("已复制路径"),
                    (cause: unknown) => showFeedbackError("无法复制路径。", cause),
                  );
                }}
              >
                <CopyIcon aria-hidden="true" />
                {t("复制路径", locale)}
              </ContextMenuItem>
              <ContextMenuItem
                data-review-tab-menu-action="copy-content"
                onSelect={copyFileContent}
              >
                <ClipboardIcon aria-hidden="true" />
                {t("复制文件内容", locale)}
              </ContextMenuItem>
              <ContextMenuItem
                data-review-tab-menu-action="reveal"
                onSelect={() => {
                  void window.pi
                    .sessionRevealWorkspaceFile(composerId, reference)
                    .catch((cause: unknown) =>
                      showFeedbackError("无法在文件管理器中显示。", cause),
                    );
                }}
              >
                <FolderOpenIcon aria-hidden="true" />
                {t("在文件管理器中显示", locale)}
              </ContextMenuItem>
            </ContextMenuGroup>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuGroup>
          <ContextMenuItem
            disabled={!onClose}
            data-review-tab-menu-action="close"
            onSelect={() => closeTabs(onClose)}
          >
            <XIcon aria-hidden="true" />
            {t("关闭此标签页", locale)}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!onCloseOthers}
            data-review-tab-menu-action="close-others"
            onSelect={() => closeTabs(onCloseOthers)}
          >
            <XIcon aria-hidden="true" />
            {t("关闭其他标签页", locale)}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!onCloseRight}
            data-review-tab-menu-action="close-right"
            onSelect={() => closeTabs(onCloseRight)}
          >
            <XIcon aria-hidden="true" />
            {t("关闭右侧标签页", locale)}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!onCloseAll}
            data-review-tab-menu-action="close-all"
            onSelect={() => closeTabs(onCloseAll)}
          >
            <XIcon aria-hidden="true" />
            {t("关闭全部标签页", locale)}
          </ContextMenuItem>
        </ContextMenuGroup>
      </ContextMenuContent>
    </ContextMenu>
  );
}
