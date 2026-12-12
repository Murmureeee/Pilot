// @env browser
import { create } from "zustand";

import type {
  ActiveRun,
  ApprovalMode,
  ComposerDraft,
  ExternalEditor,
  ImageAttachment,
  LogLevel,
  ManagedWorktree,
  MenuAction,
  NewSessionTarget,
  PermissionDecision,
  PlanMode,
  PromptInput,
  PromptTemplate,
  PublicSettings,
  RunBlocker,
  RunRef,
  SessionMeta,
  SessionSettings,
  SessionSettingsInput,
  SettingsChange,
  SettingsInput,
  Snapshot,
  StorageUpgrade,
  TerminalReveal,
  ThinkingLevel,
  ToolRule,
  UiAgentEvent,
} from "@shared/contract";
import type { ProjectTrustDecision } from "@shared/project-config";

import { applyAgentEvent, initialAgentUiState, type AgentUiState } from "../adapters/agent-events";
import { batchStreamEvents } from "../adapters/stream-events";
import { showFeedback, showFeedbackError } from "../lib/feedback";
import { currentLocale } from "../lib/i18n";
import { initialNavState, moveNav, peekNav, pushNav, type NavState } from "../lib/nav";
import type {
  ChatFind,
  MarketplaceTab,
  ProjectSelection,
  QuestionDraft,
  SettingsSection,
} from "../lib/types";

type View = "chat" | "settings";

interface AgentStore extends AgentUiState {
  settings: PublicSettings | null;
  sessionStorageUpgrade?: StorageUpgrade;
  composerId: string | null;
  composerDraft: ComposerDraft;
  draftImages: ImageAttachment[];
  questionDrafts: Record<string, QuestionDraft>;
  setQuestionDraft(requestId: string, draft: QuestionDraft): void;
  draftSettings: SessionSettings;
  draftWorkingDirectory: string | null;
  draftStandalone?: true;
  worktree?: ManagedWorktree;
  worktreeArchiveSession: string | null;
  dismissWorktreeArchive(): void;
  choosingProject: boolean;
  projectError: string | null;
  view: View;
  /** 设置页当前分区（侧栏导航与设置内容共用） */
  settingsSection: SettingsSection;
  settingsFocus: { target?: string } | null;
  marketplaceTab: MarketplaceTab;
  initialized: boolean;
  paletteOpen: boolean;
  chatFind: ChatFind | null;
  nav: NavState;
  setPaletteOpen(open: boolean): void;
  setChatFind(find: ChatFind | null): void;
  setSettingsSection(section: SettingsSection): void;
  openSettings(section?: SettingsSection, target?: string): void;
  openMarketplace(tab?: MarketplaceTab): void;
  setMarketplaceTab(tab: MarketplaceTab): void;
  /** 保存全局人设/自定义指令（"" = 清空） */
  savePersona(text: string): Promise<void>;
  /** 会话级人设覆盖（null = 清除回落全局） */
  setSessionPersona(id: string, persona: string | null): Promise<void>;
  init(): Promise<void>;
  setView(view: View): void;
  revealRequest: number;
  terminalReveal: TerminalReveal | null;
  prompt(
    input: PromptInput,
    workingDirectory: string | null,
    composerId: string,
    nextTurnId?: string,
  ): Promise<boolean | RunBlocker>;
  resumeRun(run: RunRef, compact?: boolean): Promise<void>;
  compactContext(composerId: string): Promise<void>;
  saveDraft(composerId: string, draft: ComposerDraft): Promise<void>;
  saveDraftImages(composerId: string, images: ImageAttachment[]): Promise<void>;
  updateSessionSettings(input: SessionSettingsInput): Promise<void>;
  abort(run: RunRef): void;
  newSession(target?: NewSessionTarget): Promise<void>;
  selectProject(selection?: ProjectSelection): Promise<void>;
  /** record=false 用于前进/后退（不重复入栈） */
  loadSession(
    id: string,
    record?: boolean,
    focus?: boolean,
    feedback?: { title: string; unavailable: string },
  ): Promise<boolean>;
  /** 手动重命名会话（titleCustom 保护，自动标题不再覆盖） */
  renameSession(id: string, title: string): Promise<void>;
  /** 置顶/取消置顶（在当前项目分组内） */
  setSessionPinned(id: string, pinned: boolean): Promise<void>;
  /** 归档/取消归档（归档当前会话回草稿态） */
  setSessionArchived(id: string, archived: boolean): Promise<void>;
  /** 标记/清除未读（打开会话时主进程自动清除） */
  setSessionUnread(id: string, unread: boolean): Promise<void>;
  /** 分叉：复制转录为新会话 */
  forkSession(id: string): Promise<void>;
  /** 会话全文复制到剪贴板 */
  copySession(id: string): Promise<void>;
  exportSessionMarkdown(id: string): Promise<void>;
  /** 删除会话；删除当前会话时回到草稿态 */
  deleteSession(id: string): Promise<void>;
  navBack(): Promise<void>;
  navForward(): Promise<void>;
  saveSettings(input: SettingsInput | SettingsChange): Promise<void>;
  savePromptTemplates(templates: PromptTemplate[]): Promise<void>;
  setLogLevel(level: LogLevel): Promise<void>;
  setNotificationsEnabled(enabled: boolean): Promise<void>;
  setAutoDownloadUpdates(enabled: boolean): Promise<void>;
  saveExternalEditor(editor: ExternalEditor): Promise<ExternalEditor>;
  dismissSettingsRecovery(): Promise<void>;
  retrySettingsRecovery(): Promise<void>;
  saveToolEnvironment(
    input: Pick<SettingsInput, "workingDirectory" | "commandShell">,
  ): Promise<void>;
  respondPermission(run: RunRef, requestId: string, decision: PermissionDecision): Promise<void>;
  respondProjectTrust(
    run: RunRef,
    requestId: string,
    decision: ProjectTrustDecision,
  ): Promise<void>;
  menuAction(action: MenuAction): Promise<void>;
  /** 清空排队中的插话 */
  clearQueue(run: RunRef): void;
  setDefaultApprovalMode(mode: ApprovalMode): Promise<void>;
  setThinkingLevel(level: ThinkingLevel): Promise<void>;
  removeToolRule(rule: ToolRule): Promise<void>;
}

