// @env browser
import { create } from "zustand";

import { REVIEW_TRIGGER_ID } from "@renderer/lib/constants";
import type { OpenFileChanges, ReviewStore, ReviewTab, ReviewTabSet } from "@renderer/lib/types";
import { selectWorkingDirectory, useAgentStore } from "@renderer/stores/agent";
import { useFileChangesStore } from "@renderer/stores/file-changes";

const initialTabs: ReviewTabSet = { tab: "start", tabs: ["start"] };

function withOpenTab({ tab: active, tabs }: ReviewTabSet, tab: ReviewTab): ReviewTabSet {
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

export const useReviewStore = create<ReviewStore>((set) => ({
  composerId: null,
  open: false,
  ...initialTabs,
  savedTabs: new Map(),
  focusRequest: 0,
  trigger: null,
  show: (composerId, tab, trigger, verificationRunId) =>
    set((state) => {
      const sameChat = state.composerId === composerId;
      const savedTabs =
        !sameChat && state.composerId
          ? new Map(state.savedTabs).set(state.composerId, { tab: state.tab, tabs: state.tabs })
          : state.savedTabs;
      const previous = sameChat ? state : (savedTabs.get(composerId) ?? initialTabs);
      return {
        composerId,
        savedTabs,
        verificationTarget: verificationRunId ? { runId: verificationRunId } : undefined,
        open: true,
        ...(tab ? withOpenTab(previous, tab) : { tab: previous.tab, tabs: previous.tabs }),
        focusRequest: state.focusRequest + 1,
        trigger: trigger ?? (sameChat && state.open ? state.trigger : null),
      };
    }),
  selectTab: (tab) => set((state) => (state.tabs.includes(tab) ? { tab } : state)),
  openTab: (tab) =>
    set((state) => ({ ...withOpenTab(state, tab), focusRequest: state.focusRequest + 1 })),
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
      return { ...remaining, focusRequest: state.focusRequest + 1 };
    }),
  close: () => set({ open: false, trigger: null }),
}));

export function closeReview(): void {
  const { trigger, composerId, close } = useReviewStore.getState();
  close();
  requestAnimationFrame(() => {
    if (useReviewStore.getState().open || useAgentStore.getState().composerId !== composerId)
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
  const open = review.open && review.composerId === agent.composerId;
  if (open && (!tab || (tab === "changes" && review.tab === tab))) closeReview();
  else review.show(agent.composerId, tab, trigger);
}
