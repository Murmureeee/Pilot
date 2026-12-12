// @env node
import { writeFile } from "node:fs/promises";
import { basename } from "node:path";

import { app, BrowserWindow, dialog, shell, type WebContents } from "electron";

import { IPC, VERIFICATION_KINDS } from "../../shared/contract";
import { wslProjectPath } from "../../shared/wsl-project";
import { MemoryChanges } from "../agent-host/memory";
import { runAgentSmoke } from "../agent-host/smoke";
import { NATIVE_DIALOG_TITLES } from "../constants";
import {
  loadProjectConfig,
  projectConfigInfo,
  projectMcpServers,
  revokeProjectTrust,
  trustProjectRevision,
} from "../project-config";
import { verificationRepairPrompt } from "../verification/commands";
import { openExternalEditor } from "../workspace/editor";
import { readProjectGitHead } from "../workspace/git";
import {
  previewWorkspaceReference,
  saveWorkspaceFileCopy,
  workspaceFileForEditor,
  workspaceFileGitHubUrl,
} from "../workspace/reference";
import { getCommandShell } from "../workspace/shell";
import { firstWslDistribution } from "../workspace/wsl";
import { getRendererLocale, handle } from "./transport";
import type { IpcContext } from "./types";
import { registerWorkspaceSearchRoutes } from "./workspace-search";

