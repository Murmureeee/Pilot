// @env browser
import { cn } from "cn";
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  CircleIcon,
  CopyIcon,
  GitForkIcon,
  LoaderCircleIcon,
  MessageCircleIcon,
  PencilIcon,
  PinIcon,
  ScrollTextIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, type JSX, type PointerEvent } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@renderer/components/ui/context-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import {
  SESSION_STATUS_LABELS,
  SIDEBAR_ROW_ACTIONS_CLASS,
  SIDEBAR_ROW_CLASS,
  SIDEBAR_ROW_TITLE_CLASS,
} from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import type { SessionRowStatus } from "@renderer/lib/types";
import { useAgentStore } from "@renderer/stores/agent";
import type { SessionMeta } from "@shared/contract";

import {
  SIDEBAR_DROP_INDICATOR_CLASS,
  SIDEBAR_ITEM_ICON_CLASS,
  SIDEBAR_ITEM_ICON_STROKE,
} from "./constants";
import type { SidebarRowOrder } from "./types";

function SessionTitle({ title, unread }: { title: string; unread?: boolean }): JSX.Element {
  const animation = useRef<Animation>(null);
  const text = useRef<HTMLSpanElement>(null);

  const startScroll = (event: PointerEvent<HTMLSpanElement>): void => {
    if (event.pointerType !== "mouse" || !text.current) return;
    const viewport = event.currentTarget;
    const overflow = text.current.scrollWidth - viewport.clientWidth;
    if (overflow <= 1) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      viewport.title = title;
      return;
    }
    viewport.dataset.scrolling = "";
    animation.current?.cancel();
    animation.current = text.current.animate(
      [{ transform: "translateX(0)" }, { transform: `translateX(-${overflow}px)` }],
      { delay: 260, duration: Math.max(450, Math.min(6000, overflow * 23)), fill: "both" },
    );
  };

  return (
    <span
      data-session-title-viewport
      className="group/title min-w-0 flex-1 overflow-hidden"
      onPointerEnter={startScroll}
      onPointerLeave={(event) => {
        animation.current?.cancel();
        animation.current = null;
        delete event.currentTarget.dataset.scrolling;
        event.currentTarget.removeAttribute("title");
      }}
    >
      <span
        ref={text}
        data-session-title-text
        className={cn(
          "block truncate group-data-scrolling/title:w-max group-data-scrolling/title:overflow-visible",
          unread && "font-medium",
        )}
      >
        {title}
      </span>
    </span>
  );
}

function SessionStatusMark({ status }: { status: SessionRowStatus }): JSX.Element {
  const locale = useLocale();
  const spinning = status === "running" || status === "stopping";
  return (
    <span
      className="grid size-4 shrink-0 place-items-center"
      data-session-status={status ?? undefined}
      title={status ? t(SESSION_STATUS_LABELS[status], locale) : undefined}
    >
      {status && (
        <>
          {spinning ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="size-3 text-muted-foreground motion-safe:animate-spin"
            />
          ) : (
            <span
              aria-hidden="true"
              className={cn(
                "size-2 rounded-full",
                (status === "approval" || status === "question" || status === "plan") &&
                  "bg-warning",
                status === "failed" && "bg-destructive",
                status === "interrupted" && "border border-muted-foreground",
                status === "unread" && "bg-brand",
              )}
            />
          )}
          <span className="sr-only">{t(SESSION_STATUS_LABELS[status], locale)}</span>
        </>
      )}
    </span>
  );
}

