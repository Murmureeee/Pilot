// @env all
import type { SessionGoalEvidence, SessionGoalStatus } from "./goals";
import type {
  SettingsMigrationCategory,
  SettingsMigrationPolicies,
  SettingsMigrationPreview,
} from "./settings-migration";
import type {
  WorkerSessionEvidence,
  WorkerSessionLink,
  WorkerSessionPreview,
  WorkerSessionRequest,
} from "./workers";
// 渲染层可用的 API 形状。preload 实现它，renderer 通过 window.pi 消费。
import type { BackupPreview, BackupRestoreResult, BackupWorkbenchScope } from "./backup";
import type {
  AfterTurnVerification,
  AgentSmokeResult,
  AppInfo,
  ComposerDraft,
  CommandShell,
  DiagnosticEvent,
  FileDiff,
  GitBranchOptions,
  GitBranchRequest,
  GitCheckpointDiff,
  GitChangesView,
  GitCommitPreview,
  GitCommitResult,
  GitComparisonDiffRequest,
  GitComparisonOptions,
  GitComparisonRequest,
  GitComparisonView,
  GitDiffContextPage,
  GitDiffContextRequest,
  GitDiffRequest,
  GitFileDiff,
  GitPatchRequest,
  GitPatchSelection,
  GitPullRequestDraft,
  GitPullRequestChecks,
  GitPullRequestPreview,
  GitPushPreview,
  GitPushResult,
  GitRollbackPreview,
  GitRollbackSelection,
  GitStageSelection,
  GitWorktreeAction,
  GitWorktreeCreate,
  GitWorktreeOptions,
  GitWorktreeRemainder,
  GitWorktreeReview,
  ExternalEditor,
  ImageAttachment,
  SessionImageThumbnail,
  Locale,
  LogLevel,
  MemoryPreview,
  MemoryScope,
  MenuAction,
  MessageBranchAction,
  MessageRollbackPreview,
  ModelCatalogEntry,
  NewSessionTarget,
  NextTurnQueueReceipt,
  NextTurnQueueState,
  OpenPathTarget,
  PermissionDecision,
  QuestionResponse,
  PingRequest,
  PingResponse,
  PlanDecision,
  PlanAcceptanceEvidence,
  ProjectGitHead,
  PromptInput,
  PromptMention,
  HookCommands,
  PromptTemplate,
  ProviderInput,
  ProviderTestResult,
  PublicSettings,
  RunRef,
  RunBlocker,
  SessionMeta,
  SessionModelSelection,
  SessionSearchResults,
  SessionInstructionSources,
  SessionSettingsInput,
  SettingsChange,
  SettingsInput,
  SkillMeta,
  Snapshot,
  StartVerification,
  TerminalEvent,
  TerminalOutput,
  TerminalRecord,
  TerminalSize,
  ThemeSetting,
  ThinkingLevel,
  ToolRule,
  UiAgentEvent,
  UpdateStatus,
  VerificationResult,
  VerificationRun,
  VerificationState,
  WorkspaceSearchPage,
  WorkspaceFileOpener,
  WorkspaceReferencePreview,
  WorkspaceReferenceRequest,
} from "./contract";
import type { DesktopBackgroundSetting, DesktopBackgroundState } from "./desktop-background";
import type {
  MarketplaceMcpServer,
  McpRegistryPage,
  McpRegistrySource,
  PluginMarketplace,
  PluginMarketplaceSource,
  SkillMarketplaceEntry,
} from "./discovery";
import type {
  ExternalImportKind,
  ExternalImportPreview,
  ImportedPluginInfo,
  ImportReport,
  GitPluginSource,
  PluginPackagePreview,
  PluginPackageSource,
} from "./imports";
import type { McpOAuthRef, McpProjectConnectionStatus, McpServerInfo, McpServerInput } from "./mcp";
import type { PagePreviewReport } from "./page-preview";
import type { ProjectConfigInfo, ProjectTrustDecision } from "./project-config";
import type { ProjectRelocationPreview, ProjectRelocationResult } from "./project-relocation";
import type {
  SessionImportPreview,
  SessionImportResult,
  SessionImportSelection,
} from "./session-import";
import type { StorageUsage } from "./storage";
import type { NotificationHistoryEntry } from "./task-notifications";
import type { UsageReport } from "./usage";

