// @env browser
import { cn } from "cn";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import type { JSX } from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { Switch } from "@renderer/components/ui/switch";
import { THEME_LABELS } from "@renderer/lib/constants";
import { setLocale, t, useLocale } from "@renderer/lib/i18n";
import { applyTheme, useTheme } from "@renderer/lib/theme";
import { LOCALE_DETAILS, SUPPORTED_LOCALES } from "@shared/constants";
import type { Locale, ThemeSetting } from "@shared/contract";

import { SettingsItem } from "./SettingsGroup";

const THEME_ICONS: Record<ThemeSetting, typeof SunIcon> = {
  light: SunIcon,
  dark: MoonIcon,
  system: MonitorIcon,
};

export function AppearanceSettings({
  marketplaceShortcut,
  onMarketplaceShortcutChange,
}: {
  marketplaceShortcut: boolean;
  onMarketplaceShortcutChange(visible: boolean): void;
}): JSX.Element {
  const locale = useLocale();
  const theme = useTheme();

  return (
    <div className="settings-list">
      <SettingsItem
        label={t("主题", locale)}
        description={t("跟随系统时，随系统的浅色和深色设置切换。", locale)}
      >
        <fieldset
          aria-label={t("主题", locale)}
          className="flex min-w-0 gap-0.5 rounded-lg bg-muted p-0.5"
        >
          {(Object.keys(THEME_LABELS) as ThemeSetting[]).map((value) => {
            const Icon = THEME_ICONS[value];
            return (
              <button
                key={value}
                type="button"
                aria-pressed={theme === value}
                onClick={() => applyTheme(value)}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                  theme === value && "bg-background text-foreground shadow-xs",
                )}
              >
                <Icon aria-hidden="true" className="size-3.5" />
                {t(THEME_LABELS[value], locale)}
              </button>
            );
          })}
        </fieldset>
      </SettingsItem>
      <SettingsItem
        label={t("语言", locale)}
        htmlFor="settings-language"
        description={t("应用界面使用的语言。", locale)}
      >
        <Select
          value={locale}
          onValueChange={(value: Locale | null) => {
            if (value) setLocale(value);
          }}
        >
          <SelectTrigger id="settings-language">
            <SelectValue>{LOCALE_DETAILS[locale].label}</SelectValue>
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            <SelectGroup>
              {SUPPORTED_LOCALES.map((value) => (
                <SelectItem key={value} value={value} lang={LOCALE_DETAILS[value].htmlLang}>
                  {LOCALE_DETAILS[value].label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </SettingsItem>
      <SettingsItem
        label={t("在左侧导航栏显示扩展市场", locale)}
        htmlFor="settings-marketplace-shortcut"
      >
        <Switch
          id="settings-marketplace-shortcut"
          checked={marketplaceShortcut}
          onCheckedChange={onMarketplaceShortcutChange}
        />
      </SettingsItem>
    </div>
  );
}
