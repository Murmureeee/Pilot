// @env node
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { relative } from "node:path";

import type {
  AgentEvent,
  AgentMessage,
  AgentTool,
  AgentToolResult,
  BeforeToolCallContext,
  BeforeToolCallResult,
  StreamFn,
} from "@earendil-works/pi-agent-core";
import { validateToolArguments, type AssistantMessageEvent } from "@earendil-works/pi-ai";

import type {
  ActiveRun,
  AgentRunEvent,
  ApprovalMode,
  GitChangesView,
  HookCommands,
  HookPhase,
  UiPart,
  ModelFailure,
  ModelRetryProgress,
  PermissionDecision,
  PermissionRequest,
  QuestionAnswer,
  QuestionItem,
  QuestionRequest,
  QuestionResponse,
  ScopedProjectInstructionSource,
  SkillMeta,
  ToolRule,
  Snapshot,
  ToolApproval,
  UiUserPart,
  VerificationTask,
} from "@shared/contract";
import type { ProjectTrustDecision, ProjectTrustRequest } from "@shared/project-config";

import {
  ASK_QUESTION_TOOL_NAME,
  QUESTION_RESPONSE_MAX_LENGTH,
  HOOK_LABELS,
  HOOK_TRACE_TOOL,
  RUN_SUBTASK_TOOL_NAME,
  TURN_HOOK_TRACE_TOOL,
} from "../../shared/constants";
import { visibleMessageText } from "../../shared/mentions";
import { applyMessageEvent } from "../../shared/message-events";
import { isWebTool, webSources } from "../../shared/web";
import {
  loadProjectConfig,
  projectMcpServers,
  projectToolRules,
  projectTrustState,
  summarizeProjectConfig,
  trustProject,
} from "../project-config";
import type { PendingProjectTrust, ProjectConfig } from "../project-config/types";
import { sameToolRule } from "../settings/tool-rules";
import { readFileChange } from "../workspace/file-changes";
import { relativeGitPath } from "../workspace/git";
import { captureGitSnapshot, compareGitSnapshots } from "../workspace/git-changes";
import { createGitTaskCheckpoint, describeGitCheckpoint } from "../workspace/git-checkpoint";
import { captureGitCheckpointBase } from "../workspace/git-review-files";
import type {
  GitCheckpointBase,
  GitCommandObservation,
  GitSnapshot,
  RecordedFileChange,
} from "../workspace/types";
import {
  CONTEXT_COMPACTION_RATIO,
  HOOK_TIMEOUT_SEC,
  MEMORY_TOOL_INSTRUCTIONS,
  PLAN_MODE_INSTRUCTIONS,
  PLAN_REVISION_MISSING,
  PROJECT_INSTRUCTIONS_RETRY,
  QUESTION_EXPIRED,
  QUESTION_INTERRUPTED,
  QUESTION_SKIPPED,
  SUBTASK_CANCELLED,
  SUBTASK_INTERRUPTED,
} from "./constants";
import {
  accumulateUsage,
  assistantUsage,
  compactContext,
  compactedContext,
  compactionMarker,
  contextSize,
} from "./context-compaction";
import { previewFileApproval, verifyApprovedFile } from "./file-approval";
import type { McpToolSession } from "./mcp/types";
import { capabilitiesFromModel } from "./model-capabilities";
import { withModelRetry } from "./model-retry";
import { PermissionManager } from "./permissions";
import { ProjectInstructionScopes } from "./project-instructions";
import {
  actionFingerprint,
  approvalForCall,
  completeToolResults,
  failedRunOf,
  interruptedRunOf,
} from "./recovery";
import { messageParts, messageText, toUiMessages } from "./session-store";
import { skillCatalog } from "./skills";
import { finishSubtaskTrace, readSubtaskTrace } from "./subtask-record";
import { isReadOnly, labelOf } from "./tools";
import { createBackgroundTools } from "./tools/background";
import { createBashTool } from "./tools/bash";
import {
  PLAN_TOOL_NAME,
  PROPOSE_MEMORY_TOOL_NAME,
  PROPOSE_PLAN_TOOL_NAME,
} from "./tools/constants";
import { proposeMemoryTool, readMemoryProposal } from "./tools/memory";
import { proposePlanTool, readPlanProposal, readPlanSteps } from "./tools/plan";
import { createQuestionTool } from "./tools/question";
import { createReadSkillTool } from "./tools/read-skill";
import { createSubtaskTool } from "./tools/subtask";
import { createWebTools } from "./tools/web";
import type {
  AgentRunOptions,
  ApprovedToolResult,
  FileApprovalBaseline,
  PermissionDetails,
  PendingQuestion,
  ReferencedUserMessage,
  RunCheckpoint,
  SessionRunSettlement,
  SavedCompaction,
  SavedGitChanges,
  ScopedProjectInstruction,
  SubtaskProgress,
  TimedAssistantMessage,
} from "./types";

export class AgentRun {
  private currentState: ActiveRun;
  private checkpoint: RunCheckpoint;
  private savedMessageCount: number;
  private readonly preparation = new AbortController();
  private readonly completion = Promise.withResolvers<void>();
  private readonly permissions: PermissionManager;
  private readonly approvalMode: ApprovalMode;
  private readonly scheduled: boolean;
  private readonly hookCommands?: HookCommands;
  private pendingHook = Promise.resolve();
  private readonly projectScopes: ProjectInstructionScopes;
  private projectTrust?: PendingProjectTrust;
  private question?: PendingQuestion;
  private projectConfig?: ProjectConfig;
  private projectRules: ToolRule[] = [];
  private mcpSession?: McpToolSession;
  private suppliedScopes: ReadonlySet<string> = new Set();
  private readonly previousActions: ReadonlySet<string>;
  private readonly finishedTools = new Map<string, ApprovedToolResult>();
  private readonly subtaskControllers = new Map<string, AbortController>();
  private readonly previewedFiles = new Map<string, FileApprovalBaseline>();
  private readonly commandObservations: GitCommandObservation[] = [];
  private readonly listedSkills: ReadonlyMap<string, SkillMeta>;
  private readonly selectedSkillIds = new Set<string>();
  private readonly thinkingStarts = new Map<number, number>();
  private thinkingDurations: Record<number, number> = {};
  private turnStartedAt = Date.now();
  private approvalIndex = 0;
  private gitFilesBefore?: GitCheckpointBase;
  private finishedGitChanges?: Promise<GitChangesView | null>;
  private persistError?: unknown;
  private modelFailure?: ModelFailure;
  private result?: SessionRunSettlement["result"];
  private latestCompaction?: SavedCompaction;
  private autoCompactionFailed = false;
  private ownsCheckpoint: boolean;
  private interruptedForExit = false;
  private queuedMessages = 0;
  readonly resumed: boolean;
  readonly gitBaseline: Promise<GitSnapshot>;

