// @env browser
import { useEffect, useState } from "react";

import type { GitComparisonRequest } from "@shared/contract";

import type { ComparisonResult } from "./types";

export function useGitComparison(
  active: boolean,
  composerId: string,
  workingDirectory: string | null,
  comparison: GitComparisonRequest | undefined,
  revision: number,
): ComparisonResult | undefined {
  const [compared, setCompared] = useState<ComparisonResult>();
  const currentComparison =
    compared?.selection === comparison && compared?.revision === revision ? compared : undefined;
  useEffect(() => {
    if (!active || !workingDirectory || !comparison) return;
    let disposed = false;
    void window.pi.sessionGitComparison(composerId, comparison).then(
      (view) => {
        if (!disposed) setCompared({ selection: comparison, revision, view });
      },
      (cause: unknown) => {
        if (!disposed) {
          const error = cause instanceof Error ? cause.message : String(cause);
          setCompared({ selection: comparison, revision, error });
        }
      },
    );
    return () => {
      disposed = true;
    };
  }, [active, comparison, composerId, revision, workingDirectory]);

  return currentComparison;
}
