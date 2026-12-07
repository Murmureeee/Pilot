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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type {
  SettingsMigrationCategory,
  SettingsMigrationPolicy,
  SettingsMigrationPreview,
} from "@shared/settings-migration";

import { SettingsGroup, SettingsItem } from "./SettingsGroup";

const categories: Record<SettingsMigrationCategory, string> = {
  providers: "供应商与模型",
  skills: "独立技能",
  mcp: "MCP 定义",
  workflow: "工作流设置",
};
const policies: Record<SettingsMigrationPolicy, string> = {
  merge: "保留本机冲突项",
  replace: "替换本机冲突项",
  skip: "跳过此类别",
};
const categoryIds = Object.keys(categories) as SettingsMigrationCategory[];

export function SettingsMigration(): JSX.Element {
  const locale = useLocale();
  const exportTrigger = useRef<HTMLButtonElement>(null);
  const importTrigger = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const mounted = useRef(false);
  const previewToken = useRef<string>(undefined);
  const working = useRef(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [selection, setSelection] = useState<SettingsMigrationCategory[]>(categoryIds);
  const [preview, setPreview] = useState<SettingsMigrationPreview | null>(null);
  const [policy, setPolicy] = useState<
    Partial<Record<SettingsMigrationCategory, SettingsMigrationPolicy>>
  >({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (previewToken.current)
        void window.pi.settingsCancelMigration(previewToken.current).catch(() => {});
    };
  }, []);

  const run = async (action: () => Promise<void>, inline = false): Promise<void> => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      if (inline) setError(cause instanceof Error ? cause.message : String(cause));
      else showFeedbackError("无法打开迁移包。", cause);
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  const read = (): void => {
    void run(async () => {
      const next = await window.pi.settingsPreviewMigration();
      if (!next) return;
      if (!mounted.current) {
        await window.pi.settingsCancelMigration(next.token);
        return;
      }
      previewToken.current = next.token;
      setPolicy({});
      setPreview(next);
    });
  };
  const cancel = (): void => {
    const token = previewToken.current;
    previewToken.current = undefined;
    setPreview(null);
    setError("");
    if (token)
      void window.pi
        .settingsCancelMigration(token)
        .catch((cause: unknown) => showFeedbackError("操作失败，请重试。", cause));
  };

  return (
    <SettingsGroup id="settings-migration" title={t("设置迁移", locale)}>
      <div className="settings-list">
        <SettingsItem
          label={t("导出可迁移设置", locale)}
          description={t("选择要迁移的类别。凭据和项目信任在目标设备重新配置。", locale)}
        >
          <Button
            ref={exportTrigger}
            data-settings-migration-export
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setError("");
              setExportOpen(true);
            }}
          >
            {t("导出迁移包", locale)}
          </Button>
        </SettingsItem>
        <SettingsItem
          label={t("导入可迁移设置", locale)}
          description={t("预览新增、同名冲突和需要重新配置的条目。", locale)}
        >
          <Button
            ref={importTrigger}
            data-settings-migration-import
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={read}
          >
            {t("选择迁移包", locale)}
          </Button>
        </SettingsItem>
      </div>
      <Dialog
        open={exportOpen}
        onOpenChange={(open) => {
          if (!busy) setExportOpen(open);
        }}
      >
        <DialogContent
          data-settings-migration-export-dialog
          finalFocus={exportTrigger}
          closeLabel={t("关闭", locale)}
        >
          <DialogHeader>
            <DialogTitle>{t("导出可迁移设置", locale)}</DialogTitle>
            <DialogDescription>
              {t("选择要迁移的类别。凭据和项目信任在目标设备重新配置。", locale)}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {categoryIds.map((key) => (
              <label key={key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  data-migration-category={key}
                  checked={selection.includes(key)}
                  disabled={busy}
                  onChange={({ target }) =>
                    setSelection((current) =>
                      target.checked ? [...current, key] : current.filter((entry) => entry !== key),
                    )
                  }
                />
                {t(categories[key], locale)}
              </label>
            ))}
            {error && (
              <p role="alert" className="text-destructive">
                {localizeError(error, locale)}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setExportOpen(false)}
            >
              {t("取消", locale)}
            </Button>
            <Button
              size="sm"
              disabled={busy || !selection.length}
              onClick={() =>
                void run(async () => {
                  if (await window.pi.settingsExportMigration(selection)) {
                    setExportOpen(false);
                    showFeedback("已导出迁移包。");
                  }
                }, true)
              }
            >
              {t("导出所选设置", locale)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open && !busy) cancel();
        }}
      >
        <DialogContent
          data-settings-migration-preview
          layout="scrollable"
          className="sm:max-w-xl"
          showCloseButton={false}
          initialFocus={cancelButton}
          finalFocus={importTrigger}
        >
          <DialogHeader>
            <DialogTitle>{t("预览设置迁移", locale)}</DialogTitle>
            <DialogDescription>
              {t("导入的 MCP 服务、技能与定时任务将停用。", locale)}
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-h-0 content-start gap-3 overflow-y-auto p-0.5">
            {preview?.categories.map(({ category, added, conflicts, needsConfiguration }) => (
              <section
                key={category}
                data-migration-category={category}
                className="grid gap-2 rounded-md border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">{t(categories[category], locale)}</h3>
                  <Select
                    value={policy[category] ?? "merge"}
                    disabled={busy}
                    onValueChange={(value) =>
                      setPolicy((current) => ({
                        ...current,
                        [category]: value as SettingsMigrationPolicy,
                      }))
                    }
                  >
                    <SelectTrigger
                      data-migration-policy
                      size="sm"
                      aria-label={t(categories[category], locale)}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {Object.entries(policies).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {t(label, locale)}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                {[
                  ["新增", added],
                  ["同名冲突", conflicts],
                  ["需重新配置", needsConfiguration],
                ].map(
                  ([label, items]) =>
                    typeof label === "string" &&
                    Array.isArray(items) &&
                    items.length > 0 && (
                      <p key={label} className="text-xs wrap-anywhere text-muted-foreground">
                        {t(label, locale)} · {items.join("、")}
                      </p>
                    ),
                )}
              </section>
            ))}
            {error && (
              <p role="alert" className="text-destructive">
                {localizeError(error, locale)}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button ref={cancelButton} size="sm" variant="outline" disabled={busy} onClick={cancel}>
              {t("取消", locale)}
            </Button>
            <Button
              size="sm"
              disabled={
                busy || !preview?.categories.some(({ category }) => policy[category] !== "skip")
              }
              onClick={() => {
                if (!preview) return;
                void run(async () => {
                  await window.pi.settingsApplyMigration(preview.token, policy);
                  previewToken.current = undefined;
                  setPreview(null);
                  showFeedback("已应用迁移设置。");
                }, true);
              }}
            >
              {t("应用所选设置", locale)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsGroup>
  );
}
