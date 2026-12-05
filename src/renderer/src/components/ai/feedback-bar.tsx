// @env browser
import { CheckIcon, CircleAlertIcon, InfoIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { JSX, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Toaster } from "sonner";

import { FEEDBACK_TIMEOUT_MS } from "@renderer/lib/constants";
import { dismissFeedback } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";

const FeedbackSlot = createContext<((slot: HTMLDivElement, dialog: boolean) => () => void) | null>(
  null,
);

export function FeedbackProvider({ children }: { children: ReactNode }): JSX.Element {
  const locale = useLocale();
  const [host] = useState(() => document.createElement("div"));
  const slots = useRef(new Map<HTMLDivElement, boolean>());

  const register = useCallback(
    (slot: HTMLDivElement, dialog: boolean): (() => void) => {
      function moveToActiveSlot(): void {
        const active = [...slots.current].at(-1)?.[0];
        const modal = [...slots.current].findLast(([, isDialog]) => isDialog)?.[0];
        const target = modal ?? active;
        // Keep Sonner mounted while the available workspace column changes.
        if (target && host.parentElement !== target) target.append(host);
      }

      slots.current.set(slot, dialog);
      moveToActiveSlot();
      return () => {
        slots.current.delete(slot);
        moveToActiveSlot();
      };
    },
    [host],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        !host.contains(document.activeElement)
      )
        return;
      if (!host.querySelector("[data-sonner-toast][data-visible=true][data-removed=false]")) return;
      // Handle this before the active dialog or workspace receives Escape.
      event.preventDefault();
      event.stopPropagation();
      dismissFeedback();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [host]);

  return (
    <FeedbackSlot.Provider value={register}>
      {children}
      {createPortal(
        <Toaster
          className="operation-feedback-list"
          position="top-center"
          visibleToasts={1}
          duration={FEEDBACK_TIMEOUT_MS}
          swipeDirections={[]}
          closeButton
          containerAriaLabel={t("通知", locale)}
          icons={{
            success: <CheckIcon aria-hidden="true" />,
            error: <CircleAlertIcon aria-hidden="true" />,
            warning: <TriangleAlertIcon aria-hidden="true" />,
            info: <InfoIcon aria-hidden="true" />,
            close: <XIcon aria-hidden="true" />,
          }}
          toastOptions={{
            unstyled: true,
            closeButtonAriaLabel: t("关闭提示", locale),
          }}
        />,
        host,
      )}
    </FeedbackSlot.Provider>
  );
}

export function FeedbackBar({ dialog = false }: { dialog?: boolean }): JSX.Element {
  const register = useContext(FeedbackSlot);
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (slot.current) return register?.(slot.current, dialog);
  }, [dialog, register]);

  return (
    <div
      ref={slot}
      data-feedback-bar
      data-feedback-dialog={dialog || undefined}
      className="operation-feedback-slot"
    />
  );
}
