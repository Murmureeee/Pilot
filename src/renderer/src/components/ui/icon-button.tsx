// @env browser
import type { ComponentProps, JSX, ReactNode } from "react";

import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export function IconButton({
  label,
  tooltip = label,
  side,
  align,
  size = "icon-sm",
  variant = "ghost",
  ...props
}: Omit<ComponentProps<typeof Button>, "aria-label" | "title"> & {
  label: string;
  tooltip?: ReactNode;
  side?: ComponentProps<typeof TooltipContent>["side"];
  align?: ComponentProps<typeof TooltipContent>["align"];
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button {...props} aria-label={label} size={size} variant={variant} />
      </TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}
