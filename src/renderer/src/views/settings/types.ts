// @env browser
import type { RefObject } from "react";

import type {
  ModelCapabilities,
  ModelCatalogEntry,
  PromptTemplate,
  ProviderInput,
  ProviderKind,
  SettingsInput,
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
  catalog: ModelCatalogState;
  savedModels: readonly DraftModel[];
  onApply(models: DraftModel[]): void;
  onClose(): void;
}

export interface ProviderEditorProps {
  heading: RefObject<HTMLHeadingElement | null>;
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

export type ModelPreferencesDraft = Pick<
  SettingsInput,
  "thinkingLevels" | "auxiliaryModel" | "subtaskModel"
>;
