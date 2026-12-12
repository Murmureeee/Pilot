// @env node
import { IPC } from "../../shared/contract";
import { openExternalEditor } from "../workspace/editor";
import { readProjectGitHead } from "../workspace/git";
import { handle } from "./transport";
import type { IpcContext } from "./types";

export function registerGitRoutes({
  host,
  exit,
  getSettings,
  verification,
}: Pick<IpcContext, "host" | "exit" | "getSettings" | "verification">): void {
  handle(IPC.sessionGitHead, (_event, directory) =>
    directory === host.getProjectDirectory() ? readProjectGitHead(directory) : null,
  );
  handle(IPC.sessionGitChanges, (_event, composerId, live) => host.getGitChanges(composerId, live));
  handle(IPC.sessionGitDiff, (_event, composerId, request) =>
    host.getGitFileDiff(composerId, request),
  );
  handle(IPC.sessionGitPatch, (_event, composerId, request) =>
    host.getGitPatch(composerId, request),
  );
  handle(IPC.sessionGitComparisonOptions, (_event, composerId) =>
    host.getGitComparisonOptions(composerId),
  );
  handle(IPC.sessionGitComparison, (_event, composerId, request) =>
    host.getGitComparison(composerId, request),
  );
  handle(IPC.sessionGitComparisonDiff, (_event, composerId, request) =>
    host.getGitComparisonDiff(composerId, request),
  );
  handle(IPC.sessionGitDiffContext, (_event, composerId, request) =>
    host.getGitDiffContext(composerId, request),
  );
  handle(IPC.sessionStageGit, (_event, composerId, selection) =>
    host.stageGit(composerId, selection),
  );
  handle(IPC.sessionPreviewGitCommit, (_event, composerId, selections) =>
    host.previewGitCommit(composerId, selections),
  );
  handle(IPC.sessionCommitGit, (_event, composerId, token, message) =>
    host.commitGit(composerId, token, message),
  );
  handle(IPC.sessionGitBranches, (_event, composerId) => host.gitBranches(composerId));
  handle(IPC.sessionGitWorktrees, (_event, composerId) => host.gitWorktrees(composerId));
  handle(IPC.sessionWorkerLinks, () => host.workerLinks());
  handle(IPC.sessionWorkerCandidates, (_event, parentId) => host.workerCandidates(parentId));
  handle(IPC.sessionPreviewWorker, (_event, parentId, request) =>
    host.previewWorker(parentId, request),
  );
  handle(IPC.sessionConfirmWorker, (_event, parentId, token) => {
    exit.checkWorkAllowed();
    return host.confirmWorker(parentId, token);
  });
  handle(IPC.sessionSaveWorkerHandoff, (_event, workerId, note) =>
    host.saveWorkerHandoff(workerId, note),
  );
  handle(IPC.sessionWorkerEvidence, (_event, participantId, linkId) =>
    host.workerEvidence(participantId, linkId, verification),
  );
  handle(IPC.sessionCreateGitWorktree, async (_event, composerId, request) => {
    exit.checkWorkAllowed();
    const { sessionId, worktree } = await host.createWorktree(composerId, request);
    return { sessionId, worktree };
  });
  handle(IPC.sessionOpenGitWorktree, async (_event, composerId, id) => {
    await host.openWorktree(composerId, id);
  });
  handle(IPC.sessionPreviewGitWorktree, (_event, composerId, id) =>
    host.previewWorktree(composerId, id),
  );
  handle(IPC.sessionApplyGitWorktree, (_event, composerId, token, action) => {
    exit.checkWorkAllowed();
    return host.applyGitWorktree(composerId, token, action);
  });
  handle(IPC.sessionPreviewWorktreeArchive, (_event, id) => host.previewWorktreeArchive(id));
  handle(IPC.sessionSwitchGitBranch, (_event, composerId, token, request) => {
    exit.checkWorkAllowed();
    return host.switchGitBranch(composerId, token, request);
  });
  handle(IPC.sessionPreviewGitPush, (_event, composerId) => host.previewGitPush(composerId));
  handle(IPC.sessionPushGit, (_event, composerId, token) => {
    exit.checkWorkAllowed();
    return host.pushGit(composerId, token);
  });
  handle(IPC.sessionPreviewGitPullRequest, (_event, composerId) =>
    host.previewGitPullRequest(composerId),
  );
  handle(IPC.sessionGitPullRequestChecks, (_event, composerId) =>
    host.gitPullRequestChecks(composerId),
  );
  handle(IPC.sessionCreateGitPullRequest, (_event, composerId, token, draft) => {
    exit.checkWorkAllowed();
    return host.createGitPullRequest(composerId, token, draft);
  });
  handle(IPC.sessionGitCheckpointDiff, (_event, composerId, id, path) =>
    host.getGitCheckpointDiff(composerId, id, path),
  );
  handle(IPC.sessionPreviewGitRollback, (_event, composerId, selection) =>
    host.previewGitRollback(composerId, selection),
  );
  handle(IPC.sessionApplyGitRollback, (_event, composerId, token) =>
    host.applyGitRollback(composerId, token),
  );
  handle(IPC.sessionOpenGitLine, async (_event, composerId, request, line) => {
    const path = await host.getGitEditorPath(composerId, request, line);
    await openExternalEditor(path, line, getSettings().externalEditor);
  });
}
