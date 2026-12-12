// @env all
import type { UiAgentEvent } from "@shared/contract";

export function batchStreamEvents(
  publish: (event: UiAgentEvent) => void,
  clock: {
    requestAnimationFrame(callback: () => void): number;
    cancelAnimationFrame(frame: number): void;
  },
): (event: UiAgentEvent) => void {
  let pending: Extract<UiAgentEvent, { type: "assistant_delta" | "thinking_delta" }> | undefined;
  let frame: number | undefined;

  function flush(): void {
    const event = pending;
    pending = undefined;
    if (frame !== undefined) clock.cancelAnimationFrame(frame);
    frame = undefined;
    if (event) publish(event);
  }

  return (event) => {
    if (event.type !== "assistant_delta" && event.type !== "thinking_delta") {
      if (pending) flush();
      publish(event);
      return;
    }
    if (
      pending &&
      pending.run.sessionId === event.run.sessionId &&
      pending.run.runId === event.run.runId &&
      pending.id === event.id &&
      ((pending.type === "assistant_delta" && event.type === "assistant_delta") ||
        (pending.type === "thinking_delta" &&
          event.type === "thinking_delta" &&
          pending.blockIndex === event.blockIndex))
    ) {
      pending.delta += event.delta;
      return;
    }
    if (pending) flush();
    pending = { ...event };
    frame = clock.requestAnimationFrame(flush);
  };
}
