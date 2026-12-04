// @env browser
import { cn } from "cn";
import type { ComponentProps, JSX, ReactNode } from "react";

export function InstalledExtensionList({ className, ...props }: ComponentProps<"ul">): JSX.Element {
  return (
    <ul
      className={cn("min-w-0 rounded-xl border border-border/65 bg-card", className)}
      {...props}
    />
  );
}

export function ResourceRow({
  icon,
  name,
  description,
  detail,
  status,
  actions,
  children,
  className,
  variant = "default",
  ...props
}: ComponentProps<"li"> & {
  icon?: ReactNode;
  name: ReactNode;
  description?: ReactNode;
  detail?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  variant?: "default" | "installed";
}): JSX.Element {
  const installed = variant === "installed";
  const identity = (
    <div className={cn("min-w-0 flex-1", !installed && "basis-32")}>
      <div className="text-sm font-medium wrap-anywhere">{name}</div>
      {description && (
        <div
          className={cn(
            "mt-0.5 text-xs wrap-anywhere text-muted-foreground",
            installed ? "leading-4.5" : "leading-5",
          )}
        >
          {description}
        </div>
      )}
      {detail && <div className="mt-0.5 text-xs text-muted-foreground">{detail}</div>}
    </div>
  );
  const statusContent = status && <div className="max-w-full text-xs wrap-anywhere">{status}</div>;
  return (
    <li
      data-resource-row
      className={cn(
        "@container/row min-w-0 border-b border-border/65 last:border-b-0",
        installed ? "px-3 py-2 first:rounded-t-xl last:rounded-b-xl" : "py-3",
        className,
      )}
      {...props}
    >
      {installed ? (
        <div className="grid min-w-0 gap-x-3 gap-y-2 @sm/row:grid-cols-[minmax(0,1fr)_auto] @sm/row:items-center">
          <div className="flex min-w-0 items-start gap-2.5">
            {icon && (
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border/65 bg-muted/45 text-muted-foreground [&>svg]:size-4"
              >
                {icon}
              </span>
            )}
            {identity}
          </div>
          {(status || actions) && (
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 @sm/row:max-w-64">
              {statusContent}
              {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2">
          {icon && (
            <span
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-muted-foreground [&>svg]:size-4"
            >
              {icon}
            </span>
          )}
          {identity}
          {statusContent}
          {actions && (
            <div className="ms-auto flex max-w-full basis-full flex-wrap justify-end gap-2 @sm/row:basis-auto">
              {actions}
            </div>
          )}
        </div>
      )}
      {children}
    </li>
  );
}
