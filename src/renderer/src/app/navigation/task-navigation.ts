// @env browser
import { useRef, type RefObject } from "react";

import { showFeedbackError } from "@renderer/lib/feedback";
import { listPendingActions } from "@renderer/lib/palette";
import type { ComposerAction } from "@renderer/lib/types";
import { selectCurrentRun, selectWorkingDirectory, useAgentStore } from "@renderer/stores/agent";
import { showVerificationRun, useReviewStore } from "@renderer/stores/review";
import type { TaskOverviewRow } from "@renderer/views/tasks/types";

export function useTaskNavigation(
  editComposer: (action: ComposerAction) => void,
  closeSidebar: () => void,
): {
  tasksTrigger: RefObject<HTMLButtonElement | null>;
  openTaskSession(id: string): Promise<void>;
  loadTaskContext(id: string): Promise<boolean>;
  openTaskRow(row: TaskOverviewRow, settings?: true): Promise<void>;
} {
  const tasksTrigger = useRef<HTMLButtonElement>(null);
  const openTaskSession = async (id: string): Promise<void> => {
    const store = useAgentStore.getState();
    store.setView("chat");
    await store.loadSession(id, true, true);
  };

  const loadTaskContext = async (id: string): Promise<boolean> => {
    const store = useAgentStore.getState();
    store.setView("chat");
    if (!(await store.loadSession(id)) || useAgentStore.getState().sessionId !== id) return false;
    closeSidebar();
    useReviewStore.getState().close();
    return true;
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
      if (!(await loadTaskContext(id))) return;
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
    const opener = tasksTrigger.current;
    if (target.kind === "verification" && opener) {
      closeSidebar();
      showVerificationRun(id, target.runId, opener);
    }
  };

  return { tasksTrigger, openTaskSession, loadTaskContext, openTaskRow };
}
