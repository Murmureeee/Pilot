// @env browser
import { cn } from "cn";
import type { ComponentProps, JSX } from "react";

export function ReviewObjectHeader({ className, ...props }: ComponentProps<"header">): JSX.Element {
  return (
    <header
      className={cn("grid min-w-0 shrink-0 gap-2 border-b border-border/65 px-3 py-2", className)}
      {...props}
    />
  );
}
