// @env browser
import { create } from "zustand";

import { gitReviewCache } from "@renderer/features/git/review-cache";
import { REVIEW_TRIGGER_ID } from "@renderer/lib/constants";
import { showFeedbackError } from "@renderer/lib/feedback";
import type {
  FileReviewTab,
  OpenFileChanges,
  ReviewPage,
  ReviewStore,
  ReviewTab,
  ReviewTabSet,
  WorkbenchFilePreference,
  WorkbenchPreferences,
  WorkspaceLink,
  WorkspaceReferenceLoad,
  WorkspaceReferenceTab,
} from "@renderer/lib/types";
import {
  loadWorkbenchPreferences,
  saveWorkbenchPreferences,
} from "@renderer/lib/workbench-preferences";
import { selectWorkingDirectory, useAgentStore } from "@renderer/stores/agent";
import { useFileChangesStore } from "@renderer/stores/file-changes";
import type { TerminalRecord, TerminalReveal } from "@shared/contract";

const initialTabs = { tab: "start", tabs: ["start"] } as const;
const readingLines = new WeakMap<WorkspaceReferenceTab, number>();
let preferences: WorkbenchPreferences | undefined;
let readingTimer: ReturnType<typeof setTimeout> | undefined;
let pendingReading: ReviewStore | undefined;

function initialScope(): ReviewTabSet {
  return {
    ...initialTabs,
    fileTab: "files",
    fileReferences: new Map(),
    directoryReference: null,
    fileScrollPositions: new Map(),
    markdownFiles: new Map(),
    fullWidth: false,
  };
}

export function isFileReviewTab(tab: ReviewPage): tab is FileReviewTab {
  return tab.startsWith("file:");
}

function fileTabId(path: string): FileReviewTab {
  return `file:${encodeURIComponent(
    path
      .replaceAll("\\", "/")
      .replace(/^(?:\.\/)+/, "")
      .toWellFormed(),
  )}`;
}

function withSelectedTab(
  state: ReviewTabSet,
  tab: ReviewPage,
): Pick<ReviewTabSet, "tab" | "fileTab"> {
  return { tab, fileTab: tab === "files" || isFileReviewTab(tab) ? tab : state.fileTab };
}

function withOpenTab(
  state: ReviewTabSet,
  tab: ReviewPage,
): Pick<ReviewTabSet, "tab" | "tabs" | "fileTab"> {
  const { tab: active, tabs } = state;
  if (tabs.includes(tab)) {
    return {
      ...withSelectedTab(state, tab),
      tabs: active === "start" && tab !== "start" ? tabs.filter((item) => item !== "start") : tabs,
    };
  }
  return {
    ...withSelectedTab(state, tab),
    tabs: active === "start" ? tabs.map((item) => (item === "start" ? tab : item)) : [...tabs, tab],
  };
}

function scopeKey(composerId: string, workingDirectory: string | null): string {
  return JSON.stringify([composerId, workingDirectory]);
}

function storedPreferences(): WorkbenchPreferences {
  return (preferences ??= loadWorkbenchPreferences());
}

function restoreScope(composerId: string, directory: string | null): ReviewTabSet | undefined {
  if (!directory) return;
  const agent = useAgentStore.getState();
  const session = agent.sessions.find(({ id }) => id === composerId);
  if (agent.sessionId !== composerId || !session || session.archived) return;
  const saved = storedPreferences().find(
    ({ sessionId, workingDirectory }) => sessionId === composerId && workingDirectory === directory,
  );
  if (!saved?.files.length) return;
  const state = initialScope();
  const files = new Map<FileReviewTab, WorkspaceReferenceTab>();
  const markdownFiles = new Map(state.markdownFiles);
  for (const { path, line, scrollTop, markdown } of saved.files) {
    const tab = fileTabId(path);
    files.set(tab, {
      kind: "file",
      path,
      line,
      sessionId: composerId,
      workingDirectory: directory,
      restored: true,
    });
    if (scrollTop !== undefined) state.fileScrollPositions.set(tab, scrollTop);
    if (markdown) {
      markdownFiles.set(tab, markdown.view);
      state.fileScrollPositions.set(`markdown:${tab}`, markdown.scrollTop);
    }
  }
  const tabs = [...files.keys()];
  const selected = saved.selectedPath ? fileTabId(saved.selectedPath) : tabs[0];
  return { ...state, tab: selected, tabs, fileTab: selected, fileReferences: files, markdownFiles };
}