export function selectActiveSession(
  state: Pick<AgentStore, "sessionId" | "sessions">,
): SessionMeta | undefined {
  return state.sessions.find(({ id }) => id === state.sessionId);
}

export function selectApprovalMode(
  state: Pick<AgentStore, "sessionId" | "sessions" | "draftSettings" | "settings">,
): ApprovalMode {
  return selectComposerSettings(state).approvalMode ?? state.settings?.approvalMode ?? "standard";
}

export function selectComposerSettings(
  state: Pick<AgentStore, "sessionId" | "sessions" | "draftSettings">,
): SessionSettings {
  return selectActiveSession(state) ?? state.draftSettings;
}

export function selectPlanReview(
  state: Pick<AgentStore, "sessionId" | "sessions" | "status" | "failedRun" | "interruptedRun">,
): PlanMode | undefined {
  if (state.status !== "idle" || state.failedRun || state.interruptedRun) return undefined;
  const planMode = selectActiveSession(state)?.planMode;
  return planMode?.proposal ? planMode : undefined;
}

export function selectCurrentRun(
  state: Pick<AgentUiState, "sessionId" | "activeRuns">,
): ActiveRun | null {
  return state.activeRuns.find(({ sessionId }) => sessionId === state.sessionId) ?? null;
}

export function selectWorkspaceRun(
  state: Pick<AgentUiState, "sessionId" | "activeRuns" | "workspaceRunIds">,
): ActiveRun | null {
  return (
    selectCurrentRun(state) ??
    state.activeRuns.find(({ runId }) => state.workspaceRunIds.includes(runId)) ??
    null
  );
}

export function selectProjectDirectory(
  state: Pick<AgentStore, "sessionId" | "draftWorkingDirectory" | "sessions">,
): string | null {
  if (state.sessionId) {
    const session = selectActiveSession(state);
    return session?.standalone ? null : (session?.workingDirectory ?? null);
  }
  return state.draftWorkingDirectory;
}

export function selectProjectGroup(
  state: Pick<AgentStore, "sessionId" | "draftWorkingDirectory" | "sessions" | "worktree">,
): string | null {
  return state.worktree?.projectDirectory ?? selectProjectDirectory(state);
}

