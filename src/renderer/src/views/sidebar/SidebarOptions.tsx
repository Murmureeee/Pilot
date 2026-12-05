// @env browser
import {
  ArchiveIcon,
  ArrowDownUpIcon,
  CalendarDaysIcon,
  EyeIcon,
  FolderIcon,
  GripVerticalIcon,
  ListIcon,
  MessageCircleIcon,
  Settings2Icon,
  SquarePenIcon,
} from "lucide-react";
import type { JSX, Ref } from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { t, useLocale } from "@renderer/lib/i18n";
import type { SidebarPreferences, SidebarSort } from "@renderer/lib/types";

function SortOptions({
  value,
  onChange,
}: {
  value: SidebarSort;
  onChange(value: SidebarSort): void;
}): JSX.Element {
  const locale = useLocale();
  return (
    <DropdownMenuRadioGroup
      value={value}
      onValueChange={(next) => onChange(next === "manual" ? "manual" : "updated")}
    >
      <DropdownMenuRadioItem value="updated">
        <CalendarDaysIcon aria-hidden="true" />
        {t("最近更新", locale)}
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="manual">
        <GripVerticalIcon aria-hidden="true" />
        {t("手动排序", locale)}
      </DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );
}

export function SidebarSortMenu({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SidebarSort;
  onChange(value: SidebarSort): void;
}): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<IconButton size="icon-xs" label={label} />}>
        <Settings2Icon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <SortOptions value={value} onChange={onChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SidebarRecentOptions({
  preferences,
  onGroupingChange,
  onSortChange,
  onShowProjectChatsChange,
  onOpenArchived,
  onNewStandalone,
  triggerRef,
}: {
  preferences: SidebarPreferences;
  onGroupingChange(mode: SidebarPreferences["grouping"]): void;
  onSortChange(value: SidebarSort): void;
  onShowProjectChatsChange(value: boolean): void;
  onOpenArchived(): void;
  onNewStandalone?(): void;
  triggerRef?: Ref<HTMLButtonElement>;
}): JSX.Element {
  const locale = useLocale();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<IconButton ref={triggerRef} size="icon-xs" label={t("整理侧栏", locale)} />}
      >
        <Settings2Icon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          {onNewStandalone && (
            <DropdownMenuItem onClick={onNewStandalone}>
              <SquarePenIcon aria-hidden="true" />
              {t("新建无项目聊天", locale)}
            </DropdownMenuItem>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ListIcon />
              {t("整理侧栏", locale)}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={preferences.grouping}
                onValueChange={(value) => onGroupingChange(value === "list" ? "list" : "project")}
              >
                <DropdownMenuRadioItem value="project">
                  <FolderIcon aria-hidden="true" />
                  {t("分项目显示", locale)}
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="list">
                  <ListIcon aria-hidden="true" />
                  {t("合并显示", locale)}
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ArrowDownUpIcon aria-hidden="true" />
              {t("排序方式", locale)}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <SortOptions value={preferences.sort.chats} onChange={onSortChange} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <EyeIcon />
              {t("显示", locale)}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuGroup>
                <DropdownMenuCheckboxItem
                  checked={preferences.grouping === "list" || preferences.showProjectChats}
                  disabled={preferences.grouping === "list"}
                  onCheckedChange={(checked) => onShowProjectChatsChange(checked === true)}
                >
                  <MessageCircleIcon aria-hidden="true" />
                  {t("项目聊天", locale)}
                </DropdownMenuCheckboxItem>
                <DropdownMenuItem onClick={onOpenArchived}>
                  <ArchiveIcon />
                  {t("已归档的聊天", locale)}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
