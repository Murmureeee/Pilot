// @env browser
import { useCallback, useState, useSyncExternalStore } from "react";

export function useActiveClock(active: boolean, period: number): number {
  // A restored panel needs the current time immediately, even when its timer was paused for hours.
  const [clock] = useState(() => {
    let now = Date.now();
    return {
      read: (): number => now,
      tick(): void {
        now = Date.now();
      },
    };
  });
  const subscribe = useCallback(
    (update: () => void): (() => void) => {
      if (!active) return () => {};
      clock.tick();
      const timer = window.setInterval(() => {
        clock.tick();
        update();
      }, period);
      return () => window.clearInterval(timer);
    },
    [active, clock, period],
  );
  return useSyncExternalStore(subscribe, clock.read);
}
