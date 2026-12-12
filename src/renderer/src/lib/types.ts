// @env browser
import type { LucideIcon } from "lucide-react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { StoreApi } from "zustand";

import type {
  ComposerDraft,
  FileDiff,
  FileDiffLine,
  FileChangeSummary,
  GitBranchOptions,
  GitChange,
  GitChangesView,
  GitComparisonRequest,
  GitDiffPaths,
  GitFileDiff,
  GitPullRequestPreview,
  GitPushPreview,
  ImageAttachment,
  PlanCriterion,
  PromptMention,
  PromptTemplate,
  QuestionAnswer,
  SessionMeta,
  TranscriptLocation,
  UiMessage,
  UiPart,
  UpdateStatus,
  VerificationRun,
  WorkspaceEntry,
  WorkspaceSearchPage,
  WorkspaceReferencePreview,
  WorkspaceReferenceRequest,
} from "@shared/contract";
import type { GoalRoundEvidence, SessionGoal, SessionGoalEvidence } from "@shared/goals";

export interface GoalEvidenceState {
  evidence: SessionGoalEvidence | undefined;
  loading: boolean;
  error: string | undefined;
  retry(): void;
}

export interface GoalCriterionEvidence {
  manual: SessionGoal["reviews"][number] | undefined;
  checks: GoalRoundEvidence[];
  latestVerification: VerificationRun | undefined;
}

export type SidebarSort = "updated" | "manual";
export type SidebarSectionId = "pinned" | "projects" | "recent";

export interface SidebarPreferences {
  collapsedSections: SidebarSectionId[];
  grouping: "project" | "list";
  showProjectChats: boolean;
  pinnedProjects: string[];
  removedProjects: string[];
  projectNames: Record<string, string>;
  sort: Record<"pinned" | "projects" | "chats", SidebarSort>;
  orders: Record<string, string[]>;
}

export interface SidebarProject {
  directory: string;
  sessions: SessionMeta[];
  hasChats: boolean;
  recent: boolean;
}

export type SidebarPinnedItem =
  | { id: string; kind: "project"; project: SidebarProject }
  | { id: string; kind: "chat"; session: SessionMeta };

export interface SidebarLists {
  pinned: SidebarPinnedItem[];
  projects: SidebarProject[];
  recent: SessionMeta[];
}

export interface ComposerImages {
  images: ImageAttachment[];
  pending: boolean;
  error: string | null;
  add(files: File[]): Promise<void>;
  remove(index: number): Promise<void>;
  replace(images: ImageAttachment[]): Promise<void>;
}

export interface PlanCriterionDraft extends PlanCriterion {
  id: string;
}

export type PlanReviewEditor =
  | { type: "edit"; proposalId: string; markdown: string; criteria: PlanCriterionDraft[] }
  | { type: "revise"; proposalId: string; feedback: string };

export interface UpdateStore {
  status: UpdateStatus | null;
  actionFailed: boolean;
  dialog: "about" | "update" | null;
  setDialog(dialog: UpdateStore["dialog"]): void;
  subscribe(): () => void;
  check(): Promise<void>;
  download(): Promise<void>;
  install(): Promise<void>;
  showPackage(): Promise<void>;
}

export interface ComposerTrigger {
  kind: "command" | "mention";
  start: number;
  end: number;
  query: string;
}

export interface WorkbenchCommand {
  id: string;
  label: string;
  description?: string;
  icon: LucideIcon;
  slash?: string;
  slashAliases?: readonly string[];
  shortcut?: string;
  checked?: boolean;
  attention?: boolean;
  palette?: false;
  insertsPrompt?: boolean;
  run(input?: { argument?: string; insert?: (text: string) => void }): void | Promise<void>;
}

export interface PromptTemplateRequest {
  template: PromptTemplate;
  insert(text: string): void;
}

export interface ComposerSuggestion {
  id: string;
  label: string;
  detail?: string;
  group?: string;
  shortcut?: string;
  icon: ReactNode;
  attached?: boolean;
  pagination?: boolean;
  disabled?: boolean;
  action:
    | { kind: "mention"; mention: PromptMention }
    | { kind: "command"; command: WorkbenchCommand }
    | { kind: "directory" | "page" };
}

