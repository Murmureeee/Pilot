// @env browser
import { useCallback, useEffect, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { Switch } from "@renderer/components/ui/switch";
import { showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import {
  GLOBAL_COMPOSER_SHORTCUT_LABEL,
  type DesktopBackgroundSetting,
  type DesktopBackgroundState,
} from "@shared/desktop-background";

import { SettingsGroup, SettingsItem } from "./SettingsGroup";

export function DesktopBackgroundSettings(): JSX.Element {
  const locale = useLocale();
  const [prefs, setPrefs] = useState<DesktopBackgroundState>();
  const [saving, setSaving] = useState<DesktopBackgroundSetting>();
  const [readError, setReadError] = useState(false);

  const read = useCallback((): void => {
    void window.pi.settingsDesktopBackground().then(setPrefs, () => {
      setReadError(true);
    });
  }, []);

  useEffect(read, [read]);

  const save = async (setting: DesktopBackgroundSetting, enabled: boolean): Promise<void> => {
    if (saving) return;
    setSaving(setting);
    try {
      setPrefs(await window.pi.settingsSetDesktopBackground(setting, enabled));
    } catch (cause) {
      showFeedbackError("操作失败，请重试。", cause);
    } finally {
      setSaving(undefined);
    }
  };
  const items = [
    {
      key: "closeToTray",
      label: "关闭窗口时留在托盘",
      description: t("关闭窗口后继续任务。从托盘打开窗口或退出 Pilot。", locale),
      inactive:
        prefs?.closeToTray && !prefs.trayActive
          ? "无法创建系统托盘图标。请检查桌面环境是否支持托盘，再重新开启。"
          : undefined,
    },
    {
      key: "globalComposerShortcut",
      label: "全局快捷键",
      description: t("从其他应用按 {0} 打开 Pilot 并聚焦输入区。", locale, [
        GLOBAL_COMPOSER_SHORTCUT_LABEL,
      ]),
      inactive:
        prefs?.globalComposerShortcut && !prefs.shortcutActive
          ? "无法注册全局快捷键。请检查系统快捷键或其他应用的占用，再重新开启。"
          : undefined,
    },
  ] as const;

  return (
    <SettingsGroup
      id="settings-desktop-background"
      title={t("后台运行", locale)}
      searchTarget="后台运行"
    >
      <div className="settings-list">
        {items.map(({ key, label, description, inactive }) => {
          return (
            <div key={key}>
              <SettingsItem
                label={t(label, locale)}
                htmlFor={"settings-" + key}
                description={description}
              >
                <Switch
                  id={"settings-" + key}
                  data-settings-target={label}
                  checked={prefs?.[key] ?? false}
                  aria-disabled={!prefs || saving !== undefined}
                  aria-busy={saving === key || undefined}
                  aria-describedby={inactive ? "settings-" + key + "-error" : undefined}
                  onCheckedChange={(enabled) => {
                    if (prefs && !saving) void save(key, enabled);
                  }}
                />
              </SettingsItem>
              {inactive && (
                <p
                  id={"settings-" + key + "-error"}
                  role="alert"
                  className="pb-3 text-sm text-destructive"
                >
                  {localizeError(inactive, locale)}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {readError && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p role="alert" className="text-destructive">
            {t("无法读取后台运行设置。请重试。", locale)}
          </p>
          <Button
            variant="outline"
            onClick={() => {
              setReadError(false);
              read();
            }}
          >
            {t("重试", locale)}
          </Button>
        </div>
      )}
    </SettingsGroup>
  );
}