  constructor(private readonly deps: AgentRunOptions) {
    const { agent, sessionId, environment, store, initialMessage, clearDraftFor, instructions } =
      deps;
    this.listedSkills = new Map(instructions.skills.map((skill) => [skill.id, skill]));
    const previous = store.checkpoint(sessionId);
    this.projectScopes = new ProjectInstructionScopes(instructions.projectDirectory);
    if (previous && previous.workingDirectory === instructions.projectDirectory)
      this.projectScopes.includeHistory(agent.state.messages.slice(previous.startIndex));
    if (initialMessage) this.projectScopes.includeMessage(initialMessage);
    this.latestCompaction = store.compactions(sessionId).at(-1);
    this.ownsCheckpoint = deps.compaction === undefined;
    const { workingDirectory } = environment;
    const runId = randomUUID();
    const goalId = previous?.task?.goalId ?? deps.goalId;
    const task: VerificationTask = {
      taskId:
        previous?.task?.taskId ??
        previous?.runId ??
        initialMessage?.pilotConfirmedPlan?.taskId ??
        runId,
      agentRunId: runId,
      ...(goalId && { goalId }),
      title:
        previous?.task?.title ??
        (initialMessage
          ? visibleMessageText(messageParts(initialMessage)).trim().slice(0, 100)
          : undefined),
    };

    this.currentState = {
      sessionId,
      runId,
      workingDirectory: workingDirectory ?? null,
      status: "streaming",
      ...(this.planning ? { planning: true } : {}),
      modelCapabilities: capabilitiesFromModel(agent.state.model),
    };
    if (
      initialMessage &&
      !(
        previous &&
        agent.state.messages
          .slice(previous.startIndex)
          .some(
            (message) =>
              message.role === "user" &&
              (message as ReferencedUserMessage).pilotTaskId === task.taskId,
          )
      )
    )
      initialMessage.pilotTaskId = task.taskId;
    this.checkpoint = {
      type: "pilot_run_checkpoint",
      runId,
      workingDirectory: this.state.workingDirectory,
      startIndex: previous?.startIndex ?? agent.state.messages.length,
      pending: initialMessage ? [initialMessage] : [],
      actions: previous?.actions ?? [],
      gitBaseline: previous?.gitBaseline,
      task,
      planApprovalMode: this.planning ? "plan" : deps.approvedPlanMode,
      planRevision: deps.planRevision ?? previous?.planRevision,
    };
    if (this.ownsCheckpoint)
      store.startCheckpoint(sessionId, agent.state.messages, this.checkpoint, deps.settingsOnStart);
    this.savedMessageCount = agent.state.messages.length;
    if (clearDraftFor !== undefined) store.clearDraft(clearDraftFor);
    this.scheduled = store.getMeta(sessionId)?.scheduled === true;
    this.approvalMode = this.scheduled
      ? "read-only"
      : (deps.approvedPlanMode ??
        store.getMeta(sessionId)?.approvalMode ??
        deps.getSettings().approvalMode ??
        "standard");
    const hooks = workingDirectory && deps.getSettings().projectHooks?.[workingDirectory];
    if (
      hooks &&
      !this.planning &&
      this.approvalMode !== "read-only" &&
      instructions.projectDirectory &&
      workingDirectory &&
      relative(instructions.projectDirectory, workingDirectory) === "" &&
      hooks.shell === environment.commandShell
    )
      this.hookCommands = hooks.commands;
    this.permissions = new PermissionManager(
      (request) => {
        this.recordApproval(request.callId, { decision: "interrupted" });
        this.sendStatus("waiting_approval");
        this.send(request);
      },
      () => deps.getSettings().toolRules ?? [],
      (rule) => this.addGlobalRule(rule),
      () => this.approvalMode,
      deps.sessionRules,
      this.planning,
      () => this.projectRules,
    );
    this.previousActions = new Set(previous?.actions);
    this.resumed = previous !== undefined;
    this.gitBaseline = previous
      ? Promise.resolve(
          previous.gitBaseline === undefined ? { unavailable: true } : previous.gitBaseline,
        )
      : deps.compaction?.mode === "manual"
        ? Promise.resolve({ unavailable: true })
        : captureGitSnapshot(workingDirectory);
    deps.view.error = null;
  }

  get state(): ActiveRun {
    return this.currentState;
  }

  get acceptsPrompts(): boolean {
    return this.ownsCheckpoint;
  }

  get planning(): boolean {
    return this.deps.planning;
  }

  instructionSources(): ScopedProjectInstructionSource[] {
    return this.projectScopes.sources();
  }

  get gitChangesAtEnd(): Promise<GitChangesView | null> | undefined {
    return this.finishedGitChanges;
  }

  get steerCount(): number {
    return this.queuedMessages;
  }

  get pendingPermissions(): PermissionRequest[] {
    return this.permissions.listPending();
  }

  get pendingProjectTrust(): ProjectTrustRequest | undefined {
    return this.projectTrust?.request;
  }

  get pendingQuestion(): QuestionRequest | undefined {
    return this.question?.request;
  }

  get projectFingerprint(): string | undefined {
    return this.projectConfig?.fingerprint;
  }

  start(): Promise<void> {
    void this.execute().then(this.completion.resolve, this.completion.reject);
    return this.completion.promise;
  }

  stop(): void {
    this.preparation.abort();
    this.deps.agent.abort();
    this.permissions.abortAll();
    this.finishProjectTrust(undefined, true);
    this.takeQuestion(true)?.reject(new Error(QUESTION_INTERRUPTED));
    this.sendStatus("stopping");
  }

  stopSubtask(callId: string): boolean {
    const controller = this.subtaskControllers.get(callId);
    if (!controller || controller.signal.aborted || this.currentState.status === "stopping")
      return false;
    controller.abort(SUBTASK_CANCELLED);
    return true;
  }

  async stopAndWait(): Promise<void> {
    this.stop();
    await this.completion.promise;
  }

  async stopForExit(): Promise<void> {
    this.interruptedForExit = true;
    await this.stopAndWait();
    if (this.persistError) throw new Error("无法保存任务进度。", { cause: this.persistError });
  }

  respondPermission(requestId: string, decision: PermissionDecision): void {
    const request = this.permissions.respond(requestId, decision);
    if (!request) return;
    const { callId } = request;
    const approval: ToolApproval = {
      decision,
      rule: decision === "session" || decision === "global" ? request.rule : undefined,
    };
    if (decision === "deny") this.previewedFiles.delete(callId);
    this.recordApproval(callId, approval);
    this.send({ type: "permission_resolved", requestId, callId, approval });
    if (!this.permissions.hasPending()) this.sendStatus("streaming");
  }

  private recordApproval(callId: string, approval: ToolApproval): void {
    const approvals = this.checkpoint.approvals?.filter((entry) => entry.callId !== callId) ?? [];
    this.saveCheckpoint({ ...this.checkpoint, approvals: [...approvals, { callId, approval }] });
  }

  respondQuestion(requestId: string, response: QuestionResponse): void {
    const request = this.question?.request;
    if (!request || request.requestId !== requestId || this.preparation.signal.aborted)
      throw new Error(QUESTION_EXPIRED);

    const answerText = (item: QuestionItem, answer: QuestionAnswer): string => {
      if (answer.kind === "skip") return QUESTION_SKIPPED;
      if (answer.kind === "option") {
        const option = item.options.find(({ id }) => id === answer.optionId);
        if (!option) throw new Error("请选择此问题的选项。");
        return option.label;
      }
      const value = answer.text.trim();
      if (!value) throw new Error("请输入回答。");
      if (value.length > QUESTION_RESPONSE_MAX_LENGTH) throw new Error("回答过长。");
      return value;
    };
    const questions = [request, ...(request.followUps ?? [])];
    let text: string;
    if (response.kind === "answers") {
      if (questions.length !== response.answers.length) throw new Error(QUESTION_EXPIRED);
      text = questions
        .map(
          (item, index) =>
            `${index + 1}. ${item.question}\n${answerText(item, response.answers[index])}`,
        )
        .join("\n\n");
    } else {
      if (questions.length > 1 && response.kind !== "skip") throw new Error(QUESTION_EXPIRED);
      text = answerText(request, response);
    }

    const result: AgentToolResult = { content: [{ type: "text", text }], details: {} };
    const completed: ApprovedToolResult = {
      role: "toolResult",
      toolCallId: request.callId,
      toolName: ASK_QUESTION_TOOL_NAME,
      content: result.content,
      details: result.details,
      isError: false,
      timestamp: Date.now(),
    };
    // Persist the result before releasing the tool's wait so an abrupt exit keeps the answer.
    try {
      this.saveCheckpoint(this.checkpoint, completed);
      this.finishedTools.set(request.callId, completed);
    } catch (cause) {
      const error = new Error("无法保存回答。", { cause });
      this.takeQuestion(true)?.reject(error);
      throw error;
    }
    this.takeQuestion()?.resolve(result);
    this.sendStatus("streaming");
  }

