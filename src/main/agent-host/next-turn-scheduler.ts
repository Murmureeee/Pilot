// @env node
import { isDeepStrictEqual } from "node:util";

import type {
  NextTurnQueueEntry,
  NextTurnQueuePause,
  NextTurnQueueReceipt,
  PromptInput,
  SessionMeta,
} from "@shared/contract";

import { promptFromDraft, trimPrompt } from "../../shared/mentions";
import type { SessionStore } from "./session-store";
import type { NextTurnQueue } from "./types";

export class NextTurnScheduler {
  private readonly ready = new Set<string>();
  private drainScheduled = false;

  constructor(
    private readonly store: SessionStore,
    private readonly notify: (id: string) => void,
    private readonly canDrain: (id: string) => boolean,
    private readonly launch: (
      session: SessionMeta,
      entry: NextTurnQueueEntry,
    ) => Promise<void> | "busy" | "project-trust",
  ) {}

  read(id: string): NextTurnQueue {
    const { store } = this;
    const queue = store.nextTurnQueue(id);
    const accepted = queue.entries.length ? store.acceptedNextTurnIds(id) : undefined;
    const entries = queue.entries.filter((entry) => !accepted?.has(entry.id));
    if (entries.length !== queue.entries.length) {
      try {
        store.saveNextTurnQueue(id, {
          ...queue,
          entries,
          pause: entries.length ? queue.pause : undefined,
        });
      } catch (error) {
        console.warn("无法清理已接收的下一轮消息", error);
      }
    }
    const pause = entries.length
      ? (queue.pause ?? (this.ready.has(id) ? undefined : { kind: "restart" as const }))
      : undefined;
    return { ...queue, entries, pause };
  }

  enqueue(
    id: string,
    submissionId: string,
    input: PromptInput,
    expectedDirectory: string | null,
    validate: () => void,
  ): NextTurnQueueReceipt {
    const { store } = this;
    const queue = this.read(id);
    const previous = queue.received.find((receipt) => receipt.id === submissionId);
    if (previous) return previous;
    validate();
    const receipt = { id: submissionId, queuedAt: Date.now() };
    const entry = { ...receipt, workingDirectory: expectedDirectory, input };
    store.saveNextTurnQueue(id, {
      entries: [...queue.entries, entry],
      received: [...queue.received, receipt],
      pause: queue.pause,
    });
    this.clearQueuedDraft(id, input);
    if (!queue.pause) this.ready.add(id);
    this.notify(id);
    return receipt;
  }

  private clearQueuedDraft(id: string, input: PromptInput): void {
    const { store } = this;
    try {
      const draft = trimPrompt(promptFromDraft(store.loadDraft(id)));
      if (input.text === draft.text && isDeepStrictEqual(input.mentions, draft.mentions))
        store.saveDraft(id, []);
      if (input.images?.length && isDeepStrictEqual(input.images, store.loadDraftImages(id)))
        store.saveDraftImages(id, []);
    } catch (error) {
      // The queue receipt is already durable even if draft cleanup fails.
      console.warn("无法清理已入队的草稿", error);
    }
  }

  move(id: string, source: string, target: string, placement: "before" | "after"): void {
    if (source === target) return;
    const queue = this.read(id);
    const moved = queue.entries.find((entry) => entry.id === source);
    const entries = queue.entries.filter((entry) => entry.id !== source);
    const position = entries.findIndex((entry) => entry.id === target);
    if (!moved || position < 0) throw new Error("这条待发消息已处理。");
    entries.splice(position + (placement === "after" ? 1 : 0), 0, moved);
    this.store.saveNextTurnQueue(id, { ...queue, entries });
    this.notify(id);
  }

  steered(id: string): void {
    if (!this.read(id).entries.length) this.ready.delete(id);
    this.notify(id);
  }

  withdraw(id: string, submissionId: string): boolean {
    const queue = this.read(id);
    const entries = queue.entries.filter((entry) => entry.id !== submissionId);
    if (entries.length === queue.entries.length) return false;
    this.store.saveNextTurnQueue(id, {
      ...queue,
      entries,
      pause: entries.length ? queue.pause : undefined,
    });
    if (!entries.length) this.ready.delete(id);
    this.notify(id);
    this.schedule();
    return true;
  }

  resume(id: string, running: boolean): void {
    const { store } = this;
    const session = store.getMeta(id);
    const queue = this.read(id);
    if (!queue.entries.length || !session || session.archived) return;
    if (running || store.checkpoint(id)) throw new Error("请先完成或结束当前任务，再继续发送。");
    store.saveNextTurnQueue(id, { ...queue, pause: undefined });
    this.ready.add(id);
    this.notify(id);
    this.schedule();
  }

  pauseForExit(): void {
    for (const id of this.ready) this.pause(id, { kind: "restart" });
  }

  pause(id: string, pause: NextTurnQueuePause): void {
    if (!this.ready.delete(id)) return;
    try {
      const queue = this.read(id);
      if (queue.entries.length) this.store.saveNextTurnQueue(id, { ...queue, pause });
    } catch (error) {
      console.warn("无法保存下一轮发送的暂停状态", error);
    }
    this.notify(id);
  }

  schedule(): void {
    if (!this.ready.size || this.drainScheduled) return;
    this.drainScheduled = true;
    queueMicrotask(() => {
      this.drainScheduled = false;
      for (const id of this.ready) {
        if (!this.canDrain(id)) continue;
        try {
          this.startNextTurn(id);
        } catch (error) {
          this.pause(id, {
            kind: "blocked",
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
    });
  }

  private startNextTurn(id: string): void {
    const { store } = this;
    const session = store.getMeta(id);
    const queue = this.read(id);
    const [entry, ...entries] = queue.entries;
    if (!session || session.archived || !entry || queue.pause) {
      this.ready.delete(id);
      return;
    }
    const run = this.launch(session, entry);
    if (run === "busy") return;
    if (run === "project-trust") {
      this.pause(id, { kind: "blocked", action: "project-trust" });
      return;
    }
    void run.catch((error: unknown) => {
      this.pause(id, { kind: "failed" });
      console.warn("下一轮消息的运行异常结束", error);
    });
    store.saveNextTurnQueue(id, { ...queue, entries });
    if (!entries.length) this.ready.delete(id);
    this.notify(id);
  }
}
