// @env node
import { BrowserWindow, dialog, type OpenDialogOptions, type WebContents } from "electron";

import { IPC } from "../../shared/contract";
import { NATIVE_DIALOG_TITLES } from "../constants";
import { normalizeWorkingDirectory } from "../workspace/paths";
import { getRendererLocale, handle } from "./transport";
import type { IpcContext } from "./types";

export function registerSessionImportRoutes({
  sessionImports,
  exit,
  host,
}: Pick<IpcContext, "sessionImports" | "exit" | "host">): void {
  const ownedPreviews = new WeakMap<WebContents, string>();
  const watched = new WeakSet<WebContents>();

  handle(IPC.sessionImportPreview, async ({ sender }, mode) => {
    exit.checkWorkAllowed();
    const native = NATIVE_DIALOG_TITLES[getRendererLocale(sender)];
    const window = BrowserWindow.fromWebContents(sender);
    const options: OpenDialogOptions =
      mode === "folder"
        ? { title: native.sessionImportFolder, properties: ["openDirectory"] }
        : {
            title: native.sessionImportFiles,
            properties: ["openFile", "multiSelections"],
            filters: [{ name: "JSONL", extensions: ["jsonl"] }],
          };
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length || sender.isDestroyed()) return null;
    exit.checkWorkAllowed();
    const previous = ownedPreviews.get(sender);
    if (previous) sessionImports.discard(previous);
    const preview = await sessionImports.preview(result.filePaths, mode === "folder");
    if (sender.isDestroyed()) {
      sessionImports.discard(preview.id);
      return null;
    }
    ownedPreviews.set(sender, preview.id);
    if (!watched.has(sender)) {
      watched.add(sender);
      sender.once("destroyed", () => {
        const active = ownedPreviews.get(sender);
        if (active) sessionImports.discard(active);
      });
    }
    return preview;
  });

  handle(IPC.sessionImportPickProject, async ({ sender }) => {
    const window = BrowserWindow.fromWebContents(sender);
    const options: OpenDialogOptions = {
      title: NATIVE_DIALOG_TITLES[getRendererLocale(sender)].sessionImportProject,
      properties: ["openDirectory"],
    };
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    const path = result.filePaths[0];
    return result.canceled || !path ? null : normalizeWorkingDirectory(path);
  });

  handle(IPC.sessionImportCancel, ({ sender }, previewId) => {
    if (ownedPreviews.get(sender) !== previewId) return;
    ownedPreviews.delete(sender);
    sessionImports.discard(previewId);
  });

  handle(IPC.sessionImportApply, async ({ sender }, previewId, defaultProject, selections) => {
    exit.checkWorkAllowed();
    if (ownedPreviews.get(sender) !== previewId) throw new Error("导入预览已失效，请重新选择。");
    const results = await sessionImports.commit(previewId, selections, defaultProject);
    if (results.some(({ status }) => status === "imported")) host.publishSnapshot();
    return results;
  });
}
