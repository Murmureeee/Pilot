// @env browser
import { cn } from "cn";
import {
  ArchiveIcon,
  BlocksIcon,
  BotIcon,
  CalendarClockIcon,
  ChartNoAxesColumnIcon,
  CheckIcon,
  HardDriveIcon,
  InfoIcon,
  KeyboardIcon,
  LayoutGridIcon,
  PaletteIcon,
  PlugIcon,
  SearchIcon,
  SettingsIcon,
  ShieldCheckIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type JSX } from "react";

import { IconButton } from "@renderer/components/ui/icon-button";
import { Input } from "@renderer/components/ui/input";
import { openWorkbenchSettings } from "@renderer/hooks/use-workbench-commands";
import { SETTINGS_SECTION_LABELS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import { matchSettings, normalizeSettingsQuery } from "@renderer/lib/settings-search";
import type { SettingsSection } from "@renderer/lib/types";
import { useAgentStore } from "@renderer/stores/agent";

const SETTINGS_NAV: {
  label: string;
  items: { id: SettingsSection; icon: typeof BotIcon }[];
}[] = [
  {
    label: "应用",
    items: [
      { id: "general", icon: SettingsIcon },
      { id: "appearance", icon: PaletteIcon },
      { id: "permissions", icon: ShieldCheckIcon },
      { id: "providers", icon: BotIcon },
      { id: "persona", icon: UserRoundIcon },
      { id: "shortcuts", icon: KeyboardIcon },
      { id: "scheduledTasks", icon: CalendarClockIcon },
    ],
  },
  {
    label: "集成",
    items: [
      { id: "marketplace", icon: LayoutGridIcon },
      { id: "skills", icon: BlocksIcon },
      { id: "mcp", icon: PlugIcon },
    ],
  },
  {
    label: "数据",
    items: [
      { id: "archived", icon: ArchiveIcon },
      { id: "usage", icon: ChartNoAxesColumnIcon },
      { id: "data", icon: HardDriveIcon },
    ],
  },
  {
    label: "Pilot",
    items: [{ id: "about", icon: InfoIcon }],
  },
];

// 搜索词留在组件内：离开设置视图时组件卸载，下次进入不会残留上一次的过滤结果。
export function SettingsNav(): JSX.Element {
  const locale = useLocale();
  const section = useAgentStore((s) => s.settingsSection);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const search = normalizeSettingsQuery(query);
  const groups = SETTINGS_NAV.map((group) => ({
    ...group,
    items: group.items.flatMap((item) => {
      const match = matchSettings(item.id, search, locale);
      return match ? [{ ...item, target: match.target }] : [];
    }),
  })).filter((group) => group.items.length > 0);

  return (
    <nav aria-label={t("设置", locale)} className="min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-3">
      <div className="relative mb-3.5">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-sidebar-foreground/60"
        />
        <Input
          ref={input}
          type="search"
          aria-label={t("搜索设置", locale)}
          placeholder={t("搜索设置", locale)}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const first = groups[0]?.items[0];
            if (event.key === "Enter" && !event.nativeEvent.isComposing && search && first) {
              event.preventDefault();
              openWorkbenchSettings(first.id, first.target);
            }
          }}
          className="h-8 pr-8 pl-8 text-[13px] [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <IconButton
            size="icon-xs"
            className="absolute top-1/2 right-1 -translate-y-1/2"
            label={t("清除搜索", locale)}
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
          >
            <XIcon aria-hidden="true" />
          </IconButton>
        )}
      </div>
      <div className="flex flex-col gap-3.5">
        {groups.length === 0 && (
          <output className="block px-2.5 text-xs text-sidebar-foreground/70">
            {t("没有匹配的设置", locale)}
          </output>
        )}
        {groups.map((group) => (
          <section key={group.label} className="grid gap-1.5">
            <h3 className="px-2.5 text-xs text-sidebar-foreground/70">{t(group.label, locale)}</h3>
            <div className="flex flex-col gap-0.5">
              {group.items.map(({ id, icon: Icon, target }) => {
                const selected = section === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => openWorkbenchSettings(id, target)}
                    aria-current={selected ? "page" : undefined}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors outline-none hover:bg-sidebar-accent/65 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset",
                      selected && "bg-sidebar-accent",
                    )}
                  >
                    <Icon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-sidebar-foreground/70"
                      strokeWidth={1.7}
                    />
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate">
                        {t(target ?? SETTINGS_SECTION_LABELS[id], locale)}
                      </span>
                      {target && (
                        <span className="truncate text-xs text-sidebar-foreground/70">
                          {t(SETTINGS_SECTION_LABELS[id], locale)}
                        </span>
                      )}
                    </span>
                    {selected && <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </nav>
  );
}
