// @env browser
import { cn } from "cn";
import { CheckIcon, CircleAlertIcon, XIcon } from "lucide-react";
import { Toast } from "radix-ui";
import type { JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { dismissFeedback, useFeedback } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";

export function FeedbackBar(): JSX.Element | null {
  const locale = useLocale();
  const notice = useFeedback((state) => state.notice);
  if (!notice) return null;
  const close = t("关闭提示", locale);
  const failed = notice.type === "error";
  const Icon = failed ? CircleAlertIcon : CheckIcon;
  const colors = failed ? "text-destructive" : "text-emerald-700 dark:text-emerald-400";

  return (
    <>
      <Toast.Root
        key={notice.id}
        defaultOpen
        type={failed ? "foreground" : "background"}
        onOpenChange={(open) => {
          if (!open) dismissFeedback(notice.id);
        }}
        className="flex min-w-0 items-start gap-2 border-b border-border/65 bg-background px-3 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2 py-1">
          <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", colors)} />
          <div className="min-w-0">
            <Toast.Title className={cn("text-sm font-medium wrap-anywhere", colors)}>
              {notice.title}
            </Toast.Title>
            {notice.description && (
              <Toast.Description className="max-h-16 overflow-y-auto text-xs wrap-anywhere text-muted-foreground">
                {notice.description}
              </Toast.Description>
            )}
          </div>
        </div>
        <Toast.Close asChild>
          <Button variant="ghost" size="icon-xs" aria-label={close} title={close}>
            <XIcon aria-hidden="true" />
          </Button>
        </Toast.Close>
      </Toast.Root>
      <Toast.Viewport
        label={t("通知", locale)}
        className="z-10 shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        data-feedback-bar
      />
    </>
  );
}
