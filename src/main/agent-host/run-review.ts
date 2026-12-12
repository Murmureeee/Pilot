// @env node
import type { AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";

import type { ActiveRun } from "@shared/contract";

import { readFileChange } from "../workspace/file-changes";
import { relativeGitPath } from "../workspace/git";
import { captureGitSnapshot, compareGitSnapshots } from "../workspace/git-changes";
import { createGitTaskCheckpoint } from "../workspace/git-checkpoint";
import { captureGitCheckpointBase } from "../workspace/git-review-files";
import type {
  GitCheckpointBase,
  GitCommandObservation,
  GitSnapshot,
  RecordedFileChange,
} from "../workspace/types";
import type { AgentRunOptions, RunCheckpoint, SavedGitChanges, SavedMessageTask } from "./types";

export class RunReview {
  private readonly commandObservations: GitCommandObservation[] = [];
  private gitFilesBefore?: GitCheckpointBase;
  private readonly directory?: string;
  private readonly terminal?: AgentRunOptions["terminal"];
  readonly baseline: Promise<GitSnapshot>;
  readonly resumed: boolean;

  constructor(
    {
      environment,
      terminal,
      compaction,
    }: Pick<AgentRunOptions, "environment" | "terminal" | "compaction">,
    previous?: RunCheckpoint,
  ) {
    const { workingDirectory } = environment;
    this.directory = workingDirectory;
    this.terminal = terminal;
    this.resumed = previous !== undefined;
    this.baseline = previous
      ? Promise.resolve(
          previous.gitBaseline === undefined ? { unavailable: true } : previous.gitBaseline,
        )
      : compaction?.mode === "manual"
        ? Promise.resolve({ unavailable: true })
        : captureGitSnapshot(workingDirectory);
  }

  async prepare(signal: AbortSignal): Promise<GitSnapshot> {
    const gitBaseline = await this.baseline;
    const { directory } = this;
    if (!this.resumed && !signal.aborted && directory && gitBaseline && "root" in gitBaseline)
      this.gitFilesBefore = await captureGitCheckpointBase(directory, gitBaseline);
    return gitBaseline;
  }

  observe(tool: AgentTool): AgentTool {
    return {
      ...tool,
      execute: async (...args) => {
        const { directory, terminal } = this;
        if (!this.gitFilesBefore || !directory || terminal?.hasActiveProcesses())
          return tool.execute(...args);
        const activity = terminal?.startedProcesses;
        const before = await captureGitSnapshot(directory);
        args[2]?.throwIfAborted();
        try {
          return await tool.execute(...args);
        } finally {
          const after = await captureGitSnapshot(directory);
          // Concurrent terminal writes cannot be attributed to this command.
          if (terminal?.startedProcesses === activity)
            this.commandObservations.push({ before, after });
        }
      },
    };
  }

  private recordedGitChanges(
    directory: string,
    root: string,
    messages: AgentMessage[],
  ): Map<string, RecordedFileChange[]> {
    const files = new Map<string, RecordedFileChange[]>();
    for (const message of messages) {
      if (message.role !== "toolResult") continue;
      const change = readFileChange(message.toolName, message.details);
      if (!change) continue;
      const path = relativeGitPath(directory, root, change.absolutePath);
      const changes = files.get(path) ?? [];
      changes.push(change);
      files.set(path, changes);
    }
    return files;
  }

  async finish(
    state: ActiveRun,
    run: RunCheckpoint,
    messages: AgentMessage[],
  ): Promise<SavedGitChanges | null> {
    const { runId, workingDirectory } = state;
    await this.terminal?.stopRun(state);
    const current = await captureGitSnapshot(workingDirectory ?? undefined);
    const view = compareGitSnapshots(run.gitBaseline, current, "finished", this.resumed);
    if (!view) return null;
    const checkpoint =
      workingDirectory && current && "root" in current
        ? await createGitTaskCheckpoint(
            runId,
            workingDirectory,
            run.gitBaseline,
            current,
            this.gitFilesBefore,
            view,
            this.recordedGitChanges(workingDirectory, current.root, messages.slice(run.startIndex)),
            this.commandObservations,
          )
        : undefined;
    return {
      type: "pilot_git_changes",
      workingDirectory,
      view,
      checkpoint,
      snapshot: checkpoint ? undefined : current,
    };
  }
}

export function messageWorkspace(
  baseline: RunCheckpoint["gitBaseline"],
  changes: SavedGitChanges | null,
): SavedMessageTask["workspace"] {
  const git = changes?.checkpoint;
  return git &&
    baseline &&
    "root" in baseline &&
    baseline.root === git.snapshot.root &&
    baseline.head === git.snapshot.head
    ? {
        kind: "git",
        snapshot: { root: git.snapshot.root, head: git.snapshot.head },
        files: git.files,
      }
    : baseline === null && changes === null
      ? { kind: "folder" }
      : { kind: "unknown" };
}
