// @env browser
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import type { JSX, ReactNode } from "react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";

import { SIDEBAR_CHEVRON_CLASS } from "./constants";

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
          <CollapsibleTrigger className="flex h-7 w-full items-center gap-1 rounded-lg px-2.5 pr-16 text-left text-xs font-normal text-sidebar-foreground/70 outline-none select-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset">
            {label}
            <ChevronRightIcon
              aria-hidden="true"
              data-sidebar-section-chevron
              className={cn(
                SIDEBAR_CHEVRON_CLASS,
                open &&
                  "rotate-90 opacity-0 group-hover/section-header:opacity-100 group-has-[:focus-visible]/section-header:opacity-100",
              )}
            />
          </CollapsibleTrigger>
        </h3>
        <div className="pointer-events-none absolute inset-y-0 right-2 flex items-center gap-1 opacity-0 group-hover/section-header:pointer-events-auto group-hover/section-header:opacity-100 group-has-[:focus-visible]/section-header:pointer-events-auto group-has-[:focus-visible]/section-header:opacity-100 has-[[aria-expanded=true]]:pointer-events-auto has-[[aria-expanded=true]]:opacity-100">
          {actions}
        </div>
      </div>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
