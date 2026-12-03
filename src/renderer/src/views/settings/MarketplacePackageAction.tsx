// @env browser
import { useLayoutEffect, useRef, type JSX } from "react";

import { PluginPackageDialog } from "@renderer/components/ai/plugin-package-dialog";
import { Button } from "@renderer/components/ui/button";
import { t } from "@renderer/lib/i18n";
import type { Locale } from "@shared/contract";
import type { ImportedPluginInfo, PluginPackageSource } from "@shared/imports";

export function MarketplacePackageAction({
  locale,
  installedId,
  source,
  resolveSkillSource,
  disabled,
  onInstalled,
  onManage,
}: {
  locale: Locale;
  installedId?: string;
  source?: PluginPackageSource;
  resolveSkillSource?(): Promise<PluginPackageSource>;
  disabled: boolean;
  onInstalled(items: ImportedPluginInfo[], updated: boolean): void;
  onManage(id: string): void;
}): JSX.Element {
  const manage = useRef<HTMLButtonElement>(null);
  const installedHere = useRef(false);
  useLayoutEffect(() => {
    if (!installedId || !installedHere.current) return;
    installedHere.current = false;
    // The preview releases the modal focus trap after the row is updated.
    const frame = requestAnimationFrame(() => manage.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [installedId]);

  if (installedId) {
    return (
      <Button ref={manage} variant="outline" size="sm" onClick={() => onManage(installedId)}>
        {t("管理", locale)}
      </Button>
    );
  }
  return (
    <PluginPackageDialog
      locale={locale}
      source={source}
      resolveSkillSource={resolveSkillSource}
      disabled={disabled}
      triggerLabel={t("预览安装…", locale)}
      notifyAfterClose
      onInstalled={(items, updated) => {
        installedHere.current = true;
        onInstalled(items, updated);
      }}
    />
  );
}
