// @env node
// Agent 宿主负责会话选择、Agent 缓存和工作区审查。
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { basename } from "node:path";

import { Agent, type AgentMessage } from "@earendil-works/pi-agent-core";
import type { ToolResultMessage } from "@earendil-works/pi-ai";

import type {
  ApprovalMode,
  ComposerDraft,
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
  ImageAttachment,
  SessionImageThumbnail,
  Locale,
  ManagedWorktree,
  MessageBranchAction,
  MessageRollbackPreview,
  NewSessionTarget,
  NextTurnQueueEntry,
  NextTurnQueueReceipt,
  PermissionDecision,
  QuestionResponse,
  PlanDecision,
  PlanAcceptanceEvidence,
  PromptInput,
  PromptMention,
  PublicSettings,
  RunBlocker,
  RunRef,
  SessionMeta,
  SessionModelSelection,
  SessionNavigation,
  SessionSearchResults,
  SessionInstructionSources,
  SessionSettings,
  SessionSettingsInput,
  SkillMeta,
  Snapshot,
  ThinkingLevel,
  VerificationTask,
} from "@shared/contract";
import type { SessionGoal, SessionGoalEvidence, SessionGoalStatus } from "@shared/goals";
import type { ProjectTrustDecision } from "@shared/project-config";
import type { ProjectRelocationPreview, ProjectRelocationResult } from "@shared/project-relocation";
import type { UsageReport } from "@shared/usage";

import { compactFocus } from "../../shared/compact-command";
import { APP_NAME, PLAN_PROPOSAL_MAX_LENGTH } from "../../shared/constants";
import { imagesFromMessageParts } from "../../shared/image-attachments";
import { draftFromMessageParts, promptFromDraft, visibleMessageText } from "../../shared/mentions";
import { applyMessageEvent } from "../../shared/message-events";
import { effectiveModelCapabilities } from "../../shared/model-capabilities";
import { hasSavedModel, resolveComposerModel, selectedCatalogModel } from "../../shared/providers";
import { effectiveModelThinkingLevels } from "../../shared/thinking";
import {
  WORKER_HANDOFF_LIMIT,
  type WorkerSessionEvidence,
  type WorkerSessionLink,
  type WorkerSessionPreview,
  type WorkerSessionRequest,
} from "../../shared/workers";
import { loadProjectConfig, projectTrustState } from "../project-config";
import { ProjectRelocation } from "../project-relocation";
import {
  SCHEDULED_MODEL_UNAVAILABLE,
  SCHEDULED_THINKING_UNAVAILABLE,
} from "../scheduled-tasks/constants";
import type { ScheduledTaskExecution } from "../scheduled-tasks/types";
import { toPublicSettings } from "../settings";
import { decryptSecret } from "../settings/secrets";
import type { ProviderConfig, Settings } from "../settings/types";
import { NewerFormatError } from "../storage-format";
import { backgroundContinuationPrompt } from "../terminal/continuation";
import type { VerificationManager } from "../verification";
import { WORKTREE_UNAVAILABLE } from "../workspace/constants";
import { readFileChange, restoreFileChange } from "../workspace/file-changes";
import { relativeGitPath } from "../workspace/git";
import { captureGitSnapshot, compareGitSnapshots } from "../workspace/git-changes";
import { gitActionError } from "../workspace/git-index-actions";
import { readGitPullRequestChecks } from "../workspace/git-pull-request";
import {
  applyWorktreeAction,
  createGitWorktree,
  gitWorktreeProject,
  inspectGitWorktree,
  planNewWorktree,
  verifyLinkedWorktree,
  worktreePatch,
} from "../workspace/git-worktrees";
import {
  createToolPathResolver,
  normalizeWorkingDirectory,
  workspaceRoot,
  workspacesOverlap,
} from "../workspace/paths";
import { getCommandShell } from "../workspace/shell";
import type { RecordedFileChange } from "../workspace/types";
import {
  QUESTION_EXPIRED,
  APPROVED_PLAN_INSTRUCTIONS,
  PLAN_REVISION_INSTRUCTIONS,
  PROJECT_INSTRUCTION_PRIORITY,
  SKILL_CATALOG_INSTRUCTIONS,
  SUBTASK_MODEL_UNAVAILABLE,
} from "./constants";
import { GitActions } from "./git-actions";
import { finishedGitView, GitReview, liveGitView } from "./git-review";
import { goalDiff, goalEvidence } from "./goals";
import { droppedWorkspaceReferences, prepareMentionPrompt } from "./mentions";
import { messageIndex } from "./message-operations";
import { capabilitiesFromModel, selectModelThinkingLevel } from "./model-capabilities";
import { resolveModel } from "./models";
import { NextTurnScheduler } from "./next-turn-scheduler";
import { planAcceptanceDiff, planAcceptanceEvidence } from "./plan-acceptance";
import { planCriteriaSchema } from "./plan-criteria";
import { ProjectInstructionScopes, loadProjectInstructions } from "./project-instructions";
import { AgentRun } from "./run";
import { SessionGoals, goalMessage } from "./session-goals";
import { SessionImages } from "./session-images";
import { rebaseRelocationDraft, sameProjectPath } from "./session-relocation";
import { SessionRollbacks } from "./session-rollbacks";
import { SessionRuns } from "./session-runs";
import { createSessionView, sessionSnapshot } from "./session-snapshot";
import { firstCompletedReply, requestSessionTitle } from "./session-title";
import { scanSkills, skillCatalog } from "./skills";
import { createTools } from "./tools";
import type { ToolEnvironment } from "./tools/types";
import { messageParts } from "./transcript-messages";
import type {
  AgentInstructions,
  AgentRunOptions,
  HostDeps,
  NewChatDraft,
  NextTurnQueue,
  ReferencedUserMessage,
  RunningSession,
  SessionAgent,
  SubtaskModelResolution,
  TextModelRequest,
  WorktreeOperationPreview,
} from "./types";
import { readUsageReport } from "./usage-report";
import { WorktreeSessions } from "./worktree-sessions";

const BASE_SYSTEM_PROMPT = `You are a helpful assistant running inside ${APP_NAME}.`;

function thinkingForRun(
  model: Agent["state"]["model"],
  settings: Settings,
  scheduled?: ThinkingLevel,
): ThinkingLevel {
  if (scheduled === undefined)
    return selectModelThinkingLevel(model, settings.thinkingLevels, settings.thinkingLevel);
  const capabilities = capabilitiesFromModel(model);
  if (
    effectiveModelThinkingLevels(capabilities).includes(scheduled) ||
    (!capabilities.supportsThinking && scheduled === "off")
  )
    return scheduled;
  throw new Error(SCHEDULED_THINKING_UNAVAILABLE);
}

export class AgentHost {
  private readonly runs = new SessionRuns();
  private readonly rollbacks: SessionRollbacks;
  private readonly gitActions: GitActions;
  private applyingGitSelection = false;
  private worktreePreview?: WorktreeOperationPreview;
  private worktreeMutation: string[] = [];
  private readonly deletingSessions = new Set<string>();
  private sessionId: string | null = null;
  private readonly sessionImages = new SessionImages();
  private newChatDraft: NewChatDraft;
  private readonly projectRelocation: ProjectRelocation;
  private readonly nextTurns: NextTurnScheduler;
  private readonly goals: SessionGoals;
  private readonly gitReview: GitReview;
  private readonly worktrees: WorktreeSessions;

  usageReport(): Promise<UsageReport> {
    return readUsageReport(this.deps.store);
  }

  constructor(private readonly deps: HostDeps) {
    this.nextTurns = new NextTurnScheduler(
      deps.store,
      (sessionId) => deps.broadcast({ type: "next_turn_queue", sessionId }),
      (id) =>
        !this.rollbacks.busy &&
        !this.applyingGitSelection &&
        !this.runs.has(id) &&
        !this.deletingSessions.has(id),
      (session, entry) => this.launchNextTurn(session, entry),
    );
    this.goals = new SessionGoals(
      deps.store,
      () => this.getWorkingDirectory(),
      (id) => this.runs.has(id),
      () => this.sendSessions(),
    );
    this.rollbacks = new SessionRollbacks(
      deps.store,
      (id, expected) => {
        this.checkComposerId(id);
        if (expected !== undefined) this.checkWorkingDirectory(expected);
        return { sessionId: this.sessionId, directory: this.getWorkingDirectory() };
      },
      (directory) => this.checkRollbackAvailable(directory),
      (id) => {
        this.runs.evict(id);
        return this.publishSnapshot();
      },
      () => this.nextTurns.schedule(),
    );
    this.gitActions = new GitActions(
      deps.store,
      (id) => this.gitActionDirectory(id),
      (id, directory) => {
        this.checkComposerId(id);
        this.checkWorkingDirectory(directory);
      },
      (operation) => this.withGitSelection(operation),
      () => this.sendSessions(),
    );
    this.gitReview = new GitReview(
      () => this.getWorkingDirectory(),
      (id, expected) => {
        this.checkComposerId(id);
        if (expected !== undefined) this.checkWorkingDirectory(expected);
      },
      (directory) => this.checkWorkspaceAvailable(directory),
      (id) => this.getGitChanges(id),
      (directory) =>
        this.sessionId && !this.currentRun
          ? this.rollbacks.gitRecord(this.sessionId, directory)
          : undefined,
    );
    this.worktrees = new WorktreeSessions(
      deps.store,
      deps.worktreesDir,
      (id) => this.worktreeProject(id),
      (id, expected) => this.workerParent(id, expected),
      (id) => this.deletingSessions.has(id),
    );
    this.newChatDraft = deps.store.newChatDraft() ?? this.emptyDraft();
    this.projectRelocation = new ProjectRelocation(
      deps.store,
      (directories) =>
        this.rollbacks.busy ||
        this.applyingGitSelection ||
        directories.some(
          (directory) =>
            this.runs.workspaceRuns(directory).length || deps.hasWorkspaceProcesses?.(directory),
        ),
    );
  }

  private emptyDraft(workingDirectory?: string, standalone?: true): NewChatDraft {
    return { id: randomUUID(), workingDirectory, standalone, draft: [], settings: {} };
  }

  private get composerId(): string {
    return this.sessionId ?? this.newChatDraft.id;
  }

  private selectedRun(ref: RunRef): AgentRun | undefined {
    const run = this.currentRun?.run;
    return this.sessionId === ref.sessionId && run?.state.runId === ref.runId ? run : undefined;
  }

