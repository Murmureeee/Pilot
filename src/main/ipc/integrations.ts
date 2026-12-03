// @env node
import { app, dialog } from "electron";

import type { McpOAuthRef } from "@shared/mcp";
import type { ProjectExtensionSource } from "@shared/project-config";

import { IPC } from "../../shared/contract";
import { NATIVE_DIALOG_TITLES } from "../constants";
import {
  browsePluginMarketplace,
  listPluginMarketplaces,
  rememberMarketplace,
} from "../discovery/marketplace";
import {
  addMcpRegistrySource,
  listMcpRegistrySources,
  mcpRegistrySearchAddress,
  removeMcpRegistrySource,
  searchMcpRegistry,
} from "../discovery/registry";
import {
  resolveGitSkillSource,
  resolveSkillMarketplaceSource,
  searchSkillsMarketplace,
} from "../discovery/skills";
import {
  importedPlugins,
  prepareExternalImport,
  previewExternalImport,
  toggleImportedPlugin,
} from "../external-import";
import { resolveImportLocations } from "../external-import/locations";
import {
  PACKAGE_BUSY,
  PACKAGE_CHANGED,
  PACKAGE_NOT_FOUND,
} from "../external-import/package-constants";
import {
  installPluginPackage,
  previewPluginPackage,
  uninstallPluginPackage,
} from "../external-import/packages";
import { loadProjectConfig, projectMcpServers, projectTrustState } from "../project-config";
import { projectExtensionId } from "../project-config/extensions";
import { saveMcpServer } from "../settings/mcp";
import type { McpServerConfig } from "../settings/types";
import { handle } from "./transport";
import type { IpcContext } from "./types";