interface AppApi {
  ping(request: PingRequest): Promise<PingResponse>;
  getAppInfo(): Promise<AppInfo>;
  /** 窗口级菜单动作（编辑/缩放/重载/全屏/关闭/退出），主进程白名单校验 */
  menuAction(action: MenuAction): Promise<void>;
  /** 打开数据目录（设置/会话），主进程白名单校验 */
  openPath(target: OpenPathTarget): Promise<string>;
  diagnosticEvents(): Promise<DiagnosticEvent[]>;
  storageUsage(): Promise<StorageUsage>;
  clearHttpCache(token: string): Promise<number | null>;
  exportDiagnostics(locale: Locale): Promise<boolean>;
  exportBackup(workbench?: BackupWorkbenchScope[]): Promise<boolean>;
  previewBackup(workbench?: BackupWorkbenchScope[]): Promise<BackupPreview | null>;
  cancelBackup(token: string): Promise<void>;
  restoreBackup(token: string): Promise<void>;
  backupResult(): Promise<BackupRestoreResult | null>;
  /** 同步界面语言供主进程的原生提示使用。 */
  setLocale(locale: Locale): Promise<void>;
  setConversationVisible(visible: boolean): Promise<void>;
  /** 同步原生标题栏（窗控按钮）颜色到主题 */
  setTitlebarTheme(theme: ThemeSetting): Promise<void>;
  getUpdateStatus(): Promise<UpdateStatus>;
  checkForUpdates(): Promise<UpdateStatus>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  showUpdatePackage(): Promise<void>;
  preparePagePreview(address: string): Promise<string>;
  pagePreviewReport(guest: number, includeScreenshot: boolean): Promise<PagePreviewReport>;
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void;
  taskNotificationHistory(): Promise<NotificationHistoryEntry[]>;
  revealTaskNotification(id: string): Promise<void>;
}

interface AgentApi {
  runAgentSmoke(): Promise<AgentSmokeResult>;
  getSnapshot(): Promise<Snapshot>;
  syncSnapshot(): Promise<void>;
  agentPrompt(
    input: string | PromptInput,
    expectedDirectory?: string | null,
    composerId?: string,
  ): Promise<RunBlocker | null>;
  getNextTurnQueue(composerId: string): Promise<NextTurnQueueState>;
  queueNextTurn(
    composerId: string,
    submissionId: string,
    input: PromptInput,
    expectedDirectory: string | null,
  ): Promise<NextTurnQueueReceipt>;
  withdrawNextTurn(composerId: string, submissionId: string): Promise<boolean>;
  steerNextTurn(run: RunRef, submissionId: string): Promise<void>;
  moveNextTurn(
    composerId: string,
    source: string,
    target: string,
    placement: "before" | "after",
  ): Promise<void>;
  continueNextTurns(composerId: string): Promise<void>;
  agentResume(run: RunRef, compact?: boolean): Promise<void>;
  agentCompact(composerId: string, focus?: string): Promise<void>;
  agentAbort(run: RunRef): Promise<void>;
  stopSubtask(run: RunRef, callId: string): Promise<boolean>;
  /** 清空排队中的插话（steer + followUp） */
  clearQueue(run: RunRef): Promise<void>;
  /** 订阅主进程事件流；返回退订函数 */
  onAgentEvent(callback: (event: UiAgentEvent) => void): () => void;
}

// A plain Pick would also accept an entire Snapshot as an IPC result.
type SnapshotReceipt<K extends keyof Snapshot> = Pick<Snapshot, K> & {
  messages?: never;
  sessions?: never;
};

