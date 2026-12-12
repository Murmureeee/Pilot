// @env node
import { app, BrowserWindow, dialog, shell, type WebContents } from "electron";

import { IPC } from "../../shared/contract";
import { wslProjectPath } from "../../shared/wsl-project";
import { MemoryChanges } from "../agent-host/memory";
import { NATIVE_DIALOG_TITLES } from "../constants";
import {
  loadProjectConfig,
  projectConfigInfo,
  projectMcpServers,
  revokeProjectTrust,
  trustProjectRevision,
} from "../project-config";
import { firstWslDistribution } from "../workspace/wsl";
import { getRendererLocale, handle } from "./transport";
import type { IpcContext } from "./types";

export function registerProjectRoutes({
  host,
  exit,
  getSettings,
  saveSettings,
  mcp,
}: Pick<IpcContext, "host" | "exit" | "getSettings" | "saveSettings" | "mcp">): void {
  const memory = new MemoryChanges({ getSettings, saveSettings });
  const relocationPreviews = new WeakMap<WebContents, string>();
  const watchedRelocation = new WeakSet<WebContents>();
  handle(IPC.sessionSelectProject, async (event, locale, sessionId, target) => {
    const distribution = target === "wsl" ? await firstWslDistribution() : undefined;
    const window = BrowserWindow.fromWebContents(event.sender);
    const title = NATIVE_DIALOG_TITLES[locale][sessionId ? "bindProject" : "openProject"];
    const options = {
      title,
      defaultPath: distribution
        ? "\\\\wsl.localhost\\" + distribution + "\\"
        : (host.getWorkingDirectory() ?? app.getPath("home")),
      properties: ["openDirectory" as const],
    };
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const directory = result.canceled ? undefined : result.filePaths[0];
    if (!directory) return null;
    if (distribution && !wslProjectPath(directory))
      throw new Error("请选择 WSL 发行版中的项目目录。");
    const { composerId } = sessionId
      ? await host.bindProject(sessionId, directory)
      : host.openProject(directory, distribution ? "reveal" : undefined);
    return { composerId };
  });
  handle(IPC.sessionUseRecentProject, async (_event, directory, sessionId) => {
    const { composerId } = await host.useRecentProject(directory, sessionId);
    return { composerId };
  });
  handle(IPC.sessionCanRelocateProject, (_event, source) => host.canRelocateProject(source));
  handle(IPC.sessionPreviewProjectRelocation, async ({ sender }, source) => {
    exit.checkWorkAllowed();
    if (!host.canRelocateProject(source)) throw new Error("只能重新定位失效的项目目录。");
    const parent = BrowserWindow.fromWebContents(sender);
    const options = {
      title: NATIVE_DIALOG_TITLES[getRendererLocale(sender)].relocateProject,
      properties: ["openDirectory" as const],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    const destination = result.filePaths[0];
    if (result.canceled || !destination || sender.isDestroyed()) return null;
    exit.checkWorkAllowed();
    const preview = await host.previewProjectRelocation(source, destination);
    if (sender.isDestroyed()) {
      host.cancelProjectRelocation(preview.id);
      return null;
    }
    const previous = relocationPreviews.get(sender);
    if (previous) host.cancelProjectRelocation(previous);
    relocationPreviews.set(sender, preview.id);
    if (!watchedRelocation.has(sender)) {
      watchedRelocation.add(sender);
      sender.once("destroyed", () => {
        const active = relocationPreviews.get(sender);
        if (active) host.cancelProjectRelocation(active);
      });
    }
    return preview;
  });
  handle(IPC.sessionApplyProjectRelocation, async ({ sender }, previewId) => {
    exit.checkWorkAllowed();
    if (relocationPreviews.get(sender) !== previewId)
      throw new Error("项目重定位预览已失效。请重新选择目录。");
    const result = await host.applyProjectRelocation(previewId);
    relocationPreviews.delete(sender);
    return result;
  });
  handle(IPC.sessionCancelProjectRelocation, ({ sender }, previewId) => {
    if (relocationPreviews.get(sender) !== previewId) return;
    relocationPreviews.delete(sender);
    host.cancelProjectRelocation(previewId);
  });
  handle(IPC.sessionOpenDroppedProject, (_event, directory) => {
    exit.checkWorkAllowed();
    host.openProject(directory, "reveal");
  });
  handle(IPC.sessionOpenProjectFolder, async (_event, directory) => {
    const error = await shell.openPath(host.projectFolder(directory));
    if (error) throw new Error("无法在文件管理器中打开该项目。", { cause: error });
  });
  handle(IPC.sessionRemoveRecentProject, (_event, directory) =>
    host.removeRecentProject(directory),
  );
  handle(IPC.sessionProjectConfig, (_event, composerId) => {
    host.checkComposerId(composerId);
    const directory = host.getProjectDirectory();
    if (!directory) return null;
    const config = loadProjectConfig(directory);
    const info = projectConfigInfo(getSettings(), directory, config);
    if (info.trust !== "trusted") return info;
    const servers = projectMcpServers(config);
    const workingDirectory = host.getWorkingDirectory();
    const statuses = workingDirectory ? mcp.projectStatus(workingDirectory, servers) : [];
    const byId = new Map(statuses.map((status) => [status.id, status]));
    return {
      ...info,
      mcpConnections: Object.fromEntries(
        servers.flatMap(({ id, name }) => {
          const status = byId.get(id);
          return status ? [[name, status]] : [];
        }),
      ),
      mcpOAuth: Object.fromEntries(
        servers.flatMap((server) => {
          const oauth = mcp.oauthInfo(server);
          return oauth ? [[server.name, oauth]] : [];
        }),
      ),
    };
  });
  handle(
    IPC.sessionReconnectProjectMcp,
    async (_event, composerId, workingDirectory, revision, id) => {
      exit.checkWorkAllowed();
      const resolveServer = (): ReturnType<typeof projectMcpServers>[number] => {
        host.checkComposerId(composerId);
        host.checkWorkingDirectory(workingDirectory);
        host.checkWorkspaceAvailable(workingDirectory);
        const directory = host.getProjectDirectory();
        if (!directory) throw new Error("项目已切换。请重新打开项目配置。");
        const config = loadProjectConfig(directory);
        const info = projectConfigInfo(getSettings(), directory, config);
        if (info.trust !== "trusted" || info.revision !== revision)
          throw new Error("项目配置已更改。请刷新并重新核对。");
        const server = projectMcpServers(config).find((candidate) => candidate.id === id);
        if (!server) throw new Error("项目配置已更改。请刷新并重新核对。");
        return server;
      };
      const status = await mcp.reconnectProject(workingDirectory, resolveServer());
      resolveServer();
      return status;
    },
  );
  handle(IPC.sessionSetProjectTrust, (_event, composerId, directory, revision) => {
    exit.checkWorkAllowed();
    host.checkComposerId(composerId);
    if (host.getProjectDirectory() !== directory)
      throw new Error("项目已切换。请重新打开项目配置。");
    const settings = getSettings();
    saveSettings(
      revision === null
        ? revokeProjectTrust(settings, directory)
        : trustProjectRevision(settings, directory, revision),
    );
    host.publishSnapshot();
  });
  handle(IPC.sessionPreviewMemory, (_event, composerId, expectedDirectory, scope, text) => {
    host.checkComposerId(composerId);
    const directory = host.getProjectDirectory();
    if (scope === "project" && (directory ?? null) !== expectedDirectory)
      throw new Error("项目已切换。请重新打开记忆审阅。");
    return memory.preview(composerId, directory, scope, text);
  });
  handle(IPC.sessionSaveMemory, (_event, composerId, token) => {
    exit.checkWorkAllowed();
    host.checkComposerId(composerId);
    memory.save(composerId, token, host.getProjectDirectory());
    host.publishSnapshot();
  });
  handle(IPC.sessionUndoMemory, (_event, composerId, token) => {
    exit.checkWorkAllowed();
    host.checkComposerId(composerId);
    memory.undo(composerId, token, host.getProjectDirectory());
    host.publishSnapshot();
  });
}