export function SessionRow({
  session,
  current,
  status,
  nested,
  order,
  onPin,
  onArchive,
  onRename,
  onPersona,
  onDelete,
}: {
  session: SessionMeta;
  current: boolean;
  status: SessionRowStatus | null;
  nested: boolean;
  order?: SidebarRowOrder;
  onPin(session: SessionMeta): void;
  onArchive(session: SessionMeta): void;
  onRename(session: SessionMeta): void;
  onPersona(session: SessionMeta): void;
  onDelete(session: SessionMeta): void;
}): JSX.Element {
  const locale = useLocale();
  const pinned = session.pinned;
  return (
    <ContextMenu key={session.id}>
      <ContextMenuTrigger
        render={
          <div
            {...order?.drag}
            data-sidebar-drop={order?.placement}
            data-sidebar-dragging={order?.dragging || undefined}
            className={cn(
              SIDEBAR_ROW_CLASS,
              current && "bg-sidebar-accent",
              SIDEBAR_DROP_INDICATOR_CLASS,
              "data-[sidebar-dragging]:opacity-50",
            )}
          >
            <button
              type="button"
              onClick={() => void useAgentStore.getState().loadSession(session.id)}
              className={cn(SIDEBAR_ROW_TITLE_CLASS, nested && "pl-7")}
              data-session-id={session.id}
              aria-current={current ? "page" : undefined}
            >
              {pinned && !nested && (
                <MessageCircleIcon
                  aria-hidden="true"
                  data-sidebar-item-icon="chat"
                  className={cn(SIDEBAR_ITEM_ICON_CLASS, "text-muted-foreground")}
                  strokeWidth={SIDEBAR_ITEM_ICON_STROKE}
                />
              )}
              {status && <SessionStatusMark status={status} />}
              <SessionTitle title={session.title} unread={session.unread} />
            </button>
            <div className={SIDEBAR_ROW_ACTIONS_CLASS}>
              <IconButton
                size="icon-xs"
                label={t(pinned ? "取消置顶" : "置顶聊天", locale)}
                onClick={() => onPin(session)}
                className="text-muted-foreground"
              >
                <PinIcon aria-hidden="true" className={pinned ? "fill-current" : undefined} />
              </IconButton>
              <IconButton
                size="icon-xs"
                label={t("归档聊天", locale)}
                onClick={() => onArchive(session)}
                className="text-muted-foreground"
              >
                <ArchiveIcon aria-hidden="true" />
              </IconButton>
            </div>
          </div>
        }
      />
      <ContextMenuContent className="min-w-44">
        <ContextMenuItem onClick={() => onRename(session)}>
          <PencilIcon className="size-4" /> {t("重命名", locale)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onPin(session)}>
          <PinIcon className="size-4" /> {t(pinned ? "取消置顶" : "置顶", locale)}
        </ContextMenuItem>
        {(order?.moveUp || order?.moveDown) && (
          <>
            <ContextMenuItem disabled={!order.moveUp} onClick={order.moveUp}>
              <ArrowUpIcon aria-hidden="true" /> {t("上移", locale)}
            </ContextMenuItem>
            <ContextMenuItem disabled={!order.moveDown} onClick={order.moveDown}>
              <ArrowDownIcon aria-hidden="true" /> {t("下移", locale)}
            </ContextMenuItem>
          </>
        )}
        <ContextMenuItem
          onClick={() =>
            void useAgentStore.getState().setSessionUnread(session.id, !session.unread)
          }
        >
          <CircleIcon className="size-4" />{" "}
          {session.unread ? t("标记为已读", locale) : t("标记为未读", locale)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void useAgentStore.getState().forkSession(session.id)}>
          <GitForkIcon className="size-4" /> {t("分叉", locale)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void useAgentStore.getState().copySession(session.id)}>
          <CopyIcon className="size-4" /> {t("复制全文", locale)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onArchive(session)}>
          <ArchiveIcon className="size-4" /> {t("归档", locale)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onPersona(session)}>
          <ScrollTextIcon className="size-4" />{" "}
          {session.personaOverride ? t("会话指令（已覆盖）", locale) : t("会话指令…", locale)}
        </ContextMenuItem>
        <ContextMenuItem variant="destructive" onClick={() => onDelete(session)}>
          <Trash2Icon className="size-4" /> {t("永久删除", locale)}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