  private get currentRun(): RunningSession | undefined {
    return this.sessionId ? this.runs.get(this.sessionId) : undefined;
  }

  private runBlocker(
    directory: string | undefined,
    targetId = this.composerId,
  ): RunBlocker | undefined {
    if (this.deletingSessions.has(targetId)) throw new Error("此会话正在删除。请切换到其他会话。");
    return this.runs.blocker(directory, targetId);
  }

  requireRunSlot(directory = this.getWorkingDirectory(), targetId = this.composerId): void {
    const blocker = this.runBlocker(directory, targetId);
    if (!blocker) return;
    throw new Error(
      blocker.kind === "workspace"
        ? "请等待当前工作区的任务结束后重试。"
        : "并行任务已达上限。请等待一项任务结束后重试。",
    );
  }

  respondPermission(ref: RunRef, requestId: string, decision: PermissionDecision): void {
    this.selectedRun(ref)?.respondPermission(requestId, decision);
  }

  respondQuestion(ref: RunRef, requestId: string, response: QuestionResponse): void {
    const run = this.selectedRun(ref);
    if (!run) throw new Error(QUESTION_EXPIRED);
    run.respondQuestion(requestId, response);
  }

  respondNotificationPermission(
    ref: RunRef,
    requestId: string,
    decision: Extract<PermissionDecision, "once" | "deny">,
  ): void {
    const run = this.runs.get(ref.sessionId)?.run;
    if (run?.state.runId === ref.runId) run.respondPermission(requestId, decision);
  }

  respondProjectTrust(ref: RunRef, requestId: string, decision: ProjectTrustDecision): void {
    this.selectedRun(ref)?.respondProjectTrust(requestId, decision);
  }

  private sendSessions(activeSessionId?: string): SessionMeta[] {
    const sessions = this.deps.store.list();
    this.deps.broadcast({
      type: "sessions",
      sessions,
      recentProjects: this.deps.store.listRecentProjects(sessions),
      activeSessionId,
    });
    return sessions;
  }

  private getCurrentSession(): SessionMeta | null {
    return this.sessionId ? this.deps.store.getMeta(this.sessionId) : null;
  }

  private get currentSettings(): SessionSettings {
    return this.getCurrentSession() ?? this.newChatDraft.settings;
  }

  private executionMode(settings = this.currentSettings): ApprovalMode {
    return settings.approvalMode ?? this.deps.getSettings().approvalMode ?? "standard";
  }

  selectedSessionId(): string | null {
    return this.sessionId;
  }

  private get currentChatStandalone(): true | undefined {
    return this.sessionId ? this.getCurrentSession()?.standalone : this.newChatDraft.standalone;
  }

  private get chatWorkingDirectory(): string | undefined {
    return this.sessionId
      ? this.getCurrentSession()?.workingDirectory
      : this.newChatDraft.workingDirectory;
  }

  getProjectDirectory(): string | undefined {
    return this.currentChatStandalone ? undefined : this.chatWorkingDirectory;
  }

  private get currentWorktree(): ManagedWorktree | undefined {
    return this.deps.store.worktreeAt(this.getProjectDirectory());
  }

  getWorkingDirectory(): string | undefined {
    const active = this.currentRun?.run.state;
    if (active) return active.workingDirectory ?? undefined;
    const interrupted = this.sessionId && this.deps.store.checkpoint(this.sessionId);
    if (interrupted && !this.isRelocatedHistory(this.composerId, interrupted.workingDirectory))
      return interrupted.workingDirectory ?? undefined;
    return this.chatWorkingDirectory ?? this.deps.getSettings().workingDirectory;
  }

  private isRelocatedHistory(id: string, directory: string | null): boolean {
    const session = this.deps.store.getMeta(id);
    return Boolean(
      directory &&
      !sameProjectPath(session?.workingDirectory, directory) &&
      session?.relocatedFrom?.some((source) => sameProjectPath(source, directory)),
    );
  }

  checkRelocatedHistory(id: string, directory: string | null): void {
    if (this.isRelocatedHistory(id, directory))
      throw new Error("此任务记录属于项目的原目录。可分叉此聊天，在新目录发起任务。");
  }

  canRelocateProject(source: string): boolean {
    return this.projectRelocation.canRelocate(source);
  }

  previewProjectRelocation(source: string, destination: string): Promise<ProjectRelocationPreview> {
    return this.projectRelocation.preview(source, destination);
  }

  cancelProjectRelocation(previewId: string): void {
    this.projectRelocation.cancel(previewId);
  }

  async applyProjectRelocation(previewId: string): Promise<ProjectRelocationResult> {
    const selectedDirectory = this.chatWorkingDirectory;
    const result = await this.projectRelocation.confirm(previewId);
    const { source, destination } = result;
    const draftMoved =
      !this.sessionId && sameProjectPath(this.newChatDraft.workingDirectory, source);
    if (draftMoved) {
      const moved = this.deps.store.newChatDraft(destination);
      this.newChatDraft =
        moved?.id === this.newChatDraft.id
          ? moved
          : {
              ...this.newChatDraft,
              workingDirectory: destination,
              draft: rebaseRelocationDraft(this.newChatDraft.draft, source, destination),
            };
    }
    const selectedMoved =
      sameProjectPath(selectedDirectory, source) &&
      sameProjectPath(this.chatWorkingDirectory, destination);
    if (selectedMoved) this.runs.evict();
    this.publishSnapshot(selectedMoved || draftMoved ? "relocated" : undefined);
    return result;
  }

  hasActiveRun(): boolean {
    return this.runs.size > 0;
  }

  private startSession(workingDirectory: string | undefined): void {
    const { id, settings, standalone } = this.newChatDraft;
    const meta = this.deps.store.create(workingDirectory, id, settings, { standalone });
    this.sessionId = meta.id;
    this.sendSessions(meta.id);
  }

  private saveNewChatDraft(draft: NewChatDraft): void {
    this.deps.store.saveNewChatDraft(draft);
    this.newChatDraft = draft;
  }

  private updateCurrentSettings(changes: SessionSettings): void {
    if (this.sessionId) {
      this.deps.store.updateSettings(this.sessionId, changes);
      this.sendSessions();
    } else {
      this.saveNewChatDraft({
        ...this.newChatDraft,
        settings: { ...this.currentSettings, ...changes },
      });
      this.publishSnapshot();
    }
  }

  getInstructionSources(composerId: string): SessionInstructionSources {
    this.checkComposerId(composerId);
    const running = this.currentRun;
    if (running) {
      const scopedProject = running.run.instructionSources();
      return {
        ...running.agent.instructions.sources,
        ...(scopedProject.length && { scopedProject }),
        running: true,
      };
    }
    const { sources, projectDirectory } = this.loadInstructions(
      this.deps.getSettings(),
      this.getWorkingDirectory(),
    );
    const scopes = new ProjectInstructionScopes(projectDirectory);
    if (projectDirectory) {
      const { store } = this.deps;
      const id = this.sessionId;
      const draft = id ? store.loadDraft(id) : this.newChatDraft.draft;
      if (!scopes.includeDraft(draft) && id) {
        const { messages, checkpoint, messageHistory } = store.read(id);
        if (checkpoint?.workingDirectory === projectDirectory)
          scopes.includeHistory([...messages.slice(checkpoint.startIndex), ...checkpoint.pending]);
        else {
          const last = messageHistory.tasks.at(-1);
          if (last?.workingDirectory === projectDirectory)
            scopes.includeHistory(messages.slice(last.startIndex, last.endIndex));
        }
      }
    }
    const scopedProject = scopes.sources();
    return { ...sources, ...(scopedProject.length && { scopedProject }), running: false };
  }

  listSkills(composerId: string): SkillMeta[] {
    this.checkComposerId(composerId);
    return scanSkills(
      this.deps.skillsDir,
      this.deps.getSettings().skillsEnabled ?? [],
      this.getWorkingDirectory(),
    );
  }

  private loadInstructions(
    settings: Settings,
    workingDirectory: string | undefined,
    skills: readonly SkillMeta[] = scanSkills(
      this.deps.skillsDir,
      settings.skillsEnabled ?? [],
      workingDirectory,
    ),
    session = this.getCurrentSession(),
  ): AgentInstructions {
    const application = [BASE_SYSTEM_PROMPT, PROJECT_INSTRUCTION_PRIORITY];
    if (workingDirectory) {
      application.push(
        "When citing a known workspace item in a reply, link to its workspace-relative path in Markdown. Use a trailing / for folders and add #L followed by the line number for files when known. URL-encode spaces and brackets in the link target.",
      );
    }

    const context: string[] = [];
    const linkedDirectory = session ? session.workingDirectory : workingDirectory;
    const projectDirectory = linkedDirectory === workingDirectory ? linkedDirectory : undefined;
    const project = loadProjectInstructions(projectDirectory);
    if (project.body && "path" in project.source)
      context.push(`## Project instructions (${basename(project.source.path)})\n\n${project.body}`);

    const chatInstructions = session?.personaOverride?.trim();
    const custom = chatInstructions || settings.persona?.trim();
    if (custom) {
      context.push(
        `## ${chatInstructions ? "Chat instructions" : "Global personalization"}\n\n${custom}`,
      );
    }

    const enabledSkills = skills.filter(({ enabled }) => enabled);
    if (skills.length) context.push(SKILL_CATALOG_INSTRUCTIONS);
    if (enabledSkills.length) context.push("## Available skills\n\n" + skillCatalog(enabledSkills));
    return {
      appPrompt: application.join("\n\n"),
      contextPrompt: context.join("\n\n"),
      projectDirectory,
      skills,
      sources: {
        project: project.source,
        personalization: chatInstructions ? "session" : custom ? "global" : null,
        enabledSkills: enabledSkills.map(({ name }) => name),
      },
    };
  }

