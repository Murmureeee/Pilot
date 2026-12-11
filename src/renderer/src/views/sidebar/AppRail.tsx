// @env browser
import {
  ListTodoIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  SearchIcon,
  SettingsIcon,
  SquarePenIcon,
} from "lucide-react";
import {
  useCallback,
  useRef,
  type JSX,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";

import { UpdateRailButton } from "@renderer/components/ai/update-panel";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@renderer/components/ui/context-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { RAIL_EXPAND_THRESHOLD } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";

const RAIL_CONTROL =
  "text-sidebar-foreground/80 hover:bg-sidebar-foreground/8 hover:text-sidebar-foreground aria-[current=page]:bg-sidebar-foreground/10 aria-[current=page]:text-sidebar-foreground rounded-xl";

export function AppRail({
  collapsed,
  onExpand,
  marketplaceShortcut,
  onMarketplaceShortcutChange,
  tasksTrigger,
  onOpenTasks,
  settingsTrigger,
  onOpenSettings,
  onOpenChat,
}: {
  collapsed: boolean;
  onExpand(): void;
  marketplaceShortcut: boolean;
  onMarketplaceShortcutChange(visible: boolean): void;
  tasksTrigger: RefObject<HTMLButtonElement | null>;
  onOpenTasks(): void;
  settingsTrigger: RefObject<HTMLButtonElement | null>;
  onOpenSettings(opener: HTMLElement): void;
  onOpenChat(): void;
}): JSX.Element {
  const locale = useLocale();
  const view = useAgentStore((s) => s.view);
  const newSession = useAgentStore((s) => s.newSession);
  const setView = useAgentStore((s) => s.setView);
  const setPaletteOpen = useAgentStore((s) => s.setPaletteOpen);
  const section = useAgentStore((s) => s.settingsSection);
  const openMarketplace = useAgentStore((s) => s.openMarketplace);
  const railOptions = useRef<HTMLFieldSetElement>(null);
  const inMarketplace = view === "settings" && section === "marketplace";

  const startExpandDrag = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      event.preventDefault();
      const startX = event.clientX;
      const onMove = (ev: globalThis.MouseEvent): void => {
        if (ev.clientX - startX > RAIL_EXPAND_THRESHOLD) {
          cleanup();
          onExpand();
        }
      };
      const onUp = (): void => {
        cleanup();
      };
      const cleanup = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [onExpand],
  );

  return (
    <div className="relative flex w-13 shrink-0 flex-col">
      <nav
        aria-label={t("应用导航", locale)}
        className="flex min-h-0 flex-1 flex-col items-center gap-1 pt-[7px] pb-1"
      >
        <IconButton
          size="icon-lg"
          className={RAIL_CONTROL}
          onClick={onOpenChat}
          aria-current={view === "chat" ? "page" : undefined}
          label={t("聊天", locale)}
        >
          <MessageSquareIcon strokeWidth={1.7} aria-hidden="true" />
        </IconButton>

        <IconButton
          size="icon-lg"
          className={RAIL_CONTROL}
          onClick={() => setPaletteOpen(true)}
          label={t("搜索", locale)}
          shortcutAction="command-palette"
        >
          <SearchIcon strokeWidth={1.7} aria-hidden="true" />
        </IconButton>

        <IconButton
          ref={tasksTrigger}
          data-task-overview-trigger
          aria-haspopup="dialog"
          size="icon-lg"
          className={RAIL_CONTROL}
          onClick={onOpenTasks}
          label={t("任务总览", locale)}
        >
          <ListTodoIcon strokeWidth={1.7} aria-hidden="true" />
        </IconButton>

        {collapsed && (
          <IconButton
            size="icon-lg"
            className={RAIL_CONTROL}
            onClick={() => {
              setView("chat");
              void newSession();
            }}
            label={t("新聊天", locale)}
            shortcutAction="new-chat"
          >
            <SquarePenIcon strokeWidth={1.7} aria-hidden="true" />
          </IconButton>
        )}

        {marketplaceShortcut && (
          <IconButton
            data-marketplace-shortcut
            variant="ghost"
            size="icon-lg"
            className={RAIL_CONTROL}
            onClick={() => openMarketplace()}
            aria-current={inMarketplace ? "page" : undefined}
            label={t("扩展市场", locale)}
          >
            <LayoutGridIcon strokeWidth={1.7} aria-hidden="true" />
          </IconButton>
        )}

        <ContextMenu>
          <ContextMenuTrigger
            render={<fieldset ref={railOptions} />}
            tabIndex={0}
            aria-label={t("自定义导航栏", locale)}
            aria-keyshortcuts="Shift+F10"
            className="min-h-6 w-full flex-1 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
          />
          <ContextMenuContent
            className="min-w-40"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              railOptions.current?.focus({ preventScroll: true });
            }}
          >
            <ContextMenuCheckboxItem
              checked={marketplaceShortcut}
              onCheckedChange={onMarketplaceShortcutChange}
            >
              {t("扩展市场", locale)}
            </ContextMenuCheckboxItem>
          </ContextMenuContent>
        </ContextMenu>

        <div className="flex flex-col items-center gap-1">
          <UpdateRailButton locale={locale} />
          <IconButton
            ref={settingsTrigger}
            variant="ghost"
            size="icon-lg"
            className={RAIL_CONTROL}
            onClick={(event) => {
              onOpenSettings(event.currentTarget);
              if (collapsed) onExpand();
            }}
            aria-current={
              view === "settings" && (!inMarketplace || !marketplaceShortcut) ? "page" : undefined
            }
            label={t("设置", locale)}
            shortcutAction="settings"
          >
            <SettingsIcon strokeWidth={1.7} aria-hidden="true" />
          </IconButton>
        </div>
      </nav>

      {collapsed && (
        <div
          role="presentation"
          onMouseDown={startExpandDrag}
          className="absolute inset-y-10 right-0 z-10 w-1.5 cursor-col-resize transition-colors hover:bg-sidebar-ring/20"
          title={t("向右拖拽展开面板", locale)}
        />
      )}
    </div>
  );
}
