// @env node
import { randomUUID } from "node:crypto";

import type {
  GitCheckpointDiff,
  GitRollbackPreview,
  GitRollbackSelection,
  MessageRollbackPreview,
  Snapshot,
} from "@shared/contract";

import { gitCheckpointDiff, rollbackTarget, verifyGitRollback } from "../workspace/git-checkpoint";
import { replaceGitWorktreeFile } from "../workspace/git-review-files";
import { buildTextDiff } from "../workspace/text-diff";
import type {
  GitCheckpointFile,
  GitRollbackOperation,
  GitTaskCheckpoint,
} from "../workspace/types";
import { settleGitRollback } from "./git-review";
import {
  applyMessageRollbackFiles,
  prepareMessageRollback,
  recoverMessageRollbackFiles,
} from "./message-rollback";
import type { SessionStore } from "./session-store";
import type { MessageRollbackOperation, SavedGitChanges } from "./types";

export class SessionRollbacks {
  private gitRollback?: GitRollbackOperation;
  private messageRollback?: MessageRollbackOperation;
  private applying = false;
  private previewGeneration = 0;

  constructor(
    private readonly store: SessionStore,
    private readonly selection: (
      id: string,
      expected?: string | null,
    ) => { sessionId: string | null; directory: string | undefined },
    private readonly checkRollbackAvailable: (directory: string | undefined) => void,
    private readonly onMessagesChanged: (id: string) => Snapshot,
    private readonly onIdle: () => void,
  ) {}

  get busy(): boolean {
    return this.applying;
  }

  invalidate(): void {
    this.gitRollback = undefined;
    this.messageRollback = undefined;
    this.previewGeneration++;
  }

  private async apply<Result>(operation: () => Promise<Result>): Promise<Result> {
    this.applying = true;
    try {
      return await operation();
    } finally {
      this.applying = false;
      this.onIdle();
    }
  }

  gitRecord(id: string, directory: string | undefined): SavedGitChanges | undefined {
    const saved = this.store.lastGitChanges(id);
    if (!saved || saved.workingDirectory !== (directory ?? null)) return;
    if (!saved.checkpoint?.pending || !directory || this.applying) return saved;
    const checkpoint = settleGitRollback(saved.checkpoint, directory);
    const recovered = { ...saved, checkpoint };
    const { messages, checkpoint: running } = this.store.read(id);
    this.store.writeTranscript(id, messages, running, recovered);
    return recovered;
  }

  private selectedGitCheckpoint(
    composerId: string,
    id: string,
    path: string,
  ): {
    saved: SavedGitChanges;
    checkpoint: GitTaskCheckpoint;
    file: GitCheckpointFile;
    directory: string;
  } {
    const { sessionId, directory } = this.selection(composerId);
    const saved = sessionId && directory ? this.gitRecord(sessionId, directory) : undefined;
    const checkpoint = saved?.checkpoint;
    const file = checkpoint?.files.find((entry) => entry.path === path);
    if (
      !saved ||
      !directory ||
      !checkpoint ||
      checkpoint.id !== id ||
      !file ||
      this.store.checkpoint(composerId)
    )
      throw new Error("检查点已更新，请重新预览撤销范围。");
    return { saved, checkpoint, file, directory };
  }

  getGitCheckpointDiff(composerId: string, id: string, path: string): GitCheckpointDiff {
    const { checkpoint, file, directory } = this.selectedGitCheckpoint(composerId, id, path);
    return gitCheckpointDiff(directory, checkpoint, file);
  }

  async previewGitRollback(
    composerId: string,
    selection: GitRollbackSelection,
  ): Promise<GitRollbackPreview> {
    const generation = this.previewGeneration;
    const { checkpoint, directory, file } = this.selectedGitCheckpoint(
      composerId,
      selection.checkpointId,
      selection.path,
    );
    this.checkRollbackAvailable(directory);
    await verifyGitRollback(directory, checkpoint.snapshot, [file]);
    if (generation !== this.previewGeneration)
      throw new Error("检查点已更新，请重新预览撤销范围。");
    const current = this.selectedGitCheckpoint(composerId, checkpoint.id, file.path);
    this.checkRollbackAvailable(directory);
    const after = rollbackTarget(directory, current.checkpoint, current.file, selection);
    const token = randomUUID();
    this.gitRollback = {
      token,
      sessionId: composerId,
      checkpointId: checkpoint.id,
      file: current.file,
      after,
    };
    return {
      token,
      path: file.path,
      operation: after ? (file.after ? "modify" : "create") : "delete",
      diff: buildTextDiff(file.after?.text ?? null, after?.text ?? "").diff,
    };
  }

