// @env browser
import { cn } from "cn";
import { PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import type { ComponentProps, JSX, ReactNode } from "react";

import { IconButton } from "@renderer/components/ui/icon-button";

import { ReviewObjectHeader } from "./review-object-header";

export function ReviewPageToolbar({
  context,
  actions,
  treeToggle,
  children,
  ...props
}: ComponentProps<"header"> & {
  context: ReactNode;
  actions?: ReactNode;
  treeToggle: ReactNode;
}): JSX.Element {
  return (
    <ReviewObjectHeader
      data-review-page-toolbar
      {...props}
      className="@container gap-1.5 px-2 py-2"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <div
          data-review-page-context
          className={cn(
            "flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-1.5",
            actions && "@max-md:basis-full",
          )}
        >
          {context}
        </div>
        {actions && (
          <div
            data-review-page-actions
            className="ms-auto flex max-w-2/3 min-w-0 flex-wrap items-center justify-end gap-0.5 rounded-full border border-border/65 bg-background px-0.5 @max-md:max-w-[calc(100%-2.125rem)]"
          >
            {actions}
          </div>
        )}
        {treeToggle}
      </div>
      {children}
    </ReviewObjectHeader>
  );
}

export function ReviewFileTreeToggle({
  "aria-expanded": expanded,
  ...props
}: Omit<ComponentProps<typeof IconButton>, "children">): JSX.Element {
  const Icon = expanded ? PanelRightCloseIcon : PanelRightOpenIcon;
  return (
    <IconButton
      {...props}
      data-review-page-tree-toggle
      aria-expanded={expanded}
      side="bottom"
      align="end"
      variant={expanded ? "secondary" : "outline"}
      className={cn(
        "shrink-0 rounded-full",
        expanded && "bg-brand/10 text-brand hover:bg-brand/15",
      )}
    >
      <Icon aria-hidden="true" />
    </IconButton>
  );
}
