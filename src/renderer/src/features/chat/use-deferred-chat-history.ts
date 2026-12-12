// @env browser
import { useEffect, useState, type RefObject } from "react";

export function useDeferredChatHistory(
  viewportRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  sessionId: string | null,
  initialDeferredCount: number,
  searchTarget: string | undefined,
): { deferredCount: number; mounted: ReadonlySet<string> } {
  const [history, setHistory] = useState(() => ({
    sessionId,
    initialDeferredCount,
    mounted: new Set<string>(),
  }));
  const activeHistory =
    history.sessionId === sessionId
      ? history
      : { sessionId, initialDeferredCount, mounted: new Set<string>() };
  // Appending after a rollback must not turn previously read rows back into placeholders.
  const deferredCount = Math.min(activeHistory.initialDeferredCount, initialDeferredCount);
  if (history !== activeHistory || deferredCount !== activeHistory.initialDeferredCount) {
    setHistory({ ...activeHistory, initialDeferredCount: deferredCount });
  } else if (searchTarget && initialDeferredCount && !history.mounted.has(searchTarget)) {
    setHistory({ ...history, mounted: new Set([...history.mounted, searchTarget]) });
  }

  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content || deferredCount === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const ids = entries.flatMap(({ isIntersecting, target }) => {
          if (!isIntersecting || !(target instanceof HTMLElement)) return [];
          observer.unobserve(target);
          const id = target.dataset.deferredChatRow;
          return id ? [id] : [];
        });
        if (ids.length) {
          setHistory((current) => {
            if (current.sessionId !== sessionId) return current;
            return { ...current, mounted: new Set([...current.mounted, ...ids]) };
          });
        }
      },
      { root: viewport, rootMargin: "50% 0px" },
    );
    for (const row of content.querySelectorAll("[data-deferred-chat-row]")) observer.observe(row);
    return () => observer.disconnect();
  }, [viewportRef, contentRef, sessionId, deferredCount]);

  return { deferredCount, mounted: activeHistory.mounted };
}
