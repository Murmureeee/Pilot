// @env browser
import { cn } from "cn";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useState, type ComponentProps, type JSX } from "react";

import { cancellableChange } from "./radix-render";

function Tabs({
  activationMode = "manual",
  value,
  defaultValue,
  onValueChange,
  ...props
}: Omit<ComponentProps<typeof TabsPrimitive.Root>, "onValueChange"> & {
  onValueChange?: (value: string, details: { cancel(): void }) => void;
}): JSX.Element {
  const [internalValue, setInternalValue] = useState(defaultValue);
  return (
    <TabsPrimitive.Root
      activationMode={activationMode}
      value={value ?? internalValue}
      onValueChange={(next) => {
        if (cancellableChange(onValueChange && ((details) => onValueChange(next, details)))) {
          setInternalValue(next);
        }
      }}
      {...props}
    />
  );
}

function TabsPanel({
  keepMounted = false,
  forceMount = keepMounted || undefined,
  className,
  ...props
}: ComponentProps<typeof TabsPrimitive.Content> & { keepMounted?: boolean }): JSX.Element {
  return (
    <TabsPrimitive.Content
      forceMount={forceMount}
      className={cn("data-[state=inactive]:hidden", className)}
      {...props}
    />
  );
}

function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>): JSX.Element {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn("flex min-w-0 gap-1 overflow-x-auto border-b border-border", className)}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  ...props
}: ComponentProps<typeof TabsPrimitive.Trigger>): JSX.Element {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex h-10 shrink-0 items-center justify-center gap-1.5 px-3 text-[13px] whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 data-[state=active]:text-foreground data-[state=active]:after:absolute data-[state=active]:after:inset-x-0 data-[state=active]:after:bottom-0 data-[state=active]:after:h-0.5 data-[state=active]:after:bg-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsPanel, TabsTrigger };
