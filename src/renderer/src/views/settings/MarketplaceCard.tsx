// @env browser
import type { ComponentProps, JSX, ReactNode } from "react";

import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@renderer/components/ui/card";

export function MarketplaceGrid({
  children,
  busy,
}: {
  children: ReactNode;
  busy: boolean;
}): JSX.Element {
  return (
    <ul
      aria-busy={busy}
      className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3"
      data-marketplace-grid
    >
      {children}
    </ul>
  );
}

export function MarketplaceCard({
  icon,
  name,
  source,
  description,
  status,
  actions,
  ...props
}: Omit<ComponentProps<"li">, "children"> & {
  icon: ReactNode;
  name: string;
  source?: string;
  description?: string;
  status?: ReactNode;
  actions?: ReactNode;
}): JSX.Element {
  return (
    <li data-marketplace-card className="min-w-0" {...props}>
      <Card className="h-full min-w-0">
        <CardHeader className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground [&>svg]:size-4"
          >
            {icon}
          </span>
          <div className="min-w-0">
            <CardTitle className="truncate" title={name}>
              {name}
            </CardTitle>
            {source && (
              <p className="truncate text-xs text-muted-foreground" title={source}>
                {source}
              </p>
            )}
          </div>
        </CardHeader>
        {description && (
          <CardDescription className="line-clamp-2 leading-5 wrap-anywhere" title={description}>
            {description}
          </CardDescription>
        )}
        <CardFooter className="mt-auto flex-wrap gap-x-2 gap-y-1.5">
          {status && <span className="text-xs wrap-anywhere text-muted-foreground">{status}</span>}
          {actions && <div className="ms-auto min-w-0">{actions}</div>}
        </CardFooter>
      </Card>
    </li>
  );
}
