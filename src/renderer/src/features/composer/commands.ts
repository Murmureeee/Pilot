// @env all
import type { WorkbenchCommand } from "@renderer/lib/types";
import type { PromptInput } from "@shared/contract";

import { compactFocus } from "../../../../shared/compact-command";

export function resolveComposerCommand<
  T extends Pick<WorkbenchCommand, "id" | "slash" | "slashAliases">,
>(
  commands: readonly T[],
  draft: Pick<PromptInput, "text" | "mentions">,
  imageCount: number,
): { standalone: T | undefined; focus: string | undefined; shouldRunCommand: boolean } {
  const commandText =
    draft.mentions.length === 0 && !imageCount
      ? draft.text.trim().normalize("NFKC").toLowerCase()
      : "";
  const focus = compactFocus(commandText ? draft.text : "");
  const standalone = commandText.startsWith("/")
    ? commands.find(({ id, slash, slashAliases }) =>
        focus === undefined
          ? slash && [slash, ...(slashAliases ?? [])].includes(commandText.slice(1))
          : id === "compact",
      )
    : undefined;
  // An unavailable compact action must still keep its argument out of ordinary prompts.
  return { standalone, focus, shouldRunCommand: Boolean(standalone) || focus !== undefined };
}
