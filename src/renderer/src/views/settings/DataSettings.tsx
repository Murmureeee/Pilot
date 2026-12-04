// @env browser
import { FolderOpenIcon } from "lucide-react";
import { useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { t, useLocale } from "@renderer/lib/i18n";
import type { AppInfo } from "@shared/contract";

import { BackupSettings } from "./BackupSettings";
import { DiagnosticSettings } from "./DiagnosticSettings";
import { SettingsGroup } from "./SettingsGroup";

function StorageLocation({
  target,
  path,
}: {
  target: "settings" | "sessions";
  path: string | undefined;
}): JSX.Element {
  const locale = useLocale();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(false);

  const open = async (): Promise<void> => {
    setOpening(true);
    setError(false);
    try {
      setError(Boolean(await window.pi.openPath(target)));
    } catch {
      setError(true);
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="settings-row">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm font-medium">
          {t(target === "settings" ? "应用数据目录" : "聊天记录目录", locale)}
        </p>
        <p className="mt-0.5 text-xs leading-5 wrap-anywhere text-muted-foreground select-text">
          {path}
        </p>
        {error && (
          <p role="alert" className="mt-0.5 text-xs leading-5 text-destructive">
            {t("无法打开文件夹。请重试。", locale)}
          </p>
        )}
      </div>
      <Button
        data-settings-target={target === "settings" ? "应用数据目录" : "聊天记录目录"}
        variant="outline"
        size="sm"
        disabled={!path || opening}
        focusableWhenDisabled={!!path}
        className="aria-disabled:opacity-50"
        onClick={() => void open()}
        aria-label={t(target === "settings" ? "打开应用数据目录" : "打开聊天记录目录", locale)}
      >
        <FolderOpenIcon data-icon="inline-start" /> {t("打开文件夹", locale)}
      </Button>
    </div>
  );
}

export function DataSettings({ appInfo }: { appInfo: AppInfo | null }): JSX.Element {
  const locale = useLocale();

  return (
    <div className="grid gap-9">
      <SettingsGroup
        id="settings-storage"
        title={t("存储", locale)}
        description={t("设置、聊天记录和密钥都保存在这台电脑上。", locale)}
      >
        <div className="settings-list">
          <StorageLocation target="settings" path={appInfo?.settingsDir} />
          <StorageLocation target="sessions" path={appInfo?.sessionsDir} />
        </div>
      </SettingsGroup>
      <BackupSettings />
      <DiagnosticSettings />
    </div>
  );
}
