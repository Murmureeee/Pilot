// @env browser
import type { JSX } from "react";

import type { ChatRow } from "@renderer/lib/types";

export function ChatTimeline({
  rows,
  deferredCount,
  children: renderRow,
}: {
  rows: readonly ChatRow[];
  deferredCount: number;
  children(row: ChatRow, historical: boolean): JSX.Element | null;
}): JSX.Element {
  // The scroller measures its direct children on each scroll. Keep stable anchors inside one
  // history section even as individual placeholders mount, and keep newly appended rows direct.
  return (
    <>
      {deferredCount > 0 && (
        <div className="flex min-w-0 shrink-0 flex-col gap-7" data-chat-history>
          {rows.slice(0, deferredCount).map((row) => renderRow(row, true))}
        </div>
      )}
      {rows.slice(deferredCount).map((row) => renderRow(row, false))}
    </>
  );
}
