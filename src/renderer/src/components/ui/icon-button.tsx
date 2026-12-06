// @env browser
import type { ComponentProps, JSX, ReactNode } from "react";

import {
  ariaKeyshortcuts,
  formatKeybinding,
  keybindingsFor,
  type KeybindingAction,
} from "@renderer/lib/keybindings";
import { useKeybindingStore } from "@renderer/stores/keybindings";

import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export function IconButton({
  label,
  tooltip = label,
  side,
  align,
  shortcutAction,
  shortcutKeys,
  size = "icon-sm",
  variant = "ghost",
  ...props
}: Omit<ComponentProps<typeof Button>, "aria-label" | "title"> & {
  label: string;
  tooltip?: ReactNode;
  side?: ComponentProps<typeof TooltipContent>["side"];
  align?: ComponentProps<typeof TooltipContent>["align"];
  shortcutAction?: KeybindingAction;
  shortcutKeys?: readonly string[];
}): JSX.Element {
  const overrides = useKeybindingStore((state) => (shortcutAction ? state.overrides : undefined));
  const bindings = shortcutAction
    ? keybindingsFor(shortcutAction, overrides ?? {})
    : (shortcutKeys ?? []);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-keyshortcuts={ariaKeyshortcuts(bindings)}
          {...props}
          aria-label={label}
          size={size}
          variant={variant}
        />
      </TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {tooltip}
        {bindings.length > 0 && (
          <span className="flex flex-wrap items-center justify-end gap-1" aria-hidden="true">
            {bindings.map((binding) => (
              <kbd
                key={binding}
                data-slot="kbd"
                className="bg-background/15 px-1.5 py-0.5 font-sans whitespace-nowrap"
              >
                {formatKeybinding(binding)}
              </kbd>
            ))}
          </span>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
