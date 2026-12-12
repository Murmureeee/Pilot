// @env browser
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from "react";
import { create } from "zustand";

import { DIFF_PREFERENCES_KEY, DIFF_SPLIT_MIN_WIDTH } from "@renderer/lib/constants";
import type { DiffPreferences, DiffView } from "@renderer/lib/types";

function loadPreferences(): DiffPreferences {
  let saved: Partial<DiffPreferences> | null;
  try {
    saved = JSON.parse(localStorage.getItem(DIFF_PREFERENCES_KEY) ?? "null");
  } catch {
    saved = null;
  }
  return {
    mode: saved?.mode === "split" || saved?.mode === "unified" ? saved.mode : "auto",
    wrap: saved?.wrap === true,
    fullFile: saved?.fullFile !== false,
    preview: saved?.preview === true,
    wordDiff: saved?.wordDiff !== false,
    hideWhitespace: saved?.hideWhitespace === true,
    hideImports: saved?.hideImports === true,
  };
}

const usePreferences = create<DiffPreferences>(loadPreferences);
const ViewContext = createContext<DiffView | null>(null);

function update(changes: Partial<DiffPreferences>): void {
  usePreferences.setState(changes);
  try {
    localStorage.setItem(DIFF_PREFERENCES_KEY, JSON.stringify(usePreferences.getState()));
  } catch {
    return;
  }
}

export function useDiffView(): DiffView | null {
  return useContext(ViewContext);
}

export function DiffViewProvider({
  viewport,
  children,
}: {
  viewport: RefObject<HTMLElement | null>;
  children: ReactNode;
}): JSX.Element {
  const settings = usePreferences();
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || settings.mode !== "auto") return;
    const measure = (): void => {
      if (element.clientWidth) setWide(element.clientWidth >= DIFF_SPLIT_MIN_WIDTH);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [settings.mode, viewport]);
  const value = useMemo<DiffView>(
    () => ({
      ...settings,
      layout: settings.mode === "auto" ? (wide ? "split" : "unified") : settings.mode,
      update,
    }),
    [settings, wide],
  );
  return <ViewContext.Provider value={value}>{children}</ViewContext.Provider>;
}
