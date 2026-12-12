// @env node
import { mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";

import { BrowserWindow, app, dialog, nativeTheme, shell, type WebContents } from "electron";

import { DIAGNOSTIC_EVENT_LIMIT } from "../../shared/constants";
import {
  IPC,
  type MenuAction,
  type OpenPathTarget,
  type PingResponse,
} from "../../shared/contract";
import { NATIVE_DIALOG_TITLES, WINDOW_THEME_COLORS } from "../constants";
import { pagePreviewReport, preparePagePreview } from "../page-preview";
import { StorageMaintenance } from "../storage-usage";
import { handle, setConversationVisible, setRendererLocale } from "./transport";
import type { IpcContext } from "./types";

/** 菜单动作白名单实现（渲染层传来的 action 必须命中此表） */
const MENU_ACTIONS: Record<MenuAction, (wc: WebContents) => void> = {
  undo: (wc) => wc.undo(),
  redo: (wc) => wc.redo(),
  cut: (wc) => wc.cut(),
  copy: (wc) => wc.copy(),
  paste: (wc) => wc.paste(),
  delete: (wc) => wc.delete(),
  "select-all": (wc) => wc.selectAll(),
  "zoom-in": (wc) => {
    wc.zoomLevel = Math.min(5, wc.zoomLevel + 0.5);
  },
  "zoom-out": (wc) => {
    wc.zoomLevel = Math.max(-3, wc.zoomLevel - 0.5);
  },
  "zoom-reset": (wc) => {
    wc.zoomLevel = 0;
  },
  reload: (wc) => wc.reload(),
  fullscreen: (wc) => {
    const win = BrowserWindow.fromWebContents(wc);
    win?.setFullScreen(!win.isFullScreen());
  },
  close: (wc) => {
    BrowserWindow.fromWebContents(wc)?.close();
  },
  quit: () => app.quit(),
};

export function registerAppRoutes(
  ctx: Pick<
    IpcContext,
    | "settingsDir"
    | "sessionsDir"
    | "skillsDir"
    | "logsDir"
    | "log"
    | "isDev"
    | "updater"
    | "exit"
    | "onConversationVisibilityChanged"
    | "background"
    | "notifications"
  >,
): void {
  handle(IPC.appTaskNotificationHistory, () => ctx.notifications.history());
  handle(IPC.appRevealTaskNotification, (_event, id) => ctx.notifications.revealHistory(id));
  handle(IPC.ping, (_event, request): PingResponse => {
    return { payload: `pong: ${request.payload}`, receivedAt: Date.now() };
  });

  handle(IPC.appInfo, () => ({
    version: app.getVersion(),
    isDev: ctx.isDev,
    isWindows: process.platform === "win32",
    settingsDir: ctx.settingsDir,
    sessionsDir: ctx.sessionsDir,
  }));
  handle(IPC.appOpenPath, (_event, target) => {
    const dirs: Record<OpenPathTarget, string> = {
      settings: ctx.settingsDir,
      sessions: ctx.sessionsDir,
      skills: ctx.skillsDir,
      logs: ctx.logsDir,
    };
    if (target === "logs") mkdirSync(ctx.logsDir, { recursive: true, mode: 0o700 });
    return shell.openPath(dirs[target]);
  });
  handle(IPC.appDiagnosticEvents, () => ctx.log.events(DIAGNOSTIC_EVENT_LIMIT));
  const storage = new StorageMaintenance(ctx.sessionsDir, ctx.logsDir);
  handle(IPC.appStorageUsage, ({ sender }) => storage.preview(sender));
  handle(IPC.appClearHttpCache, ({ sender }, token) => storage.clear(sender, token));
  handle(IPC.appExportDiagnostics, async (event, locale) => {
    const options = {
      title: NATIVE_DIALOG_TITLES[locale].exportDiagnostics,
      defaultPath: "pilot-diagnostics.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    const report = await ctx.log.report(app.getVersion());
    await writeFile(result.filePath, JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
    return true;
  });
  handle(IPC.appSetLocale, (event, locale) => {
    setRendererLocale(event.sender, locale);
    ctx.background.updateTrayMenu();
  });
  handle(IPC.appSetConversationVisible, (event, visible) => {
    setConversationVisible(event.sender, visible);
    ctx.onConversationVisibilityChanged();
  });
  handle(IPC.appSetTitlebarTheme, (event, theme) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    const dark = theme === "dark" || (theme === "system" && nativeTheme.shouldUseDarkColors);
    const colors = WINDOW_THEME_COLORS[dark ? "dark" : "light"];
    win.setBackgroundColor(colors.background);
    if (process.platform === "darwin") return;
    try {
      win.setTitleBarOverlay(colors.overlay);
    } catch {
      // 平台不支持 setTitleBarOverlay：保持创建时的颜色
    }
  });
  handle(IPC.menuAction, (event, action) => {
    MENU_ACTIONS[action](event.sender);
  });
  handle(IPC.appGetUpdateStatus, () => ctx.updater.getStatus());
  handle(IPC.appCheckForUpdates, () => ctx.updater.check());
  handle(IPC.appDownloadUpdate, () => ctx.updater.download());
  handle(IPC.appInstallUpdate, () => ctx.exit.installUpdate());
  handle(IPC.appShowUpdatePackage, () => ctx.updater.showPackage());
  handle(IPC.appPreparePagePreview, (_event, address) => preparePagePreview(address));
  handle(IPC.appPagePreviewReport, (event, guest, includeScreenshot) =>
    pagePreviewReport(event.sender, guest, includeScreenshot),
  );
}
