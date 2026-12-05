// @env browser
import { create } from "zustand";

import { REVIEW_TRIGGER_ID } from "@renderer/lib/constants";
import type { OpenFileChanges, ReviewStore, ReviewTab, ReviewTabSet } from "@renderer/lib/types";
import { selectWorkingDirectory, useAgentStore } from "@renderer/stores/agent";
import { useFileChangesStore } from "@renderer/stores/file-changes";

const initialTabs = { tab: "start", tabs: ["start"] } as const;

function withOpenTab(
  { tab: active, tabs }: Pick<ReviewTabSet, "tab" | "tabs">,
  tab: ReviewTab,
): Pick<ReviewTabSet, "tab" | "tabs"> {
  if (tabs.includes(tab)) {
    return {
      tab,
      tabs: active === "start" && tab !== "start" ? tabs.filter((item) => item !== "start") : tabs,
    };
  }
  return {
    tab,
    tabs: active === "start" ? tabs.map((item) => (item === "start" ? tab : item)) : [...tabs, tab],
  };
}

function scopeKey(composerId: string, workingDirectory: string | null): string {
  return JSON.stringify([composerId, workingDirectory]);
}

export const useReviewStore = create<ReviewStore>((set) => ({
  composerId: null,
  workingDirectory: null,
  open: false,
  ...initialTabs,
  fullWidth: false,
  savedTabs: new Map(),
  focusRequest: 0,
  trigger: null,
  show: (composerId, tab, trigger, verificationRunId) =>
    set((state) => {
      const agent = useAgentStore.getState();
      if (agent.composerId !== composerId) return state;
      const workingDirectory = selectWorkingDirectory(agent);
      const sameScope =
        state.composerId === composerId && state.workingDirectory === workingDirectory;
      const savedTabs =
        !sameScope && state.composerId
          ? new Map(state.savedTabs).set(scopeKey(state.composerId, state.workingDirectory), {
              tab: state.tab,
              tabs: state.tabs,
              fullWidth: state.fullWidth,
            })
          : state.savedTabs;
      const previous = sameScope
        ? state
        : (savedTabs.get(scopeKey(composerId, workingDirectory)) ?? {
            ...initialTabs,
            fullWidth: false,
          });
      return {
        composerId,
        workingDirectory,
        savedTabs,
        fullWidth: previous.fullWidth,
        verificationTarget: verificationRunId ? { runId: verificationRunId } : undefined,
        previewTarget: sameScope ? state.previewTarget : undefined,
        open: true,
        ...(tab ? withOpenTab(previous, tab) : { tab: previous.tab, tabs: previous.tabs }),
        focusRequest: state.focusRequest + 1,
        trigger: trigger ?? (sameScope && state.open ? state.trigger : null),
      };
    }),
  selectTab: (tab) => set((state) => (state.tabs.includes(tab) ? { tab } : state)),
  openTab: (tab) =>
    set((state) => ({ ...withOpenTab(state, tab), focusRequest: state.focusRequest + 1 })),
  openPreview: (address) =>
    set((state) => ({
      ...withOpenTab(state, "preview"),
      previewTarget: { address },
      focusRequest: state.focusRequest + 1,
    })),
  closeTab: (tab) =>
    set((state) => {
      const index = state.tabs.indexOf(tab);
      if (index < 0) return state;
      const tabs = state.tabs.toSpliced(index, 1);
      const remaining =
        tabs.length === 0
          ? initialTabs
          : {
              tab: tab === state.tab ? (tabs[index] ?? tabs.at(-1)!) : state.tab,
              tabs,
            };
      return {
        ...remaining,
        previewTarget: tab === "preview" ? undefined : state.previewTarget,
        focusRequest: state.focusRequest + 1,
      };
    }),
  toggleFullWidth: () => set((state) => ({ fullWidth: !state.fullWidth })),
  close: () => set({ open: false, trigger: null }),
}));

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
