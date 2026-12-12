// @env node
import type { ActiveRun, RunBlocker, ToolRule } from "@shared/contract";

import { MAX_CONCURRENT_RUNS } from "../../shared/constants";
import { workspaceRoot, workspacesOverlap } from "../workspace/paths";
import type { AgentRun } from "./run";
import type { RunningSession, SessionAgent } from "./types";

export class SessionRuns {
  private readonly active = new Map<string, RunningSession>();
  private readonly sessionRules = new Map<string, ToolRule[]>();
  private cached?: SessionAgent;

  get size(): number {
    return this.active.size;
  }

  has(id: string): boolean {
    return this.active.has(id);
  }

  get(id: string): RunningSession | undefined {
    return this.active.get(id);
  }

  states(): ActiveRun[] {
    return [...this.active.values()].map(({ run }) => run.state);
  }

  cachedAgent(id: string): SessionAgent | undefined {
    return this.cached?.sessionId === id ? this.cached : undefined;
  }

  sessionAgent(id: string): SessionAgent | undefined {
    return this.active.get(id)?.agent ?? this.cachedAgent(id);
  }

  remember(agent: SessionAgent): void {
    this.cached = agent;
  }

  evict(id?: string): void {
    if (id === undefined || this.cached?.sessionId === id) this.cached = undefined;
  }

  forget(id: string): void {
    this.sessionRules.delete(id);
    this.evict(id);
  }

  rulesFor(id: string): ToolRule[] {
    const rules = this.sessionRules.get(id) ?? [];
    this.sessionRules.set(id, rules);
    return rules;
  }

  workspaceRuns(directory: string | undefined): AgentRun[] {
    if (!this.active.size) return [];
    const root = workspaceRoot(directory);
    return [...this.active.values()].flatMap(({ workspace, run }) =>
      workspacesOverlap(workspace, root) ? [run] : [],
    );
  }

  blocker(directory: string | undefined, targetId: string): RunBlocker | undefined {
    const run = this.active.get(targetId)?.run ?? this.workspaceRuns(directory)[0];
    if (run) {
      const { runId, sessionId } = run.state;
      return { kind: "workspace", run: { runId, sessionId } };
    }
    if (this.active.size >= MAX_CONCURRENT_RUNS) return { kind: "capacity" };
  }

  start(agent: SessionAgent, run: AgentRun): Promise<void> {
    const { sessionId, environment } = agent;
    // A synchronous run_started handler can request shutdown before start() returns.
    this.active.set(sessionId, {
      run,
      agent,
      workspace: workspaceRoot(environment.workingDirectory),
    });
    this.evict(sessionId);
    return run.start();
  }

  finish(agent: SessionAgent, selectedId: string | null): void {
    this.active.delete(agent.sessionId);
    if (selectedId === agent.sessionId) this.remember(agent);
  }

  async stopForExit(): Promise<void> {
    const results = await Promise.allSettled(
      [...this.active.values()].map(({ run }) => run.stopForExit()),
    );
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
    }
  }
}