  /** 确保当前会话有 Agent 实例；跨会话或 provider/模型/systemPrompt 变更时重建（转录从落盘恢复） */
  private ensureAgent(
    workingDirectory: string | undefined,
    skills?: readonly SkillMeta[],
    sessionId = this.composerId,
    scheduled?: ScheduledTaskExecution,
  ): SessionAgent {
    this.checkWorkspaceAvailable(workingDirectory);
    const settings = this.deps.getSettings();
    if (settings.upgradeRequired) {
      throw new NewerFormatError(settings.upgradeRequired.path, settings.upgradeRequired.version);
    }
    this.deps.store.assertSessionFormat(sessionId);
    const meta = this.deps.store.getMeta(sessionId);
    const sessionSettings = meta ?? this.currentSettings;
    const scheduledModel = scheduled ? scheduled.model : meta?.scheduled ? meta.model : undefined;
    if (scheduledModel && !hasSavedModel(settings.providers, scheduledModel))
      throw new Error(SCHEDULED_MODEL_UNAVAILABLE);
    const scheduledExecution = Boolean(scheduled || meta?.scheduled);
    const resolved = resolveComposerModel(
      settings,
      scheduledExecution ? scheduledModel : sessionSettings.model,
      scheduledExecution ? undefined : this.projectModel(settings, meta ?? null),
    );
    if (resolved.status === "removed")
      throw new Error("所选模型已不可用。请重新选择模型或恢复默认设置。");
    const selection = resolved.selection;
    const provider = selection && settings.providers.find((p) => p.id === selection.providerId);
    if (!selection || !provider) throw new Error("尚未配置 provider，请先到设置页添加");
    const active = { ...provider, modelId: selection.modelId };
    const entry = active.models?.find(({ id }) => id === active.modelId);
    const scheduledThinking = scheduled
      ? scheduled.thinkingLevel
      : meta?.scheduled
        ? meta.scheduledThinkingLevel
        : undefined;

    if (workingDirectory) createToolPathResolver(workingDirectory)(".");
    const instructions = this.loadInstructions(settings, workingDirectory, skills, meta);
    const toolEnvironment: ToolEnvironment = {
      workingDirectory,
      commandShell: getCommandShell(settings.commandShell, workingDirectory),
    };

    const cached = this.runs.cachedAgent(sessionId);
    if (
      cached &&
      !this.deps.store.checkpoint(sessionId) &&
      cached.provider.id === active.id &&
      cached.provider.kind === active.kind &&
      cached.provider.modelId === active.modelId &&
      cached.provider.baseUrl === active.baseUrl &&
      cached.provider.apiKey === active.apiKey &&
      JSON.stringify(cached.provider.models?.find(({ id }) => id === active.modelId)) ===
        JSON.stringify(entry) &&
      cached.instructions.appPrompt === instructions.appPrompt &&
      cached.instructions.contextPrompt === instructions.contextPrompt &&
      cached.environment.workingDirectory === toolEnvironment.workingDirectory &&
      cached.environment.commandShell === toolEnvironment.commandShell
    ) {
      cached.instructions = instructions;
      cached.agent.state.thinkingLevel = thinkingForRun(
        cached.agent.state.model,
        settings,
        scheduledThinking,
      );
      return cached;
    }

    const apiKey = decryptSecret(active.apiKey);
    if (active.apiKey && !apiKey && active.kind !== "faux")
      throw new Error("无法读取此提供方的凭据。请在模型设置中重新配置凭据。");
    const { model, streamFn } = resolveModel(active, apiKey, this.deps.request);
    const thinkingLevel = thinkingForRun(model, settings, scheduledThinking);
    const { contextWindow } = model;
    const tools = createTools(toolEnvironment);
    const messages = this.deps.store.load(sessionId);
    // Request-time instructions are loaded from their sources instead of copied into history.
    const first = messages[0];
    if (first?.role === "system") messages[0] = { ...first, content: BASE_SYSTEM_PROMPT };
    const agent = new Agent({
      initialState: {
        systemPrompt: BASE_SYSTEM_PROMPT,
        model,
        tools,
        messages,
        thinkingLevel,
      },
      streamFn,
      getApiKey: () => apiKey,
    });

    if (scheduled) {
      this.deps.store.create(
        workingDirectory,
        sessionId,
        {
          approvalMode: "read-only",
          model: scheduled.model,
          scheduledThinkingLevel: scheduled.thinkingLevel,
        },
        { title: scheduled.title },
      );
      this.sendSessions();
    } else if (!meta && !this.sessionId) this.startSession(workingDirectory);
    const view = createSessionView(this.deps.store, sessionId, agent.state.messages, contextWindow);
    const session = {
      sessionId,
      agent,
      provider: active,
      instructions,
      environment: toolEnvironment,
      tools,
      view,
    };
    if (this.sessionId === sessionId) this.runs.remember(session);
    return session;
  }

  checkWorkingDirectory(expected: string | null): void {
    if ((this.getWorkingDirectory() ?? null) !== expected) {
      throw new Error("工作目录已变更，请重新选择文件引用。");
    }
  }

  checkComposerId(id: string): void {
    if (id !== this.composerId || this.deletingSessions.has(id))
      throw new Error("会话已切换，请重试。");
  }

  prepareTerminal(composerId: string, expectedDirectory: string): string {
    this.checkComposerId(composerId);
    if (this.getWorkingDirectory() !== expectedDirectory)
      throw new Error("工作目录已变更，请重新打开终端。");
    this.checkWorkspaceAvailable(expectedDirectory);
    const cwd = createToolPathResolver(expectedDirectory)(".");
    if (!this.sessionId) this.deps.store.saveNewChatDraft(this.newChatDraft);
    return cwd;
  }

  continueBackgroundCommand(composerId: string, terminalId: string, locale: Locale): void {
    this.checkComposerId(composerId);
    const session = this.getCurrentSession();
    if (!session || session.archived) throw new Error("请选择未归档的会话。");
    const saved = this.deps.terminal?.savedBackground(composerId, terminalId);
    if (!saved) throw new Error("找不到可用于继续的后台命令结果。请重新打开终端。");
    const { workingDirectory } = saved.record;
    this.checkRelocatedHistory(composerId, workingDirectory);
    this.prepareTerminal(composerId, workingDirectory);
    this.requireRunSlot(workingDirectory, composerId);
    void this.prompt(
      backgroundContinuationPrompt(saved, locale),
      undefined,
      workingDirectory,
      true,
    );
  }

  verificationScope(
    composerId: string,
    expectedDirectory?: string,
  ): {
    sessionId: string;
    workingDirectory: string | null;
    task?: VerificationTask;
  } {
    this.checkComposerId(composerId);
    if (expectedDirectory !== undefined && this.rollbacks.busy)
      throw new Error("请等待撤销完成后再运行验证。");
    const workingDirectory = this.getWorkingDirectory() ?? null;
    if (expectedDirectory !== undefined) {
      if (workingDirectory !== expectedDirectory)
        throw new Error("工作目录已变更，请重新打开验证。");
      this.checkWorkspaceAvailable(expectedDirectory);
      if (!this.sessionId) this.deps.store.saveNewChatDraft(this.newChatDraft);
    }
    const sessionId = this.sessionId;
    const checkpoint = sessionId ? this.deps.store.checkpoint(sessionId) : undefined;
    const task = checkpoint
      ? (checkpoint.task ?? { taskId: checkpoint.runId, agentRunId: checkpoint.runId })
      : this.getCurrentSession()?.lastTask;
    return { sessionId: composerId, workingDirectory, task };
  }

  async getPlanAcceptance(
    id: string,
    taskId: string,
    verification: Pick<VerificationManager, "state">,
  ): Promise<PlanAcceptanceEvidence> {
    this.checkComposerId(id);
    const evidence = await planAcceptanceEvidence(
      this.deps.store,
      verification,
      id,
      taskId,
      this.runs.has(id),
    );
    this.checkComposerId(id);
    return evidence;
  }

  getPlanAcceptanceDiff(id: string, taskId: string, index: number): FileDiff | null {
    this.checkComposerId(id);
    return planAcceptanceDiff(this.deps.store, id, taskId, index);
  }

  private sessionGoal(id: string, goalId: string): SessionGoal {
    this.checkComposerId(id);
    return this.goals.get(id, goalId);
  }

  saveGoal(id: string, proposalId: string): void {
    this.checkComposerId(id);
    this.goals.save(id, proposalId);
  }

  continueGoal(id: string, goalId: string, instruction?: string): Promise<void> {
    const goal = this.sessionGoal(id, goalId);
    const session = this.deps.store.getMeta(id);
    if (session?.archived || goal.status !== "active") throw new Error("请先恢复目标再继续执行。");
    const directory = goal.workingDirectory ?? undefined;
    if ((this.getWorkingDirectory() ?? null) !== goal.workingDirectory)
      throw new Error("目标属于原工作目录，请切回原工作目录。");
    if (this.rollbacks.busy || this.applyingGitSelection)
      throw new Error("请等待当前操作结束后再继续目标。");
    if (directory) this.checkWorkspaceAvailable(directory);
    const checkpoint = this.deps.store.checkpoint(id);
    const text = instruction?.trim();
    if (checkpoint) {
      if (checkpoint.task?.goalId !== goalId) throw new Error("请先处理尚未完成的任务。");
      if (text) throw new Error("请先继续中断的目标回合，再补充执行说明。");
      return this.resume({ sessionId: id, runId: checkpoint.runId });
    }
    if (session?.planMode?.proposal) throw new Error("请先确认或放弃此计划。");
    this.requireRunSlot(directory);
    return this.beginRun(this.ensureAgent(directory), {
      goalId,
      planning: false,
      approvedPlanMode: this.executionMode(session ?? undefined),
      initialMessage: goalMessage(goal, text),
    });
  }

  setGoalStatus(id: string, goalId: string, status: SessionGoalStatus): void {
    this.checkComposerId(id);
    this.goals.setStatus(id, goalId, status);
  }

  reviewGoalCriterion(
    id: string,
    goalId: string,
    criterionIndex: number,
    note: string | null,
  ): void {
    this.checkComposerId(id);
    this.goals.review(id, goalId, criterionIndex, note);
  }

  async getGoalEvidence(
    id: string,
    goalId: string,
    verification: Pick<VerificationManager, "state">,
  ): Promise<SessionGoalEvidence> {
    const evidence = await goalEvidence(
      this.deps.store,
      verification,
      this.sessionGoal(id, goalId),
      this.runs.has(id),
    );
    this.checkComposerId(id);
    return evidence;
  }

  getGoalDiff(id: string, goalId: string, taskId: string, index: number): FileDiff | null {
    return goalDiff(this.deps.store, this.sessionGoal(id, goalId), taskId, index);
  }

  saveSessionDraft(id: string, draft: ComposerDraft): void {
    this.checkComposerId(id);
    if (this.sessionId) this.deps.store.saveDraft(this.sessionId, draft);
    else this.saveNewChatDraft({ ...this.newChatDraft, draft });
  }

