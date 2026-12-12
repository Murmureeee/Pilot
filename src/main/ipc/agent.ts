// @env node
import { IPC } from "../../shared/contract";
import { runAgentSmoke } from "../agent-host/smoke";
import { handle } from "./transport";
import type { IpcContext } from "./types";
import { registerWorkspaceSearchRoutes } from "./workspace-search";

export function registerAgentRoutes({
  host,
  exit,
  background,
}: Pick<IpcContext, "host" | "exit" | "background">): void {
  handle(IPC.runAgentSmoke, () => runAgentSmoke());
  handle(IPC.agentGetSnapshot, () => host.getSnapshot());
  handle(IPC.agentSyncSnapshot, (event) => {
    host.publishSnapshot(background.rendererReady(event.sender) ? "reveal" : undefined);
  });
  registerWorkspaceSearchRoutes(host);
  handle(IPC.agentPrompt, (_event, input, expectedDirectory, composerId) => {
    exit.checkWorkAllowed();
    const result = host.prompt(input, composerId, expectedDirectory);
    return result instanceof Promise ? null : result;
  });
  handle(IPC.agentNextTurnQueue, (_event, composerId) => {
    host.checkComposerId(composerId);
    if (host.selectedSessionId() !== composerId) return { entries: [] };
    const { entries, pause } = host.nextTurnQueue(composerId);
    return { entries, pause };
  });
  handle(IPC.agentQueueNextTurn, (_event, composerId, submissionId, input, directory) => {
    exit.checkWorkAllowed();
    return host.queueNextTurn(composerId, submissionId, input, directory);
  });
  handle(IPC.agentWithdrawNextTurn, (_event, composerId, submissionId) =>
    host.withdrawNextTurn(composerId, submissionId),
  );
  handle(IPC.agentSteerNextTurn, (_event, run, submissionId) =>
    host.steerNextTurn(run, submissionId),
  );
  handle(IPC.agentMoveNextTurn, (_event, id, source, target, placement) =>
    host.moveNextTurn(id, source, target, placement),
  );
  handle(IPC.agentContinueNextTurns, (_event, composerId) => {
    exit.checkWorkAllowed();
    host.continueNextTurns(composerId);
  });
  handle(IPC.agentResume, (_event, run, compact) => {
    exit.checkWorkAllowed();
    void host.resume(run, compact);
  });
  handle(IPC.agentCompact, (_event, composerId, focus) => {
    exit.checkWorkAllowed();
    void host.compact(composerId, focus);
  });
  handle(IPC.agentAbort, (_event, run) => host.abort(run));
  handle(IPC.agentStopSubtask, (_event, run, callId) => host.stopSubtask(run, callId));

  handle(IPC.agentClearQueue, (_event, run) => host.clearQueue(run));

  handle(IPC.toolPermissionRespond, (_event, run, requestId, decision) =>
    host.respondPermission(run, requestId, decision),
  );
  handle(IPC.toolQuestionRespond, (_event, run, requestId, response) =>
    host.respondQuestion(run, requestId, response),
  );
  handle(IPC.toolProjectTrustRespond, (_event, run, requestId, decision) =>
    host.respondProjectTrust(run, requestId, decision),
  );
}
