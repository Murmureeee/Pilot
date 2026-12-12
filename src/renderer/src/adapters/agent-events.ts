// @env browser
// 事件 → UI 状态的纯函数 reducer（NFR-6：独立测试覆盖）。
import type {
  ActiveRun,
  AgentStatus,
  FailedRun,
  InterruptedRun,
  PermissionRequest,
  QuestionRequest,
  SessionMeta,
  UsageTotals,
  UiAgentEvent,
  UiMessage,
} from "@shared/contract";
import type { ProjectTrustRequest } from "@shared/project-config";

import { applyMessageEvent } from "../../../shared/message-events";

export interface AgentUiState {
  status: AgentStatus;
  activeRuns: ActiveRun[];
  workspaceRunIds: string[];
  interruptedRun: InterruptedRun | null;
  failedRun: FailedRun | null;
  messages: UiMessage[];
  streamingLayout?: UiMessage[];
  sessionId: string | null;
  error: string | null;
  usage: UsageTotals & { costTotal: number };
  /** 当前模型上下文的 token 占用，压缩后可使用估算值。 */
  contextTokens: number;
  contextWindow: number | null;
  steerCount: number;
  sessions: SessionMeta[];
  recentProjects: string[];
  pendingPermissions: PermissionRequest[];
  pendingProjectTrust: ProjectTrustRequest | null;
  pendingQuestion: QuestionRequest | null;
}

export function initialAgentUiState(): AgentUiState {
  return {
    status: "idle",
    activeRuns: [],
    workspaceRunIds: [],
    interruptedRun: null,
    failedRun: null,
    messages: [],
    sessionId: null,
    error: null,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costTotal: 0 },
    contextTokens: 0,
    contextWindow: null,
    steerCount: 0,
    sessions: [],
    recentProjects: [],
    pendingPermissions: [],
    pendingProjectTrust: null,
    pendingQuestion: null,
  };
}

export function applyAgentEvent(state: AgentUiState, event: UiAgentEvent): AgentUiState {
  const next = reduceAgentEvent(state, event);
  if (next === state) return state;
  if (
    (event.type === "assistant_delta" || event.type === "thinking_delta") &&
    state.status !== "idle" &&
    state.messages.at(-1)?.streaming &&
    state.messages.at(-1)?.id === event.id
  ) {
    return { ...next, streamingLayout: state.streamingLayout ?? state.messages };
  }
  if (
    state.streamingLayout &&
    (next.sessionId !== state.sessionId ||
      next.messages !== state.messages ||
      next.status === "idle")
  )
    return { ...next, streamingLayout: undefined };
  return next;
}

function reduceAgentEvent(state: AgentUiState, event: UiAgentEvent): AgentUiState {
  if (event.type === "run_started") {
    const belongsToSelection = event.run.sessionId === state.sessionId;
    return {
      ...state,
      activeRuns: [
        ...state.activeRuns.filter(({ sessionId }) => sessionId !== event.run.sessionId),
        event.run,
      ],
      ...(belongsToSelection
        ? {
            workspaceRunIds: [event.run.runId],
            status: event.run.status,
            error: null,
            interruptedRun: null,
            failedRun: null,
          }
        : {}),
    };
  }

  if ("run" in event) {
    const index = state.activeRuns.findIndex(
      ({ runId, sessionId }) => runId === event.run.runId && sessionId === event.run.sessionId,
    );
    if (index < 0) return state;
    const active = state.activeRuns[index];
    const belongsToSelection = event.run.sessionId === state.sessionId;
    if (event.type === "model_retry") {
      return {
        ...state,
        activeRuns: state.activeRuns.with(index, { ...active, retry: event.retry ?? undefined }),
        messages: belongsToSelection ? applyMessageEvent(state.messages, event) : state.messages,
      };
    }
    if (event.type === "context_compacting") {
      return {
        ...state,
        activeRuns: state.activeRuns.with(index, { ...active, compacting: event.compacting }),
      };
    }
    if (event.type === "status") {
      const { approvalKind: _approvalKind, questionRequestId: _questionRequestId, ...run } = active;
      const approvalKind = event.status === "waiting_approval" ? event.approvalKind : undefined;
      return {
        ...state,
        activeRuns:
          event.status === "idle"
            ? state.activeRuns.toSpliced(index, 1)
            : state.activeRuns.with(index, {
                ...run,
                status: event.status,
                ...(approvalKind && { approvalKind }),
                ...(event.questionRequestId && { questionRequestId: event.questionRequestId }),
              }),
        workspaceRunIds:
          event.status === "idle" && state.workspaceRunIds.includes(active.runId)
            ? state.workspaceRunIds.filter((id) => id !== active.runId)
            : state.workspaceRunIds,
        ...(belongsToSelection
          ? {
              status: event.status,
              interruptedRun: event.status === "idle" ? (event.interruptedRun ?? null) : null,
              failedRun: event.status === "idle" ? (event.failedRun ?? null) : null,
              pendingPermissions:
                event.status === "waiting_approval" ? state.pendingPermissions : [],
              pendingProjectTrust:
                event.status === "waiting_approval" ? state.pendingProjectTrust : null,
              pendingQuestion:
                approvalKind === "question" &&
                event.questionRequestId === state.pendingQuestion?.requestId
                  ? state.pendingQuestion
                  : null,
              steerCount: event.status === "idle" ? 0 : state.steerCount,
            }
          : {}),
      };
    }
    if (!belongsToSelection) return state;
  }

  switch (event.type) {
    case "notification_history_changed":
    case "terminal_reveal":
    case "task_mcp_failure":
    case "next_turn_queue":
    case "verification_updated":
    case "snapshot":
      return state;
    case "sessions":
      return {
        ...state,
        sessions: event.sessions,
        recentProjects: event.recentProjects,
        sessionId: event.activeSessionId ?? state.sessionId,
      };
    case "usage":
      return {
        ...state,
        usage: { ...event.tokens, costTotal: event.costTotal },
        contextTokens: event.contextTokens,
        contextWindow: event.contextWindow,
      };
    case "context_compacted":
      return {
        ...state,
        contextTokens: event.contextTokens,
        messages: applyMessageEvent(state.messages, event),
      };
    case "queue":
      return { ...state, steerCount: event.steerCount };
    case "permission_request": {
      const { run: _run, ...request } = event;
      return { ...state, pendingPermissions: [...state.pendingPermissions, request] };
    }
    case "permission_resolved":
      return {
        ...state,
        messages: applyMessageEvent(state.messages, event),
        pendingPermissions: state.pendingPermissions.filter(
          ({ requestId }) => requestId !== event.requestId,
        ),
      };
    case "question_request": {
      const { run: _run, ...request } = event;
      return { ...state, pendingQuestion: request };
    }
    case "question_resolved":
      return state.pendingQuestion?.requestId === event.requestId
        ? { ...state, pendingQuestion: null }
        : state;
    case "project_trust_request": {
      const { run: _run, ...request } = event;
      return { ...state, pendingProjectTrust: request };
    }
    case "project_trust_resolved":
      return state.pendingProjectTrust?.requestId === event.requestId
        ? { ...state, pendingProjectTrust: null }
        : state;
    case "error":
      return { ...state, error: event.message };
    default: {
      if ("sessionId" in event && event.sessionId !== state.sessionId) return state;
      const messages = applyMessageEvent(state.messages, event);
      return messages === state.messages ? state : { ...state, messages };
    }
  }
}
