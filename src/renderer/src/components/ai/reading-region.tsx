// @env browser
import { cn } from "cn";
import type { ComponentProps, JSX } from "react";

export function ReadingRegion({
  className,
  ...props
}: Omit<ComponentProps<"section">, "tabIndex" | "role"> & {
  "aria-label": string | undefined;
}): JSX.Element {
  return (
    <section
      {...props}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Named reading panes need a tab stop for keyboard scrolling, including inside focus traps.
      tabIndex={props["aria-label"] ? 0 : undefined}
      className={cn(
        "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        className,
      )}
    />
  );
}
