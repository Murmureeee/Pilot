// @env browser
import { useCallback, useEffect, useMemo } from "react";

import { useStopShortcut } from "@renderer/hooks/use-stop-shortcut";
import { REVIEW_PANEL_ID } from "@renderer/lib/constants";
import { resolveKeybinding } from "@renderer/lib/keybindings";
import { popupOwnsShortcut } from "@renderer/lib/shortcut-overlays";
import type { ComposerShortcut } from "@renderer/lib/types";
import { windowShortcutAction } from "@renderer/lib/window-shortcuts";
import { selectCurrentRun, selectPlanReview, useAgentStore } from "@renderer/stores/agent";
import { useKeybindingStore } from "@renderer/stores/keybindings";
import { activateReview, closeReview } from "@renderer/stores/review";

import type { WorkbenchShortcutOptions, WorkbenchShortcuts } from "./types";

export function useWorkbenchShortcuts({
  conversationVisible,
  sidebarOverlay,
  reviewOverlay,
  canReview,
  editComposer,
  openChatFind,
  togglePanel,
  setCollapsed,
  setOpenSidebarScope,
}: WorkbenchShortcutOptions): WorkbenchShortcuts {
  const composerId = useAgentStore((state) => state.composerId);
  const sessionId = useAgentStore((state) => state.sessionId);
  const setPaletteOpen = useAgentStore((s) => s.setPaletteOpen);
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
    setCollapsed,
    setOpenSidebarScope,
    sidebarOverlay,
    stoppableRunId,
    togglePanel,
  ]);

  return { canEdit, showHint, enabledComposerShortcuts, runComposerShortcut };
}
