// @env browser
import { useEffect, useMemo, useState } from "react";

import type { TerminalRecord } from "@shared/contract";

type BackgroundCommand = TerminalRecord & { runId: string };

function isSavedResult(record: TerminalRecord): record is BackgroundCommand {
  return record.source === "agent" && record.saved === true && Boolean(record.runId);
}

export function useBackgroundCommandResults(
  composerId: string | null,
): ReadonlyMap<string, readonly TerminalRecord[]> {
  const [current, setCurrent] = useState<{ composerId: string; records: BackgroundCommand[] }>();

  useEffect(() => {
    if (!composerId) return;
    let disposed = false;
    let readingHistory = true;
    const records = new Map<string, BackgroundCommand>();
    const changed = new Set<string>();
    const publish = (): void => {
      if (!disposed) setCurrent({ composerId, records: [...records.values()] });
    };
    const unsubscribe = window.pi.onTerminalEvent((event) => {
      if (
        event.type === "updated" &&
        event.record.composerId === composerId &&
        isSavedResult(event.record)
      ) {
        if (readingHistory) changed.add(event.record.id);
        records.set(event.record.id, event.record);
        publish();
      } else if (event.type === "removed" && event.composerId === composerId) {
        if (readingHistory) changed.add(event.id);
        if (records.delete(event.id)) publish();
      }
    });
    void window.pi
      .sessionTerminals(composerId)
      .then(
        (listed) => {
          for (const record of listed)
            if (isSavedResult(record) && !changed.has(record.id)) records.set(record.id, record);
          publish();
        },
        () => {
          // The Terminal tab reports load failures and offers a retry.
        },
      )
      .finally(() => {
        readingHistory = false;
        changed.clear();
      });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [composerId]);

  const records = current?.composerId === composerId ? current.records : undefined;
  return useMemo(() => {
    const byRun = new Map<string, TerminalRecord[]>();
    for (const record of records ?? []) {
      const run = byRun.get(record.runId);
      if (run) run.push(record);
      else byRun.set(record.runId, [record]);
    }
    return byRun;
  }, [records]);
}
