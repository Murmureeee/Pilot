// @env node
// Agent 宿主负责会话选择、Agent 缓存和工作区审查。
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { basename, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";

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
  Locale,
  ManagedWorktree,
  MessageBranchAction,
  MessageRollbackPreview,
  NewSessionTarget,
  NextTurnQueueEntry,
  NextTurnQueuePause,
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
  ToolRule,
  VerificationTask,
} from "@shared/contract";
import type { SessionGoal, SessionGoalEvidence, SessionGoalStatus } from "@shared/goals";
import type { ProjectTrustDecision } from "@shared/project-config";
import type { ProjectRelocationPreview, ProjectRelocationResult } from "@shared/project-relocation";
import type { UsageReport } from "@shared/usage";

import { compactFocus } from "../../shared/compact-command";
import { APP_NAME, MAX_CONCURRENT_RUNS, PLAN_PROPOSAL_MAX_LENGTH } from "../../shared/constants";
import { imagesFromMessageParts } from "../../shared/image-attachments";
import {
  draftFromMessageParts,
  promptFromDraft,
  trimPrompt,
  visibleMessageText,
} from "../../shared/mentions";
import { applyMessageEvent } from "../../shared/message-events";
import { effectiveModelCapabilities } from "../../shared/model-capabilities";
import { hasSavedModel, resolveComposerModel, selectedCatalogModel } from "../../shared/providers";
import { effectiveModelThinkingLevels } from "../../shared/thinking";
import {
  WORKER_ASSIGNMENT_LIMIT,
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
import { EDITOR_LINE_UNAVAILABLE, WORKTREE_UNAVAILABLE } from "../workspace/constants";
import { readFileChange, restoreFileChange } from "../workspace/file-changes";
import { readGit, relativeGitPath } from "../workspace/git";
import {
  previewGitPush,
  pushGitBranch,
  readGitBranches,
  switchGitBranch,
} from "../workspace/git-branch-actions";
import { captureGitSnapshot, compareGitSnapshots } from "../workspace/git-changes";
import { gitCheckpointDiff, rollbackTarget, verifyGitRollback } from "../workspace/git-checkpoint";
import {
  readGitComparison,
  readGitComparisonDiff,
  readGitComparisonOptions,
} from "../workspace/git-comparison";
import { GitDiffContextCache } from "../workspace/git-diff-context";
import {
  applyGitCommit,
  gitActionError,
  previewGitCommit,
  stageGitSelection,
} from "../workspace/git-index-actions";
import { displayGitPatch, readGitSelection } from "../workspace/git-patch";
import { exportGitPatch } from "../workspace/git-patch-export";
import {
  createGitPullRequest,
  previewGitPullRequest,
  readGitPullRequestChecks,
} from "../workspace/git-pull-request";
import {
  gitFileDiff,
  gitFilePath,
  readGitWorktreeFile,
  replaceGitWorktreeFile,
  sameGitFile,
} from "../workspace/git-review-files";
import {
  applyWorktreeAction,
  createGitWorktree,
  gitWorktreeProject,
  inspectGitWorktree,
  planNewWorktree,
  readWorktreeOptions,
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
import { buildTextDiff, textLines } from "../workspace/text-diff";
import type {
  GitCheckpointFile,
  GitRollbackOperation,
  GitSnapshot,
  GitTaskCheckpoint,
  GitWorktree,
  RecordedFileChange,
} from "../workspace/types";
import {
  QUESTION_EXPIRED,
  APPROVED_PLAN_INSTRUCTIONS,
  MAX_CONCURRENT_WORKTREE_PROBES,
  PLAN_REVISION_INSTRUCTIONS,
  PROJECT_INSTRUCTION_PRIORITY,
  SKILL_CATALOG_INSTRUCTIONS,
  SUBTASK_MODEL_UNAVAILABLE,
} from "./constants";
import { compactedContext, contextSize, transcriptUsage } from "./context-compaction";
import { goalDiff, goalEvidence, recordGoalCommit } from "./goals";
import { droppedWorkspaceReferences, prepareMentionPrompt } from "./mentions";
import { messageIndex } from "./message-operations";
import {
  applyMessageRollbackFiles,
  prepareMessageRollback,
  recoverMessageRollbackFiles,
} from "./message-rollback";
import { capabilitiesFromModel, selectModelThinkingLevel } from "./model-capabilities";
import { resolveModel } from "./models";
import { planAcceptanceDiff, planAcceptanceEvidence } from "./plan-acceptance";
import { planCriteriaSchema } from "./plan-criteria";
import { ProjectInstructionScopes, loadProjectInstructions } from "./project-instructions";
import { failedRunOf, interruptedRunOf } from "./recovery";
import { AgentRun, finishedGitView } from "./run";
import { rebaseRelocationDraft, sameProjectPath } from "./session-relocation";
import { messageParts, toUiMessages } from "./session-store";
import { firstCompletedReply, requestSessionTitle } from "./session-title";
import { scanSkills, skillCatalog } from "./skills";
import { createTools } from "./tools";
import type { ToolEnvironment } from "./tools/types";
import type {
  AgentInstructions,
  AgentRunOptions,
  AgentSessionView,
  HostDeps,
  GitBranchAction,
  GitBranchOperation,
  GitCommitOperation,
  MessageRollbackOperation,
  NewChatDraft,
  NextTurnQueue,
  ReferencedUserMessage,
  RunningSession,
  SavedGitChanges,
  SessionAgent,
  SubtaskModelResolution,
  TextModelRequest,
  WorktreeOperationPreview,
  WorkerPreviewState,
} from "./types";
import { readUsageReport } from "./usage-report";
import {
  checkWorkerWorktree,
  rollBackWorkerWorktree,
  workerLink,
  workerWorktreeState,
  workerWouldCycle,
} from "./worker-links";

const BASE_SYSTEM_PROMPT = `You are a helpful assistant running inside ${APP_NAME}.`;

function createSessionView(): AgentSessionView {
  return {
    messages: [],
    nextId: 0,
    error: null,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costTotal: 0 },
    contextTokens: 0,
    contextWindow: null,
  };
}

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
  private cachedAgent?: SessionAgent;
  private readonly runs = new Map<string, RunningSession>();
  private readonly readyNextTurns = new Set<string>();
  private nextTurnDrainScheduled = false;
  private gitRollback?: GitRollbackOperation;
  private applyingGitRollback = false;
  private messageRollback?: MessageRollbackOperation;
  private gitCommit?: GitCommitOperation;
  private gitBranchOperation?: GitBranchOperation;
  private readonly gitDiffContexts = new GitDiffContextCache();
  private gitBranchPreviewRequest = 0;
  private applyingGitSelection = false;
  private worktreePreview?: WorktreeOperationPreview;
  private workerPreview?: WorkerPreviewState;
  private worktreeMutation: string[] = [];
  private readonly sessionRules = new Map<string, ToolRule[]>();
  private readonly deletingSessions = new Set<string>();
  private sessionId: string | null = null;
  private newChatDraft: NewChatDraft;
  private readonly projectRelocation: ProjectRelocation;

  usageReport(): Promise<UsageReport> {
    return readUsageReport(this.deps.store);
  }

  constructor(private readonly deps: HostDeps) {
    this.newChatDraft = deps.store.newChatDraft() ?? this.emptyDraft();
    this.projectRelocation = new ProjectRelocation(
      deps.store,
      (directories) =>
        this.applyingGitRollback ||
        this.applyingGitSelection ||
        directories.some(
          (directory) =>
            this.workspaceRuns(directory).length || deps.hasWorkspaceProcesses?.(directory),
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

  private sessionAgent(id: string): SessionAgent | undefined {
    return (
      this.runs.get(id)?.agent ??
      (this.cachedAgent?.sessionId === id ? this.cachedAgent : undefined)
    );
  }

  private workspaceRuns(directory: string | undefined): AgentRun[] {
    if (!this.runs.size) return [];
    const root = workspaceRoot(directory);
    return [...this.runs.values()].flatMap(({ workspace, run }) =>
      workspacesOverlap(workspace, root) ? [run] : [],
    );
  }

  private runBlocker(
    directory: string | undefined,
    targetId = this.composerId,
  ): RunBlocker | undefined {
    if (this.deletingSessions.has(targetId)) throw new Error("此会话正在删除。请切换到其他会话。");
    const run = this.runs.get(targetId)?.run ?? this.workspaceRuns(directory)[0];
    if (run) {
      const { runId, sessionId } = run.state;
      return { kind: "workspace", run: { runId, sessionId } };
    }
    if (this.runs.size >= MAX_CONCURRENT_RUNS) return { kind: "capacity" };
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
    if (selectedMoved) this.cachedAgent = undefined;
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

    const cached = this.cachedAgent;
    if (
      cached?.sessionId === sessionId &&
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
    const view = createSessionView();
    view.contextWindow = Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : null;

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
    const compactions = this.deps.store.compactions(sessionId);
    view.messages = toUiMessages(
      agent.state.messages,
      "s",
      undefined,
      compactions,
      this.deps.store.messageHistory(sessionId).tasks,
      sessionId,
    );
    // id 计数只数 UI 可见消息（user/assistant），与事件侧计数保持一致
    view.nextId = view.messages.filter(({ role }) => role !== "system").length;
    view.usage = transcriptUsage(agent.state.messages, compactions);
    view.contextTokens = contextSize(compactedContext(agent.state.messages, compactions.at(-1)));
    const session = {
      sessionId,
      agent,
      provider: active,
      instructions,
      environment: toolEnvironment,
      tools,
      view,
    };
    if (this.sessionId === sessionId) this.cachedAgent = session;
    return session;
  }

  checkWorkingDirectory(expected: string | null): void {
    if ((this.getWorkingDirectory() ?? null) !== expected) {
      throw new Error("工作目录已变更，请重新选择文件引用。");
    }
  }

  checkComposerId(id: string): void {
    if (id !== this.composerId) throw new Error("会话已切换，请重试。");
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
    if (expectedDirectory !== undefined && this.applyingGitRollback)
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
    const goal = this.deps.store.getMeta(id)?.goals?.find((record) => record.id === goalId);
    if (!goal || goal.sessionId !== id) throw new Error("目标已更新，请重新打开会话。");
    return goal;
  }

  saveGoal(id: string, proposalId: string): void {
    this.checkComposerId(id);
    const { store } = this.deps;
    const session = store.getMeta(id);
    const plan = session?.planMode;
    const proposal = plan?.proposal;
    if (
      !session ||
      session.archived ||
      !plan ||
      proposal?.id !== proposalId ||
      this.runs.has(id) ||
      store.checkpoint(id)
    )
      throw new Error("计划已更新，请重新打开会话。");
    if (session.goals?.some(({ status }) => status !== "completed"))
      throw new Error("此会话已有进行中或暂停的目标。");
    if ((this.getWorkingDirectory() ?? null) !== proposal.workingDirectory)
      throw new Error("计划的工作目录已更改。请放弃此计划并重新规划。");
    const now = Date.now();
    store.updateGoals(
      id,
      [
        ...(session.goals ?? []),
        {
          id: randomUUID(),
          sessionId: id,
          proposalId,
          workingDirectory: proposal.workingDirectory,
          markdown: proposal.markdown,
          criteria: proposal.criteria ?? [],
          status: "active",
          executionMode: plan.executionMode,
          createdAt: now,
          updatedAt: now,
          reviews: [],
        },
      ],
      {
        planMode: undefined,
        planReviewResults: {
          ...session.planReviewResults,
          [proposal.reviewKey ?? proposalId]: "goal",
        },
      },
    );
    this.sendSessions();
  }

  continueGoal(id: string, goalId: string, instruction?: string): Promise<void> {
    const goal = this.sessionGoal(id, goalId);
    const session = this.deps.store.getMeta(id);
    if (session?.archived || goal.status !== "active") throw new Error("请先恢复目标再继续执行。");
    const directory = goal.workingDirectory ?? undefined;
    if ((this.getWorkingDirectory() ?? null) !== goal.workingDirectory)
      throw new Error("目标属于原工作目录，请切回原工作目录。");
    if (this.applyingGitRollback || this.applyingGitSelection)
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
    const taskId = randomUUID();
    const criteria = goal.criteria.map(
      ({ title, verification, path }) =>
        `- ${title}${verification ? ` (${verification})` : ""}${path ? ` (${path})` : ""}`,
    );
    const content = text || goal.markdown;
    return this.beginRun(this.ensureAgent(directory), {
      goalId,
      planning: false,
      approvedPlanMode: this.executionMode(session ?? undefined),
      initialMessage: {
        role: "user",
        content,
        timestamp: Date.now(),
        ...(criteria.length && {
          pilotConfirmedPlan: {
            proposalId: goal.proposalId,
            sessionId: id,
            taskId,
            workingDirectory: goal.workingDirectory,
            criteria: goal.criteria,
          },
        }),
        pilotReference: {
          context: [
            APPROVED_PLAN_INSTRUCTIONS,
            "User-confirmed goal:\n" + goal.markdown,
            ...(criteria.length
              ? ["User-confirmed acceptance criteria:\n" + criteria.join("\n")]
              : []),
          ].join("\n\n"),
          parts: [{ type: "text", text: content }],
        },
      },
    });
  }

  setGoalStatus(id: string, goalId: string, status: SessionGoalStatus): void {
    const goal = this.sessionGoal(id, goalId);
    if (goal.status === status) return;
    if (goal.status === "completed" || this.deps.store.getMeta(id)?.archived)
      throw new Error("此目标当前无法更改状态。");
    if (status === "completed" && this.runs.has(id))
      throw new Error("请等待当前回合结束后再确认目标完成。");
    if (status === "completed" && this.deps.store.checkpoint(id)?.task?.goalId === goalId)
      throw new Error("请先处理尚未完成的目标回合。");
    const now = Date.now();
    this.replaceGoal({
      ...goal,
      status,
      updatedAt: now,
      ...(status === "completed" && { completedAt: now }),
    });
  }

  reviewGoalCriterion(
    id: string,
    goalId: string,
    criterionIndex: number,
    note: string | null,
  ): void {
    const goal = this.sessionGoal(id, goalId);
    if (
      !goal.criteria[criterionIndex] ||
      goal.status === "completed" ||
      this.deps.store.getMeta(id)?.archived
    )
      throw new Error("这项验收条件当前无法更改。");
    const reviews = goal.reviews.filter((entry) => entry.criterionIndex !== criterionIndex);
    const now = Date.now();
    if (note !== null)
      reviews.push({ criterionIndex, note: note.trim() || undefined, reviewedAt: now });
    this.replaceGoal({ ...goal, reviews, updatedAt: now });
  }

  private replaceGoal(goal: SessionGoal): void {
    const { store } = this.deps;
    const goals = store.getMeta(goal.sessionId)?.goals ?? [];
    store.updateGoals(
      goal.sessionId,
      goals.map((entry) => (entry.id === goal.id ? goal : entry)),
    );
    this.sendSessions();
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
    if (this.applyingGitRollback || this.applyingGitSelection)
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
    if (this.applyingGitRollback) throw new Error("正在撤销 Git 变更，请稍后重试。");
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
    const { store } = this.deps;
    const queue = store.nextTurnQueue(id);
    const accepted = queue.entries.length ? store.acceptedNextTurnIds(id) : undefined;
    const entries = queue.entries.filter((entry) => !accepted?.has(entry.id));
    if (entries.length !== queue.entries.length) {
      try {
        store.saveNextTurnQueue(id, {
          ...queue,
          entries,
          pause: entries.length ? queue.pause : undefined,
        });
      } catch (error) {
        console.warn("无法清理已接收的下一轮消息", error);
      }
    }
    const pause = entries.length
      ? (queue.pause ?? (this.readyNextTurns.has(id) ? undefined : { kind: "restart" as const }))
      : undefined;
    return { ...queue, entries, pause };
  }

  queueNextTurn(
    id: string,
    submissionId: string,
    input: PromptInput,
    expectedDirectory: string | null,
  ): NextTurnQueueReceipt {
    this.checkComposerId(id);
    const { store } = this.deps;
    const queue = this.nextTurnQueue(id);
    const previous = queue.received.find((receipt) => receipt.id === submissionId);
    if (previous) return previous;
    const run = this.runs.get(id)?.run;
    if (!run || run.state.status === "stopping")
      throw new Error("当前回合已结束，请直接发送消息。");
    this.checkWorkingDirectory(expectedDirectory);
    const session = store.getMeta(id);
    if (!session || session.archived) throw new Error("请选择未归档的会话。");
    if (input.images?.length && !this.supportsImages(session))
      throw new Error("当前模型仅支持文本。请选择支持图像的模型或移除图片。");
    const skills = scanSkills(
      this.deps.skillsDir,
      this.deps.getSettings().skillsEnabled ?? [],
      expectedDirectory ?? undefined,
    );
    prepareMentionPrompt(input, (directory) => directory === expectedDirectory, skills);
    const receipt = { id: submissionId, queuedAt: Date.now() };
    const entry = { ...receipt, workingDirectory: expectedDirectory, input };
    store.saveNextTurnQueue(id, {
      entries: [...queue.entries, entry],
      received: [...queue.received, receipt],
      pause: queue.pause,
    });
    this.clearQueuedDraft(id, input);
    if (!queue.pause) this.readyNextTurns.add(id);
    this.sendNextTurnQueue(id);
    return receipt;
  }

  private clearQueuedDraft(id: string, input: PromptInput): void {
    const { store } = this.deps;
    try {
      const draft = trimPrompt(promptFromDraft(store.loadDraft(id)));
      if (input.text === draft.text && isDeepStrictEqual(input.mentions, draft.mentions))
        store.saveDraft(id, []);
      if (input.images?.length && isDeepStrictEqual(input.images, store.loadDraftImages(id)))
        store.saveDraftImages(id, []);
    } catch (error) {
      // The queue receipt is already durable even if draft cleanup fails.
      console.warn("无法清理已入队的草稿", error);
    }
  }

  moveNextTurn(id: string, source: string, target: string, placement: "before" | "after"): void {
    this.checkComposerId(id);
    if (source === target) return;
    const queue = this.nextTurnQueue(id);
    const moved = queue.entries.find((entry) => entry.id === source);
    const entries = queue.entries.filter((entry) => entry.id !== source);
    const position = entries.findIndex((entry) => entry.id === target);
    if (!moved || position < 0) throw new Error("这条待发消息已处理。");
    entries.splice(position + (placement === "after" ? 1 : 0), 0, moved);
    this.deps.store.saveNextTurnQueue(id, { ...queue, entries });
    this.sendNextTurnQueue(id);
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
    const remaining = this.nextTurnQueue(ref.sessionId);
    if (!remaining.entries.length) this.readyNextTurns.delete(ref.sessionId);
    this.sendNextTurnQueue(ref.sessionId);
  }

  withdrawNextTurn(id: string, submissionId: string): boolean {
    this.checkComposerId(id);
    const queue = this.nextTurnQueue(id);
    const entries = queue.entries.filter((entry) => entry.id !== submissionId);
    if (entries.length === queue.entries.length) return false;
    this.deps.store.saveNextTurnQueue(id, {
      ...queue,
      entries,
      pause: entries.length ? queue.pause : undefined,
    });
    if (!entries.length) this.readyNextTurns.delete(id);
    this.sendNextTurnQueue(id);
    this.scheduleNextTurns();
    return true;
  }

  continueNextTurns(id: string): void {
    this.checkComposerId(id);
    const { store } = this.deps;
    const session = store.getMeta(id);
    const queue = this.nextTurnQueue(id);
    if (!queue.entries.length || !session || session.archived) return;
    if (this.runs.has(id) || store.checkpoint(id))
      throw new Error("请先完成或结束当前任务，再继续发送。");
    store.saveNextTurnQueue(id, { ...queue, pause: undefined });
    this.readyNextTurns.add(id);
    this.sendNextTurnQueue(id);
    this.scheduleNextTurns();
  }

  private sendNextTurnQueue(id: string): void {
    this.deps.broadcast({ type: "next_turn_queue", sessionId: id });
  }

  private pauseNextTurns(id: string, pause: NextTurnQueuePause): void {
    if (!this.readyNextTurns.delete(id)) return;
    try {
      const store = this.deps.store;
      const queue = this.nextTurnQueue(id);
      if (queue.entries.length) store.saveNextTurnQueue(id, { ...queue, pause });
    } catch (error) {
      console.warn("无法保存下一轮发送的暂停状态", error);
    }
    this.sendNextTurnQueue(id);
  }

  private scheduleNextTurns(): void {
    if (!this.readyNextTurns.size || this.nextTurnDrainScheduled) return;
    this.nextTurnDrainScheduled = true;
    queueMicrotask(() => {
      this.nextTurnDrainScheduled = false;
      if (this.applyingGitRollback || this.applyingGitSelection) return;
      for (const id of this.readyNextTurns) {
        if (this.runs.has(id) || this.deletingSessions.has(id)) continue;
        try {
          this.startNextTurn(id);
        } catch (error) {
          this.pauseNextTurns(id, {
            kind: "blocked",
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
    });
  }

  private startNextTurn(id: string): void {
    const { store } = this.deps;
    const session = store.getMeta(id);
    const queue = this.nextTurnQueue(id);
    const [entry, ...entries] = queue.entries;
    if (!session || session.archived || !entry || queue.pause) {
      this.readyNextTurns.delete(id);
      return;
    }
    const directory = entry.workingDirectory ?? undefined;
    if (this.runBlocker(directory, id)) return;
    const message = this.prepareNextTurn(session, entry);
    if (this.nextTurnNeedsProjectTrust(session)) {
      this.pauseNextTurns(id, { kind: "blocked", action: "project-trust" });
      return;
    }
    const run = this.beginRun(this.ensureAgent(directory, undefined, id), {
      initialMessage: message,
    });
    void run.catch((error: unknown) => {
      this.pauseNextTurns(id, { kind: "failed" });
      console.warn("下一轮消息的运行异常结束", error);
    });
    store.saveNextTurnQueue(id, { ...queue, entries });
    if (!entries.length) this.readyNextTurns.delete(id);
    this.sendNextTurnQueue(id);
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
    if (this.applyingGitRollback) throw new Error("正在撤销 Git 变更，请稍后重试。");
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
    if (this.applyingGitRollback || this.applyingGitSelection)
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
    const sessionRules = this.sessionRules.get(sessionId) ?? [];
    this.sessionRules.set(sessionId, sessionRules);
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
        this.runs.delete(sessionId);
        if (!completedTask) this.pauseNextTurns(sessionId, { kind: "failed" });
        this.scheduleNextTurns();
        if (this.sessionId === sessionId) this.cachedAgent = sessionAgent;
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
    this.runs.set(sessionId, {
      run,
      agent: sessionAgent,
      workspace: workspaceRoot(environment.workingDirectory),
    });
    if (this.cachedAgent?.sessionId === sessionId) this.cachedAgent = undefined;
    return run.start();
  }

  abort(ref: RunRef): void {
    const run = this.selectedRun(ref);
    if (!run) return;
    this.pauseNextTurns(ref.sessionId, { kind: "stopped" });
    run.stop();
  }

  stopSubtask(ref: RunRef, callId: string): boolean {
    return this.selectedRun(ref)?.stopSubtask(callId) ?? false;
  }

  async stopForExit(): Promise<void> {
    for (const id of this.readyNextTurns) this.pauseNextTurns(id, { kind: "restart" });
    const results = await Promise.allSettled(
      [...this.runs.values()].map(({ run }) => run.stopForExit()),
    );
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
    }
  }

  private async stopOwnedRun(id: string): Promise<void> {
    this.pauseNextTurns(id, { kind: "stopped" });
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
    for (const id of ids) this.pauseNextTurns(id, { kind: "stopped" });
    store.archiveSessions(archived);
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
      if (this.applyingGitRollback || this.applyingGitSelection)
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
    if (this.deletingSessions.has(id)) return this.getSnapshot();
    this.deletingSessions.add(id);
    try {
      await this.stopOwnedRun(id);
      await this.deps.terminal?.removeComposer(id, true);
      const session = this.deps.store.getMeta(id);
      this.deps.store.remove(id);
      this.sessionRules.delete(id);
      if (this.cachedAgent?.sessionId === id) this.cachedAgent = undefined;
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
    this.sessionRules.delete(id);
    if (this.cachedAgent?.sessionId === id) this.cachedAgent = undefined;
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
    this.gitCommit = undefined;
    this.gitBranchOperation = undefined;
    this.gitBranchPreviewRequest++;
    this.messageRollback = undefined;
    this.worktreePreview = undefined;
    this.workerPreview = undefined;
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
    const live = this.sessionAgent(sessionId);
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
      const saved = this.gitRecord(sessionId, directory);
      if (saved) {
        if (!live) return finishedGitView(saved);
        const current = await captureGitSnapshot(directory, true);
        this.checkComposerId(composerId);
        return this.liveGitView(saved, current);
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

  private liveGitView(saved: SavedGitChanges, current: GitSnapshot): GitChangesView {
    const ended = saved.checkpoint?.snapshot ?? saved.snapshot;
    const previous = finishedGitView(saved);
    const paths = new Set(previous.changes?.map((change) => change.path));
    const original = new Map(
      previous.changes?.map((change) => [change.area + ":" + change.path, change]),
    );
    const view = compareGitSnapshots(undefined, current, "workspace");
    const unchanged = new Set(
      (ended &&
        compareGitSnapshots(ended, current, "finished")
          ?.changes?.filter((change) => change.origin === "existing")
          .map((change) => change.area + ":" + change.path)) ||
        [],
    );
    return {
      phase: "workspace",
      hasHistory: true,
      checkpoint: previous.checkpoint,
      changes:
        view?.changes?.map((change) => {
          const key = change.area + ":" + change.path;
          const recorded = original.get(key);
          const origin =
            unchanged.has(key) && recorded
              ? recorded.origin
              : paths.has(change.path)
                ? "mixed"
                : "existing";
          return { ...change, origin };
        }) ?? null,
    };
  }

  private settleGitRollback(checkpoint: GitTaskCheckpoint, directory: string): GitTaskCheckpoint {
    const operation = checkpoint.pending;
    if (!operation) return checkpoint;
    const current = readGitWorktreeFile(directory, checkpoint.snapshot.root, operation.path);
    const files = checkpoint.files.map((file): GitCheckpointFile => {
      if (file.path !== operation.path) return file;
      if (sameGitFile(current, operation.after))
        return { ...file, after: operation.after, revision: operation.revision };
      return sameGitFile(current, file.after) ? file : { ...file, conflict: "later-edit" };
    });
    return { ...checkpoint, files, pending: undefined };
  }

  private gitRecord(id: string, directory: string | undefined): SavedGitChanges | undefined {
    const saved = this.deps.store.lastGitChanges(id);
    if (!saved || saved.workingDirectory !== (directory ?? null)) return;
    if (!saved.checkpoint?.pending || !directory || this.applyingGitRollback) return saved;
    const checkpoint = this.settleGitRollback(saved.checkpoint, directory);
    const recovered = { ...saved, checkpoint };
    const { messages, checkpoint: running } = this.deps.store.read(id);
    this.deps.store.writeTranscript(id, messages, running, recovered);
    return recovered;
  }

  private selectedGitCheckpoint(
    composerId: string,
    id: string,
    path: string,
  ): {
    saved: SavedGitChanges;
    checkpoint: GitTaskCheckpoint;
    file: GitCheckpointFile;
    directory: string;
  } {
    this.checkComposerId(composerId);
    const directory = this.getWorkingDirectory();
    const saved =
      this.sessionId && directory ? this.gitRecord(this.sessionId, directory) : undefined;
    const checkpoint = saved?.checkpoint;
    const file = checkpoint?.files.find((entry) => entry.path === path);
    if (
      !saved ||
      !directory ||
      !checkpoint ||
      checkpoint.id !== id ||
      !file ||
      this.deps.store.checkpoint(composerId)
    )
      throw new Error("检查点已更新，请重新预览撤销范围。");
    return { saved, checkpoint, file, directory };
  }

  getGitCheckpointDiff(composerId: string, id: string, path: string): GitCheckpointDiff {
    const { checkpoint, file, directory } = this.selectedGitCheckpoint(composerId, id, path);
    return gitCheckpointDiff(directory, checkpoint, file);
  }

  private async gitDiffContext(
    composerId: string,
    request: GitDiffRequest,
  ): Promise<{
    snapshot: GitSnapshot;
    change: NonNullable<GitChangesView["changes"]>[number];
    saved?: SavedGitChanges;
  }> {
    if (request.live) {
      this.checkComposerId(composerId);
      const snapshot = await captureGitSnapshot(this.getWorkingDirectory());
      this.checkComposerId(composerId);
      const change = compareGitSnapshots(undefined, snapshot, "workspace")?.changes?.find(
        ({ area, path }) => request.area === area && request.path === path,
      );
      if (!change) throw new Error("找不到这条文件变更。");
      return { snapshot, change };
    }
    const view = await this.getGitChanges(composerId);
    this.checkComposerId(composerId);
    const change = view?.changes?.find(
      ({ area, path }) => request.area === area && request.path === path,
    );
    if (!change) throw new Error("找不到这条文件变更。");
    const directory = this.getWorkingDirectory();
    const saved =
      this.sessionId && view?.phase === "finished" && !this.currentRun
        ? this.gitRecord(this.sessionId, directory)
        : undefined;
    const snapshot = saved?.checkpoint?.snapshot ?? (await captureGitSnapshot(directory));
    this.checkComposerId(composerId);
    return { snapshot, saved, change };
  }

  async getGitFileDiff(composerId: string, request: GitDiffRequest): Promise<GitFileDiff> {
    const { snapshot, saved, change } = await this.gitDiffContext(composerId, request);
    const directory = this.getWorkingDirectory();
    if (!directory || !snapshot || !("root" in snapshot)) return { diff: null, canOpen: false };
    try {
      const review = request.live ? await readGitSelection(directory, snapshot, change) : undefined;
      const diff = await gitFileDiff(
        directory,
        snapshot,
        change,
        saved?.checkpoint?.files.find(({ path }) => path === change.path)?.after,
        review?.partial?.diff,
        request.live
          ? (source) => this.gitDiffContexts.save(composerId, directory, source)
          : undefined,
      );
      return {
        ...diff,
        revision: review?.revision,
        selectableHunks: review?.partial && diff.diff ? true : undefined,
        patch:
          !diff.diff?.hunks.length && review?.patch.length
            ? displayGitPatch(review.patch)
            : undefined,
      };
    } catch (error) {
      throw gitActionError(error);
    }
  }

  private async readGitComparisonInScope<Result>(
    composerId: string,
    read: (directory: string) => Promise<Result>,
  ): Promise<Result> {
    this.checkComposerId(composerId);
    const directory = this.getWorkingDirectory();
    if (!directory) throw new Error("请先选择工作目录。");
    this.checkWorkspaceAvailable(directory);
    try {
      const result = await read(directory);
      this.checkGitActionSession(composerId, directory);
      this.checkWorkspaceAvailable(directory);
      return result;
    } catch (error) {
      throw gitActionError(error);
    }
  }

  async getGitComparisonOptions(composerId: string): Promise<GitComparisonOptions> {
    return this.readGitComparisonInScope(composerId, readGitComparisonOptions);
  }

  async getGitPatch(composerId: string, request: GitPatchRequest): Promise<string> {
    return this.readGitComparisonInScope(composerId, (directory) =>
      exportGitPatch(directory, request),
    );
  }

  async getGitComparison(
    composerId: string,
    request: GitComparisonRequest,
  ): Promise<GitComparisonView> {
    return this.readGitComparisonInScope(composerId, (directory) =>
      readGitComparison(directory, request),
    );
  }

  async getGitComparisonDiff(
    composerId: string,
    request: GitComparisonDiffRequest,
  ): Promise<GitFileDiff> {
    return this.readGitComparisonInScope(composerId, (directory) =>
      readGitComparisonDiff(directory, request, (source) =>
        this.gitDiffContexts.save(composerId, directory, source),
      ),
    );
  }

  getGitDiffContext(composerId: string, request: GitDiffContextRequest): GitDiffContextPage {
    this.checkComposerId(composerId);
    const directory = this.getWorkingDirectory();
    if (!directory) throw new Error("请先选择工作目录。");
    this.checkWorkspaceAvailable(directory);
    return this.gitDiffContexts.page(composerId, directory, request);
  }

  private gitActionDirectory(composerId: string): string {
    this.checkComposerId(composerId);
    if (this.applyingGitSelection || this.applyingGitRollback)
      throw new Error("正在更新 Git，请稍后重试。");
    const directory = this.getWorkingDirectory();
    if (!directory) throw new Error("请先选择工作目录。");
    this.checkWorkspaceAvailable(directory);
    if (this.currentRun || this.workspaceRuns(directory).length)
      throw new Error("请等待当前工作区的任务结束后再更新 Git。");
    return directory;
  }

  private checkGitActionSession(composerId: string, directory: string): void {
    this.checkComposerId(composerId);
    this.checkWorkingDirectory(directory);
  }

  private async prepareGitBranchAction<Preview>(
    composerId: string,
    prepare: (directory: string) => Promise<{ action: GitBranchAction; preview: Preview }>,
  ): Promise<Preview & { token: string }> {
    const directory = this.gitActionDirectory(composerId);
    const request = ++this.gitBranchPreviewRequest;
    this.gitBranchOperation = undefined;
    try {
      const { action, preview } = await prepare(directory);
      if (
        this.gitActionDirectory(composerId) !== directory ||
        request !== this.gitBranchPreviewRequest
      )
        throw new Error("Git 操作预览已失效，请重新加载。");
      const token = randomUUID();
      this.gitBranchOperation = { ...action, composerId, directory, token };
      return { ...preview, token };
    } catch (error) {
      throw gitActionError(error);
    }
  }

  private async applyGitBranchAction<Kind extends GitBranchAction["kind"], Result>(
    composerId: string,
    token: string,
    kind: Kind,
    apply: (
      directory: string,
      operation: Extract<GitBranchOperation, { kind: Kind }>,
      assertCurrent: () => void,
    ) => Promise<Result>,
  ): Promise<Result> {
    const directory = this.gitActionDirectory(composerId);
    const operation = this.gitBranchOperation;
    if (
      !operation ||
      operation.composerId !== composerId ||
      operation.directory !== directory ||
      operation.token !== token ||
      operation.kind !== kind
    )
      throw new Error("Git 操作预览已失效，请重新加载。");
    this.gitBranchOperation = undefined;
    this.applyingGitSelection = true;
    try {
      return await apply(directory, operation as Extract<GitBranchOperation, { kind: Kind }>, () =>
        this.checkGitActionSession(composerId, directory),
      );
    } catch (error) {
      throw gitActionError(error);
    } finally {
      this.applyingGitSelection = false;
      this.scheduleNextTurns();
    }
  }

  async gitBranches(composerId: string): Promise<GitBranchOptions> {
    return this.prepareGitBranchAction(composerId, async (directory) => {
      const { plan, options } = await readGitBranches(directory);
      return { action: { kind: "branch", plan }, preview: options };
    });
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

  private async managedWorktree(composerId: string, id: string): Promise<ManagedWorktree> {
    const root = await this.worktreeProject(composerId);
    const worktree = this.deps.store
      .projectWorktrees(root)
      .find((record) => record.id === id && !record.removed);
    const { worktreesDir } = this.deps;
    if (
      !worktree ||
      !worktreesDir ||
      !existsSync(worktreesDir) ||
      relative(realpathSync.native(worktreesDir), worktree.directory) !== worktree.id
    )
      throw new Error(WORKTREE_UNAVAILABLE);
    return worktree;
  }

  async gitWorktrees(composerId: string): Promise<GitWorktreeOptions> {
    try {
      const root = await this.worktreeProject(composerId);
      return await readWorktreeOptions(
        root,
        this.deps.store.projectWorktrees(root).filter(({ removed }) => !removed),
      );
    } catch (error) {
      throw gitActionError(error);
    }
  }

  private workerParent(id: string): SessionMeta & { workingDirectory: string } {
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
    return { ...parent, workingDirectory: parent.workingDirectory };
  }

  private validateWorkerAttachment(
    parent: SessionMeta,
    worker: SessionMeta,
    tree: ManagedWorktree,
  ): void {
    const links = this.deps.store.workerLinks();
    const parents = new Map(links.map((link) => [link.workerSessionId, link.parentSessionId]));
    if (parents.has(worker.id) || workerWouldCycle(parents, parent.id, worker.id))
      throw new Error("此会话已有父会话或会形成循环关联。");
    if (
      worker.archived ||
      worker.standalone ||
      this.deletingSessions.has(worker.id) ||
      !worker.workingDirectory ||
      worker.workingDirectory !== tree.directory ||
      tree.directory === parent.workingDirectory
    )
      throw new Error("请选择同一项目下位于其他工作树的会话。");
  }

  private workerConflicts(tree: ManagedWorktree, exclude?: string): SessionMeta[] {
    return this.deps.store
      .list()
      .filter(
        (meta) =>
          meta.id !== exclude &&
          !meta.archived &&
          (meta.workingDirectory === tree.directory ||
            (meta.worktree?.projectDirectory === tree.projectDirectory &&
              meta.worktree.branch === tree.branch)),
      );
  }

  async workerCandidates(id: string): Promise<SessionMeta[]> {
    const parent = this.workerParent(id);
    const root = await this.worktreeProject(id);
    const candidates = this.deps.store.list().filter((worker) => {
      const tree = worker.worktree;
      if (!tree || tree.removed || tree.projectDirectory !== root) return false;
      try {
        this.validateWorkerAttachment(parent, worker, tree);
        return true;
      } catch {
        return false;
      }
    });
    this.workerParent(id);
    return candidates;
  }

  async previewWorker(id: string, input: WorkerSessionRequest): Promise<WorkerSessionPreview> {
    const parent = this.workerParent(id);
    const assignment = input.assignment.trim();
    if (!assignment || assignment.length > WORKER_ASSIGNMENT_LIMIT)
      throw new Error("请输入有效的工作分工。");
    const request = { ...input, assignment };
    const { store, worktreesDir } = this.deps;
    const root = await this.worktreeProject(id);
    let tree: ManagedWorktree;
    let conflictingSessions: SessionMeta[];
    let blocked: WorkerSessionPreview["blocked"];
    if (request.kind === "create") {
      if (!worktreesDir) throw new Error(WORKTREE_UNAVAILABLE);
      tree = await planNewWorktree(root, worktreesDir, request.worktree);
      const options = await readWorktreeOptions(root, store.projectWorktrees(root));
      conflictingSessions = this.workerConflicts(tree);
      if (options.branches.some(({ name }) => name === tree.branch)) blocked = "branch-exists";
      else if (conflictingSessions.length) blocked = "worktree-conflict";
    } else {
      const worker = store.getMeta(request.workerSessionId);
      const found = store.worktreeAt(worker?.workingDirectory);
      if (!worker || !found || found.projectDirectory !== root)
        throw new Error("请选择同一项目下位于其他工作树的会话。");
      tree = await this.managedWorktree(id, found.id);
      this.validateWorkerAttachment(parent, worker, tree);
      await checkWorkerWorktree(tree);
      conflictingSessions = this.workerConflicts(tree, worker.id);
      if (
        store
          .workerLinks()
          .some((link) => link.worktreeId === tree.id && store.getMeta(link.workerSessionId))
      )
        blocked = "worktree-conflict";
    }
    this.workerParent(id);
    this.checkWorkingDirectory(parent.workingDirectory);
    const preview = { token: randomUUID(), request, worktree: tree, conflictingSessions, blocked };
    this.workerPreview = { parentSessionId: id, parentDirectory: parent.workingDirectory, preview };
    return preview;
  }

  async confirmWorker(id: string, token: string): Promise<WorkerSessionLink> {
    const parent = this.workerParent(id);
    const state = this.workerPreview;
    const stale = "工作会话预览已失效，请重新预览。";
    if (
      state?.parentSessionId !== id ||
      state.parentDirectory !== parent.workingDirectory ||
      state.preview.token !== token ||
      state.preview.blocked
    )
      throw new Error(stale);
    if (this.applyingGitSelection || this.applyingGitRollback)
      throw new Error("正在更新 Git，请稍后重试。");
    this.workerPreview = undefined;
    this.applyingGitSelection = true;
    const { store } = this.deps;
    const { worktree: tree, request } = state.preview;
    try {
      if ((await this.worktreeProject(id)) !== tree.projectDirectory) throw new Error(stale);
      if (request.kind === "attach") {
        const current = await this.managedWorktree(id, tree.id);
        if (!isDeepStrictEqual(current, tree)) throw new Error(stale);
        await checkWorkerWorktree(tree);
        this.workerParent(id);
        const worker = store.getMeta(request.workerSessionId);
        if (!worker) throw new Error(stale);
        this.validateWorkerAttachment(parent, worker, tree);
        const link = workerLink(parent, worker, tree, request.assignment);
        store.associateWorker(link);
        this.sendSessions();
        return { ...link, worktreeState: "available" };
      }

      const options = await readWorktreeOptions(
        tree.projectDirectory,
        store.projectWorktrees(tree.projectDirectory),
      );
      if (
        options.branches.some(({ name }) => name === tree.branch) ||
        this.workerConflicts(tree).length
      )
        throw new Error(stale);
      this.workerParent(id);
      store.saveWorktree(tree);
      let created = false;
      let link;
      try {
        await createGitWorktree(tree);
        created = true;
        await checkWorkerWorktree(tree);
        this.workerParent(id);
        this.checkWorkingDirectory(parent.workingDirectory);
        const now = Date.now();
        const worker = {
          id: randomUUID(),
          title: "新会话",
          workingDirectory: tree.directory,
          createdAt: now,
          updatedAt: now,
        };
        link = workerLink(parent, worker, tree, request.assignment);
        store.associateWorker(link, worker);
      } catch (error) {
        if ((!created && !existsSync(tree.directory)) || (await rollBackWorkerWorktree(tree)))
          store.forgetWorktree(tree.id);
        throw error;
      }
      this.sendSessions();
      return { ...link, worktreeState: "available" };
    } catch (error) {
      throw gitActionError(error);
    } finally {
      this.applyingGitSelection = false;
      this.scheduleNextTurns();
    }
  }

  async workerLinks(): Promise<WorkerSessionLink[]> {
    const { store } = this.deps;
    const states = new Map<string, Promise<WorkerSessionLink["worktreeState"]>>();
    const links = store.workerLinks();
    const results: WorkerSessionLink[] = [];
    for (let start = 0; start < links.length; start += MAX_CONCURRENT_WORKTREE_PROBES) {
      const batch = links.slice(start, start + MAX_CONCURRENT_WORKTREE_PROBES);
      results.push(
        ...(await Promise.all(
          batch.map(async (link) => {
            const worktreeState = states.get(link.worktreeId) ?? workerWorktreeState(store, link);
            states.set(link.worktreeId, worktreeState);
            return {
              ...link,
              parentTitle: store.getMeta(link.parentSessionId)?.title ?? link.parentTitle,
              workerTitle: store.getMeta(link.workerSessionId)?.title ?? link.workerTitle,
              worktreeState: await worktreeState,
            };
          }),
        )),
      );
    }
    return results;
  }

  saveWorkerHandoff(id: string, note: string): void {
    this.checkComposerId(id);
    const text = note.trim();
    if (text.length > WORKER_HANDOFF_LIMIT) throw new Error("交接说明过长，请缩短后重试。");
    this.deps.store.saveWorkerHandoff(id, text);
    this.sendSessions();
  }

  async workerEvidence(
    id: string,
    linkId: string,
    verification: Pick<VerificationManager, "state">,
  ): Promise<WorkerSessionEvidence> {
    const { store } = this.deps;
    const link = store
      .workerLinks()
      .find(
        (entry) =>
          entry.id === linkId && (entry.parentSessionId === id || entry.workerSessionId === id),
      );
    if (!link) throw new Error("找不到该工作会话关联。");
    const worker = store.getMeta(link.workerSessionId);
    if (!worker) return { files: [] };
    const saved = store
      .messageHistory(worker.id)
      .tasks.findLast((task) => task.workingDirectory === link.workingDirectory);
    const files =
      saved?.workspace.kind === "git" &&
      sameProjectPath(saved.workspace.snapshot.root, link.workingDirectory)
        ? saved.workspace.files.flatMap(({ path, before, after }) =>
            before !== undefined && after !== undefined && !sameGitFile(before, after)
              ? [{ path }]
              : [],
          )
        : [];
    const { runs } = await verification.state(worker.id, null);
    const summary = runs.find(
      (run) => run.sessionId === worker.id && run.workingDirectory === link.workingDirectory,
    );
    let hash = worker.goals
      ?.flatMap(({ commits }) => commits ?? [])
      .findLast(({ taskId }) => taskId === saved?.task.taskId)?.hash;
    if (!hash && (await workerWorktreeState(store, link)) === "available") {
      hash = await readGit(link.workingDirectory, [
        "rev-list",
        "-1",
        `${link.baseCommit}..refs/heads/${link.branch}`,
      ]).then(
        (value) => value.trim() || undefined,
        () => undefined,
      );
    }
    return {
      files,
      verification: summary,
      lastRunResult: worker.lastRunResult,
      ...(hash && { commit: { hash } }),
    };
  }

  async createWorktree(composerId: string, request: GitWorktreeCreate): Promise<Snapshot> {
    const { worktreesDir, store } = this.deps;
    if (!worktreesDir) throw new Error(WORKTREE_UNAVAILABLE);
    const project = await this.worktreeProject(composerId);
    if (this.applyingGitSelection || this.applyingGitRollback)
      throw new Error("正在更新 Git，请稍后重试。");
    this.applyingGitSelection = true;
    try {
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
    } catch (error) {
      throw gitActionError(error);
    } finally {
      this.applyingGitSelection = false;
      this.scheduleNextTurns();
    }
  }

  async openWorktree(composerId: string, id: string): Promise<Snapshot> {
    const worktree = await this.managedWorktree(composerId, id);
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
      const worktree = await this.managedWorktree(composerId, id);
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

  async previewWorktreeArchive(sessionId: string): Promise<GitWorktreeRemainder> {
    const { store } = this.deps;
    const worktree = store.worktreeAt(store.getMeta(sessionId)?.workingDirectory);
    if (!worktree) throw new Error(WORKTREE_UNAVAILABLE);
    try {
      return (await inspectGitWorktree(worktree)).remainder;
    } catch {
      return { worktree, head: "", changes: [], omittedChanges: 0, commits: 0, unavailable: true };
    }
  }

  async applyGitWorktree(
    composerId: string,
    token: string,
    action: GitWorktreeAction,
  ): Promise<void> {
    this.checkComposerId(composerId);
    if (this.applyingGitSelection || this.applyingGitRollback)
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
            this.workspaceRuns(directory).length || this.deps.hasWorkspaceProcesses?.(directory),
        )
      )
        throw new Error("请先停止相关工作区的任务、验证和终端，再重试。");
    };
    checkWorkspaceIdle();
    this.worktreePreview = undefined;
    this.applyingGitSelection = true;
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
    } catch (error) {
      throw gitActionError(error);
    } finally {
      this.worktreeMutation = [];
      this.applyingGitSelection = false;
      this.scheduleNextTurns();
    }
  }

  async switchGitBranch(
    composerId: string,
    token: string,
    request: GitBranchRequest,
  ): Promise<void> {
    await this.applyGitBranchAction(
      composerId,
      token,
      "branch",
      (directory, { plan }, assertCurrent) =>
        switchGitBranch(directory, plan, request, assertCurrent),
    );
    this.gitCommit = undefined;
    this.publishSnapshot();
  }

  async previewGitPush(composerId: string): Promise<GitPushPreview> {
    return this.prepareGitBranchAction(composerId, async (directory) => {
      const { plan, preview } = await previewGitPush(directory);
      return { action: { kind: "push", plan }, preview };
    });
  }

  async pushGit(composerId: string, token: string): Promise<GitPushResult> {
    return this.applyGitBranchAction(
      composerId,
      token,
      "push",
      (directory, { plan }, assertCurrent) => pushGitBranch(directory, plan, assertCurrent),
    );
  }

  async previewGitPullRequest(composerId: string): Promise<GitPullRequestPreview> {
    return this.prepareGitBranchAction(composerId, async (directory) => {
      const latest = this.getSnapshot().messages.findLast((message) => message.role === "user");
      const task =
        (latest && visibleMessageText(latest.parts)) || this.getCurrentSession()?.lastTask?.title;
      const { plan, preview } = await previewGitPullRequest(directory, task);
      return { action: { kind: "pull-request", plan }, preview };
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

  async createGitPullRequest(
    composerId: string,
    token: string,
    draft: GitPullRequestDraft,
  ): Promise<string> {
    return this.applyGitBranchAction(
      composerId,
      token,
      "pull-request",
      (directory, { plan }, assertCurrent) =>
        createGitPullRequest(directory, plan, draft, assertCurrent),
    );
  }

  private async gitActionSnapshot(directory: string): Promise<GitWorktree> {
    const snapshot = await captureGitSnapshot(directory);
    if (!snapshot || !("root" in snapshot)) throw new Error("无法读取 Git 变更");
    return snapshot;
  }

  async stageGit(composerId: string, selection: GitStageSelection): Promise<void> {
    const directory = this.gitActionDirectory(composerId);
    this.applyingGitSelection = true;
    try {
      const snapshot = await this.gitActionSnapshot(directory);
      await stageGitSelection(directory, snapshot, selection, () =>
        this.checkGitActionSession(composerId, directory),
      );
      this.gitCommit = undefined;
    } catch (error) {
      throw gitActionError(error);
    } finally {
      this.applyingGitSelection = false;
      this.scheduleNextTurns();
    }
  }

  async previewGitCommit(
    composerId: string,
    selections: GitPatchSelection[],
  ): Promise<GitCommitPreview> {
    const directory = this.gitActionDirectory(composerId);
    try {
      const snapshot = await this.gitActionSnapshot(directory);
      const { plan, branch, patch } = await previewGitCommit(directory, snapshot, selections);
      if (this.gitActionDirectory(composerId) !== directory)
        throw new Error("Git 变更已更新，请重新查看差异。");
      const token = randomUUID();
      const task = this.deps.store.getMeta(composerId)?.lastTask;
      const goalTaskId =
        task?.goalId && !this.deps.store.checkpoint(composerId) ? task.taskId : undefined;
      this.gitCommit = { composerId, directory, token, plan, goalTaskId };
      return { token, branch, patch };
    } catch (error) {
      throw gitActionError(error);
    }
  }

  async commitGit(composerId: string, token: string, message: string): Promise<GitCommitResult> {
    const directory = this.gitActionDirectory(composerId);
    const operation = this.gitCommit;
    if (
      !operation ||
      operation.composerId !== composerId ||
      operation.token !== token ||
      operation.directory !== directory
    )
      throw new Error("Git 分支或暂存区已变更，请重新预览提交。");
    this.gitCommit = undefined;
    this.applyingGitSelection = true;
    try {
      const snapshot = await this.gitActionSnapshot(directory);
      if (snapshot.root !== operation.plan.root)
        throw new Error("Git 分支或暂存区已变更，请重新预览提交。");
      const result = await applyGitCommit(operation.plan, message, () =>
        this.checkGitActionSession(composerId, directory),
      );
      if (operation.goalTaskId) {
        try {
          if (
            await recordGoalCommit(
              this.deps.store,
              composerId,
              operation.goalTaskId,
              directory,
              snapshot.root,
              result.commit,
            )
          )
            this.sendSessions();
        } catch {
          console.warn("[goal] 无法保留提交证据。");
        }
      }
      return result;
    } catch (error) {
      throw gitActionError(error);
    } finally {
      this.applyingGitSelection = false;
      this.scheduleNextTurns();
    }
  }

  async getGitEditorPath(
    composerId: string,
    request: GitDiffRequest,
    line: number,
  ): Promise<string> {
    const { snapshot } = await this.gitDiffContext(composerId, request);
    const directory = this.getWorkingDirectory();
    if (!directory || !snapshot || !("root" in snapshot)) throw new Error(EDITOR_LINE_UNAVAILABLE);
    const current = readGitWorktreeFile(directory, snapshot.root, request.path);
    if (!current || line > Math.max(1, textLines(current.text).length))
      throw new Error(EDITOR_LINE_UNAVAILABLE);
    return gitFilePath(directory, snapshot.root, request.path);
  }

  async previewGitRollback(
    composerId: string,
    selection: GitRollbackSelection,
  ): Promise<GitRollbackPreview> {
    const { checkpoint, directory, file } = this.selectedGitCheckpoint(
      composerId,
      selection.checkpointId,
      selection.path,
    );
    this.checkRollbackAvailable(directory);
    await verifyGitRollback(directory, checkpoint.snapshot, [file]);
    const current = this.selectedGitCheckpoint(composerId, checkpoint.id, file.path);
    this.checkRollbackAvailable(directory);
    const after = rollbackTarget(directory, current.checkpoint, current.file, selection);
    const token = randomUUID();
    this.gitRollback = {
      token,
      sessionId: composerId,
      checkpointId: checkpoint.id,
      file: current.file,
      after,
    };
    return {
      token,
      path: file.path,
      operation: after ? (file.after ? "modify" : "create") : "delete",
      diff: buildTextDiff(file.after?.text ?? null, after?.text ?? "").diff,
    };
  }

  async applyGitRollback(composerId: string, token: string): Promise<void> {
    this.checkComposerId(composerId);
    this.checkRollbackAvailable(this.getWorkingDirectory());
    const operation = this.gitRollback;
    if (!operation || operation.token !== token || operation.sessionId !== composerId)
      throw new Error("检查点已更新，请重新预览撤销范围。");
    this.gitRollback = undefined;
    this.applyingGitRollback = true;
    try {
      const { checkpoint, file, directory } = this.selectedGitCheckpoint(
        composerId,
        operation.checkpointId,
        operation.file.path,
      );
      if (file.revision !== operation.file.revision || file.after === undefined)
        throw new Error("检查点已更新，请重新预览撤销范围。");
      await verifyGitRollback(directory, checkpoint.snapshot, [file]);
      const { saved } = this.selectedGitCheckpoint(composerId, checkpoint.id, file.path);
      const { messages } = this.deps.store.read(composerId);
      // If the app closes between the file write and transcript update, compare both recorded versions.
      const journal = {
        ...checkpoint,
        pending: { path: file.path, after: operation.after, revision: randomUUID() },
      };
      this.deps.store.writeTranscript(composerId, messages, undefined, {
        ...saved,
        checkpoint: journal,
      });
      try {
        replaceGitWorktreeFile(
          directory,
          checkpoint.snapshot.root,
          file.path,
          file.after,
          operation.after,
        );
      } finally {
        this.deps.store.writeTranscript(composerId, messages, undefined, {
          ...saved,
          checkpoint: this.settleGitRollback(journal, directory),
        });
      }
    } finally {
      this.applyingGitRollback = false;
      this.scheduleNextTurns();
    }
  }

  async previewMessageRollback(
    composerId: string,
    messageId: string,
  ): Promise<MessageRollbackPreview> {
    this.checkComposerId(composerId);
    if (!this.sessionId) throw new Error("找不到该会话。");
    const directory = this.getWorkingDirectory();
    this.checkRollbackAvailable(directory);
    this.gitRecord(composerId, directory);
    const store = this.deps.store;
    let record = store.read(composerId);
    if (record.checkpoint && !record.checkpoint.failure)
      throw new Error("此聊天有未结束的任务。请先继续该任务。");
    const previous = record.messageHistory.rollback;
    if (previous) {
      if (previous.directory !== directory) throw new Error("工作目录已变更，无法完成上一次撤销。");
      this.applyingGitRollback = true;
      try {
        await recoverMessageRollbackFiles(previous);
        store.writeTranscript(
          composerId,
          record.messages,
          record.checkpoint,
          record.gitChanges ?? null,
          record.compactions,
          { tasks: record.messageHistory.tasks },
        );
        record = store.read(composerId);
      } finally {
        this.applyingGitRollback = false;
        this.scheduleNextTurns();
      }
    }
    const plan = await prepareMessageRollback(record, messageId, directory);
    this.checkComposerId(composerId);
    this.checkWorkingDirectory(directory ?? null);
    this.checkRollbackAvailable(directory);
    if (plan.preview.conflicts.length) {
      this.messageRollback = undefined;
      return plan.preview;
    }
    const token = randomUUID();
    this.messageRollback = { token, sessionId: composerId, messageId, revision: plan.revision };
    return { ...plan.preview, token };
  }

  async applyMessageRollback(composerId: string, token: string): Promise<Snapshot> {
    this.checkComposerId(composerId);
    this.checkRollbackAvailable(this.getWorkingDirectory());
    const operation = this.messageRollback;
    if (!operation || operation.token !== token || operation.sessionId !== composerId)
      throw new Error("检查点已更新，请重新预览撤销范围。");
    this.messageRollback = undefined;
    this.applyingGitRollback = true;
    try {
      const store = this.deps.store;
      const record = store.read(composerId);
      const directory = this.getWorkingDirectory();
      const plan = await prepareMessageRollback(record, operation.messageId, directory);
      this.checkComposerId(composerId);
      this.checkWorkingDirectory(directory ?? null);
      if (plan.preview.conflicts.length) throw new Error(plan.preview.conflicts[0].reason);
      if (record.messageHistory.rollback || plan.revision !== operation.revision)
        throw new Error("检查点已更新，请重新预览撤销范围。");
      const { journal } = plan;
      if (journal) {
        store.writeTranscript(
          composerId,
          record.messages,
          record.checkpoint,
          record.gitChanges ?? null,
          record.compactions,
          { ...record.messageHistory, rollback: journal },
        );
      }
      try {
        if (journal) applyMessageRollbackFiles(journal);
        store.finishMessageRollback(composerId, record, plan.endIndex);
      } catch (error) {
        if (journal && store.messageHistory(composerId).rollback) {
          await recoverMessageRollbackFiles(journal);
          store.writeTranscript(
            composerId,
            record.messages,
            record.checkpoint,
            record.gitChanges ?? null,
            record.compactions,
            record.messageHistory,
          );
        }
        throw error;
      }
      if (this.cachedAgent?.sessionId === composerId) this.cachedAgent = undefined;
      return this.publishSnapshot();
    } finally {
      this.applyingGitRollback = false;
      this.scheduleNextTurns();
    }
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
    const checkpoint = this.gitRecord(sessionId, directory)?.checkpoint;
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
    const live = this.sessionAgent(sessionId);
    if (live) {
      live.agent.state.messages = updated;
      live.view.messages = applyMessageEvent(live.view.messages, event);
    }
    this.deps.broadcast({ ...event, sessionId });
  }

  publishSnapshot(navigation?: SessionNavigation): Snapshot {
    const snapshot = this.getSnapshot();
    // Selection and run updates share a channel so a live delta cannot overtake its snapshot.
    this.deps.broadcast({ type: "snapshot", snapshot, navigation });
    return snapshot;
  }

  getSnapshot(): Snapshot {
    const sessions = this.deps.store.list();
    const ownRun = this.currentRun?.run;
    const conflictingRuns = ownRun ? [ownRun] : this.workspaceRuns(this.getWorkingDirectory());
    const view = this.sessionId ? this.sessionAgent(this.sessionId)?.view : undefined;
    const checkpoint =
      !ownRun && this.sessionId ? this.deps.store.checkpoint(this.sessionId) : undefined;
    const settings = toPublicSettings(this.deps.getSettings());
    const selected = this.catalogModel(settings);
    const configured = selected
      ? effectiveModelCapabilities(selected.automatic, selected.overrides)
      : null;
    const storedMessages =
      this.sessionId && (!view || checkpoint) ? this.deps.store.load(this.sessionId) : [];
    const compactions = this.sessionId ? this.deps.store.compactions(this.sessionId) : [];
    return {
      sessionId: this.sessionId,
      composerId: this.composerId,
      composerDraft: this.sessionId
        ? this.deps.store.loadDraft(this.sessionId)
        : this.newChatDraft.draft,
      draftImages: this.deps.store.loadDraftImages(this.composerId),
      draftSettings: this.sessionId ? {} : this.newChatDraft.settings,
      draftWorkingDirectory: this.sessionId ? null : (this.newChatDraft.workingDirectory ?? null),
      draftStandalone: this.sessionId ? undefined : this.newChatDraft.standalone,
      worktree: this.currentWorktree,
      sessions,
      recentProjects: this.deps.store.listRecentProjects(sessions),
      messages:
        view && !checkpoint
          ? view.messages
          : this.sessionId
            ? toUiMessages(
                storedMessages,
                "s",
                undefined,
                compactions,
                this.deps.store.messageHistory(this.sessionId).tasks,
                this.sessionId,
              )
            : [],
      status: ownRun?.state.status ?? "idle",
      activeRuns: [...this.runs.values()].map(({ run }) => run.state),
      workspaceRunIds: conflictingRuns.map(({ state }) => state.runId),
      interruptedRun: this.sessionId
        ? (interruptedRunOf(this.sessionId, checkpoint) ?? null)
        : null,
      failedRun: this.sessionId ? (failedRunOf(this.sessionId, checkpoint) ?? null) : null,
      pendingPermissions: ownRun?.pendingPermissions ?? [],
      pendingProjectTrust: ownRun?.pendingProjectTrust ?? null,
      pendingQuestion: ownRun?.pendingQuestion ?? null,
      error: view?.error ?? null,
      settings,
      sessionStorageUpgrade: this.deps.store.storageUpgrade(),
      usage: view ? { ...view.usage } : transcriptUsage(storedMessages, compactions),
      contextWindow: ownRun && view ? view.contextWindow : (configured?.contextWindow ?? null),
      contextTokens: view
        ? view.contextTokens
        : contextSize(compactedContext(storedMessages, compactions.at(-1))),
      steerCount: ownRun?.steerCount ?? 0,
    };
  }

  private checkRollbackAvailable(directory: string | undefined): void {
    if (this.applyingGitSelection) throw new Error("正在更新 Git，请稍后重试。");
    if (this.currentRun || this.workspaceRuns(directory).length || this.applyingGitRollback)
      throw new Error("请等待当前工作区的操作结束后再撤销。");
  }
}