export function registerIntegrationRoutes(
  ctx: Pick<
    IpcContext,
    | "settingsDir"
    | "skillsDir"
    | "getSettings"
    | "saveSettings"
    | "mcp"
    | "host"
    | "request"
    | "exit"
  >,
): void {
  handle(IPC.settingsImportedPlugins, () => importedPlugins(ctx.getSettings(), ctx.skillsDir));
  const importLocations = (project: string | null): ReturnType<typeof resolveImportLocations> =>
    resolveImportLocations(app.getPath("home"), ctx.settingsDir, ctx.skillsDir, project);
  const listMcp = (reconnectId?: string): ReturnType<IpcContext["mcp"]["list"]> =>
    ctx.mcp.list(ctx.host.getWorkingDirectory(), reconnectId, ctx.host.hasActiveRun());
  handle(IPC.settingsPreviewExternalImport, (_event, kind, project) =>
    previewExternalImport(kind, ctx.getSettings(), importLocations(project)),
  );
  handle(IPC.settingsImportExternal, async (_event, kind, project, selectedIds) => {
    const apply = await prepareExternalImport(
      kind,
      selectedIds,
      ctx.getSettings(),
      importLocations(project),
    );
    const { settings, report } = apply(ctx.getSettings());
    if (report.skills || report.plugins || report.servers) ctx.saveSettings(settings);
    return report;
  });
  handle(IPC.settingsToggleImportedPlugin, async (_event, id, enabled) => {
    const current = ctx.getSettings();
    const settings = toggleImportedPlugin(current, id, enabled);
    if (current !== settings) {
      ctx.saveSettings(settings);
      ctx.host.publishSnapshot();
      await listMcp();
    }
    return importedPlugins(ctx.getSettings(), ctx.skillsDir);
  });
  handle(IPC.settingsPickImportDirectory, async (_event, locale) => {
    const result = await dialog.showOpenDialog({
      title: NATIVE_DIALOG_TITLES[locale].importProject,
      defaultPath: ctx.getSettings().workingDirectory ?? app.getPath("home"),
      properties: ["openDirectory"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  const idle = (): void => {
    if (ctx.host.hasActiveRun()) throw new Error(PACKAGE_BUSY);
  };
  const withServersClosed = async (ids: readonly string[], change: () => void): Promise<void> => {
    idle();
    await ctx.mcp.withPluginServersClosed(ids, () => {
      idle();
      change();
    });
  };
  handle(IPC.settingsPickPluginPackage, async (_event, kind, locale) => {
    const result = await dialog.showOpenDialog({
      title: NATIVE_DIALOG_TITLES[locale][kind === "directory" ? "pluginDirectory" : "pluginZip"],
      properties: kind === "directory" ? ["openDirectory"] : ["openFile"],
      filters: kind === "zip" ? [{ name: "ZIP", extensions: ["zip"] }] : undefined,
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  handle(IPC.settingsPreviewPluginPackage, (_event, source) =>
    previewPluginPackage(source, ctx.getSettings(), importLocations(null)),
  );
  handle(IPC.settingsInstallPluginPackage, async (_event, source, token) => {
    await installPluginPackage(
      source,
      token,
      importLocations(null),
      ctx.getSettings,
      ctx.saveSettings,
      withServersClosed,
    );
    ctx.host.publishSnapshot();
    return importedPlugins(ctx.getSettings(), ctx.skillsDir);
  });
  const projectExtension = (
    composerId: string,
    extensionId: string,
    directory: string | undefined,
  ): ProjectExtensionSource => {
    ctx.host.checkComposerId(composerId);
    const current = ctx.host.getProjectDirectory();
    const extension =
      directory && directory === current
        ? loadProjectConfig(directory).extensions.find(
            (source) => projectExtensionId(source) === extensionId,
          )
        : undefined;
    if (!extension) throw new Error("项目扩展声明已更改。请刷新项目配置后重新预览。");
    return extension;
  };
  const resolveProjectExtension = (
    declaration: ProjectExtensionSource,
  ): Promise<ProjectExtensionSource> =>
    declaration.skill && !declaration.path
      ? resolveGitSkillSource(declaration, declaration.skill, true).then((source) => ({
          ...source,
          sha: declaration.sha,
        }))
      : Promise.resolve(declaration);
  handle(IPC.sessionPreviewProjectExtension, async (_event, composerId, extensionId) => {
    const directory = ctx.host.getProjectDirectory();
    const declaration = projectExtension(composerId, extensionId, directory);
    const source = await resolveProjectExtension(declaration);
    const preview = await previewPluginPackage(
      source,
      ctx.getSettings(),
      importLocations(null),
      declaration,
    );
    projectExtension(composerId, extensionId, directory);
    return preview;
  });
  handle(IPC.sessionInstallProjectExtension, async (_event, composerId, extensionId, token) => {
    idle();
    const directory = ctx.host.getProjectDirectory();
    const declaration = projectExtension(composerId, extensionId, directory);
    const source = await resolveProjectExtension(declaration);
    await installPluginPackage(
      source,
      token,
      importLocations(null),
      () => {
        idle();
        projectExtension(composerId, extensionId, directory);
        return ctx.getSettings();
      },
      ctx.saveSettings,
      withServersClosed,
      declaration,
    );
    ctx.host.publishSnapshot();
    return importedPlugins(ctx.getSettings(), ctx.skillsDir);
  });
  handle(IPC.settingsUninstallPlugin, async (_event, id) => {
    idle();
    const plugin = ctx.getSettings().importedPlugins?.find((entry) => entry.id === id);
    if (!plugin) throw new Error(PACKAGE_NOT_FOUND);
    await withServersClosed(plugin.serverIds, () => {
      const current = ctx.getSettings();
      const latest = current.importedPlugins?.find((entry) => entry.id === id);
      if (!latest || latest.managed?.contentId !== plugin.managed?.contentId)
        throw new Error(PACKAGE_CHANGED);
      uninstallPluginPackage(id, importLocations(null), current, ctx.saveSettings);
    });
    ctx.host.publishSnapshot();
    return importedPlugins(ctx.getSettings(), ctx.skillsDir);
  });

  handle(IPC.settingsPluginMarketplaces, () => listPluginMarketplaces(ctx.getSettings()));
  handle(IPC.settingsBrowsePluginMarketplace, async (_event, location, remember) => {
    const catalog = await browsePluginMarketplace(location);
    if (remember) {
      const current = ctx.getSettings();
      const next = rememberMarketplace(current, catalog);
      if (current !== next) ctx.saveSettings(next);
    }
    return catalog;
  });
  handle(IPC.settingsRemovePluginMarketplace, (_event, location) => {
    const current = ctx.getSettings();
    const next = current.pluginMarketplaces?.filter((source) => source.location !== location);
    if (next && next.length !== current.pluginMarketplaces?.length)
      ctx.saveSettings({ ...current, pluginMarketplaces: next });
    return listPluginMarketplaces(ctx.getSettings());
  });
  handle(IPC.settingsMcpRegistrySources, () => listMcpRegistrySources(ctx.getSettings()));
  handle(IPC.settingsMarketplaceMcpServers, () =>
    (ctx.getSettings().mcpServers ?? []).map(({ id, enabled, registryKey, transport }) => ({
      id,
      enabled,
      registryKey,
      transport,
    })),
  );
  handle(IPC.settingsAddMcpRegistrySource, async (_event, location) => {
    const current = ctx.getSettings();
    const pending = addMcpRegistrySource(current, location);
    if (current !== pending) {
      await searchMcpRegistry("", undefined, ctx.request, pending.mcpRegistrySources?.at(-1));
      const latest = ctx.getSettings();
      const next = addMcpRegistrySource(latest, location);
      if (latest !== next) ctx.saveSettings(next);
    }
    return listMcpRegistrySources(ctx.getSettings());
  });
  handle(IPC.settingsRemoveMcpRegistrySource, (_event, location) => {
    const current = ctx.getSettings();
    const next = removeMcpRegistrySource(current, location);
    if (current !== next) ctx.saveSettings(next);
    return listMcpRegistrySources(ctx.getSettings());
  });
  handle(IPC.settingsSearchMcpRegistry, (_event, query, cursor, location) =>
    searchMcpRegistry(
      query,
      cursor,
      ctx.request,
      mcpRegistrySearchAddress(ctx.getSettings(), location),
    ),
  );
  handle(IPC.settingsSearchMarketplaceSkills, (_event, query) =>
    searchSkillsMarketplace(query, ctx.request),
  );
  handle(IPC.settingsResolveMarketplaceSkill, (_event, source, skillId) =>
    resolveSkillMarketplaceSource(source, skillId),
  );

  handle(IPC.settingsMcpList, () => listMcp());
  handle(IPC.settingsMcpSave, async (_event, input) => {
    await saveMcpServer(ctx.getSettings, ctx.saveSettings, input);
    return listMcp();
  });
  handle(IPC.settingsMcpReconnect, (_event, id) => listMcp(id));
  const oauthConfig = ({ id, composerId }: McpOAuthRef): McpServerConfig | undefined => {
    const settings = ctx.getSettings();
    if (composerId === undefined) return settings.mcpServers?.find((server) => server.id === id);
    try {
      ctx.host.checkComposerId(composerId);
    } catch {
      return;
    }
    const directory = ctx.host.getProjectDirectory();
    if (!directory) return;
    const config = loadProjectConfig(directory);
    if (projectTrustState(settings, config) !== "trusted") return;
    return projectMcpServers(config).find((server) => server.id === id);
  };
  handle(IPC.settingsMcpOAuthStart, async (event, target, requestId, locale) => {
    ctx.exit.checkWorkAllowed();
    const cancel = (): void => ctx.mcp.cancelSignIn(requestId);
    event.sender.once("destroyed", cancel);
    try {
      const signedIn = await ctx.mcp.signIn(
        () => oauthConfig(target),
        target.revision,
        requestId,
        locale,
      );
      if (signedIn && target.composerId) ctx.host.publishSnapshot();
      return signedIn;
    } finally {
      event.sender.removeListener("destroyed", cancel);
    }
  });
  handle(IPC.settingsMcpOAuthCancel, (_event, requestId) => ctx.mcp.cancelSignIn(requestId));
  handle(IPC.settingsMcpOAuthSignOut, (_event, target) => {
    ctx.mcp.signOut(oauthConfig(target), target.revision);
    if (target.composerId) ctx.host.publishSnapshot();
  });
  handle(IPC.settingsMcpRemove, (_event, id) => {
    const settings = ctx.getSettings();
    ctx.saveSettings({
      ...settings,
      mcpServers: (settings.mcpServers ?? []).filter((server) => server.id !== id),
    });
    return listMcp();
  });
}
