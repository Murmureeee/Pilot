// @env browser
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import type { JSX, ReactNode } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";

export function SidebarSection({
  label,
  open,
  onOpenChange,
  actions,
  children,
}: {
  label: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  actions: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} render={<section aria-label={label} />}>
      <div className="group/section-header relative" data-sidebar-section-header>
        <h3>
          <CollapsibleTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-full justify-start gap-1 rounded-lg px-2.5 pr-16 text-xs font-normal text-sidebar-foreground/70"
              />
            }
          >
            {label}
            <ChevronRightIcon
              aria-hidden="true"
              data-sidebar-section-chevron
              className={cn(
                "size-3",
                open &&
                  "rotate-90 opacity-0 group-focus-within/section-header:opacity-100 group-hover/section-header:opacity-100",
              )}
            />
          </CollapsibleTrigger>
        </h3>
        <div className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1 opacity-0 group-focus-within/section-header:pointer-events-auto group-focus-within/section-header:opacity-100 group-hover/section-header:pointer-events-auto group-hover/section-header:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100">
          {actions}
        </div>
      </div>
      <CollapsibleContent className="pb-3">{children}</CollapsibleContent>
    </Collapsible>
  );
}
