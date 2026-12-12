// @env node
import type { AgentMessage } from "@earendil-works/pi-agent-core";

import type { Snapshot } from "@shared/contract";

import { compactedContext, contextSize, transcriptUsage } from "./context-compaction";
import { failedRunOf, interruptedRunOf } from "./recovery";
import type { SessionImages } from "./session-images";
import type { SessionRuns } from "./session-runs";
import type { SessionStore } from "./session-store";
import { toUiMessages } from "./transcript-messages";
import type { AgentSessionView, SnapshotSelection } from "./types";

export function createSessionView(
  store: SessionStore,
  sessionId: string,
  history: AgentMessage[],
  contextWindow: number,
): AgentSessionView {
  const compactions = store.compactions(sessionId);
  const messages = toUiMessages(
    history,
    "s",
    undefined,
    compactions,
    store.messageHistory(sessionId).tasks,
    sessionId,
  );
  return {
    messages,
    // Match the stream counter, which does not count system messages.
    nextId: messages.filter(({ role }) => role !== "system").length,
    usage: transcriptUsage(history, compactions),
    contextTokens: contextSize(compactedContext(history, compactions.at(-1))),
    error: null,
    contextWindow: Number.isFinite(contextWindow) && contextWindow > 0 ? contextWindow : null,
  };
}

export function sessionSnapshot(
  store: SessionStore,
  runs: SessionRuns,
  images: SessionImages,
  selection: SnapshotSelection,
): Snapshot {
  const { sessionId, draft, worktree, workingDirectory, settings, contextWindow } = selection;
  const composerId = sessionId ?? draft.id;
  const ownRun = sessionId ? runs.get(sessionId)?.run : undefined;
  const view = sessionId ? runs.sessionAgent(sessionId)?.view : undefined;
  const sessions = store.list();
  // Resolving the working directory also reads the checkpoint. Hydrate its cache from the cold transcript first.
  const history = sessionId && !view ? store.load(sessionId) : undefined;
  const checkpoint = !ownRun && sessionId ? store.checkpoint(sessionId) : undefined;
  const conflictingRuns = ownRun ? [ownRun] : runs.workspaceRuns(workingDirectory());
  const storedMessages = history ?? (sessionId && checkpoint ? store.load(sessionId) : []);
  const compactions = sessionId ? store.compactions(sessionId) : [];
  return {
    sessionId,
    composerId,
    composerDraft: sessionId ? store.loadDraft(sessionId) : draft.draft,
    draftImages: store.loadDraftImages(composerId),
    draftSettings: sessionId ? {} : draft.settings,
    draftWorkingDirectory: sessionId ? null : (draft.workingDirectory ?? null),
    draftStandalone: sessionId ? undefined : draft.standalone,
    worktree,
    sessions,
    recentProjects: store.listRecentProjects(sessions),
    messages: images.project(
      sessionId,
      view && !checkpoint
        ? view.messages
        : sessionId
          ? toUiMessages(
              storedMessages,
              "s",
              undefined,
              compactions,
              store.messageHistory(sessionId).tasks,
              sessionId,
            )
          : [],
    ),
    status: ownRun?.state.status ?? "idle",
    activeRuns: runs.states(),
    workspaceRunIds: conflictingRuns.map(({ state }) => state.runId),
    interruptedRun: sessionId ? (interruptedRunOf(sessionId, checkpoint) ?? null) : null,
    failedRun: sessionId ? (failedRunOf(sessionId, checkpoint) ?? null) : null,
    pendingPermissions: ownRun?.pendingPermissions ?? [],
    pendingProjectTrust: ownRun?.pendingProjectTrust ?? null,
    pendingQuestion: ownRun?.pendingQuestion ?? null,
    error: view?.error ?? null,
    settings,
    sessionStorageUpgrade: store.storageUpgrade(),
    usage: view ? { ...view.usage } : transcriptUsage(storedMessages, compactions),
    contextWindow: ownRun && view ? view.contextWindow : contextWindow,
    contextTokens: view
      ? view.contextTokens
      : contextSize(compactedContext(storedMessages, compactions.at(-1))),
    steerCount: ownRun?.steerCount ?? 0,
  };
}