  private askQuestion(
    input: Omit<QuestionRequest, "type" | "requestId">,
  ): Promise<AgentToolResult> {
    this.preparation.signal.throwIfAborted();
    if (this.question) throw new Error("A question is already waiting for an answer.");
    const request: QuestionRequest = {
      type: "question_request",
      requestId: randomUUID(),
      ...input,
    };
    const wait = Promise.withResolvers<AgentToolResult>();
    this.question = { request, resolve: wait.resolve, reject: wait.reject };
    this.sendStatus("waiting_approval");
    this.send(request);
    return wait.promise;
  }

  private takeQuestion(interrupted?: true): PendingQuestion | undefined {
    const pending = this.question;
    if (!pending) return;
    this.question = undefined;
    this.send({
      type: "question_resolved",
      requestId: pending.request.requestId,
      ...(interrupted && { interrupted }),
    });
    return pending;
  }

  respondProjectTrust(requestId: string, decision: ProjectTrustDecision): void {
    const pending = this.projectTrust;
    if (!pending || pending.request.requestId !== requestId || this.preparation.signal.aborted)
      return;
    const { store } = this.deps;
    const { sessionId, runId } = this.state;
    const taskId = this.checkpoint.task?.taskId ?? runId;
    if (decision === "skip") {
      store.recordProjectTrust(sessionId, taskId, "skipped");
      this.deps.onSessionUpdated();
      this.finishProjectTrust();
      return;
    }
    const current = loadProjectConfig(pending.config.directory);
    // A decision applies to the configuration the user saw.
    if (current.fingerprint === pending.config.fingerprint) {
      this.deps.saveSettings(trustProject(this.deps.getSettings(), current));
      store.recordProjectTrust(sessionId, taskId, "trusted");
      this.deps.onSessionUpdated();
    }
    this.finishProjectTrust(current);
  }

  private finishProjectTrust(config?: ProjectConfig, interrupted?: true): void {
    const pending = this.projectTrust;
    if (!pending) return;
    this.projectTrust = undefined;
    this.send({
      type: "project_trust_resolved",
      requestId: pending.request.requestId,
      ...(interrupted && { interrupted }),
    });
    pending.resolve(config);
  }

  private async prepareProject(directory: string): Promise<void> {
    const { signal } = this.preparation;
    const shell = this.deps.environment.commandShell;
    let config: ProjectConfig | undefined = loadProjectConfig(directory);
    let changed = false;
    const { sessionId, runId } = this.state;
    const taskId = this.checkpoint.task?.taskId ?? runId;
    while (config && !signal.aborted) {
      const trust = projectTrustState(this.deps.getSettings(), config);
      if (trust === "not-needed") break;
      if (trust === "trusted") {
        this.projectConfig = config;
        this.projectRules = projectToolRules(config, shell);
        break;
      }
      const decision = Promise.withResolvers<ProjectConfig | undefined>();
      const request: ProjectTrustRequest = {
        ...summarizeProjectConfig(config, shell),
        type: "project_trust_request",
        requestId: randomUUID(),
        taskId,
        trust: changed ? "changed" : trust,
      };
      this.deps.store.recordProjectTrust(sessionId, taskId, "waiting");
      this.projectTrust = { request, config, resolve: decision.resolve };
      this.sendStatus("waiting_approval");
      this.send(request);
      this.deps.onSessionUpdated();
      config = await decision.promise;
      changed = true;
    }
    if (!signal.aborted && changed) this.sendStatus("streaming");
  }

  enqueue(message: ReferencedUserMessage, clearDraftFor?: string): void {
    this.saveCheckpoint({ ...this.checkpoint, pending: [...this.checkpoint.pending, message] });
    this.deps.agent.steer(message);
    if (clearDraftFor !== undefined) this.deps.store.clearDraft(clearDraftFor);
    this.sendQueue();
  }

  clearQueue(): void {
    this.saveCheckpoint({
      ...this.checkpoint,
      pending: this.checkpoint.pending.filter((message) => message === this.deps.initialMessage),
    });
    this.deps.agent.clearAllQueues();
    this.sendQueue();
  }

  private sendQueue(): void {
    this.queuedMessages = this.deps.agent.peekQueuedMessages().length;
    this.send({ type: "queue", steerCount: this.queuedMessages });
  }

  private send(event: AgentRunEvent): void {
    const { view, broadcast } = this.deps;
    view.messages = applyMessageEvent(view.messages, event);
    if (event.type === "error") view.error = event.message;
    const { runId, sessionId } = this.state;
    broadcast({ ...event, run: { runId, sessionId } });
  }

  private sendStatus(status: ActiveRun["status"]): void {
    const { approvalKind: previousKind, questionRequestId: previousQuestion, ...run } = this.state;
    const questionRequestId =
      status === "waiting_approval" ? this.question?.request.requestId : undefined;
    const approvalKind =
      status !== "waiting_approval"
        ? undefined
        : questionRequestId
          ? "question"
          : this.projectTrust
            ? "project_trust"
            : undefined;
    if (
      run.status === status &&
      previousKind === approvalKind &&
      previousQuestion === questionRequestId
    )
      return;
    this.currentState = { ...run, status, approvalKind, questionRequestId };
    this.send({ type: "status", status, approvalKind, questionRequestId });
  }

  private reportModelRetry(retry: ModelRetryProgress | null): void {
    this.currentState = { ...this.state, retry: retry ?? undefined };
    const last = this.deps.view.messages.at(-1);
    const waiting = retry !== null && retry.retryAt !== null;
    const resetReplyId =
      waiting && last?.role === "assistant" && last.streaming ? last.id : undefined;
    if (resetReplyId) {
      this.thinkingStarts.clear();
      this.thinkingDurations = {};
    }
    this.send({ type: "model_retry", retry, resetReplyId });
  }

  private async beforeToolCall(
    context: BeforeToolCallContext,
    signal?: AbortSignal,
  ): Promise<BeforeToolCallResult | undefined> {
    signal?.throwIfAborted();
    const { toolCall, args } = context;
    if (
      toolCall.name === ASK_QUESTION_TOOL_NAME &&
      context.assistantMessage.content.filter(({ type }) => type === "toolCall").length > 1
    )
      return { block: true, reason: "Call ask_question alone in the next response." };
    const { environment } = this.deps;
    const scopes = this.projectScopes.includeTool(toolCall.name, args);
    const action = actionFingerprint(toolCall.name, args, environment.workingDirectory);
    if (action && this.previousActions.has(action)) {
      return {
        block: true,
        reason:
          "This operation was already started before the interruption. Use its saved result or verify its effects in the workspace.",
      };
    }
    if (this.persistError) throw this.persistError;
    // Tool arguments were generated from the preceding request's instructions.
    if (this.isWritableFileTool(toolCall.name) && this.hasNewInstructions(scopes))
      return { block: true, reason: PROJECT_INSTRUCTIONS_RETRY };
    const mcpPolicy = this.mcpSession?.policyOf(toolCall.name);
    const result = await this.permissions.gate(toolCall, args, mcpPolicy, environment, () =>
      this.describePermission(context),
    );
    if (!result?.block && !signal?.aborted) {
      const hook = await this.runHook(
        "beforeTool",
        context.assistantMessage,
        toolCall.name,
        signal,
      );
      signal?.throwIfAborted();
      if (hook === "error")
        return {
          block: true,
          reason:
            "The user's before-tool hook failed. Check the hook trace and wait for the user to correct the hook before retrying this operation.",
        };
      if (action && !this.checkpoint.actions.includes(action)) {
        this.saveCheckpoint({ ...this.checkpoint, actions: [...this.checkpoint.actions, action] });
      }
      if (mcpPolicy?.retryUnknown) this.mcpSession?.approveRetry?.(toolCall.name, toolCall.id);
      this.reportTool("tool_start", toolCall.id, toolCall.name, toolCall.arguments);
    }
    return result;
  }