function keepSavedScope(sessionId: string, directory: string): boolean {
  const session = useAgentStore.getState().sessions.find(({ id }) => id === sessionId);
  return Boolean(
    session &&
    (session.workingDirectory === directory || !session.relocatedFrom?.includes(directory)),
  );
}

function persistScope(state: ReviewStore): void {
  const { composerId, workingDirectory } = state;
  if (!composerId || !workingDirectory || !keepSavedScope(composerId, workingDirectory)) return;
  if (useAgentStore.getState().sessions.some(({ id, archived }) => id === composerId && archived))
    return;
  const files = state.tabs.flatMap((tab): WorkbenchFilePreference[] => {
    if (!isFileReviewTab(tab)) return [];
    const reference = state.fileReferences.get(tab);
    if (
      !reference ||
      reference.sessionId !== composerId ||
      reference.workingDirectory !== workingDirectory
    )
      return [];
    const view = state.markdownFiles.get(tab);
    return [
      {
        path: reference.path,
        line: readingLines.get(reference) ?? reference.line,
        scrollTop: state.fileScrollPositions.get(tab),
        markdown: view && {
          view,
          scrollTop: state.fileScrollPositions.get(`markdown:${tab}`) ?? 0,
        },
      },
    ];
  });
  const saved = storedPreferences().filter(
    (entry) => entry.sessionId !== composerId || entry.workingDirectory !== workingDirectory,
  );
  if (files.length) {
    const selectedPath = isFileReviewTab(state.fileTab)
      ? state.fileReferences.get(state.fileTab)?.path
      : undefined;
    saved.push({ sessionId: composerId, workingDirectory, files, selectedPath });
  }
  preferences = saved;
  saveWorkbenchPreferences(saved);
}

function flushReadingPosition(): void {
  if (readingTimer !== undefined) clearTimeout(readingTimer);
  readingTimer = undefined;
  const state = pendingReading;
  pendingReading = undefined;
  if (state) persistScope(state);
}

export function rememberWorkspaceFileReading(
  scrollPositions: Map<string, number>,
  reference?: WorkspaceReferenceTab,
  line?: number,
): void {
  const state = useReviewStore.getState();
  if (state.fileScrollPositions !== scrollPositions || !state.fileReferences.size) return;
  if (reference && line !== undefined) readingLines.set(reference, line);
  if (pendingReading && pendingReading.fileScrollPositions !== scrollPositions)
    flushReadingPosition();
  pendingReading = state;
  if (readingTimer === undefined) readingTimer = setTimeout(flushReadingPosition, 180);
}

function withOpenReference(state: ReviewTabSet, load: WorkspaceReferenceLoad): ReviewTabSet {
  const { reference } = load;
  if (reference.kind === "directory") {
    return { ...state, ...withOpenTab(state, "files"), directoryReference: reference };
  }
  const id = fileTabId(reference.path);
  if (!state.tabs.includes(id)) state.fileScrollPositions.delete(id);
  const markdownFiles =
    reference.line && state.markdownFiles.get(id) === "preview"
      ? new Map(state.markdownFiles).set(id, "source")
      : state.markdownFiles;
  return {
    ...state,
    ...withOpenTab(state, id),
    fileReferences: new Map(state.fileReferences).set(id, reference),
    markdownFiles,
  };
}

