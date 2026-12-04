import { cn } from "cn";
import { Collapsible as CollapsiblePrimitive } from "radix-ui";
import type { ComponentProps } from "react";

import { radixRender, type RadixRenderProps } from "./radix-render";

function Collapsible({
  render,
  children,
  asChild = !!render,
  ...props
}: ComponentProps<typeof CollapsiblePrimitive.Root> & Pick<RadixRenderProps, "render">) {
  return (
    <CollapsiblePrimitive.Root data-slot="collapsible" asChild={asChild} {...props}>
      {radixRender(render, children)}
    </CollapsiblePrimitive.Root>
  );
}

function CollapsibleTrigger({
  render,
  nativeButton: _nativeButton,
  children,
  asChild = !!render,
  ...props
}: ComponentProps<typeof CollapsiblePrimitive.Trigger> & RadixRenderProps) {
  return (
    <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" asChild={asChild} {...props}>
      {radixRender(render, children)}
    </CollapsiblePrimitive.Trigger>
  );
}

function CollapsibleContent({
  keepMounted = false,
  forceMount = keepMounted || undefined,
  className,
  ...props
}: ComponentProps<typeof CollapsiblePrimitive.Content> & { keepMounted?: boolean }) {
  return (
    <CollapsiblePrimitive.Content
      data-slot="collapsible-content"
      forceMount={forceMount}
      className={cn(
        "[--collapsible-panel-height:var(--radix-collapsible-content-height)]",
        forceMount && "data-[state=closed]:hidden",
        className,
      )}
      {...props}
    />
  );
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