  private async runHook(
    phase: HookPhase,
    assistant: TimedAssistantMessage,
    toolName?: string,
    signal = this.preparation.signal,
  ): Promise<"success" | "error" | undefined> {
    const command = this.hookCommands?.[phase];
    if (!command || signal.aborted) return;
    const callId = "hook-" + randomUUID();
    const hookName = phase === "afterTurn" ? TURN_HOOK_TRACE_TOOL : HOOK_TRACE_TOOL;
    const step = {
      callId,
      toolName: hookName,
      label: HOOK_LABELS[phase],
      inputSummary: JSON.stringify({ command, tool: toolName }),
    };
    let state: "success" | "error" = "success";
    const run = this.pendingHook.then(async () => {
      if (signal.aborted) return;
      this.send({ type: "tool_start", ...step });
      const started = performance.now();
      let output: string | undefined;
      let error: string | undefined;
      try {
        const tool = createBashTool(this.deps.environment, undefined, {
          PILOT_HOOK_EVENT: phase,
          PILOT_HOOK_TOOL: toolName ?? "",
        });
        const result = await this.observeGitCommand(tool).execute(
          callId,
          { command, timeoutSec: HOOK_TIMEOUT_SEC },
          signal,
        );
        output = resultText(result);
      } catch (cause) {
        state = "error";
        error = cause instanceof Error ? cause.message : String(cause);
      }
      const durationMs = Math.round(performance.now() - started);
      const trace: Extract<UiPart, { type: "tool" }> = {
        type: "tool",
        ...step,
        state,
        output,
        error,
        durationMs,
      };
      assistant.pilotHooks = [...(assistant.pilotHooks ?? []), trace];
      this.send({ type: "tool_end", callId, state, output, error, durationMs });
    });
    this.pendingHook = run.catch(() => {});
    await run;
    return state;
  }

  private isWritableFileTool(name: string): boolean {
    return this.approvalMode !== "read-only" && (name === "write_file" || name === "edit_file");
  }

  private hasNewInstructions(scopes: readonly ScopedProjectInstruction[]): boolean {
    return scopes.some(({ body, directory }) => body && !this.suppliedScopes.has(directory));
  }

  private describePermission({
    assistantMessage,
    toolCall,
    args,
  }: BeforeToolCallContext): PermissionDetails {
    const { agent, environment } = this.deps;
    const { workingDirectory } = environment;
    const index = ++this.approvalIndex;
    const start = assistantMessage.content.findIndex(
      (part) => part.type === "toolCall" && part.id === toolCall.id,
    );
    let total = index;
    if (start >= 0) {
      for (const candidate of assistantMessage.content.slice(start + 1)) {
        if (candidate.type !== "toolCall") continue;
        const tool = agent.state.tools.find(({ name }) => name === candidate.name);
        if (!tool) continue;
        try {
          const prepared = tool.prepareArguments?.(candidate.arguments) ?? candidate.arguments;
          const input: unknown = validateToolArguments(tool, { ...candidate, arguments: prepared });
          const action = actionFingerprint(candidate.name, input, workingDirectory);
          if (action && this.previousActions.has(action)) continue;
          if (
            this.isWritableFileTool(candidate.name) &&
            this.hasNewInstructions(this.projectScopes.includeTool(candidate.name, input))
          )
            continue;
          if (
            this.permissions.needsConfirmation(
              candidate.name,
              input,
              this.mcpSession?.policyOf(candidate.name),
              environment,
            )
          )
            total++;
        } catch {
          // Invalid calls are handled by pi before they reach the permission gate.
        }
      }
    }
    const review = previewFileApproval(toolCall.name, args, workingDirectory);
    if (review?.baseline) this.previewedFiles.set(toolCall.id, review.baseline);
    return { position: { index, total }, file: review?.file };
  }

  private guardApprovedFile(tool: AgentTool): AgentTool {
    return {
      ...tool,
      execute: (id, args, signal, onUpdate) => {
        const baseline = this.previewedFiles.get(id);
        if (baseline) {
          this.previewedFiles.delete(id);
          verifyApprovedFile(baseline, args, this.deps.environment.workingDirectory);
        }
        return tool.execute(id, args, signal, onUpdate);
      },
    };
  }

