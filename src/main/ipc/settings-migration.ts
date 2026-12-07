// @env node
import { BrowserWindow, dialog, type OpenDialogOptions } from "electron";

import { IPC } from "../../shared/contract";
import { SettingsMigration } from "../settings-migration";
import { MIGRATION_DIALOG_COPY, MIGRATION_EXTENSION } from "../settings-migration/constants";
import { getRendererLocale, handle } from "./transport";
import type { IpcContext } from "./types";

export function registerSettingsMigrationRoutes(
  ctx: Pick<
    IpcContext,
    "settingsDir" | "skillsDir" | "getSettings" | "saveSettings" | "scheduledTasks" | "exit"
  >,
): void {
  const migration = new SettingsMigration({
    directory: ctx.settingsDir,
    skillsDirectory: ctx.skillsDir,
    readSettings: ctx.getSettings,
    saveSettings: ctx.saveSettings,
    scheduledTasks: ctx.scheduledTasks,
  });
  const filters = [{ name: "Pilot Settings", extensions: [MIGRATION_EXTENSION] }];
  handle(IPC.settingsExportMigration, async ({ sender }, categories) => {
    ctx.exit.checkWorkAllowed();
    const window = BrowserWindow.fromWebContents(sender);
    const options = {
      title: MIGRATION_DIALOG_COPY[getRendererLocale(sender)].save,
      defaultPath: "pilot-settings." + MIGRATION_EXTENSION,
      filters,
    };
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    ctx.exit.checkWorkAllowed();
    migration.export(result.filePath, categories);
    return { path: result.filePath };
  });
  handle(IPC.settingsPreviewMigration, async ({ sender }) => {
    ctx.exit.checkWorkAllowed();
    const window = BrowserWindow.fromWebContents(sender);
    const options: OpenDialogOptions = {
      title: MIGRATION_DIALOG_COPY[getRendererLocale(sender)].open,
      properties: ["openFile"],
      filters,
    };
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths[0]) return null;
    ctx.exit.checkWorkAllowed();
    return migration.preview(result.filePaths[0]);
  });
  handle(IPC.settingsCancelMigration, (_event, token) => migration.cancel(token));
  handle(IPC.settingsApplyMigration, (_event, token, policies) => {
    ctx.exit.checkWorkAllowed();
    migration.apply(token, policies);
  });
}
