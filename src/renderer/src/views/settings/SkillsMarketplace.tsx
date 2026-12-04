// @env browser
import { BookOpenIcon } from "lucide-react";
import { useRef, useState, type JSX } from "react";

import { ListEmpty } from "@renderer/components/ai/list-empty";
import { Button } from "@renderer/components/ui/button";
import { Input } from "@renderer/components/ui/input";
import { localizeError, t } from "@renderer/lib/i18n";
import { installedMarketplaceSkill, MARKETPLACE_PLUGIN_STATE } from "@renderer/lib/marketplace";
import { LOCALE_DETAILS } from "@shared/constants";
import type { Locale } from "@shared/contract";
import type { SkillMarketplaceEntry } from "@shared/discovery";
import type { ImportedPluginInfo } from "@shared/imports";

import { MarketplaceCard, MarketplaceGrid } from "./MarketplaceCard";
import { MarketplacePackageAction } from "./MarketplacePackageAction";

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
  const [lastSearch, setLastSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const trimmed = query.trim();
  const number = new Intl.NumberFormat(LOCALE_DETAILS[locale].htmlLang);

  const search = async (keyword: string): Promise<void> => {
    if (busy || !keyword) return;
    setLastSearch(keyword);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setEntries(await window.pi.searchMarketplaceSkills(keyword));
    } catch (cause) {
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
          void search(trimmed);
        }}
      >
        <label htmlFor="skill-marketplace-query" className="text-sm font-medium">
          {t("搜索 skills.sh", locale)}
        </label>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Input
            ref={searchInput}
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
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs wrap-anywhere text-destructive">
            {localizeError(error, locale)}
          </p>
          <Button variant="outline" size="sm" onClick={() => void search(lastSearch)}>
            {t("重试", locale)}
          </Button>
        </div>
      )}
      {notice && <output className="text-xs text-muted-foreground">{t(notice, locale)}</output>}
      {!busy && !error && entries?.length === 0 && (
        <div>
          <ListEmpty
            title={t("没有匹配的技能", locale)}
            description={t("换一个名称再搜索。", locale)}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setQuery("");
              setEntries(undefined);
              searchInput.current?.focus();
            }}
          >
            {t("清除筛选", locale)}
          </Button>
        </div>
      )}
      {entries && entries.length > 0 && (
        <MarketplaceGrid busy={busy}>
          {entries.map((entry) => {
            const { id, name, source, installs } = entry;
            const skill = installedMarketplaceSkill(installed, entry);
            return (
              <MarketplaceCard
                key={source + "/" + id}
                data-skill-marketplace-entry={id}
                icon={<BookOpenIcon aria-hidden="true" />}
                name={name}
                source={source}
                description={t("安装次数 {0}", locale, [number.format(installs)])}
                status={skill && t(MARKETPLACE_PLUGIN_STATE[skill.enabled], locale)}
                actions={
                  <MarketplacePackageAction
                    locale={locale}
                    installedId={skill?.id}
                    disabled={busy}
                    resolveSkillSource={() => window.pi.resolveMarketplaceSkill(source, id)}
                    onManage={onManage}
                    onInstalled={(items) => {
                      onInstalled(items);
                      setNotice("技能已安装，可在技能设置中启用。");
                    }}
                  />
                }
              />
            );
          })}
        </MarketplaceGrid>
      )}
    </section>
  );
}