  private async execute(): Promise<void> {
    const { agent, initialMessage, store, tools, terminal, environment, webRequests } = this.deps;
    const { runId, sessionId } = this.state;
    const run = { runId, sessionId };
    const { signal } = this.preparation;
    const unsubscribe = agent.subscribe((event) => this.onAgentEvent(event));
    agent.beforeToolCall = (context, toolSignal) => this.beforeToolCall(context, toolSignal);
    if (this.hookCommands?.afterTool)
      agent.afterToolCall = async ({ assistantMessage, toolCall }, toolSignal) => {
        await this.runHook("afterTool", assistantMessage, toolCall.name, toolSignal);
        return undefined;
      };
    const streamFunction = agent.streamFunction;
    agent.transformContext = (messages, requestSignal) =>
      this.prepareContext(messages, streamFunction, requestSignal ?? signal);
    agent.streamFunction = withModelRetry(
      streamFunction,
      {
        onRetry: (progress) => this.reportModelRetry(progress),
        onFailure: (failure) => {
          this.modelFailure = failure;
        },
      },
      this.deps.request,
    );
    let started = false;
    try {
      this.deps.onStarted();
      this.deps.broadcast({ type: "run_started", run: this.state });
      this.deps.onSessionUpdated();
      if (initialMessage) this.publishUserMessage(initialMessage);
      const compaction = this.deps.compaction;
      if (compaction) {
        const pending = store.checkpoint(sessionId)?.pending.length ?? 0;
        const messages = agent.state.messages.slice(0, agent.state.messages.length - pending);
        const focus = compaction.mode === "manual" ? compaction.focus : "";
        const changed = await this.compact(messages, streamFunction, signal, true, focus);
        if (compaction.mode === "manual") {
          if (!changed && !signal.aborted) throw new Error("没有足够的较早内容可压缩。");
          return;
        }
        signal.throwIfAborted();
        if (!changed)
          throw new Error("没有足够的较早内容可压缩。请缩短当前请求或换用上下文更大的模型。");
      }
      const gitBaseline = await this.gitBaseline;
      const directory = this.deps.environment.workingDirectory;
      if (!this.resumed && !signal.aborted && directory && gitBaseline && "root" in gitBaseline)
        this.gitFilesBefore = await captureGitCheckpointBase(directory, gitBaseline);
      if (this.checkpoint.gitBaseline === undefined)
        this.saveCheckpoint({ ...this.checkpoint, gitBaseline });
      const projectDirectory = this.deps.instructions.projectDirectory;
      if (
        !this.planning &&
        this.approvalMode !== "read-only" &&
        projectDirectory &&
        !signal.aborted
      )
        await this.prepareProject(projectDirectory);
      // Loading MCP tools can start a stdio server before any tool call is made.
      let externalTools: AgentTool[] = [];
      if (!this.scheduled && !this.planning && !signal.aborted) {
        this.mcpSession = this.deps.mcp.openToolSession(
          directory,
          this.projectConfig ? projectMcpServers(this.projectConfig) : [],
          sessionId,
          {
            has: (key) => store.getMeta(sessionId)?.unresolvedMcpCalls?.includes(key) ?? false,
            mark: (key) => store.setMcpCallUnresolved(sessionId, key, true),
            clear: (key) => store.setMcpCallUnresolved(sessionId, key, false),
          },
          (recovery) => this.send({ type: "task_mcp_failure", recovery }),
        );
        externalTools = await this.mcpSession.tools(signal).catch((error: unknown) => {
          if (signal.aborted) return [];
          throw error;
        });
      }
      if (signal.aborted) {
        if (this.interruptedForExit) return;
        const messages = initialMessage
          ? [...agent.state.messages, initialMessage]
          : agent.state.messages;
        agent.state.messages = messages;
        await this.settle(messages);
        return;
      }
      // pi takes a snapshot of these tool declarations when starting the prompt.
      const available = this.scheduled
        ? tools.filter(({ name }) => name === "read_file" || name === "glob" || name === "grep")
        : this.planning
          ? tools.filter(({ name }) => isReadOnly(name))
          : tools;
      const localTools = available.map((tool) => {
        if (tool.name === "bash") {
          const bash = terminal
            ? createBashTool(environment, (command, toolSignal) => {
                signal.throwIfAborted();
                return terminal.startBackground(
                  run,
                  environment.workingDirectory ?? homedir(),
                  environment.commandShell,
                  command,
                  toolSignal,
                );
              })
            : tool;
          return this.observeGitCommand(bash);
        }
        if (tool.name === "write_file" || tool.name === "edit_file")
          return this.guardApprovedFile(tool);
        return tool;
      });
      if (!this.scheduled && this.planning) localTools.push(proposePlanTool);
      else if (!this.scheduled) {
        localTools.push(proposeMemoryTool);
        if (terminal) localTools.push(...createBackgroundTools(terminal, run));
      }
      if (!this.scheduled) localTools.push(createQuestionTool((input) => this.askQuestion(input)));
      if (!this.scheduled && !this.planning && webRequests)
        localTools.push(...createWebTools(webRequests));
      if (!this.scheduled && directory) {
        localTools.push(
          createSubtaskTool({
            active: this.subtaskControllers,
            parent: agent,
            stream: streamFunction,
            subtaskModel: this.deps.subtaskModel,
            tools,
            projectDirectory,
            workingDirectory: directory,
            signal,
            report: (callId, progress) => this.recordSubtask(callId, progress),
          }),
        );
      }
      if (this.listedSkills.size) {
        localTools.push(
          createReadSkillTool((id) => {
            const skill = this.listedSkills.get(id);
            return skill?.enabled || this.selectedSkillIds.has(id) ? skill : undefined;
          }),
        );
      }
      agent.state.tools = [...localTools, ...externalTools];
      started = true;
      if (initialMessage) await agent.prompt(initialMessage);
      else await agent.continue();
      if (this.interruptedForExit) return;
      if (this.persistError) throw this.persistError;
      const messages = agent.state.messages;
      const last = messages.at(-1);
      const failure =
        last?.role === "assistant" && last.stopReason === "error" && !signal.aborted
          ? (this.modelFailure ?? {
              kind: "other" as const,
              detail: last.errorMessage ?? "模型返回错误",
            })
          : undefined;
      if (
        last?.role === "assistant" &&
        !failure &&
        !signal.aborted &&
        last.stopReason !== "aborted"
      )
        await this.runHook("afterTurn", last, undefined, signal);
      if (this.interruptedForExit) return;
      // Continue from the last user message or tool result when the user retries.
      agent.state.messages = completeToolResults(
        failure ? messages.slice(0, -1) : messages,
        this.checkpoint.approvals,
      );
      await this.settle(agent.state.messages, failure);
    } catch (error) {
      if (started || !signal.aborted) {
        const message = error instanceof Error ? error.message : String(error);
        const checkpoint = this.ownsCheckpoint && store.checkpoint(sessionId);
        if (
          checkpoint &&
          checkpoint.runId === runId &&
          !checkpoint.failure &&
          !signal.aborted &&
          !this.persistError
        ) {
          try {
            const failure = { kind: "other" as const, detail: message };
            if (this.checkpoint.planRevision) await this.settle(agent.state.messages, failure);
            else {
              this.saveCheckpoint({ ...this.checkpoint, failure });
              this.result = "failed";
              store.setRunResult(sessionId, "failed");
            }
          } catch {
            this.send({ type: "error", message });
          }
        } else {
          this.send({ type: "error", message });
        }
      }
    } finally {
      await terminal?.stopRun(run).catch(() => {
        this.send({ type: "error", message: "未能停止后台命令。请在终端页签重试。" });
      });
      if (this.interruptedForExit && this.ownsCheckpoint) {
        try {
          this.saveCheckpoint();
          this.persistError = undefined;
        } catch {
          this.send({ type: "error", message: "无法保存任务进度。" });
        }
      }
      this.permissions.abortAll();
      this.finishProjectTrust(undefined, true);
      this.takeQuestion(true)?.reject(new Error(QUESTION_INTERRUPTED));
      await this.mcpSession?.close();
      this.mcpSession = undefined;
      agent.clearAllQueues();
      unsubscribe();
      agent.beforeToolCall = undefined;
      agent.afterToolCall = undefined;
      agent.transformContext = undefined;
      agent.streamFunction = streamFunction;
      agent.state.tools = tools;
      this.queuedMessages = 0;
      this.deps.onSessionUpdated();
      this.deps.onFinished(
        this.result === "success" && !signal.aborted ? this.checkpoint.task : undefined,
      );
      const checkpoint = store.checkpoint(sessionId);
      this.deps.broadcast({
        type: "status",
        status: "idle",
        run: { runId, sessionId },
        result: this.result,
        interruptedRun: interruptedRunOf(sessionId, checkpoint),
        failedRun: failedRunOf(sessionId, checkpoint),
        modelProviderId: this.result === "failed" ? this.deps.modelProviderId : undefined,
      });
    }
  }

  private addGlobalRule(rule: ToolRule): void {
    const settings = this.deps.getSettings();
    const rules = settings.toolRules ?? [];
    if (!rules.some((candidate) => sameToolRule(candidate, rule)))
      this.deps.saveSettings({ ...settings, toolRules: [...rules, rule] });
  }

  private async prepareContext(
    messages: AgentMessage[],
    stream: StreamFn,
    signal: AbortSignal,
  ): Promise<AgentMessage[]> {
    const scoped = this.projectScopes.prompt();
    this.suppliedScopes = scoped.directories;
    const systemPrompt = this.projectSystemPrompt(scoped.text);
    const instructions = this.planning
      ? PLAN_MODE_INSTRUCTIONS + "\n\n" + systemPrompt
      : systemPrompt;
    const prepared = this.prepareRequestMessages(messages, instructions);
    const projected = compactedContext(prepared, this.latestCompaction, messages);
    const { contextWindow } = this.deps.agent.state.model;
    if (
      this.autoCompactionFailed ||
      contextSize(projected) < contextWindow * CONTEXT_COMPACTION_RATIO
    )
      return projected;
    try {
      if (await this.compact(messages, stream, signal, false, "", systemPrompt))
        return compactedContext(prepared, this.latestCompaction, messages);
    } catch {
      signal.throwIfAborted();
      this.autoCompactionFailed = true;
    }
    return projected;
  }