function tabState({
  tab,
  tabs,
  fileTab,
  fileReferences,
  directoryReference,
  fileScrollPositions,
  markdownFiles,
  fullWidth,
}: ReviewTabSet): ReviewTabSet {
  return {
    tab,
    tabs,
    fileTab,
    fileReferences,
    directoryReference,
    fileScrollPositions,
    markdownFiles,
    fullWidth,
  };
}

export const useReviewStore = create<ReviewStore>((set) => ({
  composerId: null,
  workingDirectory: null,
  open: false,
  ...initialScope(),
  savedTabs: new Map(),
  focusRequest: 0,
  trigger: null,
  show: (composerId, tab, trigger, verificationRunId, referenceLoad) =>
    set((state) => {
      const agent = useAgentStore.getState();
      if (agent.composerId !== composerId) return state;
      const workingDirectory = selectWorkingDirectory(agent);
      const sameScope =
        state.composerId === composerId && state.workingDirectory === workingDirectory;
      const savedTabs =
        !sameScope && state.composerId
          ? new Map(state.savedTabs).set(
              scopeKey(state.composerId, state.workingDirectory),
              tabState(state),
            )
          : state.savedTabs;
      const isArchived = agent.sessions.some(({ id, archived }) => id === composerId && archived);
      const previous = isArchived
        ? initialScope()
        : sameScope
          ? tabState(state)
          : (savedTabs.get(scopeKey(composerId, workingDirectory)) ??
            restoreScope(composerId, workingDirectory) ??
            initialScope());
      return {
        ...(referenceLoad
          ? withOpenReference(previous, referenceLoad)
          : tab
            ? { ...previous, ...withOpenTab(previous, tab) }
            : previous),
        composerId,
        workingDirectory,
        savedTabs,
        verificationTarget: verificationRunId ? { runId: verificationRunId } : undefined,
        terminalTarget: undefined,
        previewTarget: sameScope ? state.previewTarget : undefined,
        referenceLoad,
        open: true,
        focusRequest: state.focusRequest + 1,
        trigger: trigger ?? (sameScope && state.open ? state.trigger : null),
      };
    }),
  selectTab: (value) =>
    set((state) => {
      const tab = state.tabs.find((item) => item === value);
      return tab && tab !== state.tab
        ? { ...withSelectedTab(state, tab), referenceLoad: undefined }
        : state;
    }),
  openTab: (tab) =>
    set((state) => ({
      ...withOpenTab(state, tab),
      referenceLoad: undefined,
      focusRequest: state.focusRequest + 1,
    })),
  openPreview: (address) =>
    set((state) => ({
      ...withOpenTab(state, "preview"),
      referenceLoad: undefined,
      previewTarget: { address },
      focusRequest: state.focusRequest + 1,
    })),
  setMarkdownView: (tab, view) =>
    set((state) => {
      if (!state.fileReferences.has(tab)) return state;
      return {
        markdownFiles: new Map(state.markdownFiles).set(tab, view),
      };
    }),
  closeTabs: (tab, mode = "single") =>
    set((state) => {
      const index = state.tabs.indexOf(tab);
      if (index < 0) return state;
      let tabs: readonly ReviewPage[];
      switch (mode) {
        case "single":
          tabs = state.tabs.toSpliced(index, 1);
          break;
        case "others":
          tabs = [tab];
          break;
        case "right":
          tabs = state.tabs.slice(0, index + 1);
          break;
        case "all":
          tabs = [];
          break;
      }
      if (tabs.length === state.tabs.length) return state;
      const remaining =
        tabs.length === 0
          ? initialTabs
          : {
              tab: tabs.includes(state.tab) ? state.tab : tab,
              tabs,
            };
      const selected =
        mode === "single" && remaining.tab === tab
          ? (tabs[index] ?? tabs.at(-1) ?? "start")
          : remaining.tab;
      const files = new Map(state.fileReferences);
      const markdownFiles = new Map(state.markdownFiles);
      for (const closed of state.tabs) {
        if (tabs.includes(closed)) continue;
        if (isFileReviewTab(closed)) {
          files.delete(closed);
          markdownFiles.delete(closed);
          state.fileScrollPositions.delete(`markdown:${closed}`);
        }
        state.fileScrollPositions.delete(closed);
      }
      const lastFile = tabs.find((item) => item === "files" || isFileReviewTab(item));
      const fileTab = tabs.includes(state.fileTab) ? state.fileTab : (lastFile ?? "files");
      return {
        ...remaining,
        fileReferences: files,
        markdownFiles,
        ...withSelectedTab({ ...state, fileTab }, selected),
        directoryReference: tabs.includes("files") ? state.directoryReference : null,
        referenceLoad:
          selected === state.tab && tabs.includes(selected) ? state.referenceLoad : undefined,
        previewTarget: tabs.includes("preview") ? state.previewTarget : undefined,
        focusRequest: state.focusRequest + 1,
      };
    }),
  toggleFullWidth: () => set((state) => ({ fullWidth: !state.fullWidth })),
  close: () => set({ open: false, trigger: null }),
}));

