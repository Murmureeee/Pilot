// @env browser
import { useEffect, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { loadWorkbenchPreferences } from "@renderer/lib/workbench-preferences";
import type { BackupContents, BackupOwnership, BackupPreview } from "@shared/backup";
import { LOCALE_DETAILS } from "@shared/constants";

import { SettingsGroup, SettingsItem } from "./SettingsGroup";

const contentsLabels = {
  settings: "设置",
  chats: "聊天记录",
  drafts: "草稿",
  skills: "技能",
  rules: "授权规则",
  plugins: "插件",
  scheduledTasks: "定时任务",
  notifications: "通知历史",
  fileTabs: "文件标签",
} satisfies Record<keyof BackupContents, string>;

function Ownership({
  scope,
  value,
}: {
  scope: "current" | "incoming";
  value: BackupOwnership;
}): JSX.Element | null {
  const locale = useLocale();
  if (!value.scheduledTasks.length && !value.notifications.length && !value.fileTabs.length)
    return null;
  return (
    <details data-backup-ownership={scope} className="rounded-md border px-3 py-2">
      <summary className="cursor-pointer font-medium">
        {t(scope === "incoming" ? "备份包归属" : "本机数据归属", locale)}
      </summary>
      <ul className="mt-2 grid gap-2 text-xs">
        {value.scheduledTasks.map((item) => (
          <li key={item.id} data-backup-ownership-kind="scheduledTasks" className="wrap-anywhere">
            {t("定时任务", locale)} · {item.title} · {item.workingDirectory}
            {scope === "incoming" && <> · {t("恢复后暂停", locale)}</>}
          </li>
        ))}
        {value.notifications.map((item) => (
          <li
            key={item.sessionId}
            data-backup-ownership-kind="notifications"
            className="wrap-anywhere"
          >
            {t("通知历史", locale)} · {item.title} ·{" "}
            {item.workingDirectory ?? t("未关联项目", locale)} · {item.count}
          </li>
        ))}
        {value.fileTabs.map((item) => (
          <li
            key={item.sessionId + item.workingDirectory}
            data-backup-ownership-kind="fileTabs"
            className="wrap-anywhere"
          >
            {t("文件标签", locale)} · {item.title} · {item.workingDirectory} · {item.count}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function BackupSettings(): JSX.Element {
  const locale = useLocale();
  const restoreButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  const token = useRef<string | undefined>(undefined);
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [pending, setPending] = useState<"export" | "preview" | "restore" | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (token.current) void window.pi.cancelBackup(token.current).catch(() => {});
    };
  }, []);

  async function run(operation: NonNullable<typeof pending>): Promise<void> {
    setPending(operation);
    setError(undefined);
    try {
      if (operation === "export") {
        if (await window.pi.exportBackup(loadWorkbenchPreferences()))
          showFeedback("已导出数据备份。");
      } else if (operation === "preview") {
        const backup = await window.pi.previewBackup(loadWorkbenchPreferences());
        if (mounted.current) {
          token.current = backup?.token;
          setPreview(backup);
        } else if (backup) await window.pi.cancelBackup(backup.token);
      } else if (preview) {
        await window.pi.restoreBackup(preview.token);
        return;
      }
    } catch (reason) {
      if (operation === "restore") {
        setError(reason instanceof Error ? reason.message : String(reason));
      } else {
        showFeedbackError(
          operation === "export" ? "无法导出数据备份。" : "无法打开备份包。",
          reason,
        );
      }
    }
    setPending(null);
  }

  async function cancel(): Promise<void> {
    const previous = token.current;
    token.current = undefined;
    setPreview(null);
    setError(undefined);
    try {
      if (previous) await window.pi.cancelBackup(previous);
    } catch (reason) {
      showFeedbackError("操作失败，请重试。", reason);
    }
  }

  const formatValue = (value: boolean | number): string =>
    typeof value === "boolean"
      ? t(value ? "有" : "无", locale)
      : new Intl.NumberFormat(LOCALE_DETAILS[locale].htmlLang).format(value);

  return (
    <SettingsGroup
      id="settings-backup"
      title={t("数据备份与恢复", locale)}
      searchTarget="数据备份与恢复"
    >
      <div className="settings-list">
        <SettingsItem
          label={t("数据备份", locale)}
          description={t("将聊天、设置、任务、通知和文件标签等本机数据保存到一个备份包。", locale)}
        >
          <Button
            data-settings-target="导出备份"
            size="sm"
            variant="outline"
            disabled={pending !== null}
            onClick={() => void run("export")}
          >
            {t(pending === "export" ? "导出中…" : "导出备份", locale)}
          </Button>
        </SettingsItem>
        <SettingsItem
          label={t("恢复备份", locale)}
          description={t("选择备份包，查看本机数据的覆盖范围。", locale)}
        >
          <Button
            ref={restoreButton}
            data-settings-target="恢复备份"
            size="sm"
            variant="outline"
            disabled={pending !== null}
            onClick={() => void run("preview")}
          >
            {t(pending === "preview" ? "读取备份中…" : "选择备份包", locale)}
          </Button>
        </SettingsItem>
      </div>
      <Dialog
        open={preview !== null}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (!open && pending !== "restore") void cancel();
        }}
      >
        <DialogContent
          showCloseButton={false}
          initialFocus={cancelButton}
          finalFocus={restoreButton}
          className="max-h-[calc(100dvh-4rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t("恢复备份", locale)}</DialogTitle>
            <DialogDescription>
              {t("Pilot 将重启并用备份包替换以下本机数据。", locale)}
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-h-0 gap-3 overflow-y-auto">
            {preview && (
              <>
                <p className="font-medium wrap-anywhere">{preview.name}</p>
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="text-start font-medium">
                        {t("数据", locale)}
                      </th>
                      <th scope="col" className="text-end font-medium">
                        {t("本机", locale)}
                      </th>
                      <th scope="col" className="text-end font-medium">
                        {t("备份包", locale)}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(contentsLabels).map(([key, label]) => {
                      const field = key as keyof BackupContents;
                      return (
                        <tr key={field} className="border-b last:border-b-0">
                          <th scope="row" className="py-1.5 text-start font-normal">
                            {t(label, locale)}
                          </th>
                          <td className="text-end tabular-nums">
                            {formatValue(preview.current[field])}
                          </td>
                          <td className="text-end tabular-nums">
                            {formatValue(preview.incoming[field])}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {preview.currentOwnership && (
                  <Ownership scope="current" value={preview.currentOwnership} />
                )}
                {preview.incomingOwnership && (
                  <Ownership scope="incoming" value={preview.incomingOwnership} />
                )}
                {(preview.credentials.providers > 0 || preview.credentials.services > 0) && (
                  <p className="text-xs text-warning">
                    {t("恢复后需重新填写凭据或登录（提供方 {0} 项，MCP 服务 {1} 项）。", locale, [
                      preview.credentials.providers,
                      preview.credentials.services,
                    ])}
                  </p>
                )}
              </>
            )}
            {error && preview && (
              <p role="alert" className="text-xs wrap-anywhere text-destructive">
                {localizeError(error, locale)}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              ref={cancelButton}
              size="sm"
              variant="outline"
              disabled={pending === "restore"}
              onClick={() => void cancel()}
            >
              {t("取消", locale)}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={pending === "restore"}
              onClick={() => void run("restore")}
            >
              {t(pending === "restore" ? "正在重启…" : "覆盖并重启", locale)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsGroup>
  );
}
