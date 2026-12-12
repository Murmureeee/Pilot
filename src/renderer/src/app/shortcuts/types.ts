// @env browser
import type { ComposerAction, ComposerShortcut } from "@renderer/lib/types";

export interface WorkbenchShortcutOptions {
  conversationVisible: boolean;
  sidebarOverlay: boolean;
  reviewOverlay: boolean;
  canReview: boolean;
  editComposer(action: ComposerAction): void;
  openChatFind(): void;
  togglePanel(): void;
  setCollapsed(value: boolean): void;
  setOpenSidebarScope(value: null): void;
}

export interface WorkbenchShortcuts {
  canEdit: boolean;
  showHint: boolean;
  enabledComposerShortcuts: Record<ComposerShortcut, boolean>;
  runComposerShortcut(shortcut: ComposerShortcut): void;
}
