// @env browser
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";
import { useId, type ComponentProps, type JSX, type ReactNode } from "react";

import { COMPOSER_SURFACE_CLASS, PERMISSION_ATTENTION_TEXT } from "@renderer/lib/constants";

export function ComposerRequestCard({
  heading,
  description,
  icon: Icon,
  tool,
  danger,
  position,
  error,
  secondaryActions,
  actions,
  children,
  className,
  ...props
}: ComponentProps<"section"> & {
  heading: string;
  description?: ReactNode;
  icon: LucideIcon;
  tool?: string;
  danger?: boolean;
  position?: ReactNode;
  error?: ReactNode;
  secondaryActions?: ReactNode;
  actions: ReactNode;
}): JSX.Element {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <section
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Ctrl+L returns to the active request so keyboard users can review it before acting.
      tabIndex={0}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      data-composer-request
      className={cn(
        COMPOSER_SURFACE_CLASS,
        "flex max-h-[min(32rem,calc(100dvh-6.5rem))] min-w-0 flex-col gap-2 overflow-hidden border px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        className,
      )}
      {...props}
    >
      <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto overscroll-contain">
        {tool ? (
          <header className="grid min-w-0 gap-1.5" role="alert">
            <div
              className={cn(
                "flex items-center gap-1.5 text-xs",
                danger ? "text-destructive" : PERMISSION_ATTENTION_TEXT,
              )}
            >
              <Icon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 wrap-anywhere">{tool}</span>
              {position}
            </div>
            <h2
              id={titleId}
              className={cn("text-sm font-medium wrap-anywhere", danger && "text-destructive")}
            >
              {heading}
            </h2>
          </header>
        ) : (
          <header className="flex min-w-0 shrink-0 items-start gap-2.5">
            <span
              aria-hidden="true"
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-lg [&>svg]:size-4",
                danger
                  ? "bg-destructive/10 text-destructive"
                  : "bg-warning/10 " + PERMISSION_ATTENTION_TEXT,
              )}
            >
              <Icon />
            </span>
            <div role="alert" className="grid min-w-0 flex-1 gap-0.5">
              <h2
                id={titleId}
                className={cn(
                  "text-sm font-medium wrap-anywhere",
                  danger ? "text-destructive" : PERMISSION_ATTENTION_TEXT,
                )}
              >
                {heading}
              </h2>
              {description && (
                <div
                  id={descriptionId}
                  className="grid gap-0.5 text-xs wrap-anywhere text-muted-foreground"
                >
                  {description}
                </div>
              )}
            </div>
            {position}
          </header>
        )}
        {children}
        {tool && description && (
          <div
            id={descriptionId}
            className={cn(
              "flex flex-wrap gap-x-4 gap-y-1 text-xs wrap-anywhere text-muted-foreground",
              danger && "text-destructive",
            )}
          >
            {description}
          </div>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="max-h-16 shrink-0 overflow-auto text-xs wrap-anywhere text-destructive"
        >
          {error}
        </p>
      )}
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {secondaryActions && (
          <div className="me-auto flex min-w-0 flex-wrap items-center gap-2">
            {secondaryActions}
          </div>
        )}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">{actions}</div>
      </footer>
    </section>
  );
}