  saveSessionDraftImages(id: string, images: ImageAttachment[]): void {
    this.checkComposerId(id);
    if (!this.sessionId && images.length) this.deps.store.saveNewChatDraft(this.newChatDraft);
    this.deps.store.saveDraftImages(id, images);
  }

  resolveDroppedPaths(id: string, workingDirectory: string, paths: string[]): PromptMention[] {
    this.checkComposerId(id);
    this.checkWorkingDirectory(workingDirectory);
    return droppedWorkspaceReferences(workingDirectory, paths);
  }

  private projectModel(
    settings: Pick<PublicSettings, "projectModels">,
    session: SessionMeta | null,
  ): SessionModelSelection | undefined {
    const directory = session
      ? session.standalone
        ? undefined
        : session.workingDirectory
      : this.getProjectDirectory();
    const project = this.deps.store.projectOf(directory);
    return project ? settings.projectModels?.[project] : undefined;
  }

  private catalogModel(
    settings: ReturnType<typeof toPublicSettings>,
    session = this.getCurrentSession(),
  ): ReturnType<typeof selectedCatalogModel> {
    return selectedCatalogModel(
      settings,
      (session ?? this.currentSettings).model,
      session?.scheduled ? undefined : this.projectModel(settings, session),
    );
  }

  private supportsImages(session = this.getCurrentSession()): boolean {
    const model = this.catalogModel(toPublicSettings(this.deps.getSettings()), session);
    return Boolean(
      model && effectiveModelCapabilities(model.automatic, model.overrides).supportsImages,
    );
  }

  updateSessionSettings(id: string, input: SessionSettingsInput): void {
    this.checkComposerId(id);
    if (
      input.model !== undefined &&
      this.getCurrentSession()?.scheduled &&
      this.deps.store.checkpoint(id)
    )
      throw new Error("请先完成定时任务的执行，再更改会话模型。");
    if (input.model) {
      const settings = this.deps.getSettings();
      if (!hasSavedModel(settings.providers, input.model))
        throw new Error("请从已保存的提供方模型中选择。");
    }
    const changes: SessionSettings = {};
    if (input.model !== undefined) changes.model = input.model ?? undefined;
    if (input.approvalMode !== undefined) {
      if (this.getCurrentSession()?.scheduled && input.approvalMode !== "read-only")
        throw new Error("定时任务会话固定使用只读权限。");
      const planMode = this.currentSettings.planMode;
      if (planMode?.proposal) throw new Error("请先确认或放弃此计划。");
      changes.approvalMode = input.approvalMode ?? undefined;
      if (planMode)
        changes.planMode = {
          ...planMode,
          executionMode: changes.approvalMode ?? this.deps.getSettings().approvalMode ?? "standard",
        };
    }
    this.updateCurrentSettings(changes);
  }

  setProjectModel(id: string, expectedProject: string, model: SessionModelSelection | null): void {
    this.checkComposerId(id);
    const directory = this.getProjectDirectory();
    if (
      this.deps.store.projectOf(directory) !== expectedProject ||
      this.getCurrentSession()?.archived
    )
      throw new Error("项目已切换，请重新打开项目模型设置。");
    this.checkWorkspaceAvailable(directory);
    createToolPathResolver(expectedProject)(".");
    const settings = this.deps.getSettings();
    if (model && !hasSavedModel(settings.providers, model))
      throw new Error("请从已保存的提供方模型中选择。");
    const projectModels = { ...settings.projectModels };
    if (model) projectModels[expectedProject] = model;
    else delete projectModels[expectedProject];
    this.deps.saveSettings({ ...settings, projectModels });
    this.publishSnapshot();
  }

  setPlanMode(id: string, enabled: boolean): void {
    this.checkComposerId(id);
    const current = this.currentSettings.planMode;
    if (enabled === Boolean(current)) return;
    if (current?.proposal) throw new Error("请先确认或放弃此计划。");
    if (this.runs.has(id)) throw new Error("请等待当前回复结束后再切换计划模式。");
    this.updateCurrentSettings({
      planMode: enabled ? { executionMode: this.executionMode() } : undefined,
    });
  }

  reviewPlan(id: string, proposalId: string, decision: PlanDecision): Promise<void> | void {
    this.checkComposerId(id);
    const { store } = this.deps;
    const planMode = this.currentSettings.planMode;
    const proposal = planMode?.proposal;
    if (!planMode || proposal?.id !== proposalId || this.runs.has(id) || store.checkpoint(id))
      throw new Error("计划已更新，请重新打开会话。");
    const reviewKey = proposal.reviewKey ?? proposal.id;
    const planReviewResults = store.getMeta(id)?.planReviewResults;
    if (decision.type === "save") {
      const markdown = decision.markdown.trim();
      if (!markdown || markdown.length > PLAN_PROPOSAL_MAX_LENGTH)
        throw new Error("请输入有效的计划内容。");
      const criteria =
        decision.criteria === undefined
          ? proposal.criteria
          : planCriteriaSchema.parse(decision.criteria);
      store.updateSettings(id, {
        planMode: {
          ...planMode,
          revisionError: undefined,
          proposal: { ...proposal, id: randomUUID(), reviewKey, markdown, criteria },
        },
      });
      this.sendSessions();
      return;
    }
    if (decision.type === "discard") {
      store.updateSettings(id, {
        planMode: undefined,
        planReviewResults: { ...planReviewResults, [reviewKey]: "discarded" },
      });
      this.sendSessions();
      return;
    }
    if (this.rollbacks.busy || this.applyingGitSelection)
      throw new Error("请等待当前操作结束后再执行计划。");
    const directory = this.getWorkingDirectory();
    if ((directory ?? null) !== proposal.workingDirectory)
      throw new Error("计划的工作目录已更改。请放弃此计划并重新规划。");
    this.requireRunSlot(directory);
    const agent = this.ensureAgent(directory);
    if (decision.type === "revise") {
      const feedback = decision.feedback.trim();
      if (!feedback || feedback.length > PLAN_PROPOSAL_MAX_LENGTH)
        throw new Error("请输入有效的计划修改意见。");
      return this.beginRun(agent, {
        initialMessage: {
          role: "user",
          content: feedback,
          timestamp: Date.now(),
          pilotPlanning: true,
          pilotReference: {
            context:
              PLAN_REVISION_INSTRUCTIONS +
              "\n\nCurrent proposal:\n" +
              JSON.stringify({ markdown: proposal.markdown, criteria: proposal.criteria }),
            parts: [{ type: "text", text: feedback }],
          },
        },
        planning: true,
        planRevision: { fromProposalId: proposalId, feedback, previousCriteria: proposal.criteria },
      });
    }
    const criteria = proposal.criteria ?? [];
    const context = criteria.length
      ? APPROVED_PLAN_INSTRUCTIONS +
        "\n\nUser-confirmed acceptance criteria:\n" +
        criteria
          .map(
            ({ title, verification, path }) =>
              "- " +
              title +
              [verification, path]
                .filter(Boolean)
                .map((value) => " (" + value + ")")
                .join(""),
          )
          .join("\n")
      : APPROVED_PLAN_INSTRUCTIONS;
    return this.beginRun(agent, {
      initialMessage: {
        role: "user",
        content: proposal.markdown,
        timestamp: Date.now(),
        ...(criteria.length && {
          pilotConfirmedPlan: {
            proposalId,
            sessionId: id,
            taskId: randomUUID(),
            workingDirectory: directory ?? null,
            criteria,
          },
        }),
        pilotReference: {
          context,
          parts: [{ type: "text", text: proposal.markdown }],
        },
      },
      planning: false,
      approvedPlanMode: planMode.executionMode,
      settingsOnStart: {
        planMode: undefined,
        planReviewResults: { ...planReviewResults, [reviewKey]: "confirmed" },
      },
    });
  }

  async runScheduledTask(
    id: string,
    task: ScheduledTaskExecution,
  ): Promise<"success" | "interrupted"> {
    const { directory: workingDirectory, prompt: text } = task;
    this.requireRunSlot(workingDirectory, id);
    createToolPathResolver(workingDirectory)(".");
    const { store } = this.deps;
    const agent = this.ensureAgent(workingDirectory, [], id, task);
    await this.beginRun(agent, {
      initialMessage: { role: "user", content: text, timestamp: Date.now() },
      planning: false,
    });
    const outcome = store.getMeta(id)?.lastRunResult;
    if (outcome === "interrupted" || outcome === "stopped") return "interrupted";
    if (outcome !== "success")
      throw new Error(
        store.checkpoint(id)?.failure?.detail ?? "定时任务执行失败。请查看会话后重试。",
      );
    return "success";
  }

  /** 运行中 = 插话（steer），空闲 = 发起新一轮 */
  prompt(
    input: string | PromptInput,
    composerId?: string,
    expectedDirectory?: string | null,
    replay = false,
  ): Promise<void> | RunBlocker {
    if (this.rollbacks.busy) throw new Error("正在撤销 Git 变更，请稍后重试。");
    if (this.applyingGitSelection) throw new Error("正在更新 Git，请稍后重试。");
    if (composerId !== undefined) this.checkComposerId(composerId);
    const images = typeof input === "string" ? [] : (input.images ?? []);
    const focus =
      !replay && !images.length && (typeof input === "string" || input.mentions.length === 0)
        ? compactFocus(typeof input === "string" ? input : input.text)
        : undefined;
    if (focus !== undefined) {
      if (expectedDirectory !== undefined) this.checkWorkingDirectory(expectedDirectory);
      return this.compact(composerId ?? this.composerId, focus, composerId);
    }
    const running = this.currentRun;
    const run = running?.run;
    if (run && (run.state.status === "stopping" || !run.acceptsPrompts || run.gitChangesAtEnd))
      throw new Error("当前任务正在收尾，请稍后重试。");
    const planMode = this.currentSettings.planMode;
    if (!run && planMode?.proposal) throw new Error("请先确认或放弃此计划。");
    if (expectedDirectory !== undefined) this.checkWorkingDirectory(expectedDirectory);
    if (
      images.length &&
      !(running ? running.agent.agent.state.model.input.includes("image") : this.supportsImages())
    ) {
      throw new Error("当前模型仅支持文本。请选择支持图像的模型或移除图片。");
    }
    const workingDirectory = this.getWorkingDirectory();
    if (!run) {
      const blocker = this.runBlocker(workingDirectory);
      if (blocker) return blocker;
    }
    const skills = running
      ? running.agent.instructions.skills
      : scanSkills(
          this.deps.skillsDir,
          this.deps.getSettings().skillsEnabled ?? [],
          workingDirectory,
        );
    const message = this.preparePromptMessage(
      input,
      workingDirectory,
      skills,
      run?.planning ?? Boolean(planMode),
    );
    if (run) {
      run.enqueue(message, composerId);
      return Promise.resolve();
    }

    const clearDraftFor = composerId ?? (this.sessionId === null ? this.composerId : undefined);
    return this.beginRun(this.ensureAgent(workingDirectory, skills), {
      initialMessage: message,
      clearDraftFor,
    });
  }

