// @env browser
import { useRef, useState, type JSX } from "react";

import { Alert, AlertTitle } from "@renderer/components/ui/alert";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@renderer/components/ui/dialog";
import { showFeedback } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { SettingsItem } from "@renderer/views/settings/SettingsGroup";
import { LOCALE_DETAILS } from "@shared/constants";
import type { Locale } from "@shared/contract";
import type { StorageUsage } from "@shared/storage";

function size(bytes: number, locale: Locale): string {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  const value = (bytes / 1024 ** power).toLocaleString(LOCALE_DETAILS[locale].htmlLang, {
    maximumFractionDigits: 1,
  });
  return value + " " + units[power];
}

export function StorageUsageSettings(): JSX.Element {
  const locale = useLocale();
  const scan = useRef<HTMLButtonElement>(null);
  const preview = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [usage, setUsage] = useState<StorageUsage>();
  const [reading, setReading] = useState(false);
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");

  const measure = async (): Promise<void> => {
    setError("");
    setReading(true);
    try {
      setUsage(await window.pi.storageUsage());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法统计存储空间。请重试。");
    } finally {
      setReading(false);
    }
  };

  const clear = async (): Promise<void> => {
    if (!usage?.token || clearing) return;
    setClearing(true);
    try {
      const cacheBytes = await window.pi.clearHttpCache(usage.token);
      setUsage({ ...usage, cacheBytes, token: undefined });
      showFeedback("已清除 HTTP 缓存。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法清除 HTTP 缓存。请重新统计后重试。");
    } finally {
      setOpen(false);
      setClearing(false);
    }
  };

  const cache =
    usage?.cacheBytes == null
      ? t("无法读取缓存大小。请重新统计。", locale)
      : size(usage.cacheBytes, locale);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!clearing) setOpen(next);
      }}
    >
      <SettingsItem
        label={t("存储空间", locale)}
        description={t("查看聊天记录、图片、诊断日志和 HTTP 缓存的占用。", locale)}
      >
        <Button
          ref={scan}
          data-settings-target="存储空间"
          variant="outline"
          size="sm"
          disabled={reading}
          focusableWhenDisabled
          onClick={() => void measure()}
        >
          {t(reading ? "统计中…" : usage ? "重新统计" : "统计占用", locale)}
        </Button>
      </SettingsItem>
      {usage && (
        <div className="settings-row" aria-busy={reading}>
          <dl
            className="grid min-w-0 flex-1 basis-52 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm"
            aria-live="polite"
          >
            <dt>{t("聊天记录", locale)}</dt>
            <dd className="text-right tabular-nums">{size(usage.transcriptBytes, locale)}</dd>
            <dt className="pl-3 text-xs text-muted-foreground">{t("其中的历史图片", locale)}</dt>
            <dd className="text-right text-xs text-muted-foreground tabular-nums">
              {size(usage.imageBytes, locale)}
            </dd>
            <dt>{t("诊断日志", locale)}</dt>
            <dd className="text-right tabular-nums">{size(usage.logBytes, locale)}</dd>
            <dt>{t("HTTP 缓存", locale)}</dt>
            <dd className="text-right tabular-nums">{usage.cacheBytes == null ? "—" : cache}</dd>
          </dl>
          {usage.token && !error && (
            <DialogTrigger asChild>
              <Button ref={preview} variant="outline" size="sm" disabled={reading}>
                {t("清除缓存…", locale)}
              </Button>
            </DialogTrigger>
          )}
        </div>
      )}
      {error || usage?.skippedFiles || usage?.cacheBytes === null ? (
        <div className="settings-row">
          <Alert variant={error ? "destructive" : "warning"}>
            {error && <AlertTitle>{localizeError(error, locale)}</AlertTitle>}
            {!!usage?.skippedFiles && (
              <AlertTitle>
                {t("有 {0} 项无法完整统计。请检查文件和访问权限后重试。", locale, [
                  usage.skippedFiles,
                ])}
              </AlertTitle>
            )}
            {usage?.cacheBytes === null && <AlertTitle>{cache}</AlertTitle>}
          </Alert>
        </div>
      ) : null}
      <DialogContent
        layout="scrollable"
        showCloseButton={false}
        initialFocus={cancel}
        finalFocus={() => preview.current ?? scan.current}
      >
        <DialogHeader>
          <DialogTitle>{t("清除 HTTP 缓存？", locale)}</DialogTitle>
        </DialogHeader>
        <DialogDescription className="overflow-y-auto">
          {t(
            "将清除 Pilot 窗口的 HTTP 缓存（{0}）。下次访问时会重新下载。聊天、草稿、日志、登录状态和备份都会保留。",
            locale,
            [cache],
          )}
        </DialogDescription>
        <DialogFooter>
          <DialogClose asChild>
            <Button ref={cancel} variant="outline" disabled={clearing}>
              {t("取消", locale)}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            onClick={() => void clear()}
            disabled={clearing}
            focusableWhenDisabled
          >
            {t(clearing ? "清除中…" : "清除缓存", locale)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
