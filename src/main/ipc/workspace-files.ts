// @env node
import { basename } from "node:path";

import { BrowserWindow, dialog, shell } from "electron";

import { IPC } from "../../shared/contract";
import { NATIVE_DIALOG_TITLES } from "../constants";
import { openExternalEditor } from "../workspace/editor";
import {
  previewWorkspaceReference,
  saveWorkspaceFileCopy,
  workspaceFileForEditor,
  workspaceFileGitHubUrl,
} from "../workspace/reference";
import { handle } from "./transport";
import type { IpcContext } from "./types";

export function registerWorkspaceFileRoutes({
  host,
  getSettings,
}: Pick<IpcContext, "host" | "getSettings">): void {
  handle(IPC.agentPreviewWorkspaceReference, (_event, reference) => {
    const directory = host.getWorkingDirectory();
    if (reference.line !== undefined) host.checkWorkspaceAvailable(directory);
    return previewWorkspaceReference(directory, reference);
  });
  handle(IPC.agentResolveDroppedPaths, (_event, composerId, workingDirectory, paths) =>
    host.resolveDroppedPaths(composerId, workingDirectory, paths),
  );
  handle(IPC.sessionOpenWorkspaceFile, async (_event, composerId, reference, line, opener) => {
    host.checkComposerId(composerId);
    const path = workspaceFileForEditor(host.getWorkingDirectory(), reference);
    if (opener === "system") {
      const error = await shell.openPath(path);
      if (error) throw new Error("无法使用系统默认应用打开文件。", { cause: new Error(error) });
      return;
    }
    const preferred = getSettings().externalEditor;
    if (opener === "jetbrains") {
      const editor =
        preferred?.kind === "jetbrains"
          ? preferred
          : {
              kind: "jetbrains" as const,
              command: process.platform === "win32" ? "idea64" : "idea",
            };
      return openExternalEditor(path, line, editor);
    }
    return openExternalEditor(
      path,
      line,
      opener && opener !== "preferred" ? { kind: opener } : preferred,
    );
  });
  handle(IPC.sessionWorkspaceFileGitHubUrl, async (_event, composerId, reference, line) => {
    host.checkComposerId(composerId);
    const directory = host.getWorkingDirectory();
    const url = await workspaceFileGitHubUrl(directory, reference, line);
    host.checkComposerId(composerId);
    host.checkWorkingDirectory(directory ?? null);
    return url;
  });
  handle(IPC.sessionRevealWorkspaceFile, (_event, composerId, reference) => {
    host.checkComposerId(composerId);
    const path = workspaceFileForEditor(host.getWorkingDirectory(), reference);
    shell.showItemInFolder(path);
  });
  handle(IPC.sessionSaveWorkspaceFileAs, async (event, composerId, reference, locale) => {
    host.checkComposerId(composerId);
    const directory = host.getWorkingDirectory();
    const source = workspaceFileForEditor(directory, reference);
    const options = {
      title: NATIVE_DIALOG_TITLES[locale].saveWorkspaceFileAs,
      defaultPath: basename(source),
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    const assertCurrent = (): void => {
      host.checkComposerId(composerId);
      host.checkWorkingDirectory(directory ?? null);
      if (workspaceFileForEditor(directory, reference) !== source)
        throw new Error("文件位置已变更，请重新打开文件预览后重试。");
    };
    assertCurrent();
    await saveWorkspaceFileCopy(source, result.filePath, assertCurrent);
    return true;
  });
}