  private async compact(
    messages: AgentMessage[],
    stream: StreamFn,
    signal: AbortSignal,
    force: boolean,
    focus: string,
    systemPrompt = this.projectSystemPrompt(this.projectScopes.prompt().text),
  ): Promise<boolean> {
    signal.throwIfAborted();
    const { agent, store } = this.deps;
    const prepared = this.prepareRequestMessages(messages, systemPrompt);
    this.currentState = { ...this.state, compacting: true };
    this.send({ type: "context_compacting", compacting: true });
    try {
      const compaction = await compactContext({
        messages: prepared,
        original: messages,
        previous: this.latestCompaction,
        model: agent.state.model,
        stream,
        auxiliaryModel: this.deps.auxiliaryModel,
        signal,
        force,
        focus,
        apiKey: await agent.getApiKey?.(agent.state.model.provider),
      });
      signal.throwIfAborted();
      if (!compaction) return false;
      compaction.usageProject = store.projectOf(this.deps.instructions.projectDirectory) ?? null;
      if (this.deps.compaction?.mode === "retry" && !this.ownsCheckpoint) {
        // Commit the smaller context and transfer the saved task in the same write.
        store.addCompaction(
          this.state.sessionId,
          agent.state.messages,
          compaction,
          this.checkpoint,
        );
        this.ownsCheckpoint = true;
        store.setRunResult(this.state.sessionId, "interrupted");
      } else {
        store.addCompaction(this.state.sessionId, messages, compaction);
      }
      this.savedMessageCount = agent.state.messages.length;
      this.latestCompaction = compaction;
      const contextTokens = contextSize(compactedContext(prepared, compaction, messages));
      this.deps.view.contextTokens = contextTokens;
      if (compaction.usage) this.addUsage(compaction.usage);
      this.send({
        type: "context_compacted",
        compaction: compactionMarker(compaction),
        contextTokens,
      });
      return true;
    } finally {
      this.currentState = { ...this.state, compacting: false };
      this.send({ type: "context_compacting", compacting: false });
    }
  }

  private projectSystemPrompt(scoped: string): string {
    const { appPrompt, contextPrompt } = this.deps.instructions;
    return [appPrompt, this.planning ? "" : MEMORY_TOOL_INSTRUCTIONS, scoped, contextPrompt]
      .filter(Boolean)
      .join("\n\n");
  }

  private addUsage(usage: Snapshot["usage"]): void {
    const view = this.deps.view;
    accumulateUsage(view.usage, usage);
    this.send({
      type: "usage",
      tokens: {
        input: view.usage.input,
        output: view.usage.output,
        cacheRead: view.usage.cacheRead,
        cacheWrite: view.usage.cacheWrite,
      },
      costTotal: view.usage.costTotal,
      contextTokens: view.contextTokens,
      contextWindow: view.contextWindow,
    });
  }

  private recordSubtask(callId: string, { trace, text, usageDelta }: SubtaskProgress): void {
    // A started subtask can already have incurred usage even if the app exits before its conclusion.
    const running = trace.status === "running";
    const progress: ApprovedToolResult = {
      role: "toolResult",
      toolCallId: callId,
      toolName: RUN_SUBTASK_TOOL_NAME,
      content: [{ type: "text", text: text ?? SUBTASK_INTERRUPTED }],
      details: {
        pilotSubtask: running
          ? finishSubtaskTrace(trace, "interrupted", SUBTASK_INTERRUPTED)
          : trace,
      },
      timestamp: Date.now(),
      isError: trace.status !== "success",
    };
    this.finishedTools.set(callId, progress);
    this.saveCheckpoint(this.checkpoint, progress);
    this.send({ type: "subtask_progress", callId, trace });
    if (usageDelta) this.addUsage(usageDelta);
  }

  private prepareRequestMessages(messages: AgentMessage[], systemPrompt: string): AgentMessage[] {
    this.selectedSkillIds.clear();
    const supportsImages = this.deps.agent.state.model.input.includes("image");
    return messages.map((message, index) => {
      if (index === 0 && message.role === "system") {
        return { ...message, content: systemPrompt };
      }
      if (
        message.role === "toolResult" &&
        (message.toolName === RUN_SUBTASK_TOOL_NAME ||
          readFileChange(message.toolName, message.details))
      ) {
        return { ...message, details: undefined };
      }
      if (message.role !== "user") return message;
      const {
        pilotReference,
        pilotImageNames: _names,
        ...providerMessage
      } = message as ReferencedUserMessage;
      const images = Array.isArray(message.content)
        ? message.content.filter((block) => block.type === "image")
        : [];
      if (!pilotReference && !images.length) return message;
      const content = [messageText(message)].filter(Boolean);
      if (typeof pilotReference?.context === "string") content.push(pilotReference.context);
      if (pilotReference && index >= this.checkpoint.startIndex) {
        const selected = this.collectSelectedSkills(pilotReference.parts ?? []);
        if (selected.length)
          content.push("## Skills selected for this request", skillCatalog(selected));
      }
      if (images.length && !supportsImages)
        content.push("[Image attachment omitted for this text model.]");
      const text = content.join("\n\n");
      return {
        ...providerMessage,
        content:
          images.length && supportsImages
            ? [...(text ? [{ type: "text" as const, text }] : []), ...images]
            : text,
      };
    });
  }

  private collectSelectedSkills(parts: readonly UiUserPart[]): SkillMeta[] {
    const selected: SkillMeta[] = [];
    for (const part of parts) {
      if (part.type !== "mention" || part.kind !== "skill" || this.selectedSkillIds.has(part.id))
        continue;
      const skill = this.listedSkills.get(part.id);
      if (
        !skill ||
        (skill.source !== "installed" && part.workingDirectory !== this.state.workingDirectory)
      )
        continue;
      this.selectedSkillIds.add(part.id);
      if (!skill.enabled) selected.push(skill);
    }
    return selected;
  }

  private reportTool(
    type: "tool_call" | "tool_start",
    callId: string,
    toolName: string,
    args: unknown,
  ): void {
    const message = this.deps.view.messages.at(-1);
    if (toolName === PLAN_TOOL_NAME || message?.role !== "assistant") return;
    if (
      type === "tool_call" &&
      message.parts.some((part) => part.type === "tool" && part.callId === callId)
    )
      return;
    this.send({
      type,
      id: message.id,
      callId,
      toolName,
      label: this.toolLabel(toolName),
      inputSummary: JSON.stringify(args) ?? "{}",
    });
  }

  private finishThinking(id: string, blockIndex: number, text: string): void {
    const startedAt = this.thinkingStarts.get(blockIndex);
    this.thinkingStarts.delete(blockIndex);
    const durationMs =
      startedAt === undefined ? undefined : Math.round(performance.now() - startedAt);
    if (durationMs !== undefined) this.thinkingDurations[blockIndex] = durationMs;
    this.send({ type: "thinking_end", id, blockIndex, text, durationMs });
  }

