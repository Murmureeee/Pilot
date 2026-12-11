// @env browser
import { cn } from "cn";
import {
  Activity,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from "react";

import { BackupRestoreResult } from "@renderer/components/ai/backup-restore-result";
import { ChatHeader } from "@renderer/components/ai/chat-header";
import { CommandPalette } from "@renderer/components/ai/command-palette";
import { FeedbackBar } from "@renderer/components/ai/feedback-bar";
import {
  GitWorktreeDialog,
  WorktreeArchiveDialog,
} from "@renderer/components/ai/git-worktree-dialog";
import { GoalDialog } from "@renderer/components/ai/goal-dialog";
import { PagePreviewPanel } from "@renderer/components/ai/page-preview-panel";
import { ProjectDropTarget } from "@renderer/components/ai/project-drop-target";
import { PromptTemplateDialog } from "@renderer/components/ai/prompt-template-dialog";
import { ReviewChanges } from "@renderer/components/ai/review-changes";
import { ReviewPanel } from "@renderer/components/ai/review-panel";
import { SubagentsPanel } from "@renderer/components/ai/subagents-panel";
import { TopBar } from "@renderer/components/ai/top-bar";
import { VerificationPanel } from "@renderer/components/ai/verification-panel";
import {
  WorkerSessionsDialog,
  type WorkerDestination,
} from "@renderer/components/ai/worker-sessions-dialog";
import { WorkerWorktreeDialog } from "@renderer/components/ai/worker-worktree-dialog";
import { WorkspaceReferencePanel } from "@renderer/components/ai/workspace-reference-panel";
import { useGitReview } from "@renderer/hooks/use-git-review";
import { useGoalEvidence } from "@renderer/hooks/use-goal-evidence";
import { useStopShortcut } from "@renderer/hooks/use-stop-shortcut";
import { useVerificationRuns } from "@renderer/hooks/use-verification-runs";
import {
  openWorkbenchSettings,
  useWorkbenchCommands,
} from "@renderer/hooks/use-workbench-commands";
import {
  REVIEW_PANEL_ID,
  REVIEW_THREE_COLUMN_WIDTH,
  REVIEW_TWO_COLUMN_WIDTH,
} from "@renderer/lib/constants";
import { showFeedbackError } from "@renderer/lib/feedback";
import {
  changesForReply,
  latestFileChangesReply,
  summarizeChanges,
} from "@renderer/lib/file-changes";
import { t, useLocale } from "@renderer/lib/i18n";
import { resolveKeybinding } from "@renderer/lib/keybindings";
import { listPendingActions, pendingActionFocusSelector } from "@renderer/lib/palette";
import {
  loadMarketplaceShortcut,
  loadReviewWidth,
  loadSidebarCollapsed,
  loadSidebarWidth,
  saveMarketplaceShortcut,
  saveReviewWidth,
  saveSidebarCollapsed,
  saveSidebarWidth,
} from "@renderer/lib/preferences";
import { promptParameters } from "@renderer/lib/prompt-templates";
import { reviewLayout } from "@renderer/lib/review-layout";
import { popupOwnsShortcut } from "@renderer/lib/shortcut-overlays";
import { applyTheme, loadTheme, watchSystemTheme } from "@renderer/lib/theme";
import type {
  ComposerAction,
  ComposerShortcut,
  ComposerShortcuts,
  PromptTemplateRequest,
  ReviewTab,
} from "@renderer/lib/types";
import { windowShortcutAction } from "@renderer/lib/window-shortcuts";
import { consumeWorkbenchRestore } from "@renderer/lib/workbench-preferences";
import {
  selectCurrentRun,
  selectPlanReview,
  selectProjectDirectory,
  selectWorkingDirectory,
  useAgentStore,
} from "@renderer/stores/agent";
import { useFileChangesStore } from "@renderer/stores/file-changes";
import { useKeybindingStore } from "@renderer/stores/keybindings";
import {
  activateReview,
  closeReview,
  isFileReviewTab,
  openWorkspaceReference,
  showTerminalRecord,
  showVerificationRun,
  useReviewStore,
} from "@renderer/stores/review";
import { ChatView } from "@renderer/views/ChatView";
import { SettingsView } from "@renderer/views/SettingsView";
import { SidebarPanel } from "@renderer/views/Sidebar";
import { AppRail } from "@renderer/views/sidebar/AppRail";
import { TaskOverview } from "@renderer/views/tasks/TaskOverview";
import type { TaskOverviewRow } from "@renderer/views/tasks/types";
import type { BackupRestoreResult as RestoreResult } from "@shared/backup";
import { LOCALE_DETAILS } from "@shared/constants";
import type { TranscriptLocation } from "@shared/contract";
import type { WorkerSessionLink } from "@shared/workers";

const TerminalPanel = lazy(() => import("@renderer/components/ai/terminal-panel"));

export default function App(): JSX.Element {
  const view = useAgentStore((s) => s.view);
  const revealRequest = useAgentStore((s) => s.revealRequest);
  const terminalReveal = useAgentStore((s) => s.terminalReveal);
  const init = useAgentStore((s) => s.init);
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);
  const sessions = useAgentStore((s) => s.sessions);
  const sessionId = useAgentStore((s) => s.sessionId);
  const composerId = useAgentStore((s) => s.composerId);
  const workingDirectory = useAgentStore(selectWorkingDirectory);
  const projectDirectory = useAgentStore(selectProjectDirectory);
  const worktreeArchiveSession = useAgentStore((state) => state.worktreeArchiveSession);
  const locale = useLocale();
  const setPaletteOpen = useAgentStore((s) => s.setPaletteOpen);
  const [sidebarWidth, setSidebarWidth] = useState(loadSidebarWidth);
  const [marketplaceShortcut, setMarketplaceShortcut] = useState(loadMarketplaceShortcut);
  const changeMarketplaceShortcut = (visible: boolean): void => {
    setMarketplaceShortcut(visible);
    saveMarketplaceShortcut(visible);
  };
  const [collapsed, setCollapsed] = useState(loadSidebarCollapsed);
  const [dragging, setDragging] = useState(false);
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [preferredReviewWidth, setReviewWidth] = useState(loadReviewWidth);
  const [openSidebarScope, setOpenSidebarScope] = useState<string | null>(null);
  const [composerAction, setComposerAction] = useState<ComposerAction | null>(null);
  const [templateRequest, setTemplateRequest] = useState<PromptTemplateRequest | null>(null);
  const [tasksOpen, setTasksOpen] = useState(false);
  const tasksTrigger = useRef<HTMLButtonElement>(null);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const settingsOpener = useRef<HTMLElement | null>(null);
  const workerOpener = useRef<HTMLButtonElement>(null);
  const [workerContext, setWorkerContext] = useState<string>();
  const [workerCreate, setWorkerCreate] = useState<string>();
  const [workerPreview, setWorkerPreview] = useState<{
    owner: string;
    worktree: string;
    activation: number;
  }>();
  const [goalTarget, setGoalTarget] = useState<{
    sessionId: string;
    id: string;
    opener: HTMLElement | null;
  }>();
  const goals = sessions.find(({ id }) => id === sessionId)?.goals;
  const currentGoal = goals?.find(({ status }) => status === "active" || status === "paused");
  const goal =
    goalTarget?.sessionId === sessionId
      ? goals?.find(({ id }) => id === goalTarget?.id)
      : undefined;
  const currentGoalEvidence = useGoalEvidence(view === "chat" ? currentGoal : undefined);
  const otherGoalEvidence = useGoalEvidence(goal?.id === currentGoal?.id ? undefined : goal);
  const goalBusy = useAgentStore((state) =>
    state.activeRuns.some((run) => run.sessionId === state.sessionId),
  );
  const composerShortcuts = useRef<ComposerShortcuts>(null);
  const canEdit = useAgentStore((state) =>
    Boolean(
      state.composerId &&
      !state.pendingPermissions.length &&
      !state.pendingProjectTrust &&
      !state.pendingQuestion &&
      !selectPlanReview(state),
    ),
  );
  const canRecall = useAgentStore(
    (state) =>
      state.composerDraft.length === 0 &&
      state.draftImages.length === 0 &&
      state.messages.some(({ role }) => role === "user"),
  );
  const stoppableRunId = useAgentStore((state) =>
    state.status === "streaming" && state.pendingPermissions.length === 0
      ? (selectCurrentRun(state)?.runId ?? null)
      : null,
  );
  const reviewAttached = useReviewStore(
    (state) =>
      composerId !== null &&
      state.composerId === composerId &&
      state.workingDirectory === workingDirectory,
  );
  const requestedOpen = useReviewStore((state) => state.open);
  const fullWidth = useReviewStore((state) => state.fullWidth);
  const previewTarget = useReviewStore((state) => state.previewTarget);
  const tab = useReviewStore((state) => state.tab);
  const canReview = Boolean(composerId && (workingDirectory || sessionId));
  const reviewOpen = view === "chat" && canReview && reviewAttached && requestedOpen;
  const compactSidebar =
    view === "chat" &&
    (windowWidth < REVIEW_TWO_COLUMN_WIDTH ||
      (reviewOpen && windowWidth < REVIEW_THREE_COLUMN_WIDTH));
  const sidebarScope = compactSidebar ? composerId + ":" + reviewOpen : null;
  if (openSidebarScope !== null && openSidebarScope !== sidebarScope) setOpenSidebarScope(null);
  const sidebarOverlay = sidebarScope !== null && openSidebarScope === sidebarScope;
  const sidebarCollapsed = compactSidebar ? !sidebarOverlay : collapsed;
  const layout = reviewLayout(
    windowWidth,
    sidebarWidth,
    collapsed,
    reviewOpen,
    preferredReviewWidth,
  );
  const reviewCoversChat = reviewAttached && requestedOpen && (layout.overlay || fullWidth);
  const reviewOverlay = reviewOpen && reviewCoversChat;
  const conversationVisible = view === "chat" && !sidebarOverlay && !reviewOverlay;
  const { showHint, press, clear } = useStopShortcut(conversationVisible ? stoppableRunId : null);
  const enabledComposerShortcuts = useMemo<Record<ComposerShortcut, boolean>>(
    () => ({
      "focus-composer": Boolean(composerId),
      "find-chat": sessionId !== null,
      "cycle-approval-mode": canEdit,
      "recall-message": canEdit && canRecall,
      "stop-run": stoppableRunId !== null,
    }),
    [composerId, canEdit, canRecall, sessionId, stoppableRunId],
  );

  const openChatFind = useCallback(
    (query?: string, location?: TranscriptLocation): void => {
      const store = useAgentStore.getState();
      const { sessionId: activeSessionId, chatFind } = store;
      if (!activeSessionId) return;
      store.setView("chat");
      setOpenSidebarScope(null);
      if (reviewCoversChat) useReviewStore.getState().close();
      if (query !== undefined || chatFind?.sessionId !== activeSessionId)
        store.setChatFind({ sessionId: activeSessionId, query: query ?? "", location });
      requestAnimationFrame(() => {
        if (useAgentStore.getState().sessionId !== activeSessionId) return;
        const input = document.querySelector<HTMLInputElement>("[data-chat-find-input]");
        input?.focus({ preventScroll: true });
        if (query === undefined) input?.select();
      });
    },
    [reviewCoversChat],
  );

  const editComposer = useCallback(
    (action: ComposerAction): void => {
      useAgentStore.getState().setView("chat");
      setOpenSidebarScope(null);
      if (reviewCoversChat) useReviewStore.getState().close();
      setComposerAction(action);
    },
    [reviewCoversChat],
  );

  const retrySubtask = useCallback(
    (question: string): void => {
      if (composerId)
        editComposer({
          composerId,
          prompt: t("请重新委派以下只读调研问题：\n{0}", locale, [question]),
        });
    },
    [composerId, editComposer, locale],
  );

  const openCommandReview = (target: ReviewTab): void => {
    const agent = useAgentStore.getState();
    if (!agent.composerId) return;
    const trigger = document.activeElement;
    agent.setView("chat");
    setOpenSidebarScope(null);
    useReviewStore
      .getState()
      .show(agent.composerId, target, trigger instanceof HTMLElement ? trigger : undefined);
  };

  const openTaskSession = async (id: string): Promise<void> => {
    const store = useAgentStore.getState();
    store.setView("chat");
    await store.loadSession(id, true, true);
  };

  const loadWorkerContext = async (id: string): Promise<boolean> => {
    const store = useAgentStore.getState();
    store.setView("chat");
    if (!(await store.loadSession(id)) || useAgentStore.getState().sessionId !== id) return false;
    setOpenSidebarScope(null);
    useReviewStore.getState().close();
    return true;
  };

  const navigateWorker = async (
    link: WorkerSessionLink,
    destination: WorkerDestination,
  ): Promise<void> => {
    const id = destination.type === "merge" ? link.parentSessionId : link.workerSessionId;
    if (!(await loadWorkerContext(id))) return;
    const opener = workerOpener.current;
    if (destination.type === "merge") {
      setWorkerPreview((previous) => ({
        owner: id,
        worktree: link.worktreeId,
        activation: (previous?.activation ?? 0) + 1,
      }));
    } else if (destination.type === "verification" && opener) {
      showVerificationRun(id, destination.runId, opener);
    } else if (destination.type === "file") {
      await openWorkspaceReference(
        { kind: "file", path: destination.path },
        link.workingDirectory,
        opener ?? undefined,
      );
    }
  };

  const openTaskRow = async (
    { sessionId: id, target, recovery, directory }: TaskOverviewRow,
    settings?: true,
  ): Promise<void> => {
    const store = useAgentStore.getState();
    if (settings && recovery?.kind === "model") {
      store.openSettings("providers", recovery.providerId && "provider:" + recovery.providerId);
      return;
    }
    if (recovery?.kind === "mcp" && id && (settings || recovery.reason === "unknown")) {
      if (settings && recovery.scope === "global") {
        store.openSettings("mcp", "mcp-global:" + recovery.serverId);
        return;
      }
      if (!(await loadWorkerContext(id))) return;
      const current = useAgentStore.getState();
      if (selectWorkingDirectory(current) !== directory) {
        document.querySelector<HTMLElement>("main")?.focus();
        showFeedbackError("无法打开任务。", "原工作目录已变更。");
        return;
      }
      if (settings) {
        current.openSettings("mcp", "mcp-project:" + recovery.serverId);
      } else {
        const request = current.pendingPermissions[0];
        const run = selectCurrentRun(current);
        if (
          run &&
          recovery.recoveryId &&
          request?.mcp?.retryUnknown &&
          request.mcp.recoveryId === recovery.recoveryId
        ) {
          editComposer({
            pending: {
              kind: "approval",
              sessionId: id,
              id: run.runId,
              permissionRequestId: request.requestId,
            },
          });
          return;
        }
        document.querySelector<HTMLElement>("main")?.focus();
      }
      return;
    }
    if (target.kind === "notification") {
      await window.pi.revealTaskNotification(target.id);
      return;
    }
    if (!id || target.kind === "schedule") return;
    const pending = target.kind === "agent" ? target.pending : undefined;
    if (
      pending &&
      !listPendingActions(store.sessions, store.activeRuns).some(
        ({ target: current }) =>
          current.sessionId === id && current.kind === pending.kind && current.id === pending.id,
      )
    ) {
      showFeedbackError("无法打开待处理请求。", "该请求已结束。请重新打开「待处理」。");
      return;
    }
    store.setView("chat");
    const focusComposer = target.kind === "agent" && !pending;
    if (!(await store.loadSession(id, true, focusComposer))) return;
    if (useAgentStore.getState().sessionId !== id) return;
    if (pending) editComposer({ pending });
    if (target.kind === "verification" && tasksTrigger.current) {
      setOpenSidebarScope(null);
      showVerificationRun(id, target.runId, tasksTrigger.current);
    }
  };

  const runComposerShortcut = useCallback(
    (shortcut: ComposerShortcut): void => {
      if (!enabledComposerShortcuts[shortcut]) return;
      if (shortcut === "find-chat") {
        openChatFind();
        return;
      }
      const store = useAgentStore.getState();
      if (shortcut === "stop-run") {
        clear();
        const run = selectCurrentRun(store);
        if (run && run.runId === stoppableRunId) store.abort(run);
        return;
      }
      editComposer({ shortcut });
    },
    [clear, editComposer, enabledComposerShortcuts, openChatFind, stoppableRunId],
  );

  useEffect(() => {
    if (!composerAction || !conversationVisible) return;
    const frame = requestAnimationFrame(() => {
      setComposerAction(null);
      if ("pending" in composerAction) {
        const state = useAgentStore.getState();
        if (state.sessionId !== composerAction.pending.sessionId) return;
        const selector = pendingActionFocusSelector(state, composerAction.pending);
        const target = selector && document.querySelector<HTMLElement>("main " + selector);
        if (target) {
          target.focus();
        } else {
          document.querySelector<HTMLElement>("main")?.focus();
          showFeedbackError("无法打开待处理请求。", "该请求已结束。请重新打开「待处理」。");
        }
        return;
      }
      if (
        "composerId" in composerAction &&
        useAgentStore.getState().composerId !== composerAction.composerId
      )
        return;
      document
        .querySelector<HTMLElement>("main :is([data-composer-request], [data-composer-editor])")
        ?.focus();
      const editor = composerShortcuts.current;
      if ("menu" in composerAction) editor?.openMenu(composerAction.menu);
      else if ("prompt" in composerAction) editor?.appendPrompt(composerAction.prompt);
      else if ("draft" in composerAction) {
        if (
          selectWorkingDirectory(useAgentStore.getState()) === composerAction.workingDirectory &&
          editor?.appendDraft(composerAction.draft)
        )
          composerAction.onInserted?.();
      } else if (composerAction.shortcut === "cycle-approval-mode") editor?.cycleMode();
      else if (composerAction.shortcut === "recall-message") editor?.recallMessage();
    });
    return () => cancelAnimationFrame(frame);
  }, [composerAction, conversationVisible]);

  useEffect(() => {
    void window.pi.setConversationVisible(conversationVisible).catch(() => {});
  }, [conversationVisible]);

  useEffect(() => {
    if (!revealRequest) return;
    useReviewStore.getState().close();
    const openedTerminal = terminalReveal && showTerminalRecord(terminalReveal);
    let focusFrame = 0;
    const revealFrame = requestAnimationFrame(() => {
      setOpenSidebarScope(null);
      if (openedTerminal) return;
      focusFrame = requestAnimationFrame(() => {
        const main = document.querySelector("main");
        const target =
          main?.querySelector<HTMLElement>("[data-composer-request]") ??
          main?.querySelector<HTMLElement>("[data-model-failure] button") ??
          main?.querySelector<HTMLElement>('[contenteditable="true"]') ??
          main;
        target?.focus({ preventScroll: true });
      });
    });
    return () => {
      cancelAnimationFrame(revealFrame);
      cancelAnimationFrame(focusFrame);
    };
  }, [revealRequest, terminalReveal]);
  const git = useGitReview(canReview ? composerId : null, workingDirectory);
  const commands = useWorkbenchCommands({
    canEdit,
    canReview,
    hasGit: Boolean(git.view),
    shortcuts: enabledComposerShortcuts,
    runShortcut: runComposerShortcut,
    editComposer,
    openReview: openCommandReview,
    requestTemplate: (template, insert) => {
      if (promptParameters(template.text).length) setTemplateRequest({ template, insert });
      else insert(template.text);
    },
  });
  const { status: verificationStatus, byTask: verificationByTask } = useVerificationRuns(
    canReview ? composerId : null,
  );
  const messages = useAgentStore((state) => (git.view ? null : state.messages));
  const latestReply = useMemo(
    () => (messages ? latestFileChangesReply(messages) : undefined),
    [messages],
  );
  const toolReview = useFileChangesStore((state) =>
    state.review?.sessionId === sessionId ? state.review.replyId : undefined,
  );
  const fileTab = useReviewStore((state) => state.fileTab);
  const reference = useReviewStore((state) =>
    isFileReviewTab(state.fileTab)
      ? (state.fileReferences.get(state.fileTab) ?? null)
      : state.directoryReference,
  );
  const referenceLoad = useReviewStore((state) => state.referenceLoad);
  const fileScrollPositions = useReviewStore((state) => state.fileScrollPositions);
  const markdownReading = useReviewStore((state) =>
    isFileReviewTab(state.fileTab) ? state.markdownFiles.get(state.fileTab) : undefined,
  );
  const changeCount = useMemo(() => {
    if (git.view?.changes) return new Set(git.view.changes.map(({ path }) => path)).size;
    const replyId = toolReview ?? latestReply;
    return messages && replyId
      ? summarizeChanges(changesForReply(messages, replyId)).count
      : git.view === null
        ? 0
        : undefined;
  }, [git.view, messages, latestReply, toolReview]);

  const refreshGit = git.refresh;
  useEffect(() => {
    if (reviewOpen) refreshGit();
  }, [reviewOpen, refreshGit]);

  const rememberCollapsed = useCallback((value: boolean): void => {
    setCollapsed(value);
    saveSidebarCollapsed(value);
  }, []);

  const expandSidebar = useCallback((): void => {
    if (sidebarScope && useAgentStore.getState().view === "chat") setOpenSidebarScope(sidebarScope);
    else rememberCollapsed(false);
  }, [sidebarScope, rememberCollapsed]);

  const togglePanel = useCallback((): void => {
    setDragging(false);
    if (sidebarScope) setOpenSidebarScope((scope) => (scope ? null : sidebarScope));
    else rememberCollapsed(!collapsed);
  }, [collapsed, sidebarScope, rememberCollapsed]);

  useEffect(() => {
    const resize = (): void => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(
    () =>
      useAgentStore.subscribe((state, previous) => {
        if (state.view === previous.view) return;
        if (state.view === "chat") settingsOpener.current = null;
        else if (!settingsOpener.current && document.activeElement instanceof HTMLElement)
          settingsOpener.current = document.activeElement;
      }),
    [],
  );

  useEffect(() => {
    let current = true;
    void window.pi
      .backupResult()
      .catch(() => null)
      .then((result) => {
        if (!current) return;
        consumeWorkbenchRestore(result);
        setRestoreResult(result);
        void init();
      });
    const unwatch = watchSystemTheme(() => applyTheme(loadTheme()));
    return () => {
      current = false;
      unwatch();
    };
  }, [init]);

  useEffect(() => {
    document.documentElement.lang = LOCALE_DETAILS[locale].htmlLang;
  }, [locale]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const store = useAgentStore.getState();
      if (event.key !== "Escape" || event.defaultPrevented) clear();
      if (
        event.defaultPrevented ||
        event.isComposing ||
        (event.target instanceof Element && event.target.closest("[data-keybinding-capture]"))
      )
        return;
      if (event.key === "Escape") {
        if (event.repeat) return;
        if (
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          store.view !== "chat" ||
          store.paletteOpen ||
          popupOwnsShortcut(event)
        ) {
          clear();
          return;
        }
        if (sidebarOverlay) {
          event.preventDefault();
          clear();
          setOpenSidebarScope(null);
          document.getElementById("sidebar-toggle")?.focus();
        } else if (reviewOverlay) {
          event.preventDefault();
          clear();
          closeReview();
        } else if (store.chatFind?.sessionId === store.sessionId) {
          event.preventDefault();
          clear();
          store.setChatFind(null);
        } else if (store.pendingPermissions.length || store.pendingProjectTrust) {
          event.preventDefault();
          clear();
          document
            .querySelector<HTMLButtonElement>(
              '[data-permission-card] button[aria-keyshortcuts="Escape"], [data-project-trust-card] button[aria-keyshortcuts="Escape"]',
            )
            ?.click();
        } else {
          const run = selectCurrentRun(store);
          if (run && run.runId === stoppableRunId) {
            event.preventDefault();
            press(run);
          }
        }
        return;
      }
      const windowAction = windowShortcutAction(event);
      if (windowAction) {
        event.preventDefault();
        void store.menuAction(windowAction);
        return;
      }
      const action = resolveKeybinding(event, useKeybindingStore.getState().overrides);
      if (!action) return;
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (action !== "command-palette" && (store.paletteOpen || popupOwnsShortcut(event))) return;
      if (action === "command-palette" && !store.paletteOpen && popupOwnsShortcut(event)) return;
      if (action === "find-chat" && (store.view !== "chat" || !store.sessionId)) return;
      if (
        (action === "toggle-review" ||
          action === "changes" ||
          action === "verification" ||
          action === "terminal") &&
        (store.view !== "chat" || !canReview)
      )
        return;

      event.preventDefault();
      switch (action) {
        case "focus-composer":
        case "find-chat":
          runComposerShortcut(action);
          break;
        case "command-palette":
          setPaletteOpen(!store.paletteOpen);
          break;
        case "new-chat":
          store.setView("chat");
          void store.newSession();
          break;
        case "open-project":
          void store.selectProject();
          break;
        case "nav-back":
          void store.navBack();
          break;
        case "nav-forward":
          void store.navForward();
          break;
        case "settings":
          setCollapsed(false);
          store.setView("settings");
          break;
        case "sidebar":
          togglePanel();
          break;
        case "toggle-review":
          activateReview();
          break;
        case "changes":
        case "verification":
          activateReview(action);
          break;
        case "terminal": {
          const trigger = document.activeElement;
          activateReview(
            "terminal",
            trigger instanceof HTMLElement &&
              !document.getElementById(REVIEW_PANEL_ID)?.contains(trigger)
              ? trigger
              : undefined,
          );
          break;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    canReview,
    clear,
    press,
    reviewOverlay,
    runComposerShortcut,
    setPaletteOpen,
    sidebarOverlay,
    stoppableRunId,
    togglePanel,
  ]);

  const title = sessions.find((s) => s.id === sessionId)?.title ?? t("新会话", locale);
  const openGoal = (id: string, opener: HTMLButtonElement): void => {
    if (sessionId) setGoalTarget({ sessionId, id, opener });
  };

  const showSettings = (opener: HTMLElement | null): void => {
    const store = useAgentStore.getState();
    if (store.view === "chat") settingsOpener.current = opener;
    store.setView("settings");
  };

  const showChat = (): void => {
    const store = useAgentStore.getState();
    const opener = settingsOpener.current;
    store.setView("chat");
    if (store.view !== "settings") return;
    // Activity reconnects the chat's focus effects as it becomes visible.
    requestAnimationFrame(() => {
      const current = useAgentStore.getState();
      if (current.view !== "chat" || current.composerId !== store.composerId) return;
      if (
        opener &&
        opener !== document.body &&
        opener.getClientRects().length &&
        !opener.closest("[inert]")
      ) {
        opener.focus({ preventScroll: true });
        if (document.activeElement === opener) return;
      }
      settingsTrigger.current?.focus({ preventScroll: true });
    });
  };

  return (
    <div className="grid h-screen grid-cols-[max-content_minmax(0,1fr)] grid-rows-[var(--app-titlebar-height)_minmax(0,1fr)] overflow-hidden bg-window-frame text-foreground">
      <div className="app-drag flex items-center pr-3 pl-[calc(env(titlebar-area-x,0px)+0.75rem)]">
        <TopBar
          collapsed={sidebarCollapsed}
          onToggleSidebar={togglePanel}
          reviewOpen={reviewOpen}
          canReview={view === "chat" && canReview}
          composerShortcuts={enabledComposerShortcuts}
          onComposerShortcut={runComposerShortcut}
          onOpenSettings={showSettings}
        />
      </div>
      <div className="app-drag" aria-hidden="true" />

      <div className="col-span-2 flex min-h-0 pt-1.5 pr-2.5 pb-2.5">
        <AppRail
          collapsed={sidebarCollapsed}
          onExpand={expandSidebar}
          marketplaceShortcut={marketplaceShortcut}
          onMarketplaceShortcutChange={changeMarketplaceShortcut}
          tasksTrigger={tasksTrigger}
          onOpenTasks={() => setTasksOpen(true)}
          settingsTrigger={settingsTrigger}
          onOpenSettings={showSettings}
          onOpenChat={showChat}
        />
        <ProjectDropTarget>
          {compactSidebar && (
            <button
              type="button"
              tabIndex={-1}
              inert={!sidebarOverlay}
              data-open={sidebarOverlay}
              aria-label={t("隐藏侧边栏", locale)}
              className="workbench-sidebar-backdrop absolute inset-0 z-20 bg-foreground/20"
              onClick={() => setOpenSidebarScope(null)}
            />
          )}
          <div
            data-resizing={dragging ? "" : undefined}
            className={cn(
              "workbench-sidebar-slot relative max-w-[max(220px,calc(100vw-400px))] shrink-0",
              compactSidebar ? "pointer-events-none z-20" : "overflow-hidden",
            )}
            style={{ width: compactSidebar || sidebarCollapsed ? 0 : layout.sidebarWidth }}
          >
            <SidebarPanel
              width={layout.sidebarWidth}
              overlay={compactSidebar}
              resizing={dragging}
              onResize={setSidebarWidth}
              onDragStart={() => setDragging(true)}
              onDragEnd={(width) => {
                saveSidebarWidth(width);
                setDragging(false);
              }}
              onCollapse={() => {
                setDragging(false);
                if (compactSidebar) setOpenSidebarScope(null);
                else rememberCollapsed(true);
              }}
              collapsed={sidebarCollapsed}
              feedback={sidebarOverlay && <FeedbackBar />}
              onReturnToChat={showChat}
            />
          </div>
          <div className="relative flex min-h-0 min-w-0 flex-1">
            <main
              inert={sidebarOverlay || reviewOverlay}
              tabIndex={-1}
              className="flex min-h-0 min-w-0 flex-1 flex-col"
            >
              <Activity mode={view === "chat" ? "visible" : "hidden"}>
                <ChatHeader
                  title={title}
                  composerId={composerId}
                  workingDirectory={workingDirectory}
                  projectDirectory={projectDirectory}
                  reviewOpen={reviewOpen}
                  canReview={canReview}
                  onOpenGoal={openGoal}
                  onOpenWorkers={(opener) => {
                    if (!sessionId) return;
                    workerOpener.current = opener;
                    setWorkerContext(sessionId);
                  }}
                />
                {!sidebarOverlay && !reviewOverlay && <FeedbackBar />}
                <ChatView
                  verificationByTask={verificationByTask}
                  onRetrySubtask={retrySubtask}
                  goals={goals}
                  currentGoal={currentGoal}
                  goalEvidence={currentGoalEvidence.evidence}
                  onOpenGoal={openGoal}
                  workingDirectory={workingDirectory}
                  projectDirectory={projectDirectory}
                  shortcutRef={composerShortcuts}
                  showStopHint={showHint}
                  commands={commands}
                />
              </Activity>
              {view === "settings" && (
                <>
                  {!sidebarOverlay && <FeedbackBar />}
                  <SettingsView />
                </>
              )}
            </main>
            {reviewAttached && composerId && (
              <ReviewPanel
                key={JSON.stringify([composerId, workingDirectory])}
                composerId={composerId}
                workingDirectory={workingDirectory}
                open={reviewOpen}
                overlay={layout.overlay}
                fullWidth={fullWidth}
                inert={sidebarOverlay}
                resizingSidebar={dragging}
                width={layout.reviewWidth}
                range={layout.range}
                onResize={setReviewWidth}
                onSave={saveReviewWidth}
                count={changeCount}
                verificationStatus={verificationStatus}
                feedback={reviewOverlay && !sidebarOverlay && <FeedbackBar />}
                changes={
                  <ReviewChanges
                    composerId={composerId}
                    sessionId={sessionId}
                    workingDirectory={workingDirectory}
                    active={reviewOpen && tab === "changes"}
                    latestReply={latestReply}
                    git={git}
                    onAppendAnnotations={
                      workingDirectory && canEdit
                        ? (draft, onInserted) =>
                            editComposer({ draft, composerId, workingDirectory, onInserted })
                        : undefined
                    }
                  />
                }
                files={
                  <WorkspaceReferencePanel
                    composerId={composerId}
                    workingDirectory={workingDirectory}
                    reference={reference}
                    initialLoad={referenceLoad}
                    tabId={fileTab}
                    scrollPositions={fileScrollPositions}
                    markdownReading={markdownReading}
                    onMarkdownViewChange={(markdownView) => {
                      if (isFileReviewTab(fileTab))
                        useReviewStore.getState().setMarkdownView(fileTab, markdownView);
                    }}
                    onOpenReference={openWorkspaceReference}
                    active={reviewOpen && tab === fileTab}
                    onAppendFile={
                      workingDirectory && canEdit
                        ? (mention) => {
                            if (
                              mention.type === "file" &&
                              mention.meta.workingDirectory === workingDirectory
                            )
                              editComposer({ draft: [mention], composerId, workingDirectory });
                          }
                        : undefined
                    }
                  />
                }
                verification={
                  <VerificationPanel
                    composerId={composerId}
                    visible={reviewOpen && tab === "verification"}
                    onRepairStarted={() => {
                      if (useAgentStore.getState().composerId === composerId)
                        editComposer({ shortcut: "focus-composer" });
                    }}
                  />
                }
                terminal={
                  <Suspense
                    fallback={
                      <p className="px-3 py-4 text-xs text-muted-foreground">
                        {t("正在加载终端…", locale)}
                      </p>
                    }
                  >
                    <TerminalPanel
                      composerId={composerId}
                      workingDirectory={workingDirectory}
                      onContinueStarted={() => {
                        const current = useAgentStore.getState();
                        if (
                          current.composerId === composerId &&
                          selectWorkingDirectory(current) === workingDirectory
                        )
                          editComposer({ shortcut: "focus-composer" });
                      }}
                    />
                  </Suspense>
                }
                subagents={
                  <SubagentsPanel
                    composerId={composerId}
                    workingDirectory={workingDirectory}
                    active={reviewOpen && tab === "subagents" && !sidebarOverlay}
                    onRetrySubtask={retrySubtask}
                  />
                }
                preview={
                  <PagePreviewPanel
                    composerId={composerId}
                    target={previewTarget}
                    canEdit={canEdit}
                    onAppend={(prompt) => editComposer({ prompt, composerId })}
                  />
                }
              />
            )}
          </div>
        </ProjectDropTarget>
      </div>

      {restoreResult && <BackupRestoreResult result={restoreResult} />}
      {workerContext && workerContext === sessionId && (
        <WorkerSessionsDialog
          key={workerContext}
          contextSessionId={workerContext}
          opener={() => workerOpener.current}
          onClose={() => setWorkerContext(undefined)}
          onAdd={() => setWorkerCreate(workerContext)}
          onOpenParent={(id) => {
            void loadWorkerContext(id).then((loaded) => {
              if (loaded) setWorkerContext(id);
            });
          }}
          onNavigate={(link, destination) =>
            void navigateWorker(link, destination).catch((cause: unknown) =>
              showFeedbackError("无法打开工作会话。", cause),
            )
          }
        />
      )}
      {workerCreate && workerCreate === sessionId && (
        <WorkerWorktreeDialog
          parentSessionId={workerCreate}
          open
          onOpenChange={(next) => {
            if (!next) {
              setWorkerCreate(undefined);
              setWorkerContext(workerCreate);
            }
          }}
          onChanged={() => {
            setWorkerCreate(undefined);
            setWorkerContext(workerCreate);
          }}
          returnFocus={() => workerOpener.current}
        />
      )}
      {workerPreview && workerPreview.owner === sessionId && (
        <GitWorktreeDialog
          composerId={workerPreview.owner}
          onChanged={git.refresh}
          menuActivation={workerPreview.activation}
          initialWorktreeId={workerPreview.worktree}
          returnFocus={workerOpener}
        />
      )}
      {goal && goalTarget && (
        <GoalDialog
          key={goal.id}
          goal={goal}
          busy={goalBusy}
          evidenceState={goal.id === currentGoal?.id ? currentGoalEvidence : otherGoalEvidence}
          getOpener={() => {
            const store = useAgentStore.getState();
            if (store.view !== "chat" || store.sessionId !== goalTarget.sessionId) return undefined;
            const header = document.querySelector<HTMLElement>("main [data-goal-trigger]");
            return (
              [goalTarget.opener, header].find(
                (element) =>
                  element?.isConnected &&
                  element.getClientRects().length > 0 &&
                  !element.closest("[inert]"),
              ) ?? undefined
            );
          }}
          onClose={() => setGoalTarget(undefined)}
        />
      )}
      <TaskOverview
        open={tasksOpen}
        onOpenChange={setTasksOpen}
        opener={tasksTrigger}
        project={projectDirectory}
        onSelect={openTaskRow}
        onOpenSession={openTaskSession}
        onOpenWorkers={async (id) => {
          if (!(await loadWorkerContext(id))) return;
          workerOpener.current = tasksTrigger.current;
          setWorkerContext(id);
        }}
        onOpenGoal={async (goalSessionId, id) => {
          const store = useAgentStore.getState();
          store.setView("chat");
          if (
            !(await store.loadSession(goalSessionId)) ||
            useAgentStore.getState().sessionId !== goalSessionId
          )
            return;
          setOpenSidebarScope(null);
          useReviewStore.getState().close();
          setGoalTarget({ sessionId: goalSessionId, id, opener: tasksTrigger.current });
        }}
        onOpenSettings={() => openWorkbenchSettings("scheduledTasks")}
      />
      <CommandPalette
        commands={commands}
        onOpenChatFind={openChatFind}
        onFocusPendingAction={(pending) => editComposer({ pending })}
      />
      {worktreeArchiveSession && (
        <WorktreeArchiveDialog key={worktreeArchiveSession} sessionId={worktreeArchiveSession} />
      )}
      {templateRequest && (
        <PromptTemplateDialog request={templateRequest} onClose={() => setTemplateRequest(null)} />
      )}
    </div>
  );
}
