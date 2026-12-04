// @env browser
import { cn } from "cn";
import { useEffect, useLayoutEffect, useRef, useState, type JSX } from "react";

import { McpSettings } from "@renderer/components/ai/mcp-settings";
import {
  SettingsRecoveryNotice,
  StorageUpgradeNotice,
} from "@renderer/components/ai/settings-recovery-notice";
import { SETTINGS_SECTION_DESCRIPTIONS, SETTINGS_SECTION_LABELS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import type { ExtensionManagementTarget } from "@renderer/lib/types";
import { selectProjectDirectory, useAgentStore } from "@renderer/stores/agent";
import type { AppInfo } from "@shared/contract";

import { AboutSettings } from "./settings/AboutSettings";
import { AppearanceSettings } from "./settings/AppearanceSettings";
import { ArchivedSettings } from "./settings/ArchivedSettings";
import { DataSettings } from "./settings/DataSettings";
import { GeneralSettings } from "./settings/GeneralSettings";
import { MarketplaceView } from "./settings/MarketplaceView";
import { PermissionSettings } from "./settings/PermissionSettings";
import { PersonalizationSettings } from "./settings/PersonalizationSettings";
import { ProviderSettings } from "./settings/ProviderSettings";
import { ScheduledTaskSettings } from "./settings/ScheduledTaskSettings";
import { ShortcutSettings } from "./settings/ShortcutSettings";
import { SkillSettings } from "./settings/SkillSettings";
import { UsageSettings } from "./settings/UsageSettings";

export function SettingsView({
  marketplaceShortcut,
  onMarketplaceShortcutChange,
}: {
  marketplaceShortcut: boolean;
  onMarketplaceShortcutChange(visible: boolean): void;
}): JSX.Element {
  const settings = useAgentStore((s) => s.settings);
  const sessionStorageUpgrade = useAgentStore((s) => s.sessionStorageUpgrade);
  const locale = useLocale();
  const section = useAgentStore((s) => s.settingsSection);
  const focusRequest = useAgentStore((s) => s.settingsFocus);
  const marketplaceTab = useAgentStore((s) => s.marketplaceTab);
  const openMarketplace = useAgentStore((s) => s.openMarketplace);
  const setMarketplaceTab = useAgentStore((s) => s.setMarketplaceTab);
  const setSection = useAgentStore((s) => s.setSettingsSection);
  const composerId = useAgentStore((s) => s.composerId);
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousSection = useRef(section);
  const handledFocus = useRef<typeof focusRequest>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>();
  const [managementTarget, setManagementTarget] = useState<ExtensionManagementTarget>();
  if (managementTarget && managementTarget.section !== section) setManagementTarget(undefined);
  const workingDirectory = useAgentStore(selectProjectDirectory);

  useEffect(() => {
    void window.pi.getAppInfo().then(setAppInfo, () => setAppInfo(null));
  }, []);

  useLayoutEffect(() => {
    const sectionChanged = previousSection.current !== section;
    if (sectionChanged) scroller.current?.scrollTo(0, 0);
    previousSection.current = section;
    if (focusRequest && focusRequest !== handledFocus.current) {
      if (focusRequest.target && appInfo === undefined) return;
      handledFocus.current = focusRequest;
      const pane = scroller.current;
      const target = focusRequest.target
        ? pane?.querySelector<HTMLElement>(
            '[data-settings-target="' + CSS.escape(focusRequest.target) + '"]',
          )
        : undefined;
      if (pane && target && !target.matches(":disabled") && !target.closest("[hidden]")) {
        for (let parent = target.parentElement; parent; parent = parent.parentElement) {
          if (parent instanceof HTMLDetailsElement && parent.firstElementChild !== target)
            parent.open = true;
          if (parent === pane) break;
        }
        target.focus({ preventScroll: true });
        if (document.activeElement === target) {
          target.scrollIntoView({ block: "center" });
          // The sidebar can still be resizing the settings pane after focus lands.
          const observer = new ResizeObserver(() => {
            if (document.activeElement !== target) {
              observer.disconnect();
              return;
            }
            const control = target.getBoundingClientRect();
            const viewport = pane.getBoundingClientRect();
            if (control.top < viewport.top || control.bottom > viewport.bottom)
              target.scrollIntoView({ block: "center" });
          });
          observer.observe(pane);
          return () => observer.disconnect();
        }
      }
      scroller.current?.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    } else if (section === "marketplace") {
      heading.current?.focus({ preventScroll: true });
    }
  }, [appInfo, focusRequest, section]);

  return (
    <div
      ref={scroller}
      className="settings-scroll min-h-0 flex-1 [scrollbar-gutter:stable_both-edges] overflow-y-auto"
    >
      <div
        className={cn("workspace-column grid gap-8 pt-8 pb-12 sm:pt-10", {
          "max-w-6xl": section === "marketplace",
        })}
      >
        <header className="grid gap-1.5">
          <h1
            ref={heading}
            data-settings-heading
            tabIndex={-1}
            className="text-xl leading-tight font-semibold tracking-tight"
          >
            {t(SETTINGS_SECTION_LABELS[section], locale)}
          </h1>
          <p className="text-sm leading-6 text-muted-foreground">
            {t(SETTINGS_SECTION_DESCRIPTIONS[section], locale)}
          </p>
        </header>

        {settings?.recovery && <SettingsRecoveryNotice recovery={settings.recovery} />}
        {sessionStorageUpgrade && <StorageUpgradeNotice issue={sessionStorageUpgrade} />}

        {/* Keep in-progress edits when the settings page changes. */}
        <div hidden={section !== "general"} className="min-w-0">
          {settings && (
            <GeneralSettings settings={settings} isWindows={appInfo?.isWindows ?? false} />
          )}
        </div>

        {section === "appearance" && (
          <AppearanceSettings
            marketplaceShortcut={marketplaceShortcut}
            onMarketplaceShortcutChange={onMarketplaceShortcutChange}
          />
        )}

        {section === "permissions" && settings && <PermissionSettings settings={settings} />}

        <div hidden={section !== "providers"} className="min-w-0">
          {settings && <ProviderSettings settings={settings} />}
        </div>

        <div hidden={section !== "persona"}>
          {settings && (
            <PersonalizationSettings
              savedInstructions={settings.persona}
              templates={settings.promptTemplates}
            />
          )}
        </div>

        {section === "shortcuts" && <ShortcutSettings />}
        {section === "scheduledTasks" && <ScheduledTaskSettings />}

        {section === "archived" && <ArchivedSettings />}

        {section === "usage" && <UsageSettings />}

        {section === "data" && <DataSettings appInfo={appInfo ?? null} />}

        {section === "about" && <AboutSettings appInfo={appInfo ?? null} />}

        {section === "marketplace" && (
          <MarketplaceView
            locale={locale}
            tab={marketplaceTab}
            scrollContainer={scroller}
            onTabChange={setMarketplaceTab}
            onManage={(target) => {
              setManagementTarget(target);
              setSection(target.section);
            }}
          />
        )}

        {section === "skills" && composerId && (
          <SkillSettings
            key={composerId + ":" + (workingDirectory ?? "")}
            composerId={composerId}
            workingDirectory={workingDirectory}
            onDiscover={() => openMarketplace("skills")}
            focusId={managementTarget?.section === "skills" ? managementTarget.id : undefined}
          />
        )}

        {section === "mcp" && (
          <McpSettings
            composerId={composerId}
            locale={locale}
            workingDirectory={workingDirectory}
            onDiscover={() => openMarketplace("mcp")}
            focusId={managementTarget?.section === "mcp" ? managementTarget.id : undefined}
          />
        )}
      </div>
    </div>
  );
}