interface SessionApi {
  sessionNew(target?: NewSessionTarget): Promise<SnapshotReceipt<"composerId">>;
  previewSessionImport(mode: "files" | "folder"): Promise<SessionImportPreview | null>;
  applySessionImport(
    previewId: string,
    defaultProject: string | null,
    selected: SessionImportSelection[],
  ): Promise<SessionImportResult[]>;
  cancelSessionImport(previewId: string): Promise<void>;
  pickSessionImportProject(): Promise<string | null>;
  sessionSaveDraft(composerId: string, draft: ComposerDraft): Promise<void>;
  sessionSaveDraftImages(composerId: string, images: ImageAttachment[]): Promise<void>;
  sessionUpdateSettings(composerId: string, input: SessionSettingsInput): Promise<void>;
  sessionSetProjectModel(
    composerId: string,
    directory: string,
    model: SessionModelSelection | null,
  ): Promise<void>;
  sessionSetPlanMode(composerId: string, enabled: boolean): Promise<void>;
  sessionReviewPlan(composerId: string, proposalId: string, decision: PlanDecision): Promise<void>;
  sessionSaveGoal(composerId: string, proposalId: string): Promise<void>;
  sessionContinueGoal(composerId: string, goalId: string, instruction?: string): Promise<void>;
  sessionSetGoalStatus(
    composerId: string,
    goalId: string,
    status: SessionGoalStatus,
  ): Promise<void>;
  sessionReviewGoalCriterion(
    composerId: string,
    goalId: string,
    criterionIndex: number,
    note: string | null,
  ): Promise<void>;
  sessionGoalEvidence(composerId: string, goalId: string): Promise<SessionGoalEvidence>;
  sessionGoalDiff(
    composerId: string,
    goalId: string,
    taskId: string,
    criterionIndex: number,
  ): Promise<FileDiff | null>;
  getPlanAcceptance(composerId: string, taskId: string): Promise<PlanAcceptanceEvidence>;
  getPlanAcceptanceDiff(
    composerId: string,
    taskId: string,
    criterionIndex: number,
  ): Promise<FileDiff | null>;
  sessionLoad(id: string, record?: boolean): Promise<SnapshotReceipt<"sessionId">>;
  sessionReadImage(id: string, digest: string): Promise<string | null>;
  sessionReadThumbnail(id: string, digest: string): Promise<SessionImageThumbnail | null>;
  sessionRename(id: string, title: string): Promise<void>;
  sessionDelete(id: string): Promise<void>;
  /** 置顶/取消置顶 */
  sessionPin(id: string, pinned: boolean): Promise<void>;
  /** 归档/取消归档（归档当前会话会回草稿态） */
  sessionArchive(id: string, archived: boolean): Promise<void>;
  sessionArchiveProject(directory: string): Promise<void>;
  /** 标记/清除未读 */
  sessionUnread(id: string, unread: boolean): Promise<void>;
  /** 分叉：复制转录为新会话 */
  sessionFork(id: string): Promise<void>;
  sessionBranchMessage(
    composerId: string,
    messageId: string,
    action: MessageBranchAction,
  ): Promise<void>;
  sessionPreviewMessageRollback(
    composerId: string,
    messageId: string,
  ): Promise<MessageRollbackPreview>;
  sessionApplyMessageRollback(composerId: string, token: string): Promise<void>;
  /** 会话全文文本（复制到剪贴板用） */
  sessionCopy(id: string): Promise<string>;
  sessionSearch(query: string, project?: string | null): Promise<SessionSearchResults>;
  sessionExportMarkdown(id: string, locale: Locale): Promise<string | null>;
  /** 会话级人设覆盖（null = 清除，回落全局） */
  sessionPersona(id: string, persona: string | null): Promise<void>;
  sessionInstructionSources(composerId: string): Promise<SessionInstructionSources>;
  sessionPreviewMemory(
    composerId: string,
    projectDirectory: string | null,
    scope: MemoryScope,
    text: string,
  ): Promise<MemoryPreview>;
  sessionSaveMemory(composerId: string, token: string): Promise<void>;
  sessionUndoMemory(composerId: string, token: string): Promise<void>;
  sessionFileDiff(id: string, changeId: string): Promise<FileDiff>;
  sessionUndoFileChange(id: string, changeId: string): Promise<void>;
}