export function selectComposerProjectModel(state: AgentStore): SessionMeta["model"] {
  if (selectActiveSession(state)?.scheduled) return undefined;
  const project = selectProjectGroup(state);
  return project ? state.settings?.projectModels?.[project] : undefined;
}

export function selectProjectBinding(state: AgentStore): string | undefined {
  if (selectProjectDirectory(state)) return undefined;
  const hasDraft =
    state.composerDraft.length ||
    state.draftImages.length ||
    Object.values(state.draftSettings).some(Boolean);
  return state.sessionId || (hasDraft ? (state.composerId ?? undefined) : undefined);
}

export function selectWorkingDirectory(
  state: Pick<
    AgentStore,
    | "sessionId"
    | "draftWorkingDirectory"
    | "sessions"
    | "settings"
    | "activeRuns"
    | "interruptedRun"
    | "failedRun"
  >,
): string | null {
  const run = selectCurrentRun(state);
  if (run) return run.workingDirectory;
  const session = selectActiveSession(state);
  const savedRun = state.interruptedRun ?? state.failedRun;
  if (
    savedRun?.sessionId === state.sessionId &&
    !(savedRun.workingDirectory && session?.relocatedFrom?.includes(savedRun.workingDirectory))
  )
    return savedRun.workingDirectory;
  const directory = state.sessionId ? session?.workingDirectory : state.draftWorkingDirectory;
  return directory ?? state.settings?.workingDirectory ?? null;
}

function sessionSnapshot(
  snapshot: Snapshot,
  current: Pick<AgentStore, "composerId" | "composerDraft" | "draftImages">,
  keepDraft = true,
): AgentUiState &
  Pick<
    AgentStore,
    | "draftWorkingDirectory"
    | "draftStandalone"
    | "worktree"
    | "draftSettings"
    | "composerId"
    | "composerDraft"
    | "draftImages"
    | "settings"
    | "sessionStorageUpgrade"
  > {
  return {
    sessionId: snapshot.sessionId,
    composerId: snapshot.composerId,
    composerDraft:
      keepDraft && snapshot.composerId === current.composerId
        ? current.composerDraft
        : snapshot.composerDraft,
    draftImages:
      keepDraft && snapshot.composerId === current.composerId
        ? current.draftImages
        : snapshot.draftImages,
    draftSettings: snapshot.draftSettings,
    draftWorkingDirectory: snapshot.draftWorkingDirectory,
    draftStandalone: snapshot.draftStandalone,
    worktree: snapshot.worktree,
    sessions: snapshot.sessions,
    recentProjects: snapshot.recentProjects,
    messages: snapshot.messages,
    streamingLayout: undefined,
    status: snapshot.status,
    activeRuns: snapshot.activeRuns,
    workspaceRunIds: snapshot.workspaceRunIds,
    interruptedRun: snapshot.interruptedRun,
    failedRun: snapshot.failedRun,
    settings: snapshot.settings,
    sessionStorageUpgrade: snapshot.sessionStorageUpgrade,
    error: snapshot.error,
    usage: snapshot.usage,
    contextTokens: snapshot.contextTokens,
    contextWindow: snapshot.contextWindow,
    steerCount: snapshot.steerCount,
    pendingPermissions: snapshot.pendingPermissions,
    pendingProjectTrust: snapshot.pendingProjectTrust,
    pendingQuestion: snapshot.pendingQuestion ?? null,
  };
}

function retainQuestionDrafts(
  drafts: Record<string, QuestionDraft>,
  runs: ActiveRun[],
): Record<string, QuestionDraft> {
  const pending = new Set(runs.map((run) => run.questionRequestId));
  return Object.fromEntries(Object.entries(drafts).filter(([id]) => pending.has(id)));
}

