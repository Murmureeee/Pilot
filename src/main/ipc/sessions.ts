// @env node
import { writeFile } from "node:fs/promises";

import { BrowserWindow, dialog, type WebContents } from "electron";

import { IPC } from "../../shared/contract";
import { NATIVE_DIALOG_TITLES } from "../constants";
import { createSessionThumbnail } from "./session-thumbnail";
import { handle } from "./transport";
import type { IpcContext } from "./types";

export function registerSessionRoutes({
  host,
  exit,
  verification,
}: Pick<IpcContext, "host" | "exit" | "verification">): void {
  const sessionSearches = new WeakMap<WebContents, AbortController>();
  handle(IPC.sessionNew, (_event, target) => ({ composerId: host.newSession(target).composerId }));
  handle(IPC.sessionSaveDraft, (_event, composerId, draft) =>
    host.saveSessionDraft(composerId, draft),
  );
  handle(IPC.sessionSaveDraftImages, (_event, composerId, images) =>
    host.saveSessionDraftImages(composerId, images),
  );
  handle(IPC.sessionUpdateSettings, (_event, composerId, input) =>
    host.updateSessionSettings(composerId, input),
  );
  handle(IPC.sessionSetProjectModel, (_event, composerId, directory, model) =>
    host.setProjectModel(composerId, directory, model),
  );
  handle(IPC.sessionSetPlanMode, (_event, composerId, enabled) =>
    host.setPlanMode(composerId, enabled),
  );
  handle(IPC.sessionReviewPlan, (_event, composerId, proposalId, decision) => {
    if (decision.type === "execute" || decision.type === "revise") exit.checkWorkAllowed();
    void host.reviewPlan(composerId, proposalId, decision);
  });
  handle(IPC.sessionPlanAcceptance, (_event, id, taskId) =>
    host.getPlanAcceptance(id, taskId, verification),
  );
  handle(IPC.sessionPlanAcceptanceDiff, (_event, id, taskId, index) =>
    host.getPlanAcceptanceDiff(id, taskId, index),
  );
  handle(IPC.sessionSaveGoal, (_event, id, proposalId) => host.saveGoal(id, proposalId));
  handle(IPC.sessionContinueGoal, (_event, id, goalId, instruction) => {
    exit.checkWorkAllowed();
    void host.continueGoal(id, goalId, instruction);
  });
  handle(IPC.sessionSetGoalStatus, (_event, id, goalId, status) =>
    host.setGoalStatus(id, goalId, status),
  );
  handle(IPC.sessionReviewGoalCriterion, (_event, id, goalId, index, note) =>
    host.reviewGoalCriterion(id, goalId, index, note),
  );
  handle(IPC.sessionGoalEvidence, (_event, id, goalId) =>
    host.getGoalEvidence(id, goalId, verification),
  );
  handle(IPC.sessionGoalDiff, (_event, id, goalId, taskId, index) =>
    host.getGoalDiff(id, goalId, taskId, index),
  );
  handle(IPC.sessionLoad, (_event, id, record) => ({
    sessionId: host.loadSession(id, record).sessionId,
  }));
  handle(IPC.sessionReadImage, (_event, id, digest) => host.readSessionImage(id, digest));
  handle(IPC.sessionReadThumbnail, (_event, id, digest) =>
    host.readSessionThumbnail(id, digest, createSessionThumbnail),
  );
  handle(IPC.sessionRename, (_event, id, title) => {
    host.renameSession(id, title.trim().slice(0, 100));
  });
  handle(IPC.sessionDelete, async (_event, id) => {
    await host.deleteSession(id);
  });
  handle(IPC.sessionPin, (_event, id, pinned) => {
    host.pinSession(id, pinned);
  });
  handle(IPC.sessionArchive, async (_event, id, archived) => {
    await host.archiveSession(id, archived);
  });
  handle(IPC.sessionArchiveProject, (_event, directory) => {
    host.archiveProjectChats(directory);
  });
  handle(IPC.sessionUnread, (_event, id, unread) => {
    host.unreadSession(id, unread);
  });
  handle(IPC.sessionFork, (_event, id) => {
    host.forkSession(id);
  });
  handle(IPC.sessionBranchMessage, (_event, id, messageId, action) => {
    if (action === "retry") exit.checkWorkAllowed();
    host.branchMessage(id, messageId, action);
  });
  handle(IPC.sessionPreviewMessageRollback, (_event, id, messageId) => {
    exit.checkWorkAllowed();
    if (verification.hasActiveRuns()) throw new Error("请等待验证完成后再撤销。");
    return host.previewMessageRollback(id, messageId);
  });
  handle(IPC.sessionApplyMessageRollback, async (_event, id, token) => {
    exit.checkWorkAllowed();
    if (verification.hasActiveRuns()) throw new Error("请等待验证完成后再撤销。");
    await host.applyMessageRollback(id, token);
  });
  handle(IPC.sessionCopy, (_event, id) => host.copySession(id));
  handle(IPC.sessionSearch, async ({ sender }, query, project) => {
    sessionSearches.get(sender)?.abort();
    const search = new AbortController();
    sessionSearches.set(sender, search);
    try {
      return await host.searchSessions(query, project, search.signal);
    } finally {
      if (sessionSearches.get(sender) === search) sessionSearches.delete(sender);
    }
  });
  handle(IPC.sessionExportMarkdown, async (event, id, locale) => {
    const { filename, markdown } = host.exportSessionMarkdown(id, locale);
    const options = {
      title: NATIVE_DIALOG_TITLES[locale].exportMarkdown,
      defaultPath: filename,
      filters: [{ name: "Markdown", extensions: ["md"] }],
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    await writeFile(result.filePath, markdown, "utf8");
    return result.filePath;
  });
  handle(IPC.sessionPersona, (_event, id, persona) => host.setSessionPersona(id, persona));
  handle(IPC.sessionInstructionSources, (_event, composerId) =>
    host.getInstructionSources(composerId),
  );
  handle(IPC.sessionFileDiff, (_event, id, changeId) => host.getFileDiff(id, changeId));
  handle(IPC.sessionUndoFileChange, (_event, id, changeId) => host.undoFileChange(id, changeId));
}