interface WorkspaceApi {
  searchWorkspace(
    query: string,
    workingDirectory: string,
    composerId: string,
    requestId: string,
  ): Promise<WorkspaceSearchPage>;
  moreWorkspaceSearch(requestId: string, offset: number): Promise<WorkspaceSearchPage>;
  cancelWorkspaceSearch(requestId: string): Promise<void>;
  previewWorkspaceReference(
    reference: WorkspaceReferenceRequest,
  ): Promise<WorkspaceReferencePreview>;
  canRelocateProject(directory: string): Promise<boolean>;
  previewProjectRelocation(source: string): Promise<ProjectRelocationPreview | null>;
  applyProjectRelocation(previewId: string): Promise<ProjectRelocationResult>;
  cancelProjectRelocation(previewId: string): Promise<void>;
  getPathForFile(file: File): string;
  resolveDroppedPaths(
    composerId: string,
    workingDirectory: string,
    paths: string[],
  ): Promise<PromptMention[]>;
  sessionSelectProject(
    locale: Locale,
    sessionId?: string,
    target?: "wsl",
  ): Promise<SnapshotReceipt<"composerId"> | null>;
  sessionOpenDroppedProject(directory: string): Promise<void>;
  sessionUseRecentProject(
    directory: string,
    sessionId?: string,
  ): Promise<SnapshotReceipt<"composerId">>;
  sessionOpenProjectFolder(directory: string): Promise<void>;
  sessionRemoveRecentProject(directory: string): Promise<void>;
  sessionGitHead(directory: string): Promise<ProjectGitHead | null>;
  sessionGitChanges(composerId: string, live?: boolean): Promise<GitChangesView | null>;
  sessionGitDiff(composerId: string, request: GitDiffRequest): Promise<GitFileDiff>;
  sessionGitPatch(composerId: string, request: GitPatchRequest): Promise<string>;
  sessionGitComparisonOptions(composerId: string): Promise<GitComparisonOptions>;
  sessionGitComparison(
    composerId: string,
    request: GitComparisonRequest,
  ): Promise<GitComparisonView>;
  sessionGitComparisonDiff(
    composerId: string,
    request: GitComparisonDiffRequest,
  ): Promise<GitFileDiff>;
  sessionStageGit(composerId: string, selection: GitStageSelection): Promise<void>;
  sessionGitDiffContext(
    composerId: string,
    request: GitDiffContextRequest,
  ): Promise<GitDiffContextPage>;
  sessionPreviewGitCommit(
    composerId: string,
    selections: GitPatchSelection[],
  ): Promise<GitCommitPreview>;
  sessionCommitGit(composerId: string, token: string, message: string): Promise<GitCommitResult>;
  sessionGitBranches(composerId: string): Promise<GitBranchOptions>;
  sessionGitWorktrees(composerId: string): Promise<GitWorktreeOptions>;
  sessionWorkerLinks(): Promise<WorkerSessionLink[]>;
  sessionWorkerCandidates(parentId: string): Promise<SessionMeta[]>;
  sessionPreviewWorker(
    parentId: string,
    request: WorkerSessionRequest,
  ): Promise<WorkerSessionPreview>;
  sessionConfirmWorker(parentId: string, token: string): Promise<WorkerSessionLink>;
  sessionSaveWorkerHandoff(workerId: string, note: string): Promise<void>;
  sessionWorkerEvidence(parentOrWorkerId: string, linkId: string): Promise<WorkerSessionEvidence>;
  sessionCreateGitWorktree(
    composerId: string,
    request: GitWorktreeCreate,
  ): Promise<SnapshotReceipt<"worktree" | "sessionId">>;
  sessionOpenGitWorktree(composerId: string, id: string): Promise<void>;
  sessionPreviewGitWorktree(composerId: string, id: string): Promise<GitWorktreeReview>;
  sessionApplyGitWorktree(
    composerId: string,
    token: string,
    action: GitWorktreeAction,
  ): Promise<void>;
  sessionPreviewWorktreeArchive(id: string): Promise<GitWorktreeRemainder>;
  sessionSwitchGitBranch(
    composerId: string,
    token: string,
    request: GitBranchRequest,
  ): Promise<void>;
  sessionPreviewGitPush(composerId: string): Promise<GitPushPreview>;
  sessionPushGit(composerId: string, token: string): Promise<GitPushResult>;
  sessionPreviewGitPullRequest(composerId: string): Promise<GitPullRequestPreview>;
  sessionGitPullRequestChecks(composerId: string): Promise<GitPullRequestChecks>;
  sessionCreateGitPullRequest(
    composerId: string,
    token: string,
    draft: GitPullRequestDraft,
  ): Promise<string>;
  sessionGitCheckpointDiff(
    composerId: string,
    checkpointId: string,
    path: string,
  ): Promise<GitCheckpointDiff>;
  sessionPreviewGitRollback(
    composerId: string,
    selection: GitRollbackSelection,
  ): Promise<GitRollbackPreview>;
  sessionApplyGitRollback(composerId: string, token: string): Promise<void>;
  sessionOpenGitLine(composerId: string, request: GitDiffRequest, line: number): Promise<void>;
  sessionOpenWorkspaceFile(
    composerId: string,
    reference: WorkspaceReferenceRequest,
    line?: number,
    opener?: WorkspaceFileOpener,
  ): Promise<void>;
  sessionWorkspaceFileGitHubUrl(
    composerId: string,
    reference: WorkspaceReferenceRequest,
    line?: number,
  ): Promise<string | null>;
  sessionRevealWorkspaceFile(
    composerId: string,
    reference: WorkspaceReferenceRequest,
  ): Promise<void>;
  sessionSaveWorkspaceFileAs(
    composerId: string,
    reference: WorkspaceReferenceRequest,
    locale: Locale,
  ): Promise<boolean>;
  sessionProjectConfig(composerId: string): Promise<ProjectConfigInfo | null>;
  reconnectProjectMcp(
    composerId: string,
    workingDirectory: string,
    configRevision: string,
    serverId: string,
  ): Promise<McpProjectConnectionStatus>;
  sessionPreviewProjectExtension(
    composerId: string,
    extensionId: string,
  ): Promise<PluginPackagePreview>;
  sessionInstallProjectExtension(
    composerId: string,
    extensionId: string,
    token: string,
  ): Promise<ImportedPluginInfo[]>;
  sessionSetProjectTrust(
    composerId: string,
    directory: string,
    revision: string | null,
  ): Promise<void>;
  sessionVerification(composerId: string): Promise<VerificationState>;
  sessionRecentVerifications(): Promise<VerificationRun[]>;
  sessionSetAfterTurnVerification(
    composerId: string,
    directory: string,
    config: AfterTurnVerification | "project" | null,
  ): Promise<void>;
  sessionRepairVerification(composerId: string, runId: string, locale: Locale): Promise<void>;
  sessionVerificationRun(composerId: string, runId: string): Promise<VerificationResult>;
  sessionStartVerification(
    composerId: string,
    request: StartVerification,
  ): Promise<VerificationResult>;
  sessionStopVerification(composerId: string, runId: string): Promise<VerificationResult>;
  sessionRerunVerification(composerId: string, runId: string): Promise<VerificationResult>;
  sessionTerminals(composerId: string): Promise<TerminalRecord[]>;
  sessionOpenTerminal(
    composerId: string,
    workingDirectory: string,
    size: TerminalSize,
  ): Promise<TerminalRecord>;
  sessionTerminalOutput(composerId: string, id: string): Promise<TerminalOutput>;
  sessionWriteTerminal(composerId: string, id: string, data: string): Promise<void>;
  sessionResizeTerminal(composerId: string, id: string, size: TerminalSize): Promise<void>;
  sessionStopTerminal(composerId: string, id: string): Promise<void>;
  sessionContinueBackgroundCommand(composerId: string, id: string, locale: Locale): Promise<void>;
  onTerminalEvent(callback: (event: TerminalEvent) => void): () => void;
}