export type ComposerToolbarMenu = "permissions" | "model" | "thinking";

export type FeedbackNotice = {
  title: string;
  description?: string;
  type: "success" | "error" | "info" | "warning";
};

export type FeedbackOptions = {
  type?: Exclude<FeedbackNotice["type"], "error">;
  description?: string;
};

export type ComposerShortcut =
  | "focus-composer"
  | "find-chat"
  | "cycle-approval-mode"
  | "recall-message"
  | "stop-run";

export interface ComposerShortcuts {
  cycleMode(): void;
  recallMessage(): void;
  openMenu(menu: ComposerToolbarMenu): void;
  appendPrompt(text: string): void;
  appendDraft(draft: ComposerDraft): boolean;
}

export interface PendingActionTarget {
  kind: "approval" | "trust" | "question" | "plan";
  sessionId: string;
  id: string;
  permissionRequestId?: string;
}

export type ComposerAction =
  | { shortcut: Exclude<ComposerShortcut, "stop-run" | "find-chat"> }
  | { pending: PendingActionTarget }
  | { menu: ComposerToolbarMenu; composerId: string }
  | { prompt: string; composerId: string }
  | {
      draft: ComposerDraft;
      composerId: string;
      workingDirectory: string;
      onInserted?(): void;
    };

export interface ComposerModelControlsProps {
  menu: ComposerToolbarMenu | null;
  setMenu: Dispatch<SetStateAction<ComposerToolbarMenu | null>>;
  onError(message: string | null): void;
}

export interface WorkspaceSearchResult {
  requestId: string;
  page?: WorkspaceSearchPage;
  error?: string;
  paging?: boolean;
}

export interface WorkspaceSearch {
  page?: WorkspaceSearchPage;
  entries: WorkspaceEntry[];
  pending: boolean;
  paging: boolean;
  error?: string;
  canLoadMore: boolean;
  loadMore(): void;
  retry(): void;
}

export interface WorkspaceLink {
  path: string;
  kind: WorkspaceEntry["kind"];
  line?: number;
  validateLine?: boolean;
}

export interface WorkspaceTextLink {
  start: number;
  end: number;
  reference: WorkspaceLink;
}

export interface WorkspaceMarkdownNode {
  type?: string;
  url?: string;
  value?: string;
  children?: WorkspaceMarkdownNode[];
}

export interface ToolStackFrame {
  text: string;
  name?: string;
  reference?: WorkspaceLink;
  framework: boolean;
}

export interface ToolFailure {
  summary: string;
  message: string;
  frames: ToolStackFrame[];
}

export interface WorkspaceReferenceTab extends WorkspaceReferenceRequest, WorkspaceLink {
  sessionId: string;
  restored?: true;
}

export type WorkspaceReferenceLoad =
  | { reference: WorkspaceReferenceTab; preview: WorkspaceReferencePreview }
  | { reference: WorkspaceReferenceTab; error: string };

type WorkspaceDirectoryPreview = Extract<WorkspaceReferencePreview, { kind: "directory" }>;

export type WorkspaceDirectoryLoad = { preview: WorkspaceDirectoryPreview } | { error: string };

export interface WorkspaceTreeActions {
  workingDirectory: string;
  onOpenFile(path: string, trigger: HTMLButtonElement): void;
  onAppendFile?(path: string): void;
}

export type SettingsSection =
  | "scheduledTasks"
  | "general"
  | "appearance"
  | "permissions"
  | "providers"
  | "persona"
  | "shortcuts"
  | "archived"
  | "usage"
  | "data"
  | "about"
  | "marketplace"
  | "skills"
  | "mcp";

export type MarketplaceTab = "skills" | "mcp";
export type ExtensionManagementTarget = { section: MarketplaceTab; id: string };

export type SendKey = "enter" | "mod-enter";

export interface QuestionDraft {
  index: number;
  entries: { text: string; answer?: QuestionAnswer }[];
}