  private onAssistantUpdate(event: AssistantMessageEvent): void {
    const last = this.deps.view.messages.at(-1);
    if (last?.role !== "assistant") return;
    const { id } = last;
    switch (event.type) {
      case "text_delta":
        this.send({ type: "assistant_delta", id, delta: event.delta });
        break;
      case "thinking_start":
        this.thinkingStarts.set(event.contentIndex, performance.now());
        this.send({ type: "thinking_start", id, blockIndex: event.contentIndex });
        break;
      case "thinking_delta":
        this.send({
          type: "thinking_delta",
          id,
          blockIndex: event.contentIndex,
          delta: event.delta,
        });
        break;
      case "thinking_end":
        this.finishThinking(id, event.contentIndex, event.content);
        break;
      case "toolcall_end":
        this.reportTool(
          "tool_call",
          event.toolCall.id,
          event.toolCall.name,
          event.toolCall.arguments,
        );
        break;
    }
  }

  private publishUserMessage(message: ReferencedUserMessage): void {
    const { pilotConfirmedPlan: confirmedPlan, pilotTaskId: projectTrustTaskId } = message;
    this.send({
      type: "user_message",
      message: {
        id: "s-" + this.deps.view.nextId++,
        role: "user",
        parts: messageParts(message),
        ...(projectTrustTaskId && { projectTrustTaskId }),
        ...(confirmedPlan?.sessionId === this.state.sessionId && { confirmedPlan }),
      },
    });
  }

  private onAgentEvent(event: AgentEvent): void {
    if (event.type === "turn_start") {
      this.turnStartedAt = Date.now();
      return;
    }

    if (event.type === "message_end" && event.message.role === "user") {
      const pending = this.checkpoint.pending.filter((message) => message !== event.message);
      this.saveCheckpoint({ ...this.checkpoint, pending });
      return;
    }

    if (event.type === "message_start") {
      const message = event.message;
      if (message.role === "user") {
        if (message === this.deps.initialMessage) return;
        this.projectScopes.includeMessage(message);
        this.publishUserMessage(message);
      } else if (message.role === "assistant") {
        this.thinkingStarts.clear();
        this.thinkingDurations = {};
        this.approvalIndex = 0;
        this.send({
          type: "assistant_start",
          id: "s-" + this.deps.view.nextId++,
          timing: { runId: this.state.runId, startedAt: this.turnStartedAt },
        });
      }
      return;
    }

    if (event.type === "message_update") {
      this.onAssistantUpdate(event.assistantMessageEvent);
      return;
    }

    if (event.type === "message_end" && event.message.role === "assistant") {
      const assistant: TimedAssistantMessage = event.message;
      const timing = {
        runId: this.state.runId,
        startedAt: this.turnStartedAt,
        endedAt: Math.max(this.turnStartedAt, Date.now()),
      };
      assistant.pilotTiming = timing;
      assistant.pilotUsageId = randomUUID();
      assistant.pilotUsageProject =
        this.deps.store.projectOf(this.deps.instructions.projectDirectory) ?? null;
      if (assistant.usage && assistant.stopReason !== "error") {
        // 上下文占用 = 最近一轮（不是累计）：请求携带的 input/cache + 本轮输出
        const u = assistant.usage;
        this.deps.view.contextTokens = u.input + u.output + u.cacheRead + (u.cacheWrite ?? 0);
        this.addUsage(assistantUsage(u));
      }
      const last = this.deps.view.messages.at(-1);
      if (last?.role === "assistant") {
        for (const blockIndex of this.thinkingStarts.keys()) {
          const block = assistant.content[blockIndex];
          if (block?.type === "thinking") this.finishThinking(last.id, blockIndex, block.thinking);
        }
        if (Object.keys(this.thinkingDurations).length > 0)
          assistant.pilotThinkingDurations = this.thinkingDurations;
        // Save the tool calls before pi asks for approval or starts any of them.
        this.saveCheckpoint();
        this.send({ type: "assistant_end", id: last.id, timing });
      }
      return;
    }

    if (event.type === "tool_execution_start") {
      this.reportTool("tool_call", event.toolCallId, event.toolName, event.args);
      return;
    }

    if (event.type === "tool_execution_update") {
      if (event.toolName === PLAN_TOOL_NAME) return;
      const output = resultText(event.partialResult);
      if (output !== undefined)
        this.send({ type: "tool_update", callId: event.toolCallId, output });
      return;
    }

    if (event.type === "tool_execution_end") {
      // Parallel tools publish completion before pi adds their result messages to the transcript.
      const { approvals } = this.checkpoint;
      const approval = approvalForCall(approvals, event.toolCallId);
      const subtask =
        event.toolName === RUN_SUBTASK_TOOL_NAME
          ? this.finishedTools.get(event.toolCallId)
          : undefined;
      const answered =
        event.toolName === ASK_QUESTION_TOOL_NAME
          ? this.finishedTools.get(event.toolCallId)
          : undefined;
      const completedTool: ApprovedToolResult = answered ?? {
        role: "toolResult",
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        content: subtask?.content ?? event.result.content ?? [],
        details: subtask?.details ?? event.result.details,
        usage: event.result.usage,
        durationMs: event.durationMs,
        isError: event.isError,
        timestamp: Date.now(),
        pilotApproval: approval,
      };
      this.finishedTools.set(event.toolCallId, completedTool);
      const checkpoint = approval
        ? {
            ...this.checkpoint,
            approvals: approvals?.filter(({ callId }) => callId !== event.toolCallId),
          }
        : this.checkpoint;
      if (!answered) this.saveCheckpoint(checkpoint, completedTool);
      if (event.toolName === PLAN_TOOL_NAME) {
        const steps = event.isError ? undefined : readPlanSteps(event.result.details);
        if (steps) this.send({ type: "plan", steps });
        return;
      }
      const output = resultText(completedTool);
      const trace = readSubtaskTrace(subtask?.details);
      if (trace) this.send({ type: "subtask_progress", callId: event.toolCallId, trace });
      this.send({
        type: "tool_end",
        callId: event.toolCallId,
        state: event.isError ? "error" : "success",
        output,
        error: event.isError ? (output ?? "工具执行失败") : undefined,
        durationMs: event.durationMs,
        sources:
          !event.isError && isWebTool(event.toolName)
            ? webSources(event.result.details)
            : undefined,
        memory:
          !event.isError && event.toolName === PROPOSE_MEMORY_TOOL_NAME
            ? readMemoryProposal(event.result.details)
            : undefined,
      });
      return;
    }

    if (event.type === "message_end" && event.message.role === "toolResult") {
      const result: ApprovedToolResult = event.message;
      const completed = this.finishedTools.get(result.toolCallId);
      const approval = completed?.pilotApproval;
      if (approval) result.pilotApproval = approval;
      if (completed && result.toolName === RUN_SUBTASK_TOOL_NAME) {
        result.details = completed.details;
        result.content = completed.content;
      }
      this.finishedTools.delete(event.message.toolCallId);
      const change = readFileChange(event.message.toolName, event.message.details);
      if (change)
        this.send({
          type: "file_change",
          callId: event.message.toolCallId,
          change: change.summary,
        });
      return;
    }

    if (event.type === "turn_end") {
      this.saveCheckpoint();
      this.sendQueue();
      return;
    }
  }

  private saveCheckpoint(checkpoint = this.checkpoint, completedTool?: ApprovedToolResult): void {
    const { agent, store } = this.deps;
    const { sessionId } = this.state;
    const messages = agent.state.messages;
    try {
      if (this.persistError) {
        store.writeTranscript(sessionId, [...messages, ...this.finishedTools.values()], checkpoint);
      } else if (
        messages.length > this.savedMessageCount ||
        checkpoint !== this.checkpoint ||
        completedTool
      ) {
        store.appendCheckpoint(
          sessionId,
          messages.slice(this.savedMessageCount),
          checkpoint,
          completedTool,
        );
      }
      this.savedMessageCount = messages.length;
      this.checkpoint = checkpoint;
    } catch (error) {
      this.persistError = error;
      agent.abort();
      throw error;
    }
  }

