// @env browser
import { useState, type JSX, type RefObject } from "react";

import { GitWorktreeDialog } from "@renderer/components/ai/git-worktree-dialog";
import {
  WorkerSessionsDialog,
  type WorkerDestination,
} from "@renderer/components/ai/worker-sessions-dialog";
import { WorkerWorktreeDialog } from "@renderer/components/ai/worker-worktree-dialog";
import { showFeedbackError } from "@renderer/lib/feedback";
import { useAgentStore } from "@renderer/stores/agent";
import { openWorkspaceReference, showVerificationRun } from "@renderer/stores/review";
import type { WorkerSessionLink } from "@shared/workers";

export function WorkerDialogs({
  workerContext,
  setWorkerContext,
  workerOpener,
  loadTaskContext,
  onChanged,
}: {
  workerContext: string | undefined;
  setWorkerContext(sessionId?: string): void;
  workerOpener: RefObject<HTMLButtonElement | null>;
  loadTaskContext(id: string): Promise<boolean>;
  onChanged(): void;
}): JSX.Element {
  const sessionId = useAgentStore((state) => state.sessionId);
  const [workerCreate, setWorkerCreate] = useState<string>();
  const [workerPreview, setWorkerPreview] = useState<{
    owner: string;
    worktree: string;
    activation: number;
  }>();
  const navigateWorker = async (
    link: WorkerSessionLink,
    destination: WorkerDestination,
  ): Promise<void> => {
    const id = destination.type === "merge" ? link.parentSessionId : link.workerSessionId;
    if (!(await loadTaskContext(id))) return;
    const opener = workerOpener.current;
    if (destination.type === "merge") {
      setWorkerPreview((previous) => ({
        owner: id,
        worktree: link.worktreeId,
        activation: (previous?.activation ?? 0) + 1,
      }));
    } else if (destination.type === "verification" && opener) {
      showVerificationRun(id, destination.runId, opener);
    } else if (destination.type === "file") {
      await openWorkspaceReference(
        { kind: "file", path: destination.path },
        link.workingDirectory,
        opener ?? undefined,
      );
    }
  };

  return (
    <>
      {workerContext && workerContext === sessionId && (
        <WorkerSessionsDialog
          key={workerContext}
          contextSessionId={workerContext}
          opener={() => workerOpener.current}
          onClose={() => setWorkerContext(undefined)}
          onAdd={() => setWorkerCreate(workerContext)}
          onOpenParent={(id) => {
            void loadTaskContext(id).then((loaded) => {
              if (loaded) setWorkerContext(id);
            });
          }}
          onNavigate={(link, destination) =>
            void navigateWorker(link, destination).catch((cause: unknown) =>
              showFeedbackError("无法打开工作会话。", cause),
            )
          }
        />
      )}
      {workerCreate && workerCreate === sessionId && (
        <WorkerWorktreeDialog
          parentSessionId={workerCreate}
          open
          onOpenChange={(next) => {
            if (!next) {
              setWorkerCreate(undefined);
              setWorkerContext(workerCreate);
            }
          }}
          onChanged={() => {
            setWorkerCreate(undefined);
            setWorkerContext(workerCreate);
          }}
          returnFocus={() => workerOpener.current}
        />
      )}
      {workerPreview && workerPreview.owner === sessionId && (
        <GitWorktreeDialog
          composerId={workerPreview.owner}
          onChanged={onChanged}
          menuActivation={workerPreview.activation}
          initialWorktreeId={workerPreview.worktree}
          returnFocus={workerOpener}
        />
      )}
    </>
  );
}
