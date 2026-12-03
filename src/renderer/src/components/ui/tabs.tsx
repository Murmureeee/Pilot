// @env browser
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cn } from "cn";
import type { JSX } from "react";

const Tabs = TabsPrimitive.Root;
const TabsPanel = TabsPrimitive.Panel;

function TabsList({ className, ...props }: TabsPrimitive.List.Props): JSX.Element {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={(state) =>
        cn(
          "flex min-w-0 gap-1 overflow-x-auto border-b border-border",
          typeof className === "function" ? className(state) : className,
        )
      }
      {...props}
    />
  );
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props): JSX.Element {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={(state) =>
        cn(
          "relative inline-flex h-10 shrink-0 items-center justify-center gap-1.5 px-3 text-[13px] whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 data-active:text-foreground data-active:after:absolute data-active:after:inset-x-0 data-active:after:bottom-0 data-active:after:h-0.5 data-active:after:bg-foreground",
          typeof className === "function" ? className(state) : className,
        )
      }
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsPanel, TabsTrigger };
