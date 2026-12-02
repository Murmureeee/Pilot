// @env browser
import { Tabs } from "@base-ui/react/tabs";
import type { JSX } from "react";

import { McpSettings } from "@renderer/components/ai/mcp-settings";
import { t } from "@renderer/lib/i18n";
import type { MarketplaceTab } from "@renderer/lib/types";
import type { Locale } from "@shared/contract";

import { PluginMarketplace } from "./PluginMarketplace";
import { SkillsMarketplace } from "./SkillsMarketplace";

const TAB_CLASS =
  "relative px-3 py-2.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-active:text-foreground data-active:after:absolute data-active:after:inset-x-0 data-active:after:bottom-0 data-active:after:h-0.5 data-active:after:bg-foreground";

export function MarketplaceView({
  locale,
  tab,
  onTabChange,
}: {
  locale: Locale;
  tab: MarketplaceTab;
  onTabChange(tab: MarketplaceTab): void;
}): JSX.Element {
  return (
    <Tabs.Root
      value={tab}
      onValueChange={(value) => {
        if (value === "plugins" || value === "skills" || value === "mcp") onTabChange(value);
      }}
      className="grid min-w-0 gap-5"
      data-marketplace
    >
      <Tabs.List aria-label={t("插件市场", locale)} className="flex flex-wrap gap-2 border-b">
        <Tabs.Tab value="plugins" className={TAB_CLASS}>
          {t("插件", locale)}
        </Tabs.Tab>
        <Tabs.Tab value="skills" className={TAB_CLASS}>
          {t("技能", locale)}
        </Tabs.Tab>
        <Tabs.Tab value="mcp" className={TAB_CLASS}>
          MCP
        </Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="plugins" className="min-w-0">
        <PluginMarketplace locale={locale} />
      </Tabs.Panel>
      <Tabs.Panel value="skills" className="min-w-0">
        <SkillsMarketplace locale={locale} />
      </Tabs.Panel>
      <Tabs.Panel value="mcp" className="min-w-0">
        <McpSettings marketplace locale={locale} composerId={null} workingDirectory={null} />
      </Tabs.Panel>
    </Tabs.Root>
  );
}
