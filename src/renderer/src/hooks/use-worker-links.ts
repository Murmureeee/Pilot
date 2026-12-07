// @env browser
import { useCallback, useEffect, useState } from "react";

import type { WorkerSessionLink } from "@shared/workers";

export function useWorkerLinks(open: boolean): {
  links: WorkerSessionLink[];
  error?: string;
  refresh(): void;
} {
  const [links, setLinks] = useState<WorkerSessionLink[]>([]);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    let waiting = false;
    const read = async (key: number): Promise<void> => {
      if (waiting) return;
      waiting = true;
      try {
        const next = await window.pi.sessionWorkerLinks();
        if (alive && key === revision) {
          setLinks(next);
          setError(undefined);
        }
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        waiting = false;
      }
    };
    void read(revision);
    const timer = window.setInterval(() => void read(revision), 3_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open, revision]);
  return { links, error, refresh };
}
