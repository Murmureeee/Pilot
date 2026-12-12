// @env node
export {
  verifyFirstRun,
  verifyStreamingReply,
  verifySendScrollRequests,
  verifyRestoredSendScrollRequests,
  verifyRestoredTextRewind,
  verifyTextRewind,
  verifyUnsentDraft,
  verifyApprovals,
} from "./scenarios/chat.mjs";
export { verifySettings, verifySettingLocations, verifyRestoredSettings } from "./scenarios/settings.mjs";
export { verifyPlanDraft, verifyPlanExecution } from "./scenarios/plans.mjs";
export { verifySearchAndExport, verifyOperationFeedback } from "./scenarios/feedback.mjs";
export {
  verifyComposerSuggestions,
  verifyProjectSearchIgnores,
  verifyCommandsAndTemplates,
  verifyRestoredPromptTemplates,
} from "./scenarios/composer.mjs";
export {
  seedConversationDisplay,
  verifyConversationDisplay,
  verifyRestoredConversationDisplay,
} from "./scenarios/conversation-display.mjs";
export { seedDiagnosticProfile, verifyDiagnostics, verifyCredentialMigration } from "./scenarios/diagnostics.mjs";
export { seedStorageProfiles, verifyVersionedStorage, verifyStorageUpgradeNotice } from "./scenarios/storage.mjs";
export {
  seedBackupProfile,
  verifyBackupExport,
  verifyBackupImport,
  verifyBackupSameProfile,
  verifyBackupRestored,
} from "./scenarios/backup.mjs";
export {
  seedBackupMigrationProfile,
  verifyBackupMigrationExport,
  verifyBackupMigrationRestore,
  verifyBackupMigrationRestored,
  verifySelectiveBackupMigration,
} from "./scenarios/backup-migration.mjs";
export { verifyLayouts, verifyEditableShortcuts } from "./scenarios/layout.mjs";
export { verifySidebarOrganization } from "./scenarios/sidebar.mjs";
export { verifyQuickMemory, verifyAgentMemory, verifyRestoredMemory } from "./scenarios/memory.mjs";
export { verifyProjectHooks } from "./scenarios/project-hooks.mjs";
export {
  verifyManualVerification,
  verifyAfterTurnVerification,
  verifyRestoredAfterTurnVerification,
} from "./scenarios/verification.mjs";
export { verifyProjectInstructions, verifyInstructionSourceLayouts } from "./scenarios/project-instructions.mjs";
export { verifyWebTools } from "./scenarios/web.mjs";
export {
  verifyInteractiveTerminal,
  verifyBackgroundTerminal,
  prepareTerminalExit,
  verifyBackgroundCommandResults,
  verifyRestoredBackgroundCommandResults,
} from "./scenarios/terminal.mjs";
export {
  verifyFileTabContextMenu,
  verifyRestoredPinnedFile,
  seedWorkbenchRestoreSessions,
  verifyWorkbenchRestorePreparation,
  verifyWorkbenchRestore,
} from "./scenarios/file-tabs.mjs";
export {
  verifyFileLineReferences,
  verifyRestoredFileLineReferences,
  verifyInvalidatedFileLineReference,
} from "./scenarios/file-references.mjs";
export {
  verifySubtasks,
  seedSubagentHistory,
  verifySubagentHistory,
  verifySubtaskControls,
} from "./scenarios/subtasks.mjs";
export { verifyGitWorktrees } from "./scenarios/worktrees.mjs";
export { verifyWorkerWorktrees, verifyRestoredWorkerWorktrees } from "./scenarios/worker-worktrees.mjs";
export { verifyParallelSessions } from "./scenarios/parallel-sessions.mjs";
export {
  verifyProjectExtensions,
  verifyProjectConfiguration,
  verifyRestoredProjectConfiguration,
} from "./scenarios/project-config.mjs";
export { seedScopedModelChats, verifyScopedModels, verifyRestoredScopedModels } from "./scenarios/project-models.mjs";
export { verifyMcpOAuth, verifyRestoredMcpOAuth } from "./scenarios/mcp-oauth.mjs";
export { verifyInterruptedMcpCall, verifyRestoredMcpCall } from "./scenarios/mcp-recovery.mjs";
export { verifyGitPublishing } from "./scenarios/git-publishing.mjs";
export { verifyGitComparison } from "./scenarios/git-comparison.mjs";
export { verifyGitAnnotations } from "./scenarios/git-annotations.mjs";
export { verifyExternalEditor, verifyRestoredExternalEditor } from "./scenarios/external-editor.mjs";
export { verifyAuxiliaryModels, verifyRestoredAuxiliaryModels } from "./scenarios/auxiliary-models.mjs";
export { verifyPluginPackages, verifyRestoredPluginPackages } from "./scenarios/plugin-packages.mjs";
export { verifyDiscovery, verifyRestoredDiscovery } from "./scenarios/marketplace.mjs";
export { verifyWslProject, verifyProjectEntry } from "./scenarios/project-entry.mjs";
export { verifyImageDraft, verifyImageConversation } from "./scenarios/images.mjs";
export { verifyNextTurnOrder, verifyNextTurnStopAndExit, verifyNextTurnRestart } from "./scenarios/next-turn.mjs";
export {
  verifyPlanAcceptance,
  verifyGoalAcceptance,
  verifyRestoredGoalAcceptance,
  seedPlanAcceptanceHistory,
  verifyRestoredPlanAcceptance,
} from "./scenarios/acceptance.mjs";
export {
  seedProjectRelocation,
  verifyProjectRelocation,
  verifyRestoredProjectRelocation,
} from "./scenarios/relocation.mjs";
export { verifyNotificationHistory, verifyRestoredNotificationHistory } from "./scenarios/notifications.mjs";
export {
  seedVerificationRecovery,
  verifyVerificationRecovery,
  verifyTaskOverview,
  verifyRestoredTaskOverview,
} from "./scenarios/task-overview.mjs";
export { verifySessionImport, verifySessionImportRestored } from "./scenarios/session-import.mjs";