  private observeGitCommand(tool: AgentTool): AgentTool {
    return {
      ...tool,
      execute: async (...args) => {
        const directory = this.state.workingDirectory;
        const { terminal } = this.deps;
        if (!this.gitFilesBefore || !directory || terminal?.hasActiveProcesses())
          return tool.execute(...args);
        const activity = terminal?.startedProcesses;
        const before = await captureGitSnapshot(directory);
        args[2]?.throwIfAborted();
        try {
          return await tool.execute(...args);
        } finally {
          const after = await captureGitSnapshot(directory);
          // Concurrent terminal writes cannot be attributed to this command.
          if (terminal?.startedProcesses === activity)
            this.commandObservations.push({ before, after });
        }
      },
    };
  }

  private recordedGitChanges(
    directory: string,
    root: string,
    messages: AgentMessage[],
  ): Map<string, RecordedFileChange[]> {
    const files = new Map<string, RecordedFileChange[]>();
    for (const message of messages) {
      if (message.role !== "toolResult") continue;
      const change = readFileChange(message.toolName, message.details);
      if (!change) continue;
      const path = relativeGitPath(directory, root, change.absolutePath);
      const changes = files.get(path) ?? [];
      changes.push(change);
      files.set(path, changes);
    }
    return files;
  }

  private async settle(messages: AgentMessage[], failure?: ModelFailure): Promise<void> {
    const { runId, sessionId, workingDirectory } = this.state;
    const stopped = this.deps.terminal?.stopRun(this.state) ?? Promise.resolve();
    const reviewed = stopped
      .then(() => captureGitSnapshot(workingDirectory ?? undefined))
      .then(async (current) => {
        const view = compareGitSnapshots(
          this.checkpoint.gitBaseline,
          current,
          "finished",
          this.resumed,
        );
        if (!view) return null;
        const checkpoint =
          workingDirectory && current && "root" in current
            ? await createGitTaskCheckpoint(
                runId,
                workingDirectory,
                this.checkpoint.gitBaseline,
                current,
                this.gitFilesBefore,
                view,
                this.recordedGitChanges(
                  workingDirectory,
                  current.root,
                  messages.slice(this.checkpoint.startIndex),
                ),
                this.commandObservations,
              )
            : undefined;
        return {
          type: "pilot_git_changes" as const,
          workingDirectory,
          view,
          checkpoint,
          snapshot: checkpoint ? undefined : current,
        };
      });
    this.finishedGitChanges = reviewed.then(
      (saved) => (saved ? finishedGitView(saved) : null),
      () => null,
    );
    const changes = await reviewed;
    if (this.interruptedForExit) return;
    const stoppedByUser = this.preparation.signal.aborted;
    const { planRevision } = this.checkpoint;
    const proposal =
      this.planning && !failure && !stoppedByUser ? this.proposedPlan(messages) : undefined;
    const revisionError =
      planRevision && !stoppedByUser && !proposal
        ? (failure?.detail ?? PLAN_REVISION_MISSING)
        : undefined;
    const planMode = revisionError ? this.deps.store.getMeta(sessionId)?.planMode : undefined;
    const settings =
      planMode?.proposal?.id === planRevision?.fromProposalId && planMode
        ? { planMode: { ...planMode, revisionError } }
        : proposal;
    const checkpoint = failure && !planRevision ? { ...this.checkpoint, failure } : undefined;
    const result = failure || revisionError ? "failed" : stoppedByUser ? "stopped" : "success";
    const baseline = this.checkpoint.gitBaseline;
    const git = changes?.checkpoint;
    const workspace =
      git &&
      baseline &&
      "root" in baseline &&
      baseline.root === git.snapshot.root &&
      baseline.head === git.snapshot.head
        ? {
            kind: "git" as const,
            snapshot: { root: git.snapshot.root, head: git.snapshot.head },
            files: git.files,
          }
        : baseline === null && changes === null
          ? { kind: "folder" as const }
          : { kind: "unknown" as const };
    this.deps.store.save(sessionId, messages, checkpoint, changes, {
      task: this.checkpoint.task,
      result,
      messageRange: { startIndex: this.checkpoint.startIndex, workingDirectory, workspace },
      settings,
    });
    this.result = result;
    this.deps.view.messages = toUiMessages(
      messages,
      "s",
      (name) => this.toolLabel(name),
      this.deps.store.compactions(sessionId),
      this.deps.store.messageHistory(sessionId).tasks,
      sessionId,
    );
    this.deps.view.nextId = this.deps.view.messages.filter(({ role }) => role !== "system").length;
    this.send({ type: "messages", messages: this.deps.view.messages });
    const last = messages.at(-1);
    if (last?.role === "assistant" && last.stopReason === "error") {
      this.send({ type: "error", message: last.errorMessage ?? "模型返回错误" });
    }
  }

  private proposedPlan(messages: AgentMessage[]): SessionRunSettlement["settings"] {
    const { runId, sessionId, workingDirectory } = this.state;
    const session = this.deps.store.getMeta(sessionId);
    const planMode = session?.planMode;
    if (!planMode) return undefined;
    const revision = this.checkpoint.planRevision;
    if (revision && planMode.proposal?.id !== revision.fromProposalId) return undefined;
    const lastUser = messages.findLastIndex(({ role }) => role === "user");
    const turn = messages.slice(Math.max(this.checkpoint.startIndex, lastUser + 1));
    const proposal = turn.findLast(
      (message) =>
        message.role === "toolResult" &&
        message.toolName === PROPOSE_PLAN_TOOL_NAME &&
        !message.isError,
    );
    if (proposal?.role !== "toolResult") return undefined;
    const content = readPlanProposal(proposal.details);
    if (!content) return undefined;
    const previous = planMode.proposal;
    return {
      ...(previous && {
        planReviewResults: {
          ...session.planReviewResults,
          [previous.reviewKey ?? previous.id]: "revised",
        },
      }),
      planMode: {
        ...planMode,
        revisionError: undefined,
        proposal: {
          id: runId,
          reviewKey: runId + "/" + proposal.toolCallId,
          ...content,
          workingDirectory,
          revision,
        },
      },
    };
  }

  private toolLabel(name: string): string {
    return this.mcpSession?.policyOf(name)?.label ?? labelOf(name);
  }
}

export function finishedGitView(saved: SavedGitChanges): GitChangesView {
  if (!saved.checkpoint || !saved.checkpoint.files.length) return saved.view;
  const checkpoint = describeGitCheckpoint(saved.checkpoint);
  const reverted = new Set(
    checkpoint.files.filter((file) => file.reverted).map((file) => file.path),
  );
  return {
    ...saved.view,
    checkpoint,
    changes:
      saved.view.changes?.map((change) =>
        change.area !== "staged" && reverted.has(change.path)
          ? { ...change, taskReverted: true }
          : change,
      ) ?? null,
  };
}

/** 从工具结果 / 部分结果提取纯文本 */
function resultText(result: unknown): string | undefined {
  if (!result || typeof result !== "object") return undefined;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return undefined;
  return content
    .map((block) =>
      block && typeof block === "object" && "text" in block
        ? String((block as { text: unknown }).text)
        : "",
    )
    .join("");
}
