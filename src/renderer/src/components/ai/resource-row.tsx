// @env browser
import { cn } from "cn";
import type { ComponentProps, JSX, ReactNode } from "react";

export function ResourceRow({
  icon,
  name,
  description,
  status,
  actions,
  children,
  className,
  ...props
}: ComponentProps<"li"> & {
  icon?: ReactNode;
  name: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
}): JSX.Element {
  return (
    <li
      data-resource-row
      className={cn(
        "@container/row min-w-0 border-b border-border/65 py-3 last:border-b-0",
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2">
        {icon && (
          <span aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground [&>svg]:size-4">
            {icon}
          </span>
        )}
        <div className="min-w-0 flex-1 basis-32">
          <div className="text-sm font-medium wrap-anywhere">{name}</div>
          {description && (
            <div className="mt-0.5 text-xs leading-5 wrap-anywhere text-muted-foreground">
              {description}
            </div>
          )}
        </div>
        {status && <div className="max-w-full text-xs wrap-anywhere">{status}</div>}
        {actions && (
          <div className="ms-auto flex max-w-full basis-full flex-wrap justify-end gap-2 @sm/row:basis-auto">
            {actions}
          </div>
        )}
      </div>
      {children}
    </li>
  );
}
