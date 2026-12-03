// @env browser
import { useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { PluginPackageDialog } from "@renderer/components/ai/plugin-package-dialog";
import { Button } from "@renderer/components/ui/button";
import { Input } from "@renderer/components/ui/input";
import { localizeError, t } from "@renderer/lib/i18n";
import { installedMarketplaceSkill, MARKETPLACE_PLUGIN_STATE } from "@renderer/lib/marketplace";
import { LOCALE_DETAILS } from "@shared/constants";
import type { Locale } from "@shared/contract";
import type { SkillMarketplaceEntry } from "@shared/discovery";
import type { ImportedPluginInfo } from "@shared/imports";

export function SkillsMarketplace({
  locale,
  installed,
  onInstalled,
  onManage,
}: {
  locale: Locale;
  installed: readonly ImportedPluginInfo[];
  onInstalled(items: ImportedPluginInfo[]): void;
  onManage(id: string): void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<SkillMarketplaceEntry[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const trimmed = query.trim();
  const number = new Intl.NumberFormat(LOCALE_DETAILS[locale].htmlLang);

  const search = async (): Promise<void> => {
    if (busy || !trimmed) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setEntries(await window.pi.searchMarketplaceSkills(trimmed));
    } catch (cause) {
      setEntries(undefined);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid min-w-0 gap-4" data-discovery="skills">
      <form
        className="grid min-w-0 gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <label htmlFor="skill-marketplace-query" className="text-sm font-medium">
          {t("搜索 skills.sh", locale)}
        </label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Input
            id="skill-marketplace-query"
            type="search"
            maxLength={200}
            value={query}
            className="min-w-0 flex-1 basis-44"
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={!trimmed || busy}>
            {t("搜索", locale)}
          </Button>
        </div>
      </form>
      {busy && (
        <output className="text-xs text-muted-foreground">
          {t("正在搜索 skills.sh…", locale)}
        </output>
      )}
      {error && (
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
      {notice && <output className="text-xs text-muted-foreground">{t(notice, locale)}</output>}
      {entries && (
        <div className="settings-list" aria-busy={busy}>
          {entries.length === 0 && (
            <ListEmpty
              title={t("没有匹配的技能", locale)}
              description={t("换一个名称再搜索。", locale)}
            />
          )}
          {entries.map((entry) => {
            const { id, name, source, installs } = entry;
            const skill = installedMarketplaceSkill(installed, entry);
            return (
              <article
                key={source + "/" + id}
                className="settings-row items-start"
                data-skill-marketplace-entry={id}
              >
                <div className="grid min-w-0 flex-1 basis-44 gap-0.5">
                  <h3 className="text-sm font-medium wrap-anywhere">{name}</h3>
                  <p className="text-xs wrap-anywhere text-muted-foreground">{source}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("安装次数 {0}", locale, [number.format(installs)])}
                  </p>
                  {skill && (
                    <p className="text-xs text-muted-foreground">
                      {t(MARKETPLACE_PLUGIN_STATE[skill.enabled], locale)}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {skill && (
                    <Button variant="outline" size="sm" onClick={() => onManage(skill.id)}>
                      {t("管理", locale)}
                    </Button>
                  )}
                  <PluginPackageDialog
                    locale={locale}
                    pluginId={skill?.id}
                    disabled={busy}
                    resolveSkillSource={() => window.pi.resolveMarketplaceSkill(source, id)}
                    onInstalled={(items) => {
                      onInstalled(items);
                      setNotice("技能已安装，可在插件设置中启用。");
                    }}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