  private preparePromptMessage(
    input: string | PromptInput,
    workingDirectory: string | undefined,
    skills: readonly SkillMeta[],
    planning: boolean,
  ): ReferencedUserMessage {
    const images = typeof input === "string" ? [] : (input.images ?? []);
    const prepared =
      typeof input === "string"
        ? { text: input }
        : prepareMentionPrompt(input, (directory) => directory === workingDirectory, skills);
    return {
      role: "user",
      content: images.length
        ? [
            ...(prepared.text ? [{ type: "text" as const, text: prepared.text }] : []),
            ...images.map(({ type, mimeType, data }) => ({ type, mimeType, data })),
          ]
        : prepared.text,
      timestamp: Date.now(),
      pilotReference: "reference" in prepared ? prepared.reference : undefined,
      pilotImageNames: images.length ? images.map(({ name }) => name) : undefined,
      pilotPlanning: planning ? true : undefined,
    };
  }

  nextTurnQueue(id: string): NextTurnQueue {
    return this.nextTurns.read(id);
  }

  queueNextTurn(
    id: string,
    submissionId: string,
    input: PromptInput,
    expectedDirectory: string | null,
  ): NextTurnQueueReceipt {
    this.checkComposerId(id);
    return this.nextTurns.enqueue(id, submissionId, input, expectedDirectory, () => {
      const run = this.runs.get(id)?.run;
      if (!run || run.state.status === "stopping")
        throw new Error("当前回合已结束，请直接发送消息。");
      this.checkWorkingDirectory(expectedDirectory);
      const session = this.deps.store.getMeta(id);
      if (!session || session.archived) throw new Error("请选择未归档的会话。");
      if (input.images?.length && !this.supportsImages(session))
        throw new Error("当前模型仅支持文本。请选择支持图像的模型或移除图片。");
      const skills = scanSkills(
        this.deps.skillsDir,
        this.deps.getSettings().skillsEnabled ?? [],
        expectedDirectory ?? undefined,
      );
      prepareMentionPrompt(input, (directory) => directory === expectedDirectory, skills);
    });
  }

  moveNextTurn(id: string, source: string, target: string, placement: "before" | "after"): void {
    this.checkComposerId(id);
    this.nextTurns.move(id, source, target, placement);
  }

  steerNextTurn(ref: RunRef, submissionId: string): void {
    this.checkComposerId(ref.sessionId);
    const running = this.currentRun;
    if (
      !running ||
      running.run.state.runId !== ref.runId ||
      running.run.state.status !== "streaming" ||
      !running.run.acceptsPrompts ||
      running.run.gitChangesAtEnd
    )
      throw new Error("当前任务正在收尾，请稍后重试。");
    const entry = this.nextTurnQueue(ref.sessionId).entries.find(({ id }) => id === submissionId);
    if (!entry) throw new Error("这条待发消息已处理。");
    this.checkWorkingDirectory(entry.workingDirectory);
    if (entry.input.images?.length && !running.agent.agent.state.model.input.includes("image"))
      throw new Error("当前模型仅支持文本。请选择支持图像的模型或移除图片。");
    const message = this.preparePromptMessage(
      entry.input,
      this.getWorkingDirectory(),
      running.agent.instructions.skills,
      running.run.planning,
    );
    running.run.enqueue({ ...message, pilotNextTurnId: entry.id });
    this.nextTurns.steered(ref.sessionId);
  }

  withdrawNextTurn(id: string, submissionId: string): boolean {
    this.checkComposerId(id);
    return this.nextTurns.withdraw(id, submissionId);
  }

  continueNextTurns(id: string): void {
    this.checkComposerId(id);
    this.nextTurns.resume(id, this.runs.has(id));
  }

  private launchNextTurn(
    session: SessionMeta,
    entry: NextTurnQueueEntry,
  ): Promise<void> | "busy" | "project-trust" {
    const { id } = session;
    const directory = entry.workingDirectory ?? undefined;
    if (this.runBlocker(directory, id)) return "busy";
    const message = this.prepareNextTurn(session, entry);
    if (this.nextTurnNeedsProjectTrust(session)) return "project-trust";
    return this.beginRun(this.ensureAgent(directory, undefined, id), { initialMessage: message });
  }

  private prepareNextTurn(session: SessionMeta, entry: NextTurnQueueEntry): ReferencedUserMessage {
    const settings = this.deps.getSettings();
    const directory = session.workingDirectory ?? settings.workingDirectory;
    if ((directory ?? null) !== entry.workingDirectory)
      throw new Error("工作目录已变更。请恢复原工作目录或撤回这条消息。");
    if (this.deps.store.checkpoint(session.id))
      throw new Error("请先处理尚未完成的任务，再继续发送。");
    if (session.planMode?.proposal) throw new Error("请先确认或放弃此计划。");
    if (entry.input.images?.length && !this.supportsImages(session))
      throw new Error("当前模型仅支持文本。请切换到支持图片的模型或撤回这条消息。");
    if (directory) createToolPathResolver(directory)(".");
    const skills = scanSkills(this.deps.skillsDir, settings.skillsEnabled ?? [], directory);
    const message = this.preparePromptMessage(
      entry.input,
      directory,
      skills,
      Boolean(session.planMode),
    );
    return { ...message, pilotNextTurnId: entry.id };
  }

  private nextTurnNeedsProjectTrust(session: SessionMeta): boolean {
    const directory = session.workingDirectory;
    if (!directory || session.planMode || this.executionMode(session) === "read-only") return false;
    const trust = projectTrustState(this.deps.getSettings(), loadProjectConfig(directory));
    return trust === "untrusted" || trust === "changed";
  }

  resume(ref: RunRef, compact = false): Promise<void> {
    if (this.rollbacks.busy) throw new Error("正在撤销 Git 变更，请稍后重试。");
    if (this.applyingGitSelection) throw new Error("正在更新 Git，请稍后重试。");
    const checkpoint =
      this.sessionId === ref.sessionId ? this.deps.store.checkpoint(ref.sessionId) : undefined;
    if (checkpoint?.runId !== ref.runId) {
      throw new Error("该任务已更新，请重新打开会话。");
    }
    if (checkpoint.task?.goalId) {
      const goal = this.sessionGoal(ref.sessionId, checkpoint.task.goalId);
      if (goal.status !== "active" || this.deps.store.getMeta(ref.sessionId)?.archived)
        throw new Error("请先恢复目标再继续执行。");
      if (goal.workingDirectory !== checkpoint.workingDirectory)
        throw new Error("目标属于原工作目录，请切回原工作目录。");
    }
    this.checkRelocatedHistory(ref.sessionId, checkpoint.workingDirectory);
    if (compact && checkpoint.failure?.kind !== "context-limit")
      throw new Error("该任务没有上下文超限错误。");
    const directory = checkpoint.workingDirectory ?? undefined;
    this.requireRunSlot(directory);
    const sessionAgent = this.ensureAgent(directory);
    const savedMode = checkpoint.planApprovalMode;
    const planMode = this.getCurrentSession()?.planMode;
    const planning = savedMode === undefined ? Boolean(planMode) : savedMode === "plan";
    const approvedPlanMode = savedMode === "plan" ? undefined : savedMode;
    const last = sessionAgent.agent.state.messages.at(-1);
    const message: ReferencedUserMessage | undefined =
      !last || last.role === "assistant"
        ? {
            role: "user",
            content: "Continue the interrupted task from the saved conversation.",
            timestamp: Date.now(),
            pilotPlanning: planning ? true : undefined,
          }
        : undefined;
    return this.beginRun(sessionAgent, {
      initialMessage: message,
      compaction: compact ? { mode: "retry" } : undefined,
      planning,
      approvedPlanMode,
      goalId: checkpoint.task?.goalId,
      settingsOnStart: approvedPlanMode && planMode?.proposal ? { planMode: undefined } : undefined,
    });
  }

  compact(composerId: string, focus = "", clearDraftFor?: string): Promise<void> {
    this.checkComposerId(composerId);
    if (this.rollbacks.busy || this.applyingGitSelection)
      throw new Error("请在当前操作结束后压缩上下文。");
    if (!this.sessionId) throw new Error("没有足够的较早内容可压缩。");
    const directory = this.getWorkingDirectory();
    this.requireRunSlot(directory);
    const agent = this.ensureAgent(directory);
    return this.beginRun(agent, { clearDraftFor, compaction: { mode: "manual", focus } });
  }

  private resolveSavedTextModel(
    selection: SessionModelSelection,
    providers: readonly ProviderConfig[],
  ): TextModelRequest {
    const provider = providers.find(({ id }) => id === selection.providerId);
    if (!provider || !hasSavedModel([provider], selection))
      throw new Error(SUBTASK_MODEL_UNAVAILABLE);
    const apiKey = decryptSecret(provider.apiKey);
    const { model, streamFn } = resolveModel(
      { ...provider, modelId: selection.modelId },
      apiKey,
      this.deps.request,
    );
    return { model, stream: streamFn, apiKey };
  }

  private resolveAuxiliaryModel(
    { providers, auxiliaryModel }: Settings,
    providerForRun: ProviderConfig,
  ): TextModelRequest | undefined {
    if (
      !auxiliaryModel ||
      (auxiliaryModel.providerId === providerForRun.id &&
        auxiliaryModel.modelId === providerForRun.modelId)
    )
      return;
    try {
      return this.resolveSavedTextModel(auxiliaryModel, providers);
    } catch {
      return undefined;
    }
  }