useReviewStore.subscribe((state, previous) => {
  if (
    state.composerId !== previous.composerId ||
    state.workingDirectory !== previous.workingDirectory ||
    state.fileReferences !== previous.fileReferences ||
    state.fileTab !== previous.fileTab ||
    state.markdownFiles !== previous.markdownFiles
  ) {
    flushReadingPosition();
    persistScope(state);
  }
});

useAgentStore.subscribe((state, previous) => {
  if (state.sessions === previous.sessions) return;
  gitReviewCache.pruneDeleted(previous.sessions, state.sessions);
  if (!state.settings) return;
  const review = useReviewStore.getState();
  if (review.composerId) {
    const before = previous.sessions.find(({ id }) => id === review.composerId);
    const after = state.sessions.find(({ id }) => id === review.composerId);
    if (before && (!after || Boolean(before.archived) !== Boolean(after.archived))) {
      const savedTabs = new Map(review.savedTabs);
      savedTabs.delete(scopeKey(review.composerId, review.workingDirectory));
      useReviewStore.setState({
        ...initialScope(),
        composerId: null,
        workingDirectory: null,
        open: false,
        savedTabs,
      });
    }
  }
  const saved = storedPreferences();
  const retained = saved.filter(({ sessionId, workingDirectory }) =>
    keepSavedScope(sessionId, workingDirectory),
  );
  if (retained.length !== saved.length) {
    preferences = retained;
    saveWorkbenchPreferences(retained);
  }
});

if (typeof window !== "undefined") window.addEventListener("pagehide", flushReadingPosition);

export function rejectRestoredWorkspaceReference(
  reference: WorkspaceReferenceTab,
  cause: unknown,
): void {
  const review = useReviewStore.getState();
  const agent = useAgentStore.getState();
  const tab = fileTabId(reference.path);
  if (
    !reference.restored ||
    !review.open ||
    review.tab !== tab ||
    review.fileReferences.get(tab) !== reference ||
    agent.sessionId !== reference.sessionId ||
    selectWorkingDirectory(agent) !== reference.workingDirectory
  )
    return;
  review.closeTabs(tab);
  showFeedbackError("无法恢复文件标签。", cause);
}

let openReferenceRequest = 0;

