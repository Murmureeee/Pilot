// @env browser
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type RefObject,
} from "react";

import { McpSettings } from "@renderer/components/ai/mcp-settings";
import { Button } from "@renderer/components/ui/button";
import { Tabs, TabsList, TabsPanel, TabsTrigger } from "@renderer/components/ui/tabs";
import { localizeError, t } from "@renderer/lib/i18n";
import type { ExtensionManagementTarget, MarketplaceTab } from "@renderer/lib/types";
import type { Locale } from "@shared/contract";
import type { ImportedPluginInfo } from "@shared/imports";

import { PluginMarketplace } from "./PluginMarketplace";
import { SkillsMarketplace } from "./SkillsMarketplace";

export function MarketplaceView({
  locale,
  tab,
  scrollContainer,
  onTabChange,
  onManage,
}: {
  locale: Locale;
  tab: MarketplaceTab;
  scrollContainer: RefObject<HTMLDivElement | null>;
  onTabChange(tab: MarketplaceTab): void;
  onManage(target: ExtensionManagementTarget): void;
}): JSX.Element {
  const [plugins, setPlugins] = useState<ImportedPluginInfo[]>([]);
  const [inventoryError, setInventoryError] = useState("");
  const [visited, setVisited] = useState<MarketplaceTab[]>([tab]);
  const scrollPositions = useRef<Partial<Record<MarketplaceTab, number>>>({});
  if (!visited.includes(tab)) setVisited([...visited, tab]);

  useLayoutEffect(() => {
    scrollContainer.current?.scrollTo({ top: scrollPositions.current[tab] ?? 0 });
  }, [scrollContainer, tab]);

  const loadInventory = useCallback((isActive = (): boolean => true): void => {
    void window.pi.importedPlugins().then(
      (items) => {
        if (isActive()) setPlugins(items);
      },
      (error: unknown) => {
        if (isActive()) setInventoryError(String(error));
      },
    );
  }, []);
  useEffect(() => {
    let live = true;
    loadInventory(() => live);
    return () => {
      live = false;
    };
  }, [loadInventory]);
  const managePlugin = (id: string): void => onManage({ section: "imports", id });
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => {
        if (value === "plugins" || value === "skills" || value === "mcp") {
          scrollPositions.current[tab] = scrollContainer.current?.scrollTop ?? 0;
          onTabChange(value);
        }
      }}
      className="grid min-w-0 gap-5"
      data-marketplace
    >
      <TabsList aria-label={t("扩展市场", locale)}>
        <TabsTrigger value="plugins">{t("插件", locale)}</TabsTrigger>
        <TabsTrigger value="skills">{t("技能", locale)}</TabsTrigger>
        <TabsTrigger value="mcp">MCP</TabsTrigger>
      </TabsList>
      {tab !== "mcp" && inventoryError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs wrap-anywhere text-destructive">
            {localizeError(inventoryError, locale)}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setInventoryError("");
              loadInventory();
            }}
          >
            {t("重试", locale)}
          </Button>
        </div>
      )}
      <TabsPanel value="plugins" keepMounted>
        {visited.includes("plugins") && (
          <PluginMarketplace
            locale={locale}
            installed={plugins}
            onInstalled={setPlugins}
            onManage={managePlugin}
          />
        )}
      </TabsPanel>
      <TabsPanel value="skills" keepMounted>
        {visited.includes("skills") && (
          <SkillsMarketplace
            locale={locale}
            installed={plugins}
            onInstalled={setPlugins}
            onManage={managePlugin}
          />
        )}
      </TabsPanel>
      <TabsPanel value="mcp" keepMounted>
        {visited.includes("mcp") && (
          <McpSettings
            marketplace
            locale={locale}
            composerId={null}
            workingDirectory={null}
            onManage={(id) => onManage({ section: "mcp", id })}
          />
        )}
      </TabsPanel>
    </Tabs>
  );
}
