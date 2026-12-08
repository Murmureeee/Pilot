// @env node
import type { WebContents } from "electron";

import { IPC } from "../../shared/contract";
import type { AgentHost } from "../agent-host/host";
import { WORKSPACE_SEARCH_EXPIRED, WORKSPACE_SEARCH_REQUEST_LIMIT } from "../workspace/constants";
import { createToolPathResolver } from "../workspace/paths";
import { searchWorkspace, workspaceSearchPage } from "../workspace/search";
import type { WorkspaceSearchRequest } from "../workspace/types";
import { handle } from "./transport";

export function registerWorkspaceSearchRoutes(host: AgentHost): void {
  const senders = new WeakMap<WebContents, Map<string, WorkspaceSearchRequest>>();

  const cancel = (requests: Map<string, WorkspaceSearchRequest>, id: string): void => {
    const request = requests.get(id);
    if (!request) return;
    requests.delete(id);
    request.controller.abort(new Error(WORKSPACE_SEARCH_EXPIRED));
  };

  const requestsFor = (sender: WebContents): Map<string, WorkspaceSearchRequest> => {
    const existing = senders.get(sender);
    if (existing) return existing;
    const requests = new Map<string, WorkspaceSearchRequest>();
    senders.set(sender, requests);
    sender.once("destroyed", () => {
      for (const id of requests.keys()) cancel(requests, id);
      senders.delete(sender);
    });
    return requests;
  };

  const checkScope = (composerId: string, workingDirectory: string): void => {
    host.checkComposerId(composerId);
    host.checkWorkingDirectory(workingDirectory);
    host.checkWorkspaceAvailable(workingDirectory);
  };

  handle(IPC.agentSearchWorkspace, async ({ sender }, query, workingDirectory, composerId, id) => {
    checkScope(composerId, workingDirectory);
    const requests = requestsFor(sender);
    cancel(requests, id);
    for (const [oldId, old] of requests) {
      if (old.composerId !== composerId || old.workingDirectory !== workingDirectory)
        cancel(requests, oldId);
    }
    const oldest = requests.keys().next().value;
    if (oldest && requests.size >= WORKSPACE_SEARCH_REQUEST_LIMIT) cancel(requests, oldest);
    const controller = new AbortController();
    const request = { controller, composerId, workingDirectory };
    requests.set(id, request);
    try {
      const snapshot = await searchWorkspace(workingDirectory, query, controller.signal);
      controller.signal.throwIfAborted();
      checkScope(composerId, workingDirectory);
      createToolPathResolver(workingDirectory)(".");
      const page = workspaceSearchPage(snapshot, 0);
      if (page.nextOffset === undefined) requests.delete(id);
      else requests.set(id, { ...request, snapshot });
      return page;
    } catch (error) {
      if (requests.get(id) === request) requests.delete(id);
      throw error;
    }
  });

  handle(IPC.agentMoreWorkspaceSearch, ({ sender }, id, offset) => {
    const requests = senders.get(sender);
    const request = requests?.get(id);
    if (!requests || !request?.snapshot) throw new Error(WORKSPACE_SEARCH_EXPIRED);
    if (offset >= request.snapshot.entries.length) throw new Error(WORKSPACE_SEARCH_EXPIRED);
    try {
      checkScope(request.composerId, request.workingDirectory);
      createToolPathResolver(request.workingDirectory)(".");
      const page = workspaceSearchPage(request.snapshot, offset);
      if (page.nextOffset === undefined) requests.delete(id);
      return page;
    } catch (error) {
      cancel(requests, id);
      throw error;
    }
  });

  handle(IPC.agentCancelWorkspaceSearch, ({ sender }, id) => {
    const requests = senders.get(sender);
    if (requests) cancel(requests, id);
  });
}