export async function openWorkspaceReference(
  link: WorkspaceLink,
  workingDirectory?: string,
  trigger?: HTMLElement,
): Promise<void> {
  const agent = useAgentStore.getState();
  const { composerId } = agent;
  const directory = selectWorkingDirectory(agent);
  if (!composerId || !directory || agent.view !== "chat") return;

  const request = ++openReferenceRequest;
  const review = useReviewStore.getState();
  let sameScope = true;
  const unsubscribe = useAgentStore.subscribe((state) => {
    if (
      state.composerId !== composerId ||
      state.view !== "chat" ||
      selectWorkingDirectory(state) !== directory
    ) {
      sameScope = false;
    }
  });
  const reference: WorkspaceReferenceTab = {
    ...link,
    workingDirectory: workingDirectory ?? directory,
    sessionId: agent.sessionId ?? composerId,
  };
  let load: WorkspaceReferenceLoad;
  try {
    const preview = await window.pi.previewWorkspaceReference({
      path: reference.path,
      workingDirectory: reference.workingDirectory,
      line: reference.validateLine ? reference.line : undefined,
    });
    load = { reference: { ...reference, path: preview.path, kind: preview.kind }, preview };
  } catch (error) {
    load = { reference, error: error instanceof Error ? error.message : String(error) };
  } finally {
    unsubscribe();
  }

  const panel = useReviewStore.getState();
  if (
    request !== openReferenceRequest ||
    !sameScope ||
    panel.open !== review.open ||
    panel.tab !== review.tab ||
    panel.focusRequest !== review.focusRequest
  )
    return;
  panel.show(composerId, undefined, trigger, undefined, load);
}

export function closeReview(): void {
  const { trigger, composerId, workingDirectory, close } = useReviewStore.getState();
  close();
  requestAnimationFrame(() => {
    const agent = useAgentStore.getState();
    if (
      useReviewStore.getState().open ||
      agent.composerId !== composerId ||
      selectWorkingDirectory(agent) !== workingDirectory
    )
      return;
    if (trigger?.isConnected && !trigger.closest("[inert]")) trigger.focus({ preventScroll: true });
    if (document.activeElement !== trigger)
      document.getElementById(REVIEW_TRIGGER_ID)?.focus({ preventScroll: true });
  });
}

/** 在审查面板的「变更」页签打开某个回合的文件变更。 */
export function showFileChanges(request: OpenFileChanges, trigger: HTMLElement): void {
  const { composerId } = useAgentStore.getState();
  if (!composerId) return;
  useFileChangesStore.getState().open(request);
  useReviewStore.getState().show(composerId, "changes", trigger);
}

export function showVerificationRun(composerId: string, runId: string, trigger: HTMLElement): void {
  const agent = useAgentStore.getState();
  if (agent.composerId === composerId && agent.view === "chat")
    useReviewStore.getState().show(composerId, "verification", trigger, runId);
}

export function showTerminalRecord({
  composerId,
  workingDirectory,
  terminalId,
}: TerminalReveal): boolean {
  const agent = useAgentStore.getState();
  if (
    agent.composerId !== composerId ||
    agent.view !== "chat" ||
    selectWorkingDirectory(agent) !== workingDirectory
  )
    return false;
  revealTerminal(composerId, terminalId);
  return true;
}

export function showSavedBackgroundCommand(record: TerminalRecord, trigger: HTMLElement): void {
  const agent = useAgentStore.getState();
  if (
    agent.composerId === record.composerId &&
    agent.view === "chat" &&
    record.source === "agent" &&
    record.saved
  )
    revealTerminal(record.composerId, record.id, trigger);
}

function revealTerminal(composerId: string, terminalId: string, trigger?: HTMLElement): void {
  useReviewStore.getState().show(composerId, "terminal", trigger);
  useReviewStore.setState({ terminalTarget: terminalId });
}

export function activateReview(tab?: ReviewTab, trigger?: HTMLElement): void {
  const agent = useAgentStore.getState();
  const review = useReviewStore.getState();
  if (
    !agent.composerId ||
    agent.view !== "chat" ||
    !(selectWorkingDirectory(agent) || agent.sessionId)
  )
    return;
  const open =
    review.open &&
    review.composerId === agent.composerId &&
    review.workingDirectory === selectWorkingDirectory(agent);
  if (open && (!tab || (tab === "changes" && review.tab === tab))) closeReview();
  else review.show(agent.composerId, tab, trigger);
}
