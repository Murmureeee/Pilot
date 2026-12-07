// @env browser
import type { RefObject } from "react";

import type {
  ModelCapabilities,
  ModelCatalogEntry,
  PromptTemplate,
  ProviderInput,
  ProviderKind,
} from "@shared/contract";

export type PromptTemplateChange =
  | { kind: "edit"; template?: PromptTemplate }
  | { kind: "remove"; template: PromptTemplate };

export interface DraftModel extends ModelCatalogEntry {
  automatic?: ModelCapabilities;
}

export interface DraftProvider {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl: string;
  modelId: string;
  models: DraftModel[];
  hasKey: boolean;
  apiKeyInput: string;
}

export type ModelCatalogState =
  | { state: "loading" }
  | { state: "loaded"; models: ModelCatalogEntry[] }
  | { state: "error"; error: string };

export interface ModelCatalogDialogProps {
  open: boolean;
  catalog: ModelCatalogState;
  trigger: RefObject<HTMLButtonElement | null>;
  savedModels: readonly DraftModel[];
  onApply(models: DraftModel[]): void;
  onClose(): void;
  onClosed(): void;
}

export interface ProviderEditorProps {
  draft: DraftProvider;
  active: boolean;
  toInput(draft: DraftProvider): ProviderInput;
  onChange(patch: Partial<DraftProvider>): void;
  onActivate(): void;
  onRemove?(): void;
}

export interface ProviderEditorState {
  baseline: DraftProvider | null;
  draft: DraftProvider;
  makeDefault: boolean;
}

export interface ScheduledTaskControlsProps {
  directory?: string;
  historyRunId?: string;
  onOpenSession(sessionId: string): void;
  onOpenSettings(): void;
}
