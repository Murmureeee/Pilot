// @env browser
import { useEffect, useRef, useState } from "react";

import type { WorkspaceSearch, WorkspaceSearchResult } from "@renderer/lib/types";
import { WORKSPACE_QUERY_LENGTH } from "@shared/constants";
import type { WorkspaceEntry } from "@shared/contract";

const EMPTY_ENTRIES: WorkspaceEntry[] = [];

export function useWorkspaceSearch(
  composerId: string,
  workingDirectory: string | null,
  query: string | null,
): WorkspaceSearch {
  const [result, setResult] = useState<WorkspaceSearchResult>();
  const [attempt, setAttempt] = useState(0);
  const active = useRef<{ id: string; scope: string } | null>(null);
  const paging = useRef<string | null>(null);
  const needle = query?.trim().slice(0, WORKSPACE_QUERY_LENGTH) ?? null;
  const scope = JSON.stringify([composerId, workingDirectory, needle, attempt]);
  const [previousScope, setPreviousScope] = useState(scope);
  if (scope !== previousScope) {
    setPreviousScope(scope);
    setResult(undefined);
  }

  useEffect(() => {
    if (workingDirectory === null || needle === null) return;
    const requestId = crypto.randomUUID();
    const request = { id: requestId, scope };
    active.current = request;
    let started = false;
    const timeout = window.setTimeout(() => {
      started = true;
      void window.pi.searchWorkspace(needle, workingDirectory, composerId, requestId).then(
        (page) => {
          if (active.current === request) setResult({ requestId, page });
        },
        (cause: unknown) => {
          if (active.current === request)
            setResult({
              requestId,
              error: cause instanceof Error ? cause.message : String(cause),
            });
        },
      );
    }, 120);
    return () => {
      active.current = null;
      paging.current = null;
      window.clearTimeout(timeout);
      if (started) void window.pi.cancelWorkspaceSearch(requestId).catch(() => {});
    };
  }, [composerId, needle, scope, workingDirectory]);

  const current = scope === previousScope ? result : undefined;
  const page = current?.page;
  const canLoadMore = page?.nextOffset !== undefined;

  function loadMore(): void {
    const requestId = current?.requestId;
    const request = active.current;
    if (
      !requestId ||
      request?.id !== requestId ||
      request.scope !== scope ||
      page?.nextOffset === undefined ||
      paging.current
    )
      return;
    paging.current = requestId;
    setResult({ requestId, page, paging: true });
    void window.pi.moreWorkspaceSearch(requestId, page.nextOffset).then(
      (next) => {
        if (active.current !== request) return;
        paging.current = null;
        const entries = new Map(page.entries.map((entry) => [entry.path, entry]));
        for (const entry of next.entries)
          if (!entries.has(entry.path)) entries.set(entry.path, entry);
        setResult({ requestId, page: { ...next, entries: [...entries.values()] } });
      },
      (cause: unknown) => {
        if (active.current === request) {
          paging.current = null;
          const error = cause instanceof Error ? cause.message : String(cause);
          setResult({ requestId, page, error });
        }
      },
    );
  }

  function retry(): void {
    setAttempt((value) => value + 1);
  }

  return {
    page,
    entries: page?.entries ?? EMPTY_ENTRIES,
    pending: workingDirectory !== null && needle !== null && !current,
    paging: current?.paging ?? false,
    error: current?.error,
    canLoadMore,
    loadMore,
    retry,
  };
}
