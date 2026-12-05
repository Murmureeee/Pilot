// @env browser
import { cn } from "cn";
import {
  ChevronRightIcon,
  EllipsisIcon,
  FolderIcon,
  FolderOpenIcon,
  ListMinusIcon,
  SquarePenIcon,
} from "lucide-react";
import { useState, type JSX, type ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import {
  SIDEBAR_ROW_ACTIONS_CLASS,
  SIDEBAR_ROW_CLASS,
  SIDEBAR_ROW_TITLE_CLASS,
} from "@renderer/lib/constants";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";
import type { ProjectRowAction } from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";

export function ProjectRow({
  directory,
  parent,
  recent,
  current,
  expanded,
  hasChats,
  choosing,
  onToggle,
  onNewChat,
  onRemoved,
  children,
}: {
  directory: string;
  parent?: string;
  recent: boolean;
  current: boolean;
  expanded: boolean;
  hasChats: boolean;
  choosing: boolean;
  onToggle(): void;
  onNewChat(): void;
  onRemoved(): void;
  children: ReactNode;
}): JSX.Element {
  const locale = useLocale();
  const [pending, setPending] = useState(false);
  const name = referenceName(directory);
  const newChatLabel = t("在此项目新建聊天", locale);
  const menuLabel = t("{0} 的项目操作", locale, [name]);
  const Icon = hasChats ? ChevronRightIcon : FolderIcon;

  const perform = async (action: ProjectRowAction): Promise<void> => {
    if (pending) return;
    setPending(true);
    try {
      if (action === "open") await window.pi.sessionOpenProjectFolder(directory);
      else {
        await window.pi.sessionRemoveRecentProject(directory);
        onRemoved();
        showFeedback("已从最近项目移除");
      }
    } catch (cause) {
      showFeedbackError(
        action === "open" ? "无法打开文件夹。请重试。" : "无法从最近项目移除。",
        cause,
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <section aria-label={directory}>
      <div className={cn(SIDEBAR_ROW_CLASS, current && "bg-sidebar-accent")}>
        <button
          type="button"
          data-project-directory={directory}
          aria-expanded={hasChats ? expanded : undefined}
          aria-current={current ? "location" : undefined}
          title={directory}
          disabled={!hasChats && choosing}
          onClick={hasChats ? onToggle : onNewChat}
          className={SIDEBAR_ROW_TITLE_CLASS}
        >
          <Icon
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0 text-muted-foreground motion-safe:transition-transform",
              expanded && "rotate-90",
            )}
          />
          <span className="truncate">{name}</span>
          {parent && (
            <span className="min-w-0 shrink-[2] truncate text-xs text-muted-foreground">
              {parent}
            </span>
          )}
        </button>
        <div className={SIDEBAR_ROW_ACTIONS_CLASS}>
          <IconButton size="icon-xs" label={newChatLabel} disabled={choosing} onClick={onNewChat}>
            <SquarePenIcon aria-hidden="true" />
          </IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <IconButton size="icon-xs" label={menuLabel} aria-busy={pending || undefined} />
              }
            >
              <EllipsisIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem disabled={pending} onClick={() => void perform("open")}>
                  <FolderOpenIcon aria-hidden="true" />
                  {t("在文件管理器中打开", locale)}
                </DropdownMenuItem>
                {recent && (
                  <DropdownMenuItem
                    disabled={pending}
                    onClick={() => void perform("remove")}
                    className="items-start"
                  >
                    <ListMinusIcon aria-hidden="true" className="mt-0.5" />
                    <span className="flex flex-col gap-0.5">
                      <span>{t("从最近项目移除", locale)}</span>
                      {hasChats && (
                        <span className="text-xs text-muted-foreground">
                          {t("项目和聊天仍可在侧栏访问。", locale)}
                        </span>
                      )}
                    </span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {expanded && children}
    </section>
  );
}