interface SettingsApi {
  scheduledTasksList(): Promise<import("./scheduled-tasks").ScheduledTask[]>;
  scheduledTasksSave(
    input: import("./scheduled-tasks").ScheduledTaskInput,
    id?: string,
  ): Promise<import("./scheduled-tasks").ScheduledTask[]>;
  scheduledTasksDelete(id: string): Promise<import("./scheduled-tasks").ScheduledTask[]>;
  scheduledTasksRun(
    id: string,
    retryId?: string,
  ): Promise<import("./scheduled-tasks").ScheduledTask[]>;
  settingsGet(): Promise<PublicSettings>;
  settingsExportMigration(
    categories: SettingsMigrationCategory[],
  ): Promise<{ path: string } | null>;
  settingsPreviewMigration(): Promise<SettingsMigrationPreview | null>;
  settingsApplyMigration(token: string, policies: SettingsMigrationPolicies): Promise<void>;
  settingsCancelMigration(token: string): Promise<void>;
  settingsUsageReport(): Promise<UsageReport>;
  settingsDesktopBackground(): Promise<DesktopBackgroundState>;
  settingsSetDesktopBackground(
    setting: DesktopBackgroundSetting,
    enabled: boolean,
  ): Promise<DesktopBackgroundState>;
  settingsSave(input: SettingsInput | SettingsChange): Promise<PublicSettings>;
  settingsSetProjectHooks(
    directory: string,
    shell: CommandShell,
    commands: HookCommands,
  ): Promise<PublicSettings>;
  settingsSetPromptTemplates(templates: PromptTemplate[]): Promise<PublicSettings>;
  settingsSetLogLevel(level: LogLevel): Promise<void>;
  settingsSetNotificationsEnabled(enabled: boolean): Promise<void>;
  settingsSetAutoDownloadUpdates(enabled: boolean): Promise<void>;
  settingsSetExternalEditor(editor: ExternalEditor): Promise<ExternalEditor>;
  settingsSelectModel(providerId: string, modelId: string): Promise<PublicSettings>;
  settingsSetThinkingLevel(level: ThinkingLevel): Promise<PublicSettings>;
  settingsRevokeToolRule(rule: ToolRule): Promise<PublicSettings>;
  settingsDismissRecovery(): Promise<PublicSettings>;
  pickWorkingDirectory(locale: Locale): Promise<string | null>;
  /** 模型目录浏览（FR-5.2）：ref = 已保存 provider id 或未保存草稿（FR-5.7 向导） */
  modelCatalog(ref: string | ProviderInput): Promise<ModelCatalogEntry[]>;
  /** Provider 连通性测试（FR-5.1）：最小流式探测 */
  testProvider(ref: string | ProviderInput): Promise<ProviderTestResult>;
}