export function registerAgentRoutes({
  host,
  verification,
  getSettings,
  saveSettings,
  exit,
  mcp,
  background,
}: Pick<
  IpcContext,
  "host" | "verification" | "getSettings" | "saveSettings" | "exit" | "mcp" | "background"
>): void {
  const memory = new MemoryChanges({ getSettings, saveSettings });
  const sessionSearches = new WeakMap<WebContents, AbortController>();
  const relocationPreviews = new WeakMap<WebContents, string>();
  const watchedRelocation = new WeakSet<WebContents>();
  handle(IPC.runAgentSmoke, () => runAgentSmoke());
  handle(IPC.agentGetSnapshot, (event) =>
    host.publishSnapshot(background.rendererReady(event.sender) ? "reveal" : undefined),
  );
  registerWorkspaceSearchRoutes(host);
  handle(IPC.agentPreviewWorkspaceReference, (_event, reference) => {
    const directory = host.getWorkingDirectory();
    if (reference.line !== undefined) host.checkWorkspaceAvailable(directory);
    return previewWorkspaceReference(directory, reference);
  });
  handle(IPC.agentPrompt, (_event, input, expectedDirectory, composerId) => {
    exit.checkWorkAllowed();
    const result = host.prompt(input, composerId, expectedDirectory);
    return result instanceof Promise ? null : result;
  });
  handle(IPC.agentNextTurnQueue, (_event, composerId) => {
    host.checkComposerId(composerId);
    if (host.selectedSessionId() !== composerId) return { entries: [] };
    const { entries, pause } = host.nextTurnQueue(composerId);
    return { entries, pause };
  });
  handle(IPC.agentQueueNextTurn, (_event, composerId, submissionId, input, directory) => {
    exit.checkWorkAllowed();
    return host.queueNextTurn(composerId, submissionId, input, directory);
  });
  handle(IPC.agentWithdrawNextTurn, (_event, composerId, submissionId) =>
    host.withdrawNextTurn(composerId, submissionId),
  );
  handle(IPC.agentSteerNextTurn, (_event, run, submissionId) =>
    host.steerNextTurn(run, submissionId),
  );
  handle(IPC.agentMoveNextTurn, (_event, id, source, target, placement) =>
    host.moveNextTurn(id, source, target, placement),
  );
  handle(IPC.agentContinueNextTurns, (_event, composerId) => {
    exit.checkWorkAllowed();
    host.continueNextTurns(composerId);
  });
  handle(IPC.agentResume, (_event, run, compact) => {
    exit.checkWorkAllowed();
    void host.resume(run, compact);
  });
  handle(IPC.agentCompact, (_event, composerId, focus) => {
    exit.checkWorkAllowed();
    void host.compact(composerId, focus);
  });
  handle(IPC.agentAbort, (_event, run) => host.abort(run));
  handle(IPC.agentStopSubtask, (_event, run, callId) => host.stopSubtask(run, callId));

  handle(IPC.sessionNew, (_event, target) => host.newSession(target));
  handle(IPC.sessionSaveDraft, (_event, composerId, draft) =>
    host.saveSessionDraft(composerId, draft),
  );
  handle(IPC.sessionSaveDraftImages, (_event, composerId, images) =>
    host.saveSessionDraftImages(composerId, images),
  );
  handle(IPC.agentResolveDroppedPaths, (_event, composerId, workingDirectory, paths) =>
    host.resolveDroppedPaths(composerId, workingDirectory, paths),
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
    return sessionId
      ? host.bindProject(sessionId, directory)
      : host.openProject(directory, distribution ? "reveal" : undefined);
  });
  handle(IPC.sessionUseRecentProject, (_event, directory, sessionId) =>
    host.useRecentProject(directory, sessionId),
  );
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
  handle(IPC.sessionGitHead, (_event, directory) =>
    directory === host.getProjectDirectory() ? readProjectGitHead(directory) : null,
  );
  handle(IPC.sessionGitChanges, (_event, composerId, live) => host.getGitChanges(composerId, live));
  handle(IPC.sessionGitDiff, (_event, composerId, request) =>
    host.getGitFileDiff(composerId, request),
  );
  handle(IPC.sessionGitPatch, (_event, composerId, request) =>
    host.getGitPatch(composerId, request),
  );
  handle(IPC.sessionGitComparisonOptions, (_event, composerId) =>
    host.getGitComparisonOptions(composerId),
  );
  handle(IPC.sessionGitComparison, (_event, composerId, request) =>
    host.getGitComparison(composerId, request),
  );
  handle(IPC.sessionGitComparisonDiff, (_event, composerId, request) =>
    host.getGitComparisonDiff(composerId, request),
  );
  handle(IPC.sessionGitDiffContext, (_event, composerId, request) =>
    host.getGitDiffContext(composerId, request),
  );
  handle(IPC.sessionStageGit, (_event, composerId, selection) =>
    host.stageGit(composerId, selection),
  );
  handle(IPC.sessionPreviewGitCommit, (_event, composerId, selections) =>
    host.previewGitCommit(composerId, selections),
  );
  handle(IPC.sessionCommitGit, (_event, composerId, token, message) =>
    host.commitGit(composerId, token, message),
  );
  handle(IPC.sessionGitBranches, (_event, composerId) => host.gitBranches(composerId));
  handle(IPC.sessionGitWorktrees, (_event, composerId) => host.gitWorktrees(composerId));
  handle(IPC.sessionWorkerLinks, () => host.workerLinks());
  handle(IPC.sessionWorkerCandidates, (_event, parentId) => host.workerCandidates(parentId));
  handle(IPC.sessionPreviewWorker, (_event, parentId, request) =>
    host.previewWorker(parentId, request),
  );
  handle(IPC.sessionConfirmWorker, (_event, parentId, token) => {
    exit.checkWorkAllowed();
    return host.confirmWorker(parentId, token);
  });
  handle(IPC.sessionSaveWorkerHandoff, (_event, workerId, note) =>
    host.saveWorkerHandoff(workerId, note),
  );
  handle(IPC.sessionWorkerEvidence, (_event, participantId, linkId) =>
    host.workerEvidence(participantId, linkId, verification),
  );
  handle(IPC.sessionCreateGitWorktree, (_event, composerId, request) => {
    exit.checkWorkAllowed();
    return host.createWorktree(composerId, request);
  });
  handle(IPC.sessionOpenGitWorktree, (_event, composerId, id) => host.openWorktree(composerId, id));
  handle(IPC.sessionPreviewGitWorktree, (_event, composerId, id) =>
    host.previewWorktree(composerId, id),
  );
  handle(IPC.sessionApplyGitWorktree, (_event, composerId, token, action) => {
    exit.checkWorkAllowed();
    return host.applyGitWorktree(composerId, token, action);
  });
  handle(IPC.sessionPreviewWorktreeArchive, (_event, id) => host.previewWorktreeArchive(id));
  handle(IPC.sessionSwitchGitBranch, (_event, composerId, token, request) => {
    exit.checkWorkAllowed();
    return host.switchGitBranch(composerId, token, request);
  });
  handle(IPC.sessionPreviewGitPush, (_event, composerId) => host.previewGitPush(composerId));
  handle(IPC.sessionPushGit, (_event, composerId, token) => {
    exit.checkWorkAllowed();
    return host.pushGit(composerId, token);
  });
  handle(IPC.sessionPreviewGitPullRequest, (_event, composerId) =>
    host.previewGitPullRequest(composerId),
  );
  handle(IPC.sessionGitPullRequestChecks, (_event, composerId) =>
    host.gitPullRequestChecks(composerId),
  );
  handle(IPC.sessionCreateGitPullRequest, (_event, composerId, token, draft) => {
    exit.checkWorkAllowed();
    return host.createGitPullRequest(composerId, token, draft);
  });
  handle(IPC.sessionGitCheckpointDiff, (_event, composerId, id, path) =>
    host.getGitCheckpointDiff(composerId, id, path),
  );
  handle(IPC.sessionPreviewGitRollback, (_event, composerId, selection) =>
    host.previewGitRollback(composerId, selection),
  );
  handle(IPC.sessionApplyGitRollback, (_event, composerId, token) =>
    host.applyGitRollback(composerId, token),
  );
  handle(IPC.sessionOpenGitLine, async (_event, composerId, request, line) => {
    const path = await host.getGitEditorPath(composerId, request, line);
    await openExternalEditor(path, line, getSettings().externalEditor);
  });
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
  handle(IPC.sessionLoad, (_event, id, record) => host.loadSession(id, record));
  handle(IPC.sessionRename, (_event, id, title) =>
    host.renameSession(id, title.trim().slice(0, 100)),
  );
  handle(IPC.sessionDelete, async (_event, id) => {
    const snapshot = await host.deleteSession(id);
    await verification.remove(id);
    return snapshot;
  });
  handle(IPC.sessionPin, (_event, id, pinned) => host.pinSession(id, pinned));
  handle(IPC.sessionArchive, (_event, id, archived) => host.archiveSession(id, archived));
  handle(IPC.sessionArchiveProject, (_event, directory) => host.archiveProjectChats(directory));
  handle(IPC.sessionUnread, (_event, id, unread) => host.unreadSession(id, unread));
  handle(IPC.sessionFork, (_event, id) => host.forkSession(id));
  handle(IPC.sessionBranchMessage, (_event, id, messageId, action) => {
    if (action === "retry") exit.checkWorkAllowed();
    return host.branchMessage(id, messageId, action);
  });
  handle(IPC.sessionPreviewMessageRollback, (_event, id, messageId) => {
    exit.checkWorkAllowed();
    if (verification.hasActiveRuns()) throw new Error("请等待验证完成后再撤销。");
    return host.previewMessageRollback(id, messageId);
  });
  handle(IPC.sessionApplyMessageRollback, (_event, id, token) => {
    exit.checkWorkAllowed();
    if (verification.hasActiveRuns()) throw new Error("请等待验证完成后再撤销。");
    return host.applyMessageRollback(id, token);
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
  handle(IPC.sessionFileDiff, (_event, id, changeId) => host.getFileDiff(id, changeId));
  handle(IPC.sessionUndoFileChange, (_event, id, changeId) => host.undoFileChange(id, changeId));
  handle(IPC.sessionRecentVerifications, () => verification.recent());
  handle(IPC.sessionVerification, async (_event, composerId) => {
    const { sessionId, workingDirectory } = host.verificationScope(composerId);
    const state = await verification.state(sessionId, workingDirectory);
    host.checkComposerId(composerId);
    const directory = host.getProjectDirectory();
    if (!directory) return state;
    const settings = getSettings();
    const config = projectConfigInfo(settings, directory);
    const saved = settings.afterTurnVerification?.[directory];
    const declared = config.trust === "trusted" ? config.afterTurn : undefined;
    const commands =
      workingDirectory === directory && config.trust === "trusted" ? config.verification : {};
    const commandSources = VERIFICATION_KINDS.filter((kind) => commands[kind] !== undefined);
    return {
      ...state,
      commands: { ...state.commands, ...commands },
      project: {
        directory,
        shell: getCommandShell(settings.commandShell, directory),
        afterTurn: saved === undefined ? declared : (saved ?? undefined),
        afterTurnSource: saved === undefined && declared ? "project" : undefined,
        afterTurnOverride: saved !== undefined && Boolean(config.afterTurn),
        commandSources,
        configRevision: commandSources.length ? config.revision : undefined,
      },
    };
  });
  handle(IPC.sessionSetAfterTurnVerification, (_event, composerId, directory, config) => {
    exit.checkWorkAllowed();
    host.checkComposerId(composerId);
    if (host.getProjectDirectory() !== directory)
      throw new Error("项目已切换。请重新打开验证设置。");
    const settings = getSettings();
    const projects = { ...settings.afterTurnVerification };
    if (config === "project" || (!config && !projectConfigInfo(settings, directory).afterTurn))
      delete projects[directory];
    else projects[directory] = config;
    saveSettings({ ...settings, afterTurnVerification: projects });
    host.publishSnapshot();
  });
  const verificationRef = (
    composerId: string,
    runId: string,
  ): { sessionId: string; runId: string } => {
    const { sessionId } = host.verificationScope(composerId);
    return { sessionId, runId };
  };
  handle(IPC.sessionVerificationRun, (_event, composerId, runId) =>
    verification.result(verificationRef(composerId, runId)),
  );
  handle(IPC.sessionStartVerification, (_event, composerId, request) => {
    exit.checkWorkAllowed();
    const { sessionId, task } = host.verificationScope(composerId, request.workingDirectory);
    const { projectRevision, ...command } = request;
    const settings = getSettings();
    if (projectRevision !== undefined) {
      const config = projectConfigInfo(settings, command.workingDirectory);
      if (
        host.getProjectDirectory() !== command.workingDirectory ||
        config.trust !== "trusted" ||
        config.revision !== projectRevision ||
        config.verification[command.kind] !== command.command
      )
        throw new Error("项目配置已更改。请刷新并重新核对。");
    }
    return verification.start({
      ...command,
      sessionId,
      task,
      shell: getCommandShell(settings.commandShell, command.workingDirectory),
    });
  });
  handle(IPC.sessionStopVerification, (_event, composerId, runId) =>
    verification.stop(verificationRef(composerId, runId)),
  );
  handle(IPC.sessionRerunVerification, async (_event, composerId, runId) => {
    exit.checkWorkAllowed();
    const previous = await verification.result(verificationRef(composerId, runId));
    exit.checkWorkAllowed();
    host.checkComposerId(composerId);
    host.checkRelocatedHistory(composerId, previous.workingDirectory);
    host.checkWorkspaceAvailable(previous.workingDirectory);
    return verification.rerun(previous);
  });
  handle(IPC.sessionRepairVerification, async (_event, composerId, runId, locale) => {
    exit.checkWorkAllowed();
    const ref = verificationRef(composerId, runId);
    const result = await verification.result(ref);
    exit.checkWorkAllowed();
    if (host.selectedSessionId() !== ref.sessionId)
      throw new Error("请先发送一条消息，再把验证结果交给 Agent。");
    if (result.status !== "failed") throw new Error("请选择失败的验证结果。");
    host.requireRunSlot();
    void host.prompt(
      verificationRepairPrompt(result, locale),
      undefined,
      result.workingDirectory,
      true,
    );
  });
  handle(IPC.agentClearQueue, (_event, run) => host.clearQueue(run));

  handle(IPC.toolPermissionRespond, (_event, run, requestId, decision) =>
    host.respondPermission(run, requestId, decision),
  );
  handle(IPC.toolQuestionRespond, (_event, run, requestId, response) =>
    host.respondQuestion(run, requestId, response),
  );
  handle(IPC.toolProjectTrustRespond, (_event, run, requestId, decision) =>
    host.respondProjectTrust(run, requestId, decision),
  );
}
