// @env browser
import type {
  GitChange,
  GitComparisonChange,
  GitComparisonRequest,
  GitComparisonView,
  GitPatchSelection,
  GitStageSelection,
} from "@shared/contract";
export interface DiffSummary {
  added: number;
  removed: number;
}

export interface RangeReading {
  expanded: ReadonlySet<string>;
  reviewed?: ReadonlySet<string>;
  comparisonRevision?: string;
  treeOpen: boolean;
  filter: string;
  scrollTop: number;
  treeWidth: number;
  selectedKey?: string;
}

export type GitReviewFile = GitChange | (GitComparisonChange & { area: "comparison" });

export interface ComparisonResult {
  selection: GitComparisonRequest;
  revision: number;
  view?: GitComparisonView;
  error?: string;
}

export interface GitSelectionOptions {
  composerId: string;
  busy: boolean;
  changes: readonly GitChange[] | null | undefined;
  liveChanges: readonly GitChange[] | null | undefined;
  onStaged(selection: GitStageSelection): void;
  refresh(): void;
}

export interface GitSelection {
  selected: GitPatchSelection[];
  staging: boolean;
  selectingPath: string | undefined;
  stageError: string;
  clearStageError(): void;
  refreshSelection(): void;
  select(path: string, selection?: GitPatchSelection): void;
  selectFile(path: string, checked: boolean): Promise<void>;
  stage(selection: GitStageSelection): Promise<void>;
}
