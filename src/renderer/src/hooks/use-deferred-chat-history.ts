// @env browser
import { useEffect, useState, type RefObject } from "react";

export function useDeferredChatHistory(
  viewportRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  sessionId: string | null,
  initialDeferredCount: number,
): { deferredCount: number; mounted: ReadonlySet<string> } {
  const [history, setHistory] = useState(() => ({
    sessionId,
    initialDeferredCount,
    mounted: new Set<string>(),
  }));
  if (history.sessionId !== sessionId)
    setHistory({ sessionId, initialDeferredCount, mounted: new Set() });
  // Newly appended messages and previously visible rows stay mounted.
  const deferredCount = Math.min(history.initialDeferredCount, initialDeferredCount);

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

  return { deferredCount, mounted: history.mounted };
}