  private resolveSubtaskModel({
    providers,
    subtaskModel,
  }: Settings): SubtaskModelResolution | undefined {
    if (!subtaskModel) return;
    try {
      return this.resolveSavedTextModel(subtaskModel, providers);
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : SUBTASK_MODEL_UNAVAILABLE };
    }
  }

  private async generateTitle(
    sessionId: string,
    runId: string,
    agent: Agent,
    auxiliaryModel?: TextModelRequest,
  ): Promise<void> {
    const { store } = this.deps;
    const meta = store.getMeta(sessionId);
    if (!meta || meta.titleCustom || meta.titleGenerated) return;
    const user = agent.state.messages.find(({ role }) => role === "user");
    const reply = firstCompletedReply(agent.state.messages);
    if (!user || !reply) return;
    const { model } = agent.state;
    const stream = agent.streamFunction;
    const selection = auxiliaryModel ?? {
      model,
      stream,
      apiKey: await agent.getApiKey?.(model.provider),
    };
    const title = await requestSessionTitle(
      selection,
      visibleMessageText(messageParts(user)),
      reply,
    );
    if (title && store.saveGeneratedTitle(sessionId, runId, title)) this.sendSessions();
  }

  private beginRun(
    sessionAgent: SessionAgent,
    options: Partial<
      Pick<
        AgentRunOptions,
        | "initialMessage"
        | "clearDraftFor"
        | "compaction"
        | "planning"
        | "planRevision"
        | "approvedPlanMode"
        | "goalId"
        | "settingsOnStart"
      >
    > = {},
  ): Promise<void> {
    const { sessionId, agent, provider, environment, tools, instructions, view } = sessionAgent;
    const checkpoint = this.deps.store.checkpoint(sessionId);
    if (checkpoint?.task?.goalId && checkpoint.task.goalId !== options.goalId)
      throw new Error("请先从原目标继续尚未完成的目标回合。");
    if (checkpoint) this.checkRelocatedHistory(sessionId, checkpoint.workingDirectory);
    if (this.deps.store.messageHistory(sessionId).rollback)
      throw new Error("此聊天有未完成的撤销。请重新打开「回到此处」。");
    const sessionRules = this.runs.rulesFor(sessionId);
    const session = this.deps.store.getMeta(sessionId);
    const sessionMode = session?.planMode;
    const planning = options.planning ?? Boolean(sessionMode);
    const settings = this.deps.getSettings();
    const auxiliaryModel = this.resolveAuxiliaryModel(settings, provider);
    const subtaskModel = this.resolveSubtaskModel(settings);
    const needsTitle =
      !session?.titleCustom &&
      !session?.titleGenerated &&
      !firstCompletedReply(agent.state.messages);
    const run = new AgentRun({
      ...this.deps,
      ...options,
      broadcast: (event) => {
        this.deps.broadcast(
          event.type === "messages"
            ? {
                ...event,
                messages: this.sessionImages.project(
                  sessionId,
                  event.messages,
                  this.sessionId === sessionId,
                ),
              }
            : event,
        );
      },
      agent,
      modelProviderId: provider.id,
      auxiliaryModel,
      subtaskModel,
      sessionId,
      environment,
      tools,
      instructions,
      view,
      sessionRules,
      planning,
      settingsOnStart:
        options.settingsOnStart ??
        (planning && !sessionMode
          ? { planMode: { executionMode: this.executionMode() } }
          : undefined),
      onStarted: () => this.deps.onActivityChanged?.(),
      onSessionUpdated: () => {
        this.sendSessions();
      },
      onFinished: (completedTask) => {
        this.runs.finish(sessionAgent, this.sessionId);
        if (!completedTask) this.nextTurns.pause(sessionId, { kind: "failed" });
        this.nextTurns.schedule();
        const directory = run.state.workingDirectory;
        if (
          completedTask &&
          !session?.scheduled &&
          !planning &&
          directory &&
          this.deps.store.getMeta(sessionId)?.workingDirectory === directory
        )
          this.deps.onTurnCompleted?.(sessionId, directory, completedTask, run.projectFingerprint);
        if (completedTask && needsTitle)
          void this.generateTitle(sessionId, run.state.runId, agent, auxiliaryModel).catch(
            () => {},
          );
        this.deps.onActivityChanged?.();
      },
    });
    return this.runs.start(sessionAgent, run);
  }

  abort(ref: RunRef): void {
    const run = this.selectedRun(ref);
    if (!run) return;
    this.nextTurns.pause(ref.sessionId, { kind: "stopped" });
    run.stop();
  }

  stopSubtask(ref: RunRef, callId: string): boolean {
    return this.selectedRun(ref)?.stopSubtask(callId) ?? false;
  }

  async stopForExit(): Promise<void> {
    this.nextTurns.pauseForExit();
    await this.runs.stopForExit();
  }

  private async stopOwnedRun(id: string): Promise<void> {
    this.nextTurns.pause(id, { kind: "stopped" });
    await this.runs.get(id)?.run.stopAndWait();
  }

  clearQueue(ref: RunRef): void {
    const run = this.selectedRun(ref);
    if (run?.acceptsPrompts) run.clearQueue();
  }

  /** 手动重命名；返回刷新后的会话列表 */
  renameSession(id: string, title: string): SessionMeta[] {
    this.deps.store.rename(id, title);
    return this.sendSessions();
  }

  /** 置顶/取消置顶 */
  pinSession(id: string, pinned: boolean): SessionMeta[] {
    this.deps.store.setPinned(id, pinned);
    return this.sendSessions();
  }

  /** 归档/取消归档；归档当前打开的会话时回到草稿态（数据保留在归档区） */
  async archiveSession(id: string, archived: boolean): Promise<Snapshot> {
    if (archived) await this.stopOwnedRun(id);
    const session = this.deps.store.getMeta(id);
    this.deps.store.setArchived(id, archived);
    if (archived && this.sessionId === id) {
      const directory = session?.standalone ? undefined : session?.workingDirectory;
      this.switchSession(null, this.projectDraft(directory, session?.standalone));
      return this.publishSnapshot("reset");
    }
    this.sendSessions();
    return this.getSnapshot();
  }

  archiveProjectChats(directory: string): Snapshot {
    const { store } = this.deps;
    if (!store.hasProject(directory)) throw new Error("找不到该项目。");
    const ids = store.unarchivedProjectChatIds(directory);
    if (ids.some((id) => this.runs.has(id)))
      throw new Error("项目中有聊天正在运行。请等待运行结束或手动停止后，再归档项目聊天。");
    if (!ids.length) return this.getSnapshot();

    const archived = new Set(ids);
    store.archiveSessions(archived);
    for (const id of ids) this.nextTurns.pause(id, { kind: "stopped" });
    if (this.sessionId && archived.has(this.sessionId)) {
      this.switchSession(null, this.projectDraft(directory));
      return this.publishSnapshot("reset");
    }
    this.sendSessions();
    return this.getSnapshot();
  }

  /** 标记/清除未读 */
  unreadSession(id: string, unread: boolean): SessionMeta[] {
    this.deps.store.setUnread(id, unread);
    return this.sendSessions();
  }

  /** 分叉：复制转录为新会话 */
  forkSession(id: string): SessionMeta[] {
    this.deps.store.fork(id);
    return this.sendSessions();
  }

  branchMessage(composerId: string, messageId: string, action: MessageBranchAction): Snapshot {
    this.checkComposerId(composerId);
    const origin = this.getCurrentSession();
    if (!origin) throw new Error("找不到该会话。");
    if (action === "retry") {
      if (this.rollbacks.busy || this.applyingGitSelection)
        throw new Error("请等待当前操作结束后再重试。");
      this.requireRunSlot();
    }
    const messages = this.deps.store.load(origin.id);
    const index = messageIndex(messages, messageId);
    const expectedRole = action === "retry" ? "assistant" : "user";
    if (messages[index].role !== expectedRole) throw new Error("消息已变更，请重新选择。");
    const userIndex =
      action === "retry"
        ? messages.findLastIndex(({ role }, i) => i < index && role === "user")
        : index;
    if (userIndex < 0) throw new Error("找不到这条回复的原始消息。");
    const directory = this.getWorkingDirectory();
    const parts = action === "fork" ? [] : messageParts(messages[userIndex]);
    const draft = draftFromMessageParts(parts, directory);
    const images = imagesFromMessageParts(parts);
    if (action === "retry" && images.length && !this.supportsImages(origin))
      throw new Error("请选用支持图像的模型后重试此消息。");
    const end = action === "fork" ? index + 1 : userIndex;
    const planning = (messages[userIndex] as ReferencedUserMessage).pilotPlanning;
    const planMode =
      planning || origin.planMode
        ? { executionMode: origin.planMode?.executionMode ?? this.executionMode(origin) }
        : undefined;
    const id = this.deps.store.branchFromMessage(
      origin,
      messages.slice(0, end),
      action === "edit" ? draft : [],
      planMode,
      action === "edit" ? images : undefined,
    );
    this.switchSession(id);
    const snapshot = this.publishSnapshot("reveal");
    if (action === "retry")
      void this.prompt(promptFromDraft(draft, images), id, directory ?? null, true);
    return snapshot;
  }

  /** 会话全文文本（渲染层写入剪贴板） */
  copySession(id: string): string {
    return this.deps.store.transcriptText(id) ?? "";
  }

  searchSessions(
    query: string,
    project?: string | null,
    signal?: AbortSignal,
  ): Promise<SessionSearchResults> {
    return this.deps.store.searchTranscripts(query, project, signal);
  }

  exportSessionMarkdown(id: string, locale: Locale): { filename: string; markdown: string } {
    return this.deps.store.exportMarkdown(id, locale);
  }

  /** 会话级人设覆盖（FR-5.9 每会话粒度；变更经 systemPrompt 指纹在下一轮生效） */
  setSessionPersona(id: string, persona: string | null): void {
    this.deps.store.setPersonaOverride(id, persona);
  }

  /** 删除会话；删除当前会话时回到草稿态（不新建会话文件） */
  async deleteSession(id: string): Promise<Snapshot> {
    if (!this.deps.store.getMeta(id)) return this.getSnapshot();
    if (this.deletingSessions.has(id)) throw new Error("此会话正在删除。请切换到其他会话。");
    this.deletingSessions.add(id);
    try {
      await this.stopOwnedRun(id);
      await this.deps.stopVerification?.(id);
      await this.deps.terminal?.removeComposer(id);
      const session = this.deps.store.getMeta(id);
      this.deps.store.remove(id);
      this.runs.forget(id);
      if (this.sessionId === id) {
        const directory = session?.standalone ? undefined : session?.workingDirectory;
        this.switchSession(null, this.projectDraft(directory, session?.standalone));
        return this.publishSnapshot("reset");
      }
      this.sendSessions();
      return this.getSnapshot();
    } finally {
      this.deletingSessions.delete(id);
    }
  }

  newSession(target?: NewSessionTarget): Snapshot {
    const standalone = target
      ? "standalone" in target
        ? target.standalone
        : undefined
      : this.currentChatStandalone;
    let directory = this.getProjectDirectory();
    if (target && "directory" in target) {
      directory = this.projectFolder(target.directory);
      this.deps.store.rememberProject(directory);
    } else if (standalone) {
      directory = undefined;
    }
    const previous = this.deps.store.newChatDraft(directory ?? null, standalone);
    if (previous) this.deps.terminal?.removeComposer(previous.id).catch(() => {});
    this.switchSession(null, this.emptyDraft(directory, standalone));
    return this.publishSnapshot();
  }

  openProject(directory: string, navigation?: "reveal"): Snapshot {
    const workingDirectory = normalizeWorkingDirectory(directory);
    this.deps.store.rememberProject(workingDirectory);
    if (!navigation || this.getProjectDirectory() !== workingDirectory) {
      this.switchSession(null, this.projectDraft(workingDirectory));
    }
    return this.publishSnapshot(navigation);
  }

  useRecentProject(directory: string, sessionId?: string): Snapshot | Promise<Snapshot> {
    if (!this.deps.store.hasProject(directory)) throw new Error("找不到该最近项目。");
    return sessionId ? this.bindProject(sessionId, directory) : this.openProject(directory);
  }

  projectFolder(directory: string): string {
    if (!this.deps.store.hasProject(directory)) throw new Error("找不到该项目。");
    return normalizeWorkingDirectory(directory);
  }

  removeRecentProject(directory: string): void {
    this.deps.store.removeRecentProject(directory);
    this.sendSessions();
  }

  async bindProject(id: string, directory: string): Promise<Snapshot> {
    if (this.composerId !== id) throw new Error("会话已切换，请重新关联项目。");
    const workingDirectory = normalizeWorkingDirectory(directory);
    if (!this.sessionId) {
      this.deps.store.rememberProject(workingDirectory);
      this.saveNewChatDraft({ ...this.newChatDraft, workingDirectory, standalone: undefined });
      return this.publishSnapshot();
    }
    if (this.runs.has(id)) await this.stopOwnedRun(id);
    if (this.sessionId !== id) throw new Error("会话已切换，请重新关联项目。");
    this.deps.store.bindProject(id, workingDirectory);
    this.runs.forget(id);
    return this.publishSnapshot();
  }

  loadSession(id: string, record = true): Snapshot {
    if (!this.deps.store.getMeta(id)) return this.getSnapshot();
    this.deps.store.assertSessionFormat(id);
    if (this.sessionId !== id) {
      this.deps.store.setUnread(id, false);
      this.switchSession(id);
    }
    return this.publishSnapshot(record ? "record" : undefined);
  }

  revealSession(id: string): void {
    if (!this.deps.store.getMeta(id)) return;
    this.deps.store.assertSessionFormat(id);
    if (this.sessionId !== id) this.switchSession(id);
    this.publishSnapshot("reveal");
  }

  private projectDraft(workingDirectory?: string, standalone?: true): NewChatDraft {
    return (
      this.deps.store.newChatDraft(workingDirectory ?? null, standalone) ??
      this.emptyDraft(workingDirectory, standalone)
    );
  }

  private switchSession(id: string | null, draft?: NewChatDraft): void {
    this.gitActions.invalidate();
    this.rollbacks.invalidate();
    this.worktreePreview = undefined;
    this.worktrees.invalidateWorker();
    this.sessionId = id;
    if (!id) this.newChatDraft = draft ?? this.emptyDraft();
  }

  private sessionFileChange(
    sessionId: string,
    changeId: string,
  ): {
    messages: AgentMessage[];
    index: number;
    message: ToolResultMessage;
    change: RecordedFileChange;
  } {
    if (this.sessionId !== sessionId) throw new Error("会话已切换，请重新打开文件变更。");
    const live = this.runs.sessionAgent(sessionId);
    const messages =
      live && (this.runs.has(sessionId) || !this.deps.store.checkpoint(sessionId))
        ? live.agent.state.messages
        : this.deps.store.read(sessionId).messages;
    for (const [index, message] of messages.entries()) {
      if (message.role !== "toolResult") continue;
      const change = readFileChange(message.toolName, message.details);
      if (change?.summary.id === changeId) return { messages, index, message, change };
    }
    throw new Error("找不到这条文件变更。");
  }

  async getGitChanges(composerId: string, live = false): Promise<GitChangesView | null> {
    this.checkComposerId(composerId);
    const sessionId = this.sessionId;
    const run = this.currentRun?.run;
    const directory = this.getWorkingDirectory();
    if (!live && run?.gitChangesAtEnd) return run.gitChangesAtEnd;
    const interrupted = !run && sessionId ? this.deps.store.checkpoint(sessionId) : undefined;
    if (!run && !interrupted && sessionId) {
      const saved = this.rollbacks.gitRecord(sessionId, directory);
      if (saved) {
        if (!live) return finishedGitView(saved);
        const current = await captureGitSnapshot(directory, true);
        this.checkComposerId(composerId);
        return liveGitView(saved, current);
      }
    }

    const baseline = run ? await run.gitBaseline : interrupted?.gitBaseline;
    const current = await captureGitSnapshot(directory, live);
    this.checkComposerId(composerId);
    if (!live && run?.gitChangesAtEnd) return run.gitChangesAtEnd;
    const view = compareGitSnapshots(
      baseline,
      current,
      run ? "running" : interrupted ? "interrupted" : "workspace",
      Boolean(interrupted || run?.resumed),
    );
    if (live && view?.changes) view.changes = view.changes.filter((change) => !change.resolved);
    return view;
  }

  getGitCheckpointDiff(composerId: string, id: string, path: string): GitCheckpointDiff {
    return this.rollbacks.getGitCheckpointDiff(composerId, id, path);
  }

  getGitFileDiff(composerId: string, request: GitDiffRequest): Promise<GitFileDiff> {
    return this.gitReview.fileDiff(composerId, request);
  }

  getGitComparisonOptions(composerId: string): Promise<GitComparisonOptions> {
    return this.gitReview.comparisonOptions(composerId);
  }

  getGitPatch(composerId: string, request: GitPatchRequest): Promise<string> {
    return this.gitReview.patch(composerId, request);
  }

  getGitComparison(composerId: string, request: GitComparisonRequest): Promise<GitComparisonView> {
    return this.gitReview.comparison(composerId, request);
  }

  getGitComparisonDiff(
    composerId: string,
    request: GitComparisonDiffRequest,
  ): Promise<GitFileDiff> {
    return this.gitReview.comparisonDiff(composerId, request);
  }

  getGitDiffContext(composerId: string, request: GitDiffContextRequest): GitDiffContextPage {
    return this.gitReview.contextPage(composerId, request);
  }

  private gitActionDirectory(composerId: string): string {
    this.checkComposerId(composerId);
    if (this.applyingGitSelection || this.rollbacks.busy)
      throw new Error("正在更新 Git，请稍后重试。");
    const directory = this.getWorkingDirectory();
    if (!directory) throw new Error("请先选择工作目录。");
    this.checkWorkspaceAvailable(directory);
    if (this.currentRun || this.runs.workspaceRuns(directory).length)
      throw new Error("请等待当前工作区的任务结束后再更新 Git。");
    return directory;
  }

  private async withGitSelection<Result>(operation: () => Promise<Result>): Promise<Result> {
    if (this.applyingGitSelection || this.rollbacks.busy)
      throw new Error("正在更新 Git，请稍后重试。");
    this.applyingGitSelection = true;
    try {
      return await operation();
    } catch (error) {
      throw gitActionError(error);
    } finally {
      this.applyingGitSelection = false;
      this.nextTurns.schedule();
    }
  }

  gitBranches(composerId: string): Promise<GitBranchOptions> {
    return this.gitActions.gitBranches(composerId);
  }

  checkWorkspaceAvailable(directory: string | undefined): void {
    if (!directory) return;
    const worktree = this.deps.store.worktreeAt(directory);
    if (worktree?.removed || (worktree && !existsSync(directory)))
      throw new Error(WORKTREE_UNAVAILABLE);
    if (
      this.worktreeMutation.length &&
      this.worktreeMutation.some((path) => workspacesOverlap(path, workspaceRoot(directory)))
    )
      throw new Error("正在更新工作树，请稍后重试。");
  }

  private async worktreeProject(composerId: string): Promise<string> {
    this.checkComposerId(composerId);
    const directory = this.getWorkingDirectory();
    const project = this.currentWorktree?.projectDirectory ?? directory;
    if (!project) throw new Error("请先选择工作目录。");
    const root = await gitWorktreeProject(project);
    this.checkComposerId(composerId);
    this.checkWorkingDirectory(directory ?? null);
    return root;
  }

  gitWorktrees(composerId: string): Promise<GitWorktreeOptions> {
    return this.worktrees.options(composerId);
  }

  private workerParent(id: string, expected?: string): SessionMeta & { workingDirectory: string } {
    this.checkComposerId(id);
    const parent = this.deps.store.getMeta(id);
    if (
      !parent?.workingDirectory ||
      parent.archived ||
      parent.standalone ||
      this.deletingSessions.has(id)
    )
      throw new Error("请从有工作目录的已保存会话管理工作会话。");
    this.checkWorkingDirectory(parent.workingDirectory);
    if (expected !== undefined) this.checkWorkingDirectory(expected);
    return { ...parent, workingDirectory: parent.workingDirectory };
  }

  workerCandidates(id: string): Promise<SessionMeta[]> {
    return this.worktrees.candidates(id);
  }

  previewWorker(id: string, input: WorkerSessionRequest): Promise<WorkerSessionPreview> {
    return this.worktrees.previewWorker(id, input);
  }

  confirmWorker(id: string, token: string): Promise<WorkerSessionLink> {
    return this.withGitSelection(async () => {
      const link = await this.worktrees.confirmWorker(id, token);
      this.sendSessions();
      return link;
    });
  }

  workerLinks(): Promise<WorkerSessionLink[]> {
    return this.worktrees.links();
  }

  saveWorkerHandoff(id: string, note: string): void {
    this.checkComposerId(id);
    const text = note.trim();
    if (text.length > WORKER_HANDOFF_LIMIT) throw new Error("交接说明过长，请缩短后重试。");
    this.deps.store.saveWorkerHandoff(id, text);
    this.sendSessions();
  }

  workerEvidence(
    id: string,
    linkId: string,
    verification: Pick<VerificationManager, "state">,
  ): Promise<WorkerSessionEvidence> {
    return this.worktrees.evidence(id, linkId, verification);
  }

  async createWorktree(composerId: string, request: GitWorktreeCreate): Promise<Snapshot> {
    const { worktreesDir, store } = this.deps;
    if (!worktreesDir) throw new Error(WORKTREE_UNAVAILABLE);
    const project = await this.worktreeProject(composerId);
    return this.withGitSelection(async () => {
      const worktree = await planNewWorktree(project, worktreesDir, request);
      this.checkComposerId(composerId);
      store.saveWorktree(worktree);
      try {
        await createGitWorktree(worktree);
      } catch (error) {
        if (!existsSync(worktree.directory)) store.forgetWorktree(worktree.id);
        throw error;
      }
      const draft = this.projectDraft(worktree.directory);
      store.saveNewChatDraft(draft);
      if (this.composerId === composerId) {
        this.switchSession(null, draft);
        return this.publishSnapshot("reveal");
      }
      return this.publishSnapshot();
    });
  }

  async openWorktree(composerId: string, id: string): Promise<Snapshot> {
    const worktree = await this.worktrees.managedWorktree(composerId, id);
    await verifyLinkedWorktree(worktree);
    this.checkComposerId(composerId);
    this.checkWorkspaceAvailable(worktree.directory);
    if (this.currentWorktree?.id === id) return this.publishSnapshot("reveal");
    const session = this.deps.store
      .list()
      .find((meta) => meta.worktree?.id === id && !meta.archived);
    if (session) {
      this.deps.store.setUnread(session.id, false);
      this.switchSession(session.id);
    } else {
      const draft = this.projectDraft(worktree.directory);
      this.deps.store.saveNewChatDraft(draft);
      this.switchSession(null, draft);
    }
    return this.publishSnapshot("reveal");
  }

  async previewWorktree(composerId: string, id: string): Promise<GitWorktreeReview> {
    try {
      const worktree = await this.worktrees.managedWorktree(composerId, id);
      const inspection = await inspectGitWorktree(worktree);
      const patch = await worktreePatch(inspection);
      this.checkComposerId(composerId);
      const token = randomUUID();
      this.worktreePreview = { token, composerId, worktree, signature: inspection.signature };
      return {
        ...inspection.remainder,
        ...patch,
        token,
        mergeBlock: inspection.mergeBlock,
        removeBlock: inspection.removeBlock,
      };
    } catch (error) {
      throw gitActionError(error);
    }
  }

  previewWorktreeArchive(sessionId: string): Promise<GitWorktreeRemainder> {
    return this.worktrees.archiveRemainder(sessionId);
  }

  async applyGitWorktree(
    composerId: string,
    token: string,
    action: GitWorktreeAction,
  ): Promise<void> {
    this.checkComposerId(composerId);
    if (this.applyingGitSelection || this.rollbacks.busy)
      throw new Error("正在更新 Git，请稍后重试。");
    const preview = this.worktreePreview;
    const stale = "工作树或基准分支已变更。请重新预览。";
    if (preview?.token !== token || preview.composerId !== composerId) throw new Error(stale);
    const { worktree, signature } = preview;
    const paths =
      action === "merge" ? [worktree.directory, worktree.projectDirectory] : [worktree.directory];
    const checkWorkspaceIdle = (): void => {
      this.checkComposerId(composerId);
      if (
        paths.some(
          (directory) =>
            this.runs.workspaceRuns(directory).length ||
            this.deps.hasWorkspaceProcesses?.(directory),
        )
      )
        throw new Error("请先停止相关工作区的任务、验证和终端，再重试。");
    };
    checkWorkspaceIdle();
    this.worktreePreview = undefined;
    return this.withGitSelection(async () => {
      this.worktreeMutation = paths;
      try {
        const current = await inspectGitWorktree(worktree);
        if (signature !== current.signature) throw new Error(stale);
        await applyWorktreeAction(current, action, checkWorkspaceIdle);
        if (action === "remove") {
          this.deps.store.saveWorktree({ ...worktree, removed: true });
          if (!this.sessionId && this.currentWorktree?.id === worktree.id)
            this.switchSession(null, this.projectDraft(worktree.projectDirectory));
        }
        this.publishSnapshot();
      } finally {
        this.worktreeMutation = [];
      }
    });
  }

  async switchGitBranch(
    composerId: string,
    token: string,
    request: GitBranchRequest,
  ): Promise<void> {
    await this.gitActions.switchGitBranch(composerId, token, request);
    this.publishSnapshot();
  }

  previewGitPush(composerId: string): Promise<GitPushPreview> {
    return this.gitActions.previewGitPush(composerId);
  }

  pushGit(composerId: string, token: string): Promise<GitPushResult> {
    return this.gitActions.pushGit(composerId, token);
  }

  previewGitPullRequest(composerId: string): Promise<GitPullRequestPreview> {
    return this.gitActions.previewGitPullRequest(composerId, () => {
      const latest = this.getSnapshot().messages.findLast((message) => message.role === "user");
      return (
        (latest && visibleMessageText(latest.parts)) || this.getCurrentSession()?.lastTask?.title
      );
    });
  }

  async gitPullRequestChecks(composerId: string): Promise<GitPullRequestChecks> {
    const directory = this.getWorkingDirectory();
    this.checkComposerId(composerId);
    this.checkWorkspaceAvailable(directory);
    if (!directory) return { kind: "unavailable" };
    const checks = await readGitPullRequestChecks(directory);
    this.checkComposerId(composerId);
    this.checkWorkingDirectory(directory);
    this.checkWorkspaceAvailable(directory);
    return checks;
  }

  createGitPullRequest(
    composerId: string,
    token: string,
    draft: GitPullRequestDraft,
  ): Promise<string> {
    return this.gitActions.createGitPullRequest(composerId, token, draft);
  }

  stageGit(composerId: string, selection: GitStageSelection): Promise<void> {
    return this.gitActions.stageGit(composerId, selection);
  }

  previewGitCommit(composerId: string, selections: GitPatchSelection[]): Promise<GitCommitPreview> {
    return this.gitActions.previewGitCommit(composerId, selections);
  }

  commitGit(composerId: string, token: string, message: string): Promise<GitCommitResult> {
    return this.gitActions.commitGit(composerId, token, message);
  }

  getGitEditorPath(composerId: string, request: GitDiffRequest, line: number): Promise<string> {
    return this.gitReview.editorPath(composerId, request, line);
  }

  previewGitRollback(
    composerId: string,
    selection: GitRollbackSelection,
  ): Promise<GitRollbackPreview> {
    return this.rollbacks.previewGitRollback(composerId, selection);
  }

  applyGitRollback(composerId: string, token: string): Promise<void> {
    return this.rollbacks.applyGitRollback(composerId, token);
  }

  previewMessageRollback(composerId: string, messageId: string): Promise<MessageRollbackPreview> {
    return this.rollbacks.previewMessageRollback(composerId, messageId);
  }

  applyMessageRollback(composerId: string, token: string): Promise<Snapshot> {
    return this.rollbacks.applyMessageRollback(composerId, token);
  }

  getFileDiff(sessionId: string, changeId: string): FileDiff {
    const { change } = this.sessionFileChange(sessionId, changeId);
    if (!change.snapshot) throw new Error("此文件没有可用的差异预览。");
    return change.snapshot.diff;
  }

  undoFileChange(sessionId: string, changeId: string): void {
    const directory = this.getWorkingDirectory();
    this.checkRollbackAvailable(directory);
    const { messages, index, message, change } = this.sessionFileChange(sessionId, changeId);
    if (change.summary.reverted) return;
    const checkpoint = this.rollbacks.gitRecord(sessionId, directory)?.checkpoint;
    const path =
      checkpoint && relativeGitPath(directory, checkpoint.snapshot.root, change.absolutePath);
    if (checkpoint?.files.some((file) => file.path === path))
      throw new Error("请从 Git 任务检查点预览并撤销此文件。");
    restoreFileChange(change, directory);

    const reverted = { ...change.summary, reverted: true };
    const updated = messages.with(index, {
      ...message,
      details: { pilotFileChange: { ...change, summary: reverted } },
    });
    this.deps.store.save(sessionId, updated, this.deps.store.checkpoint(sessionId));
    const event = { type: "file_change" as const, callId: message.toolCallId, change: reverted };
    const live = this.runs.sessionAgent(sessionId);
    if (live) {
      live.agent.state.messages = updated;
      live.view.messages = applyMessageEvent(live.view.messages, event);
    }
    this.deps.broadcast({ ...event, sessionId });
  }

  async readSessionImage(id: string, digest: string): Promise<string | null> {
    if (id !== this.sessionId) return null;
    const data = await this.sessionImages.read(this.deps.store, id, digest);
    return id === this.sessionId ? data : null;
  }

  async readSessionThumbnail(
    id: string,
    digest: string,
    resize: (data: string) => string | undefined,
  ): Promise<SessionImageThumbnail | null> {
    if (id !== this.sessionId) return null;
    const result = await this.sessionImages.thumbnail(this.deps.store, id, digest, resize);
    return id === this.sessionId ? result : null;
  }

  publishSnapshot(navigation?: SessionNavigation): Snapshot {
    const snapshot = this.getSnapshot();
    // Selection and run updates share a channel so a live delta cannot overtake its snapshot.
    this.deps.broadcast({ type: "snapshot", snapshot, navigation });
    return snapshot;
  }

  getSnapshot(): Snapshot {
    const settings = toPublicSettings(this.deps.getSettings());
    const selected = this.catalogModel(settings);
    const configured = selected
      ? effectiveModelCapabilities(selected.automatic, selected.overrides)
      : null;
    return sessionSnapshot(this.deps.store, this.runs, this.sessionImages, {
      sessionId: this.sessionId,
      workingDirectory: () => this.getWorkingDirectory(),
      draft: this.newChatDraft,
      worktree: this.currentWorktree,
      settings,
      contextWindow: configured?.contextWindow ?? null,
    });
  }

  private checkRollbackAvailable(directory: string | undefined): void {
    if (this.applyingGitSelection) throw new Error("正在更新 Git，请稍后重试。");
    if (this.currentRun || this.runs.workspaceRuns(directory).length || this.rollbacks.busy)
      throw new Error("请等待当前工作区的操作结束后再撤销。");
  }
}