export type SessionRowStatus =
  | "approval"
  | "question"
  | "plan"
  | "running"
  | "stopping"
  | "failed"
  | "interrupted"
  | "unread";

export interface ShortcutGroup {
  label: string;
  items: { label: string; keys: string }[];
}

export interface TurnPreview {
  id: string;
  question: string;
  answer: string;
}

export interface VisibleTurns {
  first: number;
  last: number;
  current: number;
}

export type ChatRow =
  | { role: "user"; id: string; message: UiMessage }
  | {
      role: "compaction";
      id: string;
      partIndex: number;
      part: Extract<UiPart, { type: "compaction" }>;
    }
  | { role: "assistant"; id: string; messages: UiMessage[] };

export interface ReplyEntry {
  key: string;
  location: string;
  part: UiPart;
  streaming: boolean;
  request?: ReplyRequestStatus;
}

export interface ReplyRequestStatus {
  label: string;
  waiting?: boolean;
  detail?: string;
}

export type ReplySegment =
  | { kind: "text"; entry: ReplyEntry }
  | { kind: "thinking"; entry: ReplyEntry }
  | { kind: "plan"; entry: ReplyEntry }
  | { kind: "request"; entry: ReplyEntry }
  | { kind: "steps"; entries: ReplyEntry[] };

export interface ChatReadingPosition {
  workingDirectory: string | null;
  atEnd: boolean;
  messageId?: string;
  partKey?: string;
  rowOffset: number;
  partOffset: number;
  scrollTop: number;
}

export type StepKind =
  | "read"
  | "edit"
  | "command"
  | "search"
  | "web"
  | "subtask"
  | "hook"
  | "other";

export interface StepCount {
  kind: StepKind;
  count: number;
}

export interface ChatFind {
  sessionId: string;
  query: string;
  location?: TranscriptLocation;
}

export interface OpenFileChanges {
  sessionId: string;
  replyId: string;
  changeId?: string;
  changePath?: string;
  confirmUndo?: boolean;
}

export interface FileChangesReview {
  sessionId: string;
  replyId: string;
  expanded: string[];
  collapsedFolders: string[];
  selectedId?: string;
  jump: { changeId?: string };
  undoChangeId: string | null;
  viewer: StoreApi<{
    scrollTop: number;
    treeScrollTop: number;
    filter: string;
    wideTreeOpen: boolean;
    narrowTreeOpen: boolean;
  }>;
}

export type FileChangeNode =
  | { kind: "directory"; name: string; path: string; children: FileChangeNode[] }
  | { kind: "file"; name: string; change: FileChangeSummary };

export interface FileChangesStore {
  review: FileChangesReview | null;
  savedReviews: ReadonlyMap<string, FileChangesReview>;
  open(request: OpenFileChanges): void;
  close(): void;
  toggleFile(id: string): void;
  collapseFiles(): void;
  expandFiles(ids: string[]): void;
  setFolderOpen(path: string, open: boolean): void;
  confirmUndo(id: string): void;
  cancelUndo(id: string): void;
}

export type ReviewTab =
  | "start"
  | "changes"
  | "files"
  | "verification"
  | "terminal"
  | "subagents"
  | "preview";

export type FileReviewTab = `file:${string}`;
export type ReviewPage = ReviewTab | FileReviewTab;

export type MarkdownFileView = "source" | "preview" | "split";

export interface MarkdownFileReading {
  view: MarkdownFileView;
  scrollTop: number;
}

export interface WorkbenchFilePreference {
  path: string;
  line?: number;
  scrollTop?: number;
  markdown?: MarkdownFileReading;
}

interface WorkbenchPreference {
  sessionId: string;
  workingDirectory: string;
  selectedPath?: string;
  files: WorkbenchFilePreference[];
}

export type WorkbenchPreferences = WorkbenchPreference[];

export interface SubagentReading {
  scrollTop: number;
  stepsOpen?: boolean;
}