  async applyGitRollback(composerId: string, token: string): Promise<void> {
    this.checkRollbackAvailable(this.selection(composerId).directory);
    const operation = this.gitRollback;
    if (!operation || operation.token !== token || operation.sessionId !== composerId)
      throw new Error("检查点已更新，请重新预览撤销范围。");
    this.gitRollback = undefined;
    return this.apply(async () => {
      const { checkpoint, file, directory } = this.selectedGitCheckpoint(
        composerId,
        operation.checkpointId,
        operation.file.path,
      );
      if (file.revision !== operation.file.revision || file.after === undefined)
        throw new Error("检查点已更新，请重新预览撤销范围。");
      await verifyGitRollback(directory, checkpoint.snapshot, [file]);
      const { saved } = this.selectedGitCheckpoint(composerId, checkpoint.id, file.path);
      const { messages } = this.store.read(composerId);
      // If the app closes between the file write and transcript update, compare both recorded versions.
      const journal = {
        ...checkpoint,
        pending: { path: file.path, after: operation.after, revision: randomUUID() },
      };
      this.store.writeTranscript(composerId, messages, undefined, {
        ...saved,
        checkpoint: journal,
      });
      try {
        replaceGitWorktreeFile(
          directory,
          checkpoint.snapshot.root,
          file.path,
          file.after,
          operation.after,
        );
      } finally {
        this.store.writeTranscript(composerId, messages, undefined, {
          ...saved,
          checkpoint: settleGitRollback(journal, directory),
        });
      }
    });
  }

  async previewMessageRollback(
    composerId: string,
    messageId: string,
  ): Promise<MessageRollbackPreview> {
    const { sessionId, directory } = this.selection(composerId);
    const generation = this.previewGeneration;
    if (!sessionId) throw new Error("找不到该会话。");
    this.checkRollbackAvailable(directory);
    const store = this.store;
    store.assertRewindAvailable(composerId);
    this.gitRecord(composerId, directory);
    let record = store.read(composerId);
    if (record.checkpoint && !record.checkpoint.failure)
      throw new Error("此聊天有未结束的任务。请先继续该任务。");
    const previous = record.messageHistory.rollback;
    if (previous) {
      if (previous.directory !== directory) throw new Error("工作目录已变更，无法完成上一次撤销。");
      await this.apply(async () => {
        await recoverMessageRollbackFiles(previous);
        store.writeTranscript(
          composerId,
          record.messages,
          record.checkpoint,
          record.gitChanges ?? null,
          record.compactions,
          { tasks: record.messageHistory.tasks },
        );
        record = store.read(composerId);
      });
    }
    const plan = await prepareMessageRollback(record, messageId, directory);
    this.selection(composerId, directory ?? null);
    if (generation !== this.previewGeneration)
      throw new Error("检查点已更新，请重新预览撤销范围。");
    this.checkRollbackAvailable(directory);
    if (plan.preview.conflicts.length) {
      this.messageRollback = undefined;
      return plan.preview;
    }
    const token = randomUUID();
    this.messageRollback = { token, sessionId: composerId, messageId, revision: plan.revision };
    return { ...plan.preview, token };
  }

  async applyMessageRollback(composerId: string, token: string): Promise<Snapshot> {
    const { directory } = this.selection(composerId);
    this.checkRollbackAvailable(directory);
    const operation = this.messageRollback;
    if (!operation || operation.token !== token || operation.sessionId !== composerId)
      throw new Error("检查点已更新，请重新预览撤销范围。");
    this.messageRollback = undefined;
    return this.apply(async () => {
      const store = this.store;
      const record = store.read(composerId);
      const plan = await prepareMessageRollback(record, operation.messageId, directory);
      this.selection(composerId, directory ?? null);
      if (plan.preview.conflicts.length) throw new Error(plan.preview.conflicts[0].reason);
      if (record.messageHistory.rollback || plan.revision !== operation.revision)
        throw new Error("检查点已更新，请重新预览撤销范围。");
      store.assertRewindAvailable(composerId);
      const { journal } = plan;
      if (journal) {
        store.writeTranscript(
          composerId,
          record.messages,
          record.checkpoint,
          record.gitChanges ?? null,
          record.compactions,
          { ...record.messageHistory, rollback: journal },
        );
      }
      try {
        if (journal) applyMessageRollbackFiles(journal);
        store.finishMessageRollback(composerId, record, plan.endIndex);
      } catch (error) {
        if (journal && store.messageHistory(composerId).rollback) {
          await recoverMessageRollbackFiles(journal);
          store.writeTranscript(
            composerId,
            record.messages,
            record.checkpoint,
            record.gitChanges ?? null,
            record.compactions,
            record.messageHistory,
          );
        }
        throw error;
      }
      return this.onMessagesChanged(composerId);
    });
  }
}
