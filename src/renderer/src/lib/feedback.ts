// @env browser
import { create } from "zustand";

import { currentLocale, localizeError, t } from "./i18n";
import type { FeedbackNotice } from "./types";

let nextId = 0;
export const useFeedback = create<{ notice: FeedbackNotice | null }>(() => ({ notice: null }));

export function dismissFeedback(id: number): void {
  if (useFeedback.getState().notice?.id === id) useFeedback.setState({ notice: null });
}

export function showFeedback(message: string): void {
  useFeedback.setState({
    notice: { id: ++nextId, title: t(message, currentLocale()), type: "success" },
  });
}

export function showFeedbackError(message: string, cause: unknown): void {
  const locale = currentLocale();
  const reason = cause instanceof Error ? cause.message : String(cause);
  useFeedback.setState({
    notice: {
      id: ++nextId,
      title: t(message, locale),
      description: localizeError(reason, locale),
      type: "error",
    },
  });
}