export interface ReviewTabSet {
  tab: ReviewPage;
  tabs: readonly ReviewPage[];
  fileTab: "files" | FileReviewTab;
  fileReferences: ReadonlyMap<FileReviewTab, WorkspaceReferenceTab>;
  directoryReference: WorkspaceReferenceTab | null;
  fileScrollPositions: Map<string, number>;
  markdownFiles: ReadonlyMap<FileReviewTab, MarkdownFileView>;
  fullWidth: boolean;
}

export interface ReviewStore extends ReviewTabSet {
  composerId: string | null;
  workingDirectory: string | null;
  open: boolean;
  savedTabs: ReadonlyMap<string, ReviewTabSet>;
  focusRequest: number;
  trigger: HTMLElement | null;
  verificationTarget?: { runId: string };
  terminalTarget?: string;
  previewTarget?: { address: string };
  referenceLoad?: WorkspaceReferenceLoad;
  show(
    composerId: string,
    tab?: ReviewTab,
    trigger?: HTMLElement,
    verificationRunId?: string,
    referenceLoad?: WorkspaceReferenceLoad,
  ): void;
  selectTab(tab: string): void;
  openTab(tab: ReviewTab): void;
  openPreview(address: string): void;
  setMarkdownView(tab: FileReviewTab, view: MarkdownFileView): void;
  closeTabs(tab: ReviewPage, mode?: "single" | "others" | "right" | "all"): void;
  toggleFullWidth(): void;
  close(): void;
}

export type ReviewResizeRange = { min: number; max: number };
export type VerificationIndicator = Pick<
  VerificationRun,
  "runId" | "startedAt" | "revision" | "status" | "kind" | "task" | "trigger" | "rerunOf"
>;

export interface GitReview {
  view: GitChangesView | null | undefined;
  error: string | null;
  refresh(): void;
}

export interface DiffPreferences {
  mode: "auto" | "unified" | "split";
  wrap: boolean;
  fullFile: boolean;
  preview: boolean;
  wordDiff: boolean;
  hideWhitespace: boolean;
  hideImports: boolean;
}

export interface DiffView extends DiffPreferences {
  layout: "unified" | "split";
  update(changes: Partial<DiffPreferences>): void;
}

export type DiffWordRange = [start: number, end: number];

export interface DiffDisplayLine {
  line: FileDiffLine;
  index: number;
  words?: DiffWordRange[];
}

export interface DiffDisplayRow {
  before?: DiffDisplayLine;
  after?: DiffDisplayLine;
}

export interface DiffJumpFile {
  key: string;
  path: string;
  detail?: string;
}

export type GitChangesRange =
  | "live"
  | "staged"
  | "unstaged"
  | "untracked"
  | "history"
  | "checkpoint"
  | "compare-branch"
  | "compare-commit"
  | "turn";

export interface GitReviewNavigation {
  gitRange: GitChangesRange;
  turnReplyId?: string;
  comparison?: GitComparisonRequest;
}

export interface GitAnnotationSource {
  id: string;
  area: GitChange["area"];
  paths: GitDiffPaths;
  diff: FileDiff;
  canOpen: boolean;
  lineTargets?: GitFileDiff["lineTargets"];
  workingDirectory: string;
  trigger: HTMLButtonElement;
}

export interface GitAnnotation {
  id: string;
  reference: Extract<PromptMention, { type: "file" }> | string;
  message: string;
  excerpt: string;
}

export interface GitAnnotationStore {
  drafts: Record<string, GitAnnotation[]>;
  save(scope: string, annotation: GitAnnotation): void;
  remove(scope: string, ids: string[]): void;
}

export type AppendGitAnnotations = (draft: ComposerDraft, onInserted: () => void) => void;

export type GitBranchDialogMode = "branch" | "push" | "pull-request";

export type GitBranchDialogPreview =
  | { kind: "branch"; data: GitBranchOptions }
  | { kind: "push"; data: GitPushPreview }
  | { kind: "pull-request"; data: GitPullRequestPreview };

export type GitBranchFeedback =
  | { kind: "push"; destination: string }
  | { kind: "pull-request"; url: string };

export interface ProjectSelection {
  target?: "wsl";
  sessionId?: string;
  directory?: string;
}
