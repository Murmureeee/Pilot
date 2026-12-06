// @env browser
import { cn } from "cn";
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  ClockIcon,
  EllipsisIcon,
  FolderIcon,
  FolderInputIcon,
  FolderOpenIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { useId, useRef, useState, type JSX, type ReactNode } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@renderer/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Input } from "@renderer/components/ui/input";
import {
  SIDEBAR_ROW_ACTIONS_CLASS,
  SIDEBAR_ROW_CLASS,
  SIDEBAR_ROW_TITLE_CLASS,
} from "@renderer/lib/constants";
import { dismissFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";
import { referenceName } from "@renderer/lib/workspace-links";

import {
  SIDEBAR_CHEVRON_CLASS,
  SIDEBAR_DROP_INDICATOR_CLASS,
  SIDEBAR_ITEM_ICON_CLASS,
  SIDEBAR_ITEM_ICON_STROKE,
} from "./constants";
import type { SidebarRowOrder } from "./types";

export function ProjectRow({
  directory,
  parent,
  displayName,
  chatCount,
  current,
  expanded,
  hasChats,
  choosing,
  pinned,
  order,
  onToggle,
  onNewChat,
  onResume,
  onPin,
  onRename,
  onRelocate,
  onArchive,
  onRemove,
  children,
}: {
  directory: string;
  parent?: string;
  displayName?: string;
  chatCount: number;
  current: boolean;
  expanded: boolean;
  hasChats: boolean;
  choosing: boolean;
  pinned: boolean;
  order?: SidebarRowOrder;
  onToggle(): void;
  onNewChat(): void;
  onResume(): void;
  onPin(): void;
  onRename(name: string): void;
  onRelocate(opener: HTMLButtonElement | null): void;
  onArchive(): Promise<void>;
  onRemove(): Promise<void>;
  children: ReactNode;
}): JSX.Element {
  const locale = useLocale();
  const [dialog, setDialog] = useState<"rename" | "archive" | "remove">("rename");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [canRelocate, setCanRelocate] = useState(false);
  const [value, setValue] = useState("");
  const titleButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const dialogOpener = useRef<HTMLButtonElement | null>(null);
  const nextDialog = useRef<{
    action: typeof dialog | "relocate";
    opener: HTMLButtonElement | null;
  }>(null);
  const menuRequest = useRef(0);
  const inputId = useId();
  const name = displayName || referenceName(directory);
  const pinLabel = t(pinned ? "取消置顶项目" : "置顶项目", locale);
  const renameLabel = t("编辑项目名称", locale);
  const archiveLabel = t("归档项目聊天", locale);
  const removeLabel = t("移除项目", locale);
  const dialogTitle = { rename: renameLabel, archive: archiveLabel, remove: removeLabel }[dialog];
  const dialogDescription = {
    rename: t("留空以使用文件夹名称。", locale),
    archive: t("将归档「{0}」中的 {1} 个聊天。可在「已归档的聊天」中恢复。", locale, [
      name,
      chatCount,
    ]),
    remove: t("将从侧栏移除「{0}」。重新打开文件夹可恢复项目。", locale, [name]),
  }[dialog];
  const Pin = pinned ? PinOffIcon : PinIcon;

  const checkLocation = (open: boolean): void => {
    if (!open) return;
    const request = ++menuRequest.current;
    setCanRelocate(false);
    void window.pi.canRelocateProject(directory).then(
      (available) => {
        if (request === menuRequest.current) setCanRelocate(available);
      },
      () => {},
    );
  };

  const openFolder = async (): Promise<void> => {
    setPending(true);
    try {
      await window.pi.sessionOpenProjectFolder(directory);
    } catch (cause) {
      showFeedbackError("无法打开文件夹。请重试。", cause);
    } finally {
      setPending(false);
    }
  };

  const closeMenu = (event: Event): void => {
    const next = nextDialog.current;
    if (!next) return;

    // Let the menu release its focus scope before opening another modal.
    event.preventDefault();
    nextDialog.current = null;
    dismissFeedback();
    const { action, opener } = next;
    dialogOpener.current = opener?.disabled ? moreButton.current : opener;
    if (action === "relocate") {
      onRelocate(dialogOpener.current);
      dialogOpener.current = null;
      return;
    }
    setDialog(action);
    setValue(displayName ?? "");
    setDialogOpen(true);
  };

  const queueDialog = (
    action: NonNullable<typeof nextDialog.current>["action"],
    opener: HTMLButtonElement | null,
  ): void => {
    nextDialog.current = { action, opener };
  };

  const closeDialog = (): void => {
    dismissFeedback();
    setDialogOpen(false);
  };

  const confirm = async (): Promise<void> => {
    if (pending) return;
    if (dialog === "rename") {
      onRename(value.trim());
      closeDialog();
      return;
    }
    setPending(true);
    try {
      await (dialog === "archive" ? onArchive() : onRemove());
      setDialogOpen(false);
    } catch (cause) {
      showFeedbackError(dialog === "archive" ? "无法归档项目聊天。" : "无法移除项目。", cause);
    } finally {
      setPending(false);
    }
  };

  const renderMenuItems = (source: "context" | "dropdown"): JSX.Element => {
    const Item = source === "context" ? ContextMenuItem : DropdownMenuItem;
    const Separator = source === "context" ? ContextMenuSeparator : DropdownMenuSeparator;
    const opener = source === "context" ? titleButton : moreButton;
    return (
      <>
        <Item onSelect={onPin}>
          <Pin aria-hidden="true" />
          {pinLabel}
        </Item>
        <Item disabled={pending} onSelect={() => queueDialog("rename", opener.current)}>
          <PencilIcon aria-hidden="true" />
          {renameLabel}
        </Item>
        {(order?.moveUp || order?.moveDown) && (
          <>
            <Item disabled={!order.moveUp} onSelect={order.moveUp}>
              <ArrowUpIcon aria-hidden="true" />
              {t("上移", locale)}
            </Item>
            <Item disabled={!order.moveDown} onSelect={order.moveDown}>
              <ArrowDownIcon aria-hidden="true" />
              {t("下移", locale)}
            </Item>
          </>
        )}
        <Separator />
        <Item disabled={pending} onSelect={() => void openFolder()}>
          <FolderOpenIcon aria-hidden="true" />
          {t("在文件管理器中打开", locale)}
        </Item>
        <Item disabled={choosing} onSelect={onResume}>
          <ClockIcon aria-hidden="true" />
          {t("恢复项目草稿", locale)}
        </Item>
        {canRelocate && (
          <Item disabled={pending} onSelect={() => queueDialog("relocate", opener.current)}>
            <FolderInputIcon aria-hidden="true" />
            {t("重新定位项目…", locale)}
          </Item>
        )}
        <Separator />
        <Item
          disabled={pending || chatCount === 0}
          onSelect={() => queueDialog("archive", opener.current)}
        >
          <ArchiveIcon aria-hidden="true" />
          {archiveLabel}
        </Item>
        <Item
          variant="destructive"
          disabled={pending}
          onSelect={() => queueDialog("remove", opener.current)}
        >
          <XIcon aria-hidden="true" />
          {removeLabel}
        </Item>
      </>
    );
  };

  return (
    <section aria-label={directory}>
      <ContextMenu onOpenChange={checkLocation}>
        <ContextMenuTrigger asChild>
          <div
            {...order?.drag}
            data-sidebar-dragging={order?.dragging || undefined}
            data-sidebar-drop={order?.placement}
            className={cn(
              SIDEBAR_ROW_CLASS,
              current && "bg-sidebar-accent",
              "data-[sidebar-dragging]:opacity-50",
              SIDEBAR_DROP_INDICATOR_CLASS,
            )}
          >
            <button
              ref={titleButton}
              type="button"
              data-project-directory={directory}
              aria-expanded={hasChats ? expanded : undefined}
              aria-current={current ? "location" : undefined}
              title={directory}
              disabled={!hasChats && choosing}
              onClick={hasChats ? onToggle : onResume}
              className={SIDEBAR_ROW_TITLE_CLASS}
            >
              <FolderIcon
                aria-hidden="true"
                data-sidebar-item-icon="project"
                className={cn(SIDEBAR_ITEM_ICON_CLASS, "text-muted-foreground")}
                strokeWidth={SIDEBAR_ITEM_ICON_STROKE}
              />
              <span className="truncate">{name}</span>
              {parent && (
                <span className="min-w-0 shrink-[2] truncate text-xs text-muted-foreground">
                  {parent}
                </span>
              )}
              {hasChats && (
                <ChevronRightIcon
                  aria-hidden="true"
                  className={cn(
                    SIDEBAR_CHEVRON_CLASS,
                    "ml-auto text-muted-foreground",
                    expanded &&
                      "rotate-90 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
                  )}
                />
              )}
            </button>
            <div className={SIDEBAR_ROW_ACTIONS_CLASS}>
              <IconButton
                size="icon-xs"
                label={t("在此项目新建聊天", locale)}
                disabled={choosing}
                onClick={onNewChat}
              >
                <SquarePenIcon aria-hidden="true" />
              </IconButton>
              <DropdownMenu onOpenChange={checkLocation}>
                <DropdownMenuTrigger
                  render={
                    <IconButton
                      ref={moreButton}
                      size="icon-xs"
                      label={t("{0} 的项目操作", locale, [name])}
                      aria-busy={pending || undefined}
                    />
                  }
                >
                  <EllipsisIcon aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onCloseAutoFocus={closeMenu}>
                  {renderMenuItems("dropdown")}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-44" onCloseAutoFocus={closeMenu}>
          {renderMenuItems("context")}
        </ContextMenuContent>
      </ContextMenu>
      {expanded && children}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open, details) => {
          if (!open && pending) details.cancel();
          else if (!open) closeDialog();
        }}
        onOpenChangeComplete={(open) => {
          if (!open) dialogOpener.current = null;
        }}
      >
        <DialogContent
          showCloseButton={false}
          showOperationFeedback={dialog !== "rename"}
          initialFocus={dialog === "rename" ? input : cancelButton}
          finalFocus={() => (dialogOpener.current?.isConnected ? dialogOpener.current : false)}
        >
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>{dialogDescription}</DialogDescription>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void confirm();
            }}
          >
            {dialog === "rename" && (
              <div className="grid gap-2">
                <label htmlFor={inputId} className="text-sm font-medium">
                  {t("名称", locale)}
                </label>
                <Input
                  ref={input}
                  id={inputId}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  placeholder={referenceName(directory)}
                />
              </div>
            )}
            <DialogFooter>
              <Button
                ref={cancelButton}
                type="button"
                variant="outline"
                disabled={pending}
                onClick={closeDialog}
              >
                {t("取消", locale)}
              </Button>
              <Button
                type="submit"
                variant={dialog === "remove" ? "destructive" : "default"}
                disabled={pending}
                aria-busy={pending || undefined}
              >
                {dialog === "rename" ? t("保存", locale) : dialogTitle}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
