// @env browser
import { toast } from "sonner";

import { currentLocale, localizeError, t } from "./i18n";
import type { FeedbackNotice, FeedbackOptions } from "./types";

let active: (FeedbackNotice & { id: number | string }) | undefined;

function publish(notice: FeedbackNotice): void {
  const { title, type, description } = notice;
  if (active?.type === type && active.title === title && active.description === description) return;

  dismissFeedback();
  const finish = ({ id }: { id: number | string }): void => {
    if (active?.id === id) active = undefined;
  };
  const id = toast[type](title, { description, onAutoClose: finish, onDismiss: finish });
  active = { ...notice, id };
}

export function dismissFeedback(): void {
  if (!active) return;
  toast.dismiss(active.id);
  active = undefined;
}

export function showFeedback(
  message: string,
  { type = "success", description }: FeedbackOptions = {},
): void {
  const locale = currentLocale();
  publish({
    title: t(message, locale),
    description: description && t(description, locale),
    type,
  });
}

export function showFeedbackError(message: string, cause: unknown): void {
  const locale = currentLocale();
  const reason = cause instanceof Error ? cause.message : String(cause);
  publish({
    title: t(message, locale),
    description: localizeError(reason, locale),
    type: "error",
  });
}