export const useAgentStore = create<AgentStore>((set, get) => ({
  ...initialAgentUiState(),
  settings: null,
  composerId: null,
  composerDraft: [],
  draftImages: [],
  questionDrafts: {},
  setQuestionDraft: (requestId, draft) =>
    set((state) =>
      state.pendingQuestion?.requestId === requestId
        ? { questionDrafts: { ...state.questionDrafts, [requestId]: draft } }
        : state,
    ),
  draftSettings: {},
  draftWorkingDirectory: null,
  worktreeArchiveSession: null,
  dismissWorktreeArchive: () => set({ worktreeArchiveSession: null }),
  choosingProject: false,
  projectError: null,
  view: "chat",
  settingsSection: "general",
  settingsFocus: null,
  marketplaceTab: "skills",
  initialized: false,
  paletteOpen: false,
  chatFind: null,
  revealRequest: 0,
  terminalReveal: null,
  nav: initialNavState(),

  setPaletteOpen: (open) => set({ paletteOpen: open }),
  setChatFind: (chatFind) => set({ chatFind }),
  setSettingsSection: (section) => set({ settingsSection: section, settingsFocus: null }),
  openSettings: (section, target) =>
    set((state) => ({
      view: "settings",
      settingsSection: section ?? state.settingsSection,
      settingsFocus: { target },
    })),
  openMarketplace: (tab) =>
    set((state) => ({
      view: "settings",
      settingsSection: "marketplace",
      settingsFocus: null,
      marketplaceTab: tab ?? state.marketplaceTab,
    })),
  setMarketplaceTab: (marketplaceTab) => set({ marketplaceTab }),

  savePersona: async (text) => {
    const s = get().settings;
    if (!s) return;
    const settings = await window.pi.settingsSave({
      kind: "preferences",
      values: { persona: text },
    });
    set({ settings });
  },

  setSessionPersona: async (id, persona) => {
    await window.pi.sessionPersona(id, persona);
  },

  init: async () => {
    if (get().initialized) return;
    set({ initialized: true });
    const publish = (event: UiAgentEvent): void => {
      set((state) => {
        if (event.type === "snapshot") {
          const { snapshot, navigation } = event;
          let nav = state.nav;
          if (navigation === "reset") nav = initialNavState();
          if (
            snapshot.sessionId &&
            (navigation === "record" || navigation === "reveal" || state.composerId === null)
          ) {
            nav = pushNav(nav, snapshot.sessionId);
          }
          return {
            ...sessionSnapshot(snapshot, state, navigation !== "relocated"),
            questionDrafts: retainQuestionDrafts(state.questionDrafts, snapshot.activeRuns),
            chatFind: state.chatFind?.sessionId === snapshot.sessionId ? state.chatFind : null,
            nav,
            projectError: null,
            ...(navigation === "reveal"
              ? {
                  view: "chat",
                  paletteOpen: false,
                  revealRequest: state.revealRequest + 1,
                  terminalReveal: null,
                }
              : {}),
          };
        }
        if (event.type === "terminal_reveal") {
          if (
            state.composerId !== event.request.composerId ||
            selectWorkingDirectory(state) !== event.request.workingDirectory
          )
            return state;
          return { terminalReveal: event.request, revealRequest: state.revealRequest + 1 };
        }
        const next = applyAgentEvent(state, event);
        if (
          event.type === "question_resolved" &&
          Object.hasOwn(state.questionDrafts, event.requestId)
        ) {
          const { [event.requestId]: _resolved, ...questionDrafts } = state.questionDrafts;
          return { ...next, questionDrafts };
        }
        if (
          event.type === "status" &&
          next.activeRuns !== state.activeRuns &&
          Object.keys(state.questionDrafts).length
        )
          return {
            ...next,
            questionDrafts: retainQuestionDrafts(state.questionDrafts, next.activeRuns),
          };
        return event.type === "sessions" && next.sessionId && next.sessionId !== state.sessionId
          ? { ...next, nav: pushNav(state.nav, next.sessionId) }
          : next;
      });
    };
    window.pi.onAgentEvent(batchStreamEvents(publish, window));
    await window.pi.getSnapshot();
  },

  setView: (view) => set({ view, settingsFocus: null }),

  prompt: async (input, workingDirectory, composerId, nextTurnId) => {
    const { composerDraft, draftImages } = get();
    if (nextTurnId) await window.pi.queueNextTurn(composerId, nextTurnId, input, workingDirectory);
    else {
      const blockedBy = await window.pi.agentPrompt(input, workingDirectory, composerId);
      if (blockedBy) return blockedBy;
    }
    const current = get();
    if (current.composerId !== composerId) return false;
    const clearText = current.composerDraft === composerDraft;
    set({
      composerDraft: clearText ? [] : current.composerDraft,
      draftImages:
        current.draftImages === draftImages && (!nextTurnId || input.images?.length)
          ? []
          : current.draftImages,
    });
    return clearText;
  },

  resumeRun: async ({ sessionId, runId }, compact) => {
    try {
      await window.pi.agentResume({ sessionId, runId }, compact);
    } catch (cause) {
      const { interruptedRun, failedRun } = get();
      if (interruptedRun?.runId === runId || failedRun?.runId === runId) {
        set({ error: cause instanceof Error ? cause.message : String(cause) });
      }
    }
  },

  compactContext: async (composerId) => {
    try {
      await window.pi.agentCompact(composerId);
    } catch (cause) {
      if (get().composerId === composerId)
        set({ error: cause instanceof Error ? cause.message : String(cause) });
    }
  },

  saveDraft: async (composerId, draft) => {
    if (get().composerId !== composerId) return;
    set({ composerDraft: draft });
    await window.pi.sessionSaveDraft(composerId, draft);
  },

  saveDraftImages: async (composerId, draftImages) => {
    if (get().composerId !== composerId) return;
    const previous = get().draftImages;
    set({ draftImages });
    try {
      await window.pi.sessionSaveDraftImages(composerId, draftImages);
    } catch (error) {
      if (get().composerId === composerId && get().draftImages === draftImages)
        set({ draftImages: previous });
      throw error;
    }
  },

  updateSessionSettings: async (input) => {
    const { composerId } = get();
    if (composerId) await window.pi.sessionUpdateSettings(composerId, input);
  },

  abort: ({ runId, sessionId }) => void window.pi.agentAbort({ runId, sessionId }),

  newSession: async (target) => {
    set({ projectError: null });
    try {
      const snapshot = await window.pi.sessionNew(target);
      if (get().composerId === snapshot.composerId)
        set((state) => ({ revealRequest: state.revealRequest + 1, terminalReveal: null }));
    } catch (error) {
      set({ view: "chat", projectError: error instanceof Error ? error.message : String(error) });
    }
  },

  selectProject: async ({ sessionId, directory, target } = {}) => {
    if (get().choosingProject) return;
    set({ choosingProject: true, projectError: null });
    try {
      const snapshot = directory
        ? await window.pi.sessionUseRecentProject(directory, sessionId)
        : await window.pi.sessionSelectProject(currentLocale(), sessionId, target);
      if (!snapshot) return;
      set({ view: "chat" });
    } catch (error) {
      set({ view: "chat", projectError: error instanceof Error ? error.message : String(error) });
    } finally {
      set({ choosingProject: false });
    }
  },

  loadSession: async (id, record = true, focus = false, feedback) => {
    try {
      const receipt = await window.pi.sessionLoad(id, record);
      if (receipt.sessionId !== id) {
        if (feedback) showFeedbackError(feedback.title, feedback.unavailable);
        return false;
      }
      if (focus && get().sessionId === id)
        set((state) => ({ revealRequest: state.revealRequest + 1, terminalReveal: null }));
      return true;
    } catch (error) {
      showFeedbackError(feedback?.title ?? "无法打开聊天。", error);
      return false;
    }
  },

  navBack: async () => {
    const { nav } = get();
    const id = peekNav(nav, "back");
    if (!id) return;
    if ((await get().loadSession(id, false)) && get().nav === nav) {
      set({ nav: moveNav(nav, "back") });
    }
  },

  navForward: async () => {
    const { nav } = get();
    const id = peekNav(nav, "forward");
    if (!id) return;
    if ((await get().loadSession(id, false)) && get().nav === nav) {
      set({ nav: moveNav(nav, "forward") });
    }
  },

  renameSession: async (id, title) => {
    const sessions = await window.pi.sessionRename(id, title);
    set({ sessions });
  },

  setSessionPinned: async (id, pinned) => {
    const sessions = await window.pi.sessionPin(id, pinned);
    set({ sessions });
  },

  setSessionArchived: async (id, archived) => {
    const worktree = get().sessions.find((session) => session.id === id)?.worktree;
    if (archived && worktree && !worktree.removed) {
      set({ worktreeArchiveSession: id });
      return;
    }
    try {
      await window.pi.sessionArchive(id, archived);
      showFeedback(archived ? "聊天已归档" : "聊天已恢复");
    } catch (error) {
      showFeedbackError("无法更新归档状态。请重试。", error);
    }
  },

  setSessionUnread: async (id, unread) => {
    const sessions = await window.pi.sessionUnread(id, unread);
    set({ sessions });
  },

  forkSession: async (id) => {
    try {
      const sessions = await window.pi.sessionFork(id);
      set({ sessions });
    } catch (error) {
      showFeedbackError("无法分叉聊天。", error);
    }
  },

  /** 会话全文复制到剪贴板（侧栏右键「复制」） */
  copySession: async (id) => {
    try {
      const text = await window.pi.sessionCopy(id);
      if (!text) return;
      await navigator.clipboard.writeText(text);
      showFeedback("已复制聊天全文");
    } catch (error) {
      showFeedbackError("无法复制聊天。请重试。", error);
    }
  },

  exportSessionMarkdown: async (id) => {
    try {
      if (await window.pi.sessionExportMarkdown(id, currentLocale())) showFeedback("已导出聊天");
    } catch (error) {
      showFeedbackError("无法导出聊天。请重试。", error);
    }
  },

  deleteSession: async (id) => {
    try {
      await window.pi.sessionDelete(id);
      showFeedback("聊天已删除");
    } catch (cause) {
      showFeedbackError("无法删除聊天。", cause);
    }
  },

  clearQueue: ({ runId, sessionId }) => void window.pi.clearQueue({ runId, sessionId }),

  saveSettings: async (input) => {
    const settings = await window.pi.settingsSave(input);
    set({ settings });
  },

  savePromptTemplates: async (templates) => {
    const settings = await window.pi.settingsSetPromptTemplates(templates);
    set({ settings });
  },

  setLogLevel: async (logLevel) => {
    await window.pi.settingsSetLogLevel(logLevel);
    set(({ settings }) => (settings ? { settings: { ...settings, logLevel } } : {}));
  },
  setNotificationsEnabled: async (notificationsEnabled) => {
    await window.pi.settingsSetNotificationsEnabled(notificationsEnabled);
    set(({ settings }) => (settings ? { settings: { ...settings, notificationsEnabled } } : {}));
  },
  setAutoDownloadUpdates: async (autoDownloadUpdates) => {
    await window.pi.settingsSetAutoDownloadUpdates(autoDownloadUpdates);
    set(({ settings }) => (settings ? { settings: { ...settings, autoDownloadUpdates } } : {}));
  },
  saveExternalEditor: async (editor) => {
    const externalEditor = await window.pi.settingsSetExternalEditor(editor);
    set(({ settings }) => (settings ? { settings: { ...settings, externalEditor } } : {}));
    return externalEditor;
  },

  dismissSettingsRecovery: async () => {
    const settings = await window.pi.settingsDismissRecovery();
    set({ settings });
  },

  retrySettingsRecovery: async () => {
    const settings = await window.pi.settingsGet();
    set({ settings });
  },

  saveToolEnvironment: async (input) => {
    const current = get().settings;
    if (!current) return;
    const settings = await window.pi.settingsSave({ kind: "preferences", values: input });
    set({ settings });
  },

  respondProjectTrust: async ({ runId, sessionId }, requestId, decision) => {
    if (get().pendingProjectTrust?.requestId !== requestId) return;
    await window.pi.projectTrustRespond({ runId, sessionId }, requestId, decision);
  },

  respondPermission: async ({ runId, sessionId }, requestId, decision) => {
    if (get().pendingPermissions[0]?.requestId !== requestId) return;
    await window.pi.permissionRespond({ runId, sessionId }, requestId, decision);
    if (decision === "global") {
      try {
        const { toolRules } = await window.pi.settingsGet();
        set(({ settings }) => (settings ? { settings: { ...settings, toolRules } } : {}));
      } catch (cause) {
        set({ error: cause instanceof Error ? cause.message : String(cause) });
      }
    }
  },

  menuAction: (action) => window.pi.menuAction(action),

  setDefaultApprovalMode: async (mode) => {
    const s = get().settings;
    if (!s) return;
    const settings = await window.pi.settingsSave({
      kind: "preferences",
      values: { approvalMode: mode },
    });
    set({ settings });
  },

  /** 思考强度滑块：持久化 + 主进程同步到当前 Agent（下一轮请求生效） */
  setThinkingLevel: async (level) => {
    const settings = await window.pi.settingsSetThinkingLevel(level);
    set({ settings });
  },

  removeToolRule: async (rule) => {
    const settings = await window.pi.settingsRevokeToolRule(rule);
    set({ settings });
  },
}));
