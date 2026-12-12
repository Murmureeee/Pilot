// @env node
import { contextBridge, ipcRenderer, webUtils } from "electron";

import type { PiApi } from "@shared/api";
import type {
  Locale,
  MenuAction,
  OpenPathTarget,
  PingRequest,
  ProviderInput,
  SettingsChange,
  SettingsInput,
  TerminalEvent,
  ThemeSetting,
  UiAgentEvent,
  UpdateStatus,
} from "@shared/contract";
import {
  AGENT_EVENT_CHANNEL,
  IPC,
  TERMINAL_EVENT_CHANNEL,
  UPDATE_STATUS_CHANNEL,
} from "@shared/contract";
import type { InvokeArgs, InvokeResults, IpcChannel } from "@shared/ipc/types";

function invoke<C extends IpcChannel>(
  channel: C,
  ...args: InvokeArgs[NoInfer<C>]
): Promise<InvokeResults[C]> {
  return ipcRenderer.invoke(channel, ...args);
}

const agentSubscribers = new Set<(event: UiAgentEvent) => void>();
ipcRenderer.on(AGENT_EVENT_CHANNEL, (_event, event: UiAgentEvent) => {
  for (const subscriber of agentSubscribers) subscriber(event);
});

const api: PiApi = {
  ping: (request: PingRequest) => invoke(IPC.ping, request),
  runAgentSmoke: () => invoke(IPC.runAgentSmoke),
  getAppInfo: () => invoke(IPC.appInfo),
  menuAction: (action: MenuAction) => invoke(IPC.menuAction, action),
  scheduledTasksList: () => invoke(IPC.scheduledTasksList),
  scheduledTasksSave: (input, id) => invoke(IPC.scheduledTasksSave, input, id ?? null),
  scheduledTasksDelete: (id) => invoke(IPC.scheduledTasksDelete, id),
  scheduledTasksRun: (id, retryId) => invoke(IPC.scheduledTasksRun, id, retryId ?? null),
  openPath: (target: OpenPathTarget) => invoke(IPC.appOpenPath, target),
  diagnosticEvents: () => invoke(IPC.appDiagnosticEvents),
  storageUsage: () => invoke(IPC.appStorageUsage),
  clearHttpCache: (token) => invoke(IPC.appClearHttpCache, token),
  exportDiagnostics: (locale: Locale) => invoke(IPC.appExportDiagnostics, locale),
  exportBackup: (workbench) => invoke(IPC.appExportBackup, workbench),
  previewBackup: (workbench) => invoke(IPC.appPreviewBackup, workbench),
  cancelBackup: (token) => invoke(IPC.appCancelBackup, token),
  restoreBackup: (token) => invoke(IPC.appRestoreBackup, token),
  backupResult: () => invoke(IPC.appBackupResult),
  setLocale: (locale: Locale) => invoke(IPC.appSetLocale, locale),
  setConversationVisible: (visible) => invoke(IPC.appSetConversationVisible, visible),
  setTitlebarTheme: (theme: ThemeSetting) => invoke(IPC.appSetTitlebarTheme, theme),
  getUpdateStatus: () => invoke(IPC.appGetUpdateStatus),
  checkForUpdates: () => invoke(IPC.appCheckForUpdates),
  downloadUpdate: () => invoke(IPC.appDownloadUpdate),
  installUpdate: () => invoke(IPC.appInstallUpdate),
  showUpdatePackage: () => invoke(IPC.appShowUpdatePackage),
  preparePagePreview: (address) => invoke(IPC.appPreparePagePreview, address),
  pagePreviewReport: (guest, includeScreenshot) =>
    invoke(IPC.appPagePreviewReport, guest, includeScreenshot),
  onUpdateStatus: (callback) => {
    const listener = (_event: unknown, status: UpdateStatus): void => callback(status);
    ipcRenderer.on(UPDATE_STATUS_CHANNEL, listener);
    return () => ipcRenderer.removeListener(UPDATE_STATUS_CHANNEL, listener);
  },
  getSnapshot: () => invoke(IPC.agentGetSnapshot),
  syncSnapshot: () => invoke(IPC.agentSyncSnapshot),
  taskNotificationHistory: () => invoke(IPC.appTaskNotificationHistory),
  revealTaskNotification: (id) => invoke(IPC.appRevealTaskNotification, id),
  agentPrompt: (input, expectedDirectory, composerId) =>
    invoke(IPC.agentPrompt, input, expectedDirectory, composerId),
  getNextTurnQueue: (id) => invoke(IPC.agentNextTurnQueue, id),
  queueNextTurn: (id, submissionId, input, directory) =>
    invoke(IPC.agentQueueNextTurn, id, submissionId, input, directory),
  withdrawNextTurn: (id, submissionId) => invoke(IPC.agentWithdrawNextTurn, id, submissionId),
  steerNextTurn: (run, submissionId) => invoke(IPC.agentSteerNextTurn, run, submissionId),
  moveNextTurn: (id, source, target, placement) =>
    invoke(IPC.agentMoveNextTurn, id, source, target, placement),
  continueNextTurns: (id) => invoke(IPC.agentContinueNextTurns, id),
  agentResume: (run, compact) => invoke(IPC.agentResume, run, compact),
  agentCompact: (composerId, focus) => invoke(IPC.agentCompact, composerId, focus),
  searchWorkspace: (query, workingDirectory, composerId, requestId) =>
    invoke(IPC.agentSearchWorkspace, query, workingDirectory, composerId, requestId),
  moreWorkspaceSearch: (requestId, offset) =>
    invoke(IPC.agentMoreWorkspaceSearch, requestId, offset),
  cancelWorkspaceSearch: (requestId) => invoke(IPC.agentCancelWorkspaceSearch, requestId),
  previewWorkspaceReference: (reference) => invoke(IPC.agentPreviewWorkspaceReference, reference),
  agentAbort: (run) => invoke(IPC.agentAbort, run),
  stopSubtask: (run, callId) => invoke(IPC.agentStopSubtask, run, callId),
  clearQueue: (run) => invoke(IPC.agentClearQueue, run),
  sessionNew: (target) => invoke(IPC.sessionNew, target),
  previewSessionImport: (mode) => invoke(IPC.sessionImportPreview, mode),
  applySessionImport: (id, project, selected) =>
    invoke(IPC.sessionImportApply, id, project, selected),
  cancelSessionImport: (id) => invoke(IPC.sessionImportCancel, id),
  pickSessionImportProject: () => invoke(IPC.sessionImportPickProject),
  canRelocateProject: (directory) => invoke(IPC.sessionCanRelocateProject, directory),
  previewProjectRelocation: (directory) => invoke(IPC.sessionPreviewProjectRelocation, directory),
  applyProjectRelocation: (id) => invoke(IPC.sessionApplyProjectRelocation, id),
  cancelProjectRelocation: (id) => invoke(IPC.sessionCancelProjectRelocation, id),
  sessionSaveDraft: (composerId, draft) => invoke(IPC.sessionSaveDraft, composerId, draft),
  sessionSaveDraftImages: (composerId, images) =>
    invoke(IPC.sessionSaveDraftImages, composerId, images),
  getPathForFile: (file) => webUtils.getPathForFile(file),
  resolveDroppedPaths: (composerId, workingDirectory, paths) =>
    invoke(IPC.agentResolveDroppedPaths, composerId, workingDirectory, paths),
  sessionUpdateSettings: (composerId, input) =>
    invoke(IPC.sessionUpdateSettings, composerId, input),
  sessionSetProjectModel: (composerId, directory, model) =>
    invoke(IPC.sessionSetProjectModel, composerId, directory, model),
  sessionSetPlanMode: (composerId, enabled) => invoke(IPC.sessionSetPlanMode, composerId, enabled),
  sessionReviewPlan: (composerId, proposalId, decision) =>
    invoke(IPC.sessionReviewPlan, composerId, proposalId, decision),
  sessionSaveGoal: (composerId, proposalId) => invoke(IPC.sessionSaveGoal, composerId, proposalId),
  sessionContinueGoal: (composerId, goalId, instruction) =>
    invoke(IPC.sessionContinueGoal, composerId, goalId, instruction),
  sessionSetGoalStatus: (composerId, goalId, status) =>
    invoke(IPC.sessionSetGoalStatus, composerId, goalId, status),
  sessionReviewGoalCriterion: (composerId, goalId, criterionIndex, note) =>
    invoke(IPC.sessionReviewGoalCriterion, composerId, goalId, criterionIndex, note),
  sessionGoalEvidence: (composerId, goalId) => invoke(IPC.sessionGoalEvidence, composerId, goalId),
  sessionGoalDiff: (composerId, goalId, taskId, criterionIndex) =>
    invoke(IPC.sessionGoalDiff, composerId, goalId, taskId, criterionIndex),
  getPlanAcceptance: (composerId, taskId) => invoke(IPC.sessionPlanAcceptance, composerId, taskId),
  getPlanAcceptanceDiff: (composerId, taskId, criterionIndex) =>
    invoke(IPC.sessionPlanAcceptanceDiff, composerId, taskId, criterionIndex),
  sessionSelectProject: (locale, sessionId, target) =>
    invoke(IPC.sessionSelectProject, locale, sessionId, target),
  sessionOpenDroppedProject: (directory) => invoke(IPC.sessionOpenDroppedProject, directory),
  sessionUseRecentProject: (directory, sessionId) =>
    invoke(IPC.sessionUseRecentProject, directory, sessionId),
  sessionOpenProjectFolder: (directory) => invoke(IPC.sessionOpenProjectFolder, directory),
  sessionRemoveRecentProject: (directory) => invoke(IPC.sessionRemoveRecentProject, directory),
  sessionGitHead: (directory) => invoke(IPC.sessionGitHead, directory),
  sessionGitChanges: (composerId, live) => invoke(IPC.sessionGitChanges, composerId, live),
  sessionGitDiff: (composerId, request) => invoke(IPC.sessionGitDiff, composerId, request),
  sessionGitPatch: (composerId, request) => invoke(IPC.sessionGitPatch, composerId, request),
  sessionGitComparisonOptions: (composerId) => invoke(IPC.sessionGitComparisonOptions, composerId),
  sessionGitComparison: (composerId, request) =>
    invoke(IPC.sessionGitComparison, composerId, request),
  sessionGitComparisonDiff: (composerId, request) =>
    invoke(IPC.sessionGitComparisonDiff, composerId, request),
  sessionGitDiffContext: (composerId, request) =>
    invoke(IPC.sessionGitDiffContext, composerId, request),
  sessionStageGit: (composerId, selection) => invoke(IPC.sessionStageGit, composerId, selection),
  sessionPreviewGitCommit: (composerId, selections) =>
    invoke(IPC.sessionPreviewGitCommit, composerId, selections),
  sessionCommitGit: (composerId, token, message) =>
    invoke(IPC.sessionCommitGit, composerId, token, message),
  sessionGitBranches: (composerId) => invoke(IPC.sessionGitBranches, composerId),
  sessionGitWorktrees: (composerId) => invoke(IPC.sessionGitWorktrees, composerId),
  sessionWorkerLinks: () => invoke(IPC.sessionWorkerLinks),
  sessionWorkerCandidates: (parentId) => invoke(IPC.sessionWorkerCandidates, parentId),
  sessionPreviewWorker: (parentId, request) => invoke(IPC.sessionPreviewWorker, parentId, request),
  sessionConfirmWorker: (parentId, token) => invoke(IPC.sessionConfirmWorker, parentId, token),
  sessionSaveWorkerHandoff: (workerId, note) =>
    invoke(IPC.sessionSaveWorkerHandoff, workerId, note),
  sessionWorkerEvidence: (participantId, linkId) =>
    invoke(IPC.sessionWorkerEvidence, participantId, linkId),
  sessionCreateGitWorktree: (composerId, request) =>
    invoke(IPC.sessionCreateGitWorktree, composerId, request),
  sessionOpenGitWorktree: (composerId, id) => invoke(IPC.sessionOpenGitWorktree, composerId, id),
  sessionPreviewGitWorktree: (composerId, id) =>
    invoke(IPC.sessionPreviewGitWorktree, composerId, id),
  sessionApplyGitWorktree: (composerId, token, action) =>
    invoke(IPC.sessionApplyGitWorktree, composerId, token, action),
  sessionPreviewWorktreeArchive: (id) => invoke(IPC.sessionPreviewWorktreeArchive, id),
  sessionSwitchGitBranch: (composerId, token, request) =>
    invoke(IPC.sessionSwitchGitBranch, composerId, token, request),
  sessionPreviewGitPush: (composerId) => invoke(IPC.sessionPreviewGitPush, composerId),
  sessionPushGit: (composerId, token) => invoke(IPC.sessionPushGit, composerId, token),
  sessionPreviewGitPullRequest: (composerId) =>
    invoke(IPC.sessionPreviewGitPullRequest, composerId),
  sessionGitPullRequestChecks: (composerId) => invoke(IPC.sessionGitPullRequestChecks, composerId),
  sessionCreateGitPullRequest: (composerId, token, draft) =>
    invoke(IPC.sessionCreateGitPullRequest, composerId, token, draft),
  sessionGitCheckpointDiff: (composerId, id, path) =>
    invoke(IPC.sessionGitCheckpointDiff, composerId, id, path),
  sessionPreviewGitRollback: (composerId, selection) =>
    invoke(IPC.sessionPreviewGitRollback, composerId, selection),
  sessionApplyGitRollback: (composerId, token) =>
    invoke(IPC.sessionApplyGitRollback, composerId, token),
  sessionOpenGitLine: (composerId, request, line) =>
    invoke(IPC.sessionOpenGitLine, composerId, request, line),
  sessionOpenWorkspaceFile: (composerId, reference, line, opener) =>
    invoke(IPC.sessionOpenWorkspaceFile, composerId, reference, line, opener),
  sessionWorkspaceFileGitHubUrl: (composerId, reference, line) =>
    invoke(IPC.sessionWorkspaceFileGitHubUrl, composerId, reference, line),
  sessionRevealWorkspaceFile: (composerId, reference) =>
    invoke(IPC.sessionRevealWorkspaceFile, composerId, reference),
  sessionSaveWorkspaceFileAs: (composerId, reference, locale) =>
    invoke(IPC.sessionSaveWorkspaceFileAs, composerId, reference, locale),
  sessionLoad: (id, record) => invoke(IPC.sessionLoad, id, record),
  sessionReadImage: (id, digest) => invoke(IPC.sessionReadImage, id, digest),
  sessionReadThumbnail: (id, digest) => invoke(IPC.sessionReadThumbnail, id, digest),
  sessionRename: (id: string, title: string) => invoke(IPC.sessionRename, id, title),
  sessionDelete: (id: string) => invoke(IPC.sessionDelete, id),
  sessionPin: (id: string, pinned: boolean) => invoke(IPC.sessionPin, id, pinned),
  sessionArchive: (id: string, archived: boolean) => invoke(IPC.sessionArchive, id, archived),
  sessionArchiveProject: (directory) => invoke(IPC.sessionArchiveProject, directory),
  sessionUnread: (id: string, unread: boolean) => invoke(IPC.sessionUnread, id, unread),
  sessionFork: (id: string) => invoke(IPC.sessionFork, id),
  sessionBranchMessage: (id, messageId, action) =>
    invoke(IPC.sessionBranchMessage, id, messageId, action),
  sessionPreviewMessageRollback: (id, messageId) =>
    invoke(IPC.sessionPreviewMessageRollback, id, messageId),
  sessionApplyMessageRollback: (id, token) => invoke(IPC.sessionApplyMessageRollback, id, token),
  sessionCopy: (id: string) => invoke(IPC.sessionCopy, id),
  sessionSearch: (query, project) => invoke(IPC.sessionSearch, query, project),
  sessionExportMarkdown: (id, locale) => invoke(IPC.sessionExportMarkdown, id, locale),
  sessionPersona: (id: string, persona: string | null) => invoke(IPC.sessionPersona, id, persona),
  sessionInstructionSources: (composerId) => invoke(IPC.sessionInstructionSources, composerId),
  sessionProjectConfig: (composerId) => invoke(IPC.sessionProjectConfig, composerId),
  reconnectProjectMcp: (composerId, workingDirectory, configRevision, serverId) =>
    invoke(IPC.sessionReconnectProjectMcp, composerId, workingDirectory, configRevision, serverId),
  sessionPreviewProjectExtension: (composerId, extensionId) =>
    invoke(IPC.sessionPreviewProjectExtension, composerId, extensionId),
  sessionInstallProjectExtension: (composerId, extensionId, token) =>
    invoke(IPC.sessionInstallProjectExtension, composerId, extensionId, token),
  sessionSetProjectTrust: (composerId, directory, revision) =>
    invoke(IPC.sessionSetProjectTrust, composerId, directory, revision),
  sessionPreviewMemory: (composerId, directory, scope, text) =>
    invoke(IPC.sessionPreviewMemory, composerId, directory, scope, text),
  sessionSaveMemory: (composerId, token) => invoke(IPC.sessionSaveMemory, composerId, token),
  sessionUndoMemory: (composerId, token) => invoke(IPC.sessionUndoMemory, composerId, token),
  sessionFileDiff: (id, changeId) => invoke(IPC.sessionFileDiff, id, changeId),
  sessionUndoFileChange: (id, changeId) => invoke(IPC.sessionUndoFileChange, id, changeId),
  sessionVerification: (id) => invoke(IPC.sessionVerification, id),
  sessionRecentVerifications: () => invoke(IPC.sessionRecentVerifications),
  sessionSetAfterTurnVerification: (id, directory, config) =>
    invoke(IPC.sessionSetAfterTurnVerification, id, directory, config),
  sessionRepairVerification: (id, runId, locale) =>
    invoke(IPC.sessionRepairVerification, id, runId, locale),
  sessionVerificationRun: (id, runId) => invoke(IPC.sessionVerificationRun, id, runId),
  sessionStartVerification: (id, request) => invoke(IPC.sessionStartVerification, id, request),
  sessionStopVerification: (id, runId) => invoke(IPC.sessionStopVerification, id, runId),
  sessionRerunVerification: (id, runId) => invoke(IPC.sessionRerunVerification, id, runId),
  sessionTerminals: (id) => invoke(IPC.sessionTerminals, id),
  sessionOpenTerminal: (id, directory, size) =>
    invoke(IPC.sessionOpenTerminal, id, directory, size),
  sessionTerminalOutput: (id, terminalId) => invoke(IPC.sessionTerminalOutput, id, terminalId),
  sessionWriteTerminal: (id, terminalId, data) =>
    invoke(IPC.sessionWriteTerminal, id, terminalId, data),
  sessionResizeTerminal: (id, terminalId, size) =>
    invoke(IPC.sessionResizeTerminal, id, terminalId, size),
  sessionStopTerminal: (id, terminalId) => invoke(IPC.sessionStopTerminal, id, terminalId),
  sessionContinueBackgroundCommand: (id, terminalId, locale) =>
    invoke(IPC.sessionContinueBackgroundCommand, id, terminalId, locale),
  onTerminalEvent: (callback) => {
    const listener = (_event: unknown, event: TerminalEvent): void => callback(event);
    ipcRenderer.on(TERMINAL_EVENT_CHANNEL, listener);
    return () => ipcRenderer.removeListener(TERMINAL_EVENT_CHANNEL, listener);
  },
  settingsGet: () => invoke(IPC.settingsGet),
  settingsExportMigration: (categories) => invoke(IPC.settingsExportMigration, categories),
  settingsPreviewMigration: () => invoke(IPC.settingsPreviewMigration),
  settingsApplyMigration: (token, policies) => invoke(IPC.settingsApplyMigration, token, policies),
  settingsCancelMigration: (token) => invoke(IPC.settingsCancelMigration, token),
  settingsUsageReport: () => invoke(IPC.settingsUsageReport),
  settingsDesktopBackground: () => invoke(IPC.settingsDesktopBackground),
  settingsSetDesktopBackground: (setting, enabled) =>
    invoke(IPC.settingsSetDesktopBackground, setting, enabled),
  settingsSave: (input: SettingsInput | SettingsChange) => invoke(IPC.settingsSave, input),
  settingsSetProjectHooks: (directory, shell, commands) =>
    invoke(IPC.settingsSetProjectHooks, directory, shell, commands),
  settingsSetPromptTemplates: (templates) => invoke(IPC.settingsSetPromptTemplates, templates),
  settingsSetLogLevel: (level) => invoke(IPC.settingsSetLogLevel, level),
  settingsSetNotificationsEnabled: (enabled) =>
    invoke(IPC.settingsSetNotificationsEnabled, enabled),
  settingsSetAutoDownloadUpdates: (enabled) => invoke(IPC.settingsSetAutoDownloadUpdates, enabled),
  settingsSetExternalEditor: (editor) => invoke(IPC.settingsSetExternalEditor, editor),
  settingsSelectModel: (providerId, modelId) =>
    invoke(IPC.settingsSelectModel, providerId, modelId),
  settingsSetThinkingLevel: (level) => invoke(IPC.settingsSetThinkingLevel, level),
  settingsRevokeToolRule: (rule) => invoke(IPC.settingsRevokeToolRule, rule),
  settingsDismissRecovery: () => invoke(IPC.settingsDismissRecovery),
  mcpList: () => invoke(IPC.settingsMcpList),
  mcpSave: (input) => invoke(IPC.settingsMcpSave, input),
  mcpReconnect: (id) => invoke(IPC.settingsMcpReconnect, id),
  mcpOAuthStart: (target, requestId, locale) =>
    invoke(IPC.settingsMcpOAuthStart, target, requestId, locale),
  mcpOAuthCancel: (requestId) => invoke(IPC.settingsMcpOAuthCancel, requestId),
  mcpOAuthSignOut: (target) => invoke(IPC.settingsMcpOAuthSignOut, target),
  mcpRemove: (id) => invoke(IPC.settingsMcpRemove, id),
  pickImportDirectory: (locale) => invoke(IPC.settingsPickImportDirectory, locale),
  previewExternalImport: (kind, project) =>
    invoke(IPC.settingsPreviewExternalImport, kind, project),
  importExternal: (kind, project, selectedIds) =>
    invoke(IPC.settingsImportExternal, kind, project, selectedIds),
  importedPlugins: () => invoke(IPC.settingsImportedPlugins),
  toggleImportedPlugin: (id, enabled) => invoke(IPC.settingsToggleImportedPlugin, id, enabled),
  pickPluginPackage: (kind, locale) => invoke(IPC.settingsPickPluginPackage, kind, locale),
  previewPluginPackage: (source) => invoke(IPC.settingsPreviewPluginPackage, source),
  installPluginPackage: (source, token) => invoke(IPC.settingsInstallPluginPackage, source, token),
  uninstallPlugin: (id) => invoke(IPC.settingsUninstallPlugin, id),
  pluginMarketplaces: () => invoke(IPC.settingsPluginMarketplaces),
  browsePluginMarketplace: (location, remember) =>
    invoke(IPC.settingsBrowsePluginMarketplace, location, remember),
  removePluginMarketplace: (location) => invoke(IPC.settingsRemovePluginMarketplace, location),
  mcpRegistrySources: () => invoke(IPC.settingsMcpRegistrySources),
  marketplaceMcpServers: () => invoke(IPC.settingsMarketplaceMcpServers),
  addMcpRegistrySource: (location) => invoke(IPC.settingsAddMcpRegistrySource, location),
  removeMcpRegistrySource: (location) => invoke(IPC.settingsRemoveMcpRegistrySource, location),
  searchMcpRegistry: (query, cursor, location) =>
    invoke(IPC.settingsSearchMcpRegistry, query, cursor, location),
  searchMarketplaceSkills: (query) => invoke(IPC.settingsSearchMarketplaceSkills, query),
  resolveMarketplaceSkill: (source, skillId) =>
    invoke(IPC.settingsResolveMarketplaceSkill, source, skillId),
  pickWorkingDirectory: (locale: Locale) => invoke(IPC.settingsPickWorkingDirectory, locale),
  skillsList: (composerId) => invoke(IPC.skillsList, composerId),
  skillsRead: (composerId, id, directory) => invoke(IPC.skillsRead, composerId, id, directory),
  skillsDelete: (composerId, id, directory) => invoke(IPC.skillsDelete, composerId, id, directory),
  skillsImport: (locale, composerId) => invoke(IPC.skillsImport, locale, composerId),
  skillsToggle: (composerId, id, enabled) => invoke(IPC.skillsToggle, composerId, id, enabled),
  modelCatalog: (ref: string | ProviderInput) => invoke(IPC.settingsModelCatalog, ref),
  testProvider: (ref: string | ProviderInput) => invoke(IPC.settingsTestProvider, ref),
  permissionRespond: (run, requestId, decision) =>
    invoke(IPC.toolPermissionRespond, run, requestId, decision),
  questionRespond: (run, requestId, response) =>
    invoke(IPC.toolQuestionRespond, run, requestId, response),
  projectTrustRespond: (run, requestId, decision) =>
    invoke(IPC.toolProjectTrustRespond, run, requestId, decision),
  onAgentEvent: (callback: (event: UiAgentEvent) => void) => {
    const subscriber = (event: UiAgentEvent): void => callback(event);
    agentSubscribers.add(subscriber);
    return (): void => {
      agentSubscribers.delete(subscriber);
    };
  },
};

contextBridge.exposeInMainWorld("pi", api);