interface ExtensionsApi {
  mcpList(): Promise<McpServerInfo[]>;
  mcpSave(input: McpServerInput): Promise<McpServerInfo[]>;
  mcpReconnect(id: string): Promise<McpServerInfo[]>;
  mcpOAuthStart(target: McpOAuthRef, requestId: string, locale: Locale): Promise<boolean>;
  mcpOAuthCancel(requestId: string): Promise<void>;
  mcpOAuthSignOut(target: McpOAuthRef): Promise<void>;
  mcpRemove(id: string): Promise<McpServerInfo[]>;
  pickImportDirectory(locale: Locale): Promise<string | null>;
  previewExternalImport(
    kind: ExternalImportKind,
    project: string | null,
  ): Promise<ExternalImportPreview>;
  importExternal(
    kind: ExternalImportKind,
    project: string | null,
    selectedIds: string[],
  ): Promise<ImportReport>;
  importedPlugins(): Promise<ImportedPluginInfo[]>;
  toggleImportedPlugin(id: string, enabled: boolean): Promise<ImportedPluginInfo[]>;
  pickPluginPackage(kind: "directory" | "zip", locale: Locale): Promise<string | null>;
  previewPluginPackage(source: PluginPackageSource | string): Promise<PluginPackagePreview>;
  installPluginPackage(
    source: PluginPackageSource | string,
    token: string,
  ): Promise<ImportedPluginInfo[]>;
  uninstallPlugin(id: string): Promise<ImportedPluginInfo[]>;
  pluginMarketplaces(): Promise<PluginMarketplaceSource[]>;
  browsePluginMarketplace(location: string, remember: boolean): Promise<PluginMarketplace>;
  removePluginMarketplace(location: string): Promise<PluginMarketplaceSource[]>;
  marketplaceMcpServers(): Promise<MarketplaceMcpServer[]>;
  mcpRegistrySources(): Promise<McpRegistrySource[]>;
  addMcpRegistrySource(location: string): Promise<McpRegistrySource[]>;
  removeMcpRegistrySource(location: string): Promise<McpRegistrySource[]>;
  searchMcpRegistry(query: string, cursor?: string, location?: string): Promise<McpRegistryPage>;
  searchMarketplaceSkills(query: string): Promise<SkillMarketplaceEntry[]>;
  resolveMarketplaceSkill(source: string, skillId: string): Promise<GitPluginSource>;
  /** 技能列表（FR-5.8）：扫描 userData/skills/ + 合并启停状态 */
  skillsList(composerId: string): Promise<SkillMeta[]>;
  skillsRead(composerId: string, id: string, directory: string): Promise<string>;
  skillsDelete(composerId: string, id: string, directory: string): Promise<SkillMeta[]>;
  /** 导入技能目录：主进程弹目录选择框，取消返回 null */
  skillsImport(locale: Locale, composerId: string): Promise<SkillMeta[] | null>;
  /** 启停技能（持久化 settings.skillsEnabled），返回刷新后的列表 */
  skillsToggle(composerId: string, id: string, enabled: boolean): Promise<SkillMeta[]>;
}

interface ToolApi {
  /** 对权限确认弹窗应答；requestId 来自 permission_request 事件 */
  permissionRespond(run: RunRef, requestId: string, decision: PermissionDecision): Promise<void>;
  questionRespond(run: RunRef, requestId: string, response: QuestionResponse): Promise<void>;
  /** 对项目信任请求应答；requestId 来自 project_trust_request 事件 */
  projectTrustRespond(
    run: RunRef,
    requestId: string,
    decision: ProjectTrustDecision,
  ): Promise<void>;
}

export type PiApi = AppApi &
  AgentApi &
  SessionApi &
  WorkspaceApi &
  SettingsApi &
  ExtensionsApi &
  ToolApi;
