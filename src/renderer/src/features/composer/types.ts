// @env browser
import type {
  ComposerModelControlsProps,
  ComposerTrigger,
  WorkbenchCommand,
  WorkspaceSearch,
} from "@renderer/lib/types";
import type { ApprovalMode, Locale, PromptMention, SkillMeta } from "@shared/contract";

export type ModeTone = "neutral" | "amber";

export interface ApprovalMenuProps extends Pick<ComposerModelControlsProps, "menu" | "setMenu"> {
  onChange(mode: ApprovalMode | null): void;
}

export interface SuggestionOptions {
  mentions: readonly PromptMention[];
  rawTrigger: ComposerTrigger | null | undefined;
  trigger: ComposerTrigger | null | undefined;
  commands: readonly WorkbenchCommand[];
  locale: Locale;
  skills: readonly SkillMeta[];
  workingDirectory: string | null;
  workspace: WorkspaceSearch;
  showWorkspace: boolean;
  choosingProject: boolean;
  sessionId: string | null;
}
