// @env browser
import { cn } from "cn";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  HistoryIcon,
  SearchIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from "react";

import { Button } from "@renderer/components/ui/button";
import { DropdownMenuItem } from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@renderer/components/ui/input-group";
import { useGitReview } from "@renderer/hooks/use-git-review";
import { useProjectGitHead } from "@renderer/hooks/use-project-git-head";
import {
  GIT_CHANGE_AREAS,
  GIT_CHANGE_AREA_LABELS,
  GIT_CHANGE_KIND_LABELS,
  GIT_CHANGE_ORIGIN_LABELS,
  FILE_CHANGES_TREE_MIN_WIDTH,
  GIT_ROLLBACK_CONFLICT_LABELS,
  GIT_REVIEW_PHASE_LABELS,
} from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type {
  AppendGitAnnotations,
  GitAnnotationSource,
  GitChangesRange,
  GitReview,
} from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";
import { selectWorkspaceRun, useAgentStore } from "@renderer/stores/agent";
import { useGitAnnotationStore } from "@renderer/stores/git-annotations";
import type {
  GitChange,
  GitChangesView,
  GitCommitResult,
  GitComparisonChange,
  GitComparisonRequest,
  GitComparisonView,
  GitPatchSelection,
  GitStageSelection,
  GitPatchRequest,
} from "@shared/contract";

import { ChangesScopeSelect, gitChangeRanges } from "./changes-scope-select";
import { DiffControls } from "./diff-controls";
import { DiffFileActions } from "./diff-file-actions";
import { DiffStats } from "./diff-stats";
import { DiffViewProvider } from "./diff-view-context";
import { GitAnnotationEditor, GitAnnotationQueue } from "./git-annotations";
import { GitBranchActions } from "./git-branch-actions";
import { GitChangesTree } from "./git-changes-tree";
import { GitCommitDialog } from "./git-commit-dialog";
import { GitComparisonDiff } from "./git-comparison-diff";
import { GitCheckpointFilePreview, GitDiffPreview } from "./git-diff-preview";
import { GitPullRequestChecksButton } from "./git-pull-request-checks";
import { ResourceRow } from "./resource-row";
import { ReviewFileTreeToggle, ReviewPageToolbar } from "./review-page-toolbar";
import { WorkspaceEntryIcon } from "./workspace-entry-icon";

interface DiffSummary {
  added: number;
  removed: number;
}

interface RangeReading {
  expanded: ReadonlySet<string>;
  reviewed?: ReadonlySet<string>;
  comparisonRevision?: string;
  treeOpen: boolean;
  filter: string;
  scrollTop: number;
  treeWidth: number;
  selectedKey?: string;
}

const TREE_MIN_WIDTH = 160;
const TREE_MAX_WIDTH = 320;
const rangeReadings = new Map<string, RangeReading>();
type GitReviewFile = GitChange | (GitComparisonChange & { area: "comparison" });

function readRange(key: string): RangeReading {
  return (
    rangeReadings.get(key) ?? {
      expanded: new Set(),
      treeOpen: false,
      filter: "",
      scrollTop: 0,
      treeWidth: 248,
    }
  );
}

function gitFileKey({ area, path }: Pick<GitReviewFile, "area" | "path">): string {
  return area + ":" + path;
}

function DiffNumbers({ summary }: { summary: DiffSummary }): JSX.Element {
  return (
    <span className="flex gap-1.5 font-mono">
      <span className="text-success">+{summary.added}</span>
      <span className="text-destructive">−{summary.removed}</span>
    </span>
  );
}

function GitReviewFileRow({
  change,
  expanded,
  onToggle,
  summary,
  selectionControl,
  actions,
  children,
}: {
  change: GitReviewFile;
  expanded: boolean;
  onToggle(): void;
  summary?: DiffSummary;
  selectionControl?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}): JSX.Element {
  const locale = useLocale();
  const name = referenceName(change.path);
  const prefix = change.path.slice(0, change.path.length - name.length);
  const statusId = useId();
  const origin = change.area === "comparison" ? undefined : change.origin;
  const status = [
    t(
      change.area !== "comparison" && change.resolved
        ? "任务期间移出清单"
        : GIT_CHANGE_KIND_LABELS[change.kind],
      locale,
    ),
    change.area !== "comparison"
      ? t(change.taskReverted ? "任务改动已撤销" : GIT_CHANGE_ORIGIN_LABELS[change.origin], locale)
      : null,
    change.previousPath ? t("原路径 {0}", locale, [change.previousPath]) : null,
  ].filter(Boolean);
  return (
    <li
      data-git-file={change.path}
      data-git-origin={origin}
      data-git-key={gitFileKey(change)}
      className="min-w-0 border-b border-border/65"
    >
      <div className="group/file flex min-h-9 min-w-0 items-center gap-1 bg-background ps-2.5 pe-1.5">
        <span id={statusId} className="sr-only">
          {status.join(" · ")}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          aria-label={change.path}
          aria-describedby={statusId}
          onClick={onToggle}
          title={[change.path, ...status].join("\n")}
          data-git-diff-toggle
          className="min-w-0 flex-1 justify-start gap-2 px-1 text-start text-[13px] font-normal aria-expanded:not-hover:bg-transparent"
        >
          <WorkspaceEntryIcon path={change.path} />
          <span className="flex min-w-0 items-baseline">
            {prefix && (
              <span dir="rtl" className="min-w-0 shrink-4 truncate text-muted-foreground">
                <bdi dir="ltr">{prefix}</bdi>
              </span>
            )}
            <span dir="auto" className="min-w-0 truncate">
              {name}
            </span>
          </span>
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground opacity-0 group-focus-within/file:opacity-100 group-hover/file:opacity-100",
              expanded && "rotate-90",
            )}
          />
        </Button>
        {summary && <DiffStats stats={summary} />}
        {selectionControl}
        {actions}
      </div>
      {children}
    </li>
  );
}

function DeferredDiff({ defer, children }: { defer: boolean; children: ReactNode }): JSX.Element {
  const marker = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!defer);
  useEffect(() => {
    if (!marker.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { root: marker.current.closest("[data-git-changes-scroll]"), rootMargin: "480px 0px" },
    );
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, []);
  return visible ? (
    <>{children}</>
  ) : (
    <div ref={marker} className="h-20 bg-muted/20" aria-busy="true" />
  );
}

export function GitChangesPanel({
  composerId,
  workingDirectory,
  active,
  liveReview,
  range,
  onRangeChange,
  comparison,
  onChooseComparison,
  canShowTurn,
  onAppendAnnotations,
}: {
  composerId: string;
  workingDirectory: string | null;
  active: boolean;
  liveReview: GitReview;
  range: GitChangesRange;
  onRangeChange(range: GitChangesRange): void;
  comparison?: GitComparisonRequest;
  onChooseComparison(kind: GitComparisonRequest["kind"], trigger?: HTMLElement): void;
  canShowTurn: boolean;
  onAppendAnnotations?: AppendGitAnnotations;
}): JSX.Element {
  const locale = useLocale();
  const [, redraw] = useState(0);
  const [compact, setCompact] = useState(true);
  const treeId = useId();
  const filterInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const scrollContents = useRef<HTMLDivElement>(null);
  const restoringScroll = useRef(false);
  const drag = useRef<{ x: number; width: number }>(null);
  const [revision, setRevision] = useState(0);
  const [compared, setCompared] = useState<{
    selection: GitComparisonRequest;
    revision: number;
    view?: GitComparisonView;
    error?: string;
  }>();
  const [pullRequestRevision, setPullRequestRevision] = useState(0);
  const [selections, setSelections] = useState<GitPatchSelection[]>([]);
  const [staging, setStaging] = useState(false);
  const [selectingPath, setSelectingPath] = useState<string>();
  const [stageError, setStageError] = useState("");
  const [removedFromRange, setRemovedFromRange] = useState<string>();
  const [commit, setCommit] = useState<GitCommitResult>();
  const [annotation, setAnnotation] = useState<GitAnnotationSource>();
  const [checkpointSummaries, setCheckpointSummaries] = useState<
    Record<string, DiffSummary | undefined>
  >({});
  const [fileSummaries, setFileSummaries] = useState<{
    rangeKey: string;
    view: GitChangesView | null | undefined;
    revision: number;
    files: Record<string, DiffSummary | undefined>;
  }>();
  const panel = useRef<HTMLDivElement>(null);
  const annotationScope = JSON.stringify([composerId, workingDirectory]);
  const rangeKey = JSON.stringify([composerId, workingDirectory, range, comparison]);
  const currentComparison =
    compared?.selection === comparison && compared?.revision === revision ? compared : undefined;
  const comparisonView = currentComparison?.view;
  useEffect(() => {
    if (!active || !workingDirectory || !comparison) return;
    let disposed = false;
    void window.pi.sessionGitComparison(composerId, comparison).then(
      (view) => {
        if (!disposed) setCompared({ selection: comparison, revision, view });
      },
      (cause: unknown) => {
        if (!disposed) {
          const error = cause instanceof Error ? cause.message : String(cause);
          setCompared({ selection: comparison, revision, error });
        }
      },
    );
    return () => {
      disposed = true;
    };
  }, [active, comparison, composerId, revision, workingDirectory]);
  const reading = readRange(rangeKey);
  const updateReading = (patch: Partial<RangeReading>): void => {
    rangeReadings.set(rangeKey, { ...readRange(rangeKey), ...patch });
    redraw((value) => value + 1);
  };
  const treeOnly = compact && reading.treeOpen;
  const busy = useAgentStore((state) => selectWorkspaceRun(state) !== null);
  const showCheckpoint = range === "checkpoint";
  const live = !comparison && range !== "history" && !showCheckpoint;
  const head = useProjectGitHead(active && live ? workingDirectory : null);
  const branch = head ? ("branch" in head ? head.branch : head.detachedAt) : undefined;
  const history = useGitReview(live || comparison ? null : composerId, workingDirectory, false);
  const review = live ? liveReview : history;
  const view = comparison ? undefined : review.view;
  const error = comparison ? currentComparison?.error : review.error;
  const summariesForRange = (current: typeof fileSummaries): typeof fileSummaries =>
    current?.rangeKey === rangeKey && current.view === view && current.revision === revision
      ? current
      : undefined;
  const summaries = summariesForRange(fileSummaries)?.files;
  const phase = (view ?? liveReview.view)?.phase;
  const changes = view?.changes;
  const staged = new Set(
    liveReview.view?.changes
      ?.filter((change) => change.area === "staged")
      .map((change) => change.path),
  );
  const selected = selections.filter((item) => staged.has(item.path));
  const checkpoint = showCheckpoint ? view?.checkpoint : undefined;
  const areaRange = GIT_CHANGE_AREAS.find((area) => area === range);
  const groupedChanges: { area: GitReviewFile["area"]; files: GitReviewFile[] }[] = comparison
    ? [
        {
          area: "comparison",
          files: comparisonView?.changes.map((change) => ({ ...change, area: "comparison" })) ?? [],
        },
      ]
    : GIT_CHANGE_AREAS.filter((area) => !areaRange || areaRange === area).map((area) => ({
        area,
        files: changes?.filter((change) => change.area === area) ?? [],
      }));
  const filter = reading.filter.trim().replaceAll("\\", "/").toLowerCase();
  const matchPath = (path: string): boolean => path.toLowerCase().includes(filter);
  const filteredGroups = groupedChanges.map(({ area, files }) => ({
    area,
    files: files.filter(
      ({ path, previousPath }) =>
        matchPath(path) || Boolean(previousPath && matchPath(previousPath)),
    ),
  }));
  const checkpointKey = (path: string): string => "checkpoint:" + checkpoint?.id + ":" + path;
  const matchingCheckpoint = checkpoint?.files.filter(({ path }) => matchPath(path));
  const hasFiles = checkpoint
    ? checkpoint.files.length > 0
    : groupedChanges.some(({ files }) => files.length > 0);
  const filteredHasFiles = checkpoint
    ? Boolean(matchingCheckpoint?.length)
    : filteredGroups.some(({ files }) => files.length > 0);
  const ready = comparison ? Boolean(currentComparison) : view !== undefined;

  useEffect(() => {
    if (!view?.changes && !comparisonView) return;
    const visibleKeys = new Set(
      comparisonView
        ? comparisonView.changes.map(({ path }) => gitFileKey({ path, area: "comparison" }))
        : showCheckpoint && checkpoint
          ? checkpoint.files.map(({ path }) => "checkpoint:" + checkpoint.id + ":" + path)
          : view?.changes?.filter(({ area }) => !areaRange || areaRange === area).map(gitFileKey),
    );
    const current = readRange(rangeKey);
    const comparisonRevision = comparisonView && `${comparisonView.before}:${comparisonView.after}`;
    if (comparisonRevision && current.comparisonRevision !== comparisonRevision) {
      rangeReadings.set(rangeKey, {
        ...current,
        comparisonRevision,
        expanded: visibleKeys,
        reviewed: new Set(),
        scrollTop: 0,
      });
      if (scroller.current) scroller.current.scrollTop = 0;
      redraw((value) => value + 1);
      return;
    }
    const expanded = new Set([...current.expanded].filter((key) => visibleKeys.has(key)));
    const reviewed = new Set([...(current.reviewed ?? [])].filter((key) => visibleKeys.has(key)));
    if (expanded.size === current.expanded.size && reviewed.size === (current.reviewed?.size ?? 0))
      return;
    rangeReadings.set(rangeKey, { ...current, expanded, reviewed });
    if (expanded.size !== current.expanded.size) setRemovedFromRange(rangeKey);
    redraw((value) => value + 1);
  }, [areaRange, checkpoint, comparisonView, rangeKey, showCheckpoint, view]);

  useLayoutEffect(() => {
    if (!active || !panel.current) return;
    const element = panel.current;
    const update = (): void =>
      setCompact(element.getBoundingClientRect().width < FILE_CHANGES_TREE_MIN_WIDTH);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);

  useLayoutEffect(() => {
    const viewport = scroller.current;
    if (!active || !ready || treeOnly || !viewport || !scrollContents.current) return;
    const target = readRange(rangeKey).scrollTop;
    restoringScroll.current = target > 0;
    const restore = (): void => {
      if (!restoringScroll.current) return;
      viewport.scrollTop = target;
      if (viewport.scrollTop >= target) restoringScroll.current = false;
    };
    if (target === 0) viewport.scrollTop = 0;
    else restore();
    if (!restoringScroll.current) return;
    const observer = new ResizeObserver(restore);
    observer.observe(scrollContents.current);
    return () => {
      restoringScroll.current = false;
      observer.disconnect();
    };
  }, [active, rangeKey, ready, treeOnly]);

  const navigateToFile = (key: string, clearFilter = false): void => {
    updateReading({
      selectedKey: key,
      ...(clearFilter ? { filter: "" } : {}),
      expanded: new Set(readRange(rangeKey).expanded).add(key),
      ...(compact ? { treeOpen: false } : {}),
    });
    requestAnimationFrame(() => {
      const viewport = scroller.current;
      if (!viewport) return;
      const row = [...viewport.querySelectorAll<HTMLElement>("[data-git-key]")].find(
        (item) => item.dataset.gitKey === key,
      );
      if (!row) return;
      restoringScroll.current = false;
      const header = row.querySelector<HTMLElement>("[data-git-diff-toggle]");
      viewport.scrollTop += row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      header?.focus({ preventScroll: true });
    });
  };
  const refresh = (): void => {
    if (!comparison) {
      if (live && reading.reviewed?.size) updateReading({ reviewed: new Set() });
      liveReview.refresh();
      if (!live) history.refresh();
    }
    setRevision((value) => value + 1);
  };
  const refreshSelection = (): void => {
    setSelections([]);
    refresh();
  };
  const refreshPullRequest = (): void => setPullRequestRevision((value) => value + 1);
  const select = (path: string, selection?: GitPatchSelection): void =>
    setSelections((current) => [
      ...current.filter((item) => item.path !== path),
      ...(selection ? [selection] : []),
    ]);
  const selectFile = async (path: string, checked: boolean): Promise<void> => {
    if (busy || staging || selectingPath) return;
    if (!checked) {
      select(path);
      return;
    }
    setSelectingPath(path);
    setStageError("");
    try {
      const diff = await window.pi.sessionGitDiff(composerId, { path, area: "staged", live: true });
      if (!diff.revision) throw new Error("此文件没有可用的差异预览。");
      select(path, { path, revision: diff.revision });
    } catch (cause) {
      setStageError(String(cause));
    } finally {
      setSelectingPath(undefined);
    }
  };
  const changeRange = (next: GitChangesRange): void => {
    if (scroller.current && !treeOnly)
      rangeReadings.set(rangeKey, {
        ...readRange(rangeKey),
        scrollTop: scroller.current.scrollTop,
      });
    onRangeChange(next);
  };
  const stage = async (selection: GitStageSelection): Promise<void> => {
    if (busy || staging) return;
    setStaging(true);
    setStageError("");
    try {
      await window.pi.sessionStageGit(composerId, selection);
      select(selection.path);
      const change = changes?.find(
        ({ area, path }) => area === selection.area && path === selection.path,
      );
      if (change?.previousPath) select(change.previousPath);
      const expanded = new Set(readRange(rangeKey).expanded);
      if (!selection.hunks) expanded.delete(gitFileKey(selection));
      const destination = selection.hunks ? selection.area : "staged";
      if (!areaRange || areaRange === destination)
        expanded.add(gitFileKey({ path: selection.path, area: destination }));
      updateReading({ expanded });
    } catch (cause) {
      setStageError(String(cause));
    } finally {
      refresh();
      setStaging(false);
    }
  };
  const toggle = (key: string): void => {
    const expanded = new Set(readRange(rangeKey).expanded);
    if (expanded.has(key)) expanded.delete(key);
    else expanded.add(key);
    updateReading({ expanded });
  };
  const emptyMessage = !ready
    ? "加载中…"
    : comparison || view
      ? "暂无文件变更"
      : "当前目录没有 Git 工作树";
  const setTreeWidth = (width: number): void => {
    updateReading({ treeWidth: Math.max(TREE_MIN_WIDTH, Math.min(TREE_MAX_WIDTH, width)) });
  };
  const filterLabel = t("筛选文件", locale);
  const rangeOptions = liveReview.view ? gitChangeRanges(liveReview.view, canShowTurn) : [range];
  const numberOfFiles =
    checkpoint?.files.length ??
    new Set(groupedChanges.flatMap(({ files }) => files.map(({ path }) => path))).size;
  const groupsWithFiles = groupedChanges.filter(({ files }) => files.length > 0);
  const firstChange = groupsWithFiles[0]?.files[0];
  const selectedKey = reading.selectedKey ?? (firstChange && gitFileKey(firstChange));
  const stats = checkpoint
    ? checkpoint.files.map(({ path }) => checkpointSummaries[checkpointKey(path)])
    : groupsWithFiles.flatMap(({ files }) =>
        files.map((change) => change.stats ?? summaries?.[gitFileKey(change)]),
      );
  const totals =
    stats.length && stats.every((entry) => entry !== undefined)
      ? stats.reduce(
          (sum, entry) => ({
            added: sum.added + entry.added,
            removed: sum.removed + entry.removed,
          }),
          { added: 0, removed: 0 },
        )
      : undefined;
  const comparisonObject =
    comparison?.kind === "branch"
      ? (comparisonView?.baseName ?? comparison.ref.replace(/^refs\/(heads|remotes)\//, ""))
      : comparison?.id.slice(0, 10);
  const comparisonDirectory = comparisonView?.directory ?? workingDirectory;
  const comparisonLabel =
    comparison?.kind === "branch"
      ? `${comparisonView?.branch ?? "HEAD"} → ${comparisonObject}`
      : comparison?.id;
  const jumpFiles = checkpoint
    ? checkpoint.files.map(({ path }) => ({ key: checkpointKey(path), path }))
    : groupsWithFiles.flatMap(({ files, area }) =>
        files.map((file) => ({
          key: gitFileKey(file),
          path: file.path,
          detail:
            groupsWithFiles.length > 1 && area !== "comparison"
              ? t(GIT_CHANGE_AREA_LABELS[area], locale)
              : undefined,
        })),
      );
  const patchRequest: GitPatchRequest | undefined = comparisonView
    ? {
        range: "comparison",
        selection: comparisonView.request,
        before: comparisonView.before,
        after: comparisonView.after,
      }
    : live
      ? { range: areaRange ?? "live" }
      : undefined;
  const comparisonHint =
    comparisonView?.parentCount === 0
      ? "根提交与空树比较"
      : comparisonView && (comparisonView.parentCount ?? 0) > 1
        ? "合并提交与第一父提交比较"
        : undefined;
  return (
    <DiffViewProvider viewport={scroller}>
      <div ref={panel} data-git-changes className="@container flex min-h-0 min-w-0 flex-1 flex-col">
        <ReviewPageToolbar
          data-git-changes-toolbar
          context={
            <>
              <div
                data-git-changes-context
                className="flex min-h-8 max-w-full min-w-0 items-center rounded-full border border-border/65 bg-background ps-0.5 shadow-xs"
              >
                {live && branch && (
                  <bdi title={branch} className="min-w-0 truncate ps-2 pe-1.5 text-xs">
                    {branch}
                  </bdi>
                )}
                <ChangesScopeSelect
                  grouped
                  value={range}
                  options={rangeOptions}
                  onChange={changeRange}
                />
                {totals ? (
                  <span data-git-range-stats className="shrink-0 pe-2">
                    <DiffStats stats={totals} />
                  </span>
                ) : (
                  hasFiles && (
                    <span className="shrink-0 pe-2 text-xs text-muted-foreground">
                      {t("变更了 {0} 个文件", locale, [numberOfFiles])}
                    </span>
                  )
                )}
              </div>
              {comparison && comparisonObject && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="h-8 max-w-full min-w-24 flex-1 gap-2 rounded-full px-2.5 text-[13px] font-normal @md:max-w-fit"
                  data-git-comparison-change
                  aria-label={t(
                    comparison.kind === "branch" ? "更改基准分支 {0}" : "更改提交 {0}",
                    locale,
                    [comparisonObject],
                  )}
                  title={comparisonLabel}
                  onClick={(event) => onChooseComparison(comparison.kind, event.currentTarget)}
                >
                  {comparison.kind === "branch" && comparisonView?.branch && (
                    <>
                      <bdi
                        className="min-w-0 truncate"
                        data-git-comparison-directory={comparisonDirectory}
                        title={comparisonDirectory ?? undefined}
                      >
                        {comparisonView.branch}
                      </bdi>
                      <ArrowRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
                    </>
                  )}
                  <bdi
                    className="min-w-0 truncate"
                    data-git-comparison-directory={
                      comparison.kind === "commit" ? comparisonDirectory : undefined
                    }
                    title={
                      comparison.kind === "commit" ? (comparisonDirectory ?? undefined) : undefined
                    }
                  >
                    {comparisonObject}
                  </bdi>
                  <ChevronDownIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                </Button>
              )}
              {comparisonHint && (
                <p className="min-w-0 text-xs text-muted-foreground">{t(comparisonHint, locale)}</p>
              )}
              {!live && !comparison && phase && (
                <p className="text-xs text-muted-foreground">
                  {t(GIT_REVIEW_PHASE_LABELS[phase], locale)}
                </p>
              )}
            </>
          }
          actions={
            <>
              {active && live && workingDirectory && (
                <GitPullRequestChecksButton
                  key={JSON.stringify([composerId, workingDirectory])}
                  composerId={composerId}
                  requestKey={JSON.stringify([branch, pullRequestRevision])}
                />
              )}
              {!live && !comparison && (
                <IconButton
                  data-git-range-return
                  type="button"
                  className="rounded-full"
                  label={t("返回实时变更", locale)}
                  onClick={() => {
                    changeRange("live");
                    requestAnimationFrame(() =>
                      panel.current?.querySelector<HTMLElement>("[data-changes-scope]")?.focus(),
                    );
                  }}
                >
                  <ArrowLeftIcon aria-hidden="true" />
                </IconButton>
              )}
              {workingDirectory && (
                <GitAnnotationQueue scope={annotationScope} onAppend={onAppendAnnotations} />
              )}
              <DiffControls
                files={jumpFiles}
                expanded={reading.expanded.size > 0}
                onJump={(key) => navigateToFile(key, true)}
                onRefresh={refresh}
                git={patchRequest && { composerId, request: patchRequest }}
                onToggleAll={() =>
                  updateReading({
                    expanded: new Set(reading.expanded.size ? [] : jumpFiles.map(({ key }) => key)),
                  })
                }
              />
              {live && changes && (
                <GitCommitDialog
                  composerId={composerId}
                  selections={selected}
                  disabled={busy || staging || Boolean(selectingPath)}
                  onRefresh={refreshSelection}
                  onApplied={(result) => {
                    setCommit(result);
                    setStageError("");
                    refreshSelection();
                  }}
                />
              )}
              {live && (
                <GitBranchActions
                  key={composerId + ":" + workingDirectory}
                  composerId={composerId}
                  branch={branch}
                  disabled={busy || staging || Boolean(selectingPath)}
                  onRemoteChanged={refreshPullRequest}
                  onWorktreeChanged={refreshSelection}
                  otherActions={
                    (liveReview.view?.hasHistory || liveReview.view?.checkpoint) && (
                      <>
                        {liveReview.view.hasHistory && (
                          <DropdownMenuItem
                            disabled={staging || Boolean(selectingPath)}
                            onClick={() => changeRange("history")}
                          >
                            <HistoryIcon aria-hidden="true" />
                            {t("任务变更记录", locale)}
                          </DropdownMenuItem>
                        )}
                        {liveReview.view.checkpoint && (
                          <DropdownMenuItem
                            disabled={staging || Boolean(selectingPath)}
                            onClick={() => changeRange("checkpoint")}
                          >
                            <HistoryIcon aria-hidden="true" />
                            {t("任务检查点", locale)}
                          </DropdownMenuItem>
                        )}
                      </>
                    )
                  }
                  onBranchChanged={() => {
                    refreshPullRequest();
                    for (const available of rangeOptions) {
                      rangeReadings.delete(
                        JSON.stringify([composerId, workingDirectory, available, null]),
                      );
                    }
                    setStageError("");
                    setCommit(undefined);
                    refreshSelection();
                  }}
                />
              )}
            </>
          }
          treeToggle={
            <ReviewFileTreeToggle
              label={t(reading.treeOpen ? "隐藏文件目录" : "显示文件目录", locale)}
              data-git-changes-tree-toggle
              aria-controls={treeId}
              aria-expanded={reading.treeOpen}
              onClick={() => {
                updateReading({ treeOpen: !reading.treeOpen });
                if (!reading.treeOpen) requestAnimationFrame(() => filterInput.current?.focus());
              }}
            />
          }
        >
          {filter && !reading.treeOpen && (
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={filterLabel}
                placeholder={filterLabel}
                value={reading.filter}
                onChange={(event) => updateReading({ filter: event.currentTarget.value })}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.preventDefault();
                  event.stopPropagation();
                  updateReading({ filter: "" });
                  panel.current?.querySelector<HTMLElement>("[data-diff-jump]")?.focus();
                }}
              />
            </InputGroup>
          )}
        </ReviewPageToolbar>
        {annotation && (
          <GitAnnotationEditor
            key={annotation.id}
            source={annotation}
            onClose={() => setAnnotation(undefined)}
            onSave={(note) => useGitAnnotationStore.getState().save(annotationScope, note)}
          />
        )}
        {(error || changes === null) && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/65 px-3 py-2">
            <p role="alert" className="min-w-0 text-xs wrap-anywhere text-destructive">
              {error ? localizeError(error, locale) : t("无法读取 Git 变更", locale)}
            </p>
            <Button variant="outline" size="xs" onClick={refresh}>
              {t("重试", locale)}
            </Button>
          </div>
        )}
        <div className="flex min-h-0 min-w-0 flex-1">
          <div
            ref={scroller}
            hidden={treeOnly}
            data-git-changes-scroll
            onScroll={(event) => {
              if (!active || !ready || restoringScroll.current) return;
              rangeReadings.set(rangeKey, {
                ...readRange(rangeKey),
                scrollTop: event.currentTarget.scrollTop,
              });
            }}
            onPointerDown={() => {
              restoringScroll.current = false;
            }}
            onWheel={() => {
              restoringScroll.current = false;
            }}
            className="min-h-0 min-w-0 flex-1 scrollbar-thin overflow-y-auto overscroll-contain"
          >
            <div ref={scrollContents}>
              {removedFromRange === rangeKey && (
                <p
                  role="status"
                  className="border-b border-border/65 px-3 py-2 text-xs text-muted-foreground"
                >
                  {t("部分文件已从当前变更范围移除。", locale)}
                </p>
              )}
              {checkpoint && filteredHasFiles ? (
                <ul aria-label={t("任务检查点", locale)} data-git-checkpoint>
                  {matchingCheckpoint?.map((file) => {
                    const key = checkpointKey(file.path);
                    const isExpanded = reading.expanded.has(key);
                    const change =
                      changes?.find((item) => item.path === file.path && item.area !== "staged") ??
                      changes?.find((item) => item.path === file.path);
                    const name = referenceName(file.path);
                    return (
                      <ResourceRow
                        key={file.path}
                        className="px-3 py-2"
                        data-checkpoint-file={file.path}
                        data-git-key={key}
                        name={
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            data-git-diff-toggle
                            title={file.path}
                            onClick={() => toggle(key)}
                            className="flex min-h-7 max-w-full items-center gap-1.5 rounded-md px-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <ChevronRightIcon
                              aria-hidden="true"
                              className={
                                isExpanded ? "size-4 shrink-0 rotate-90" : "size-4 shrink-0"
                              }
                            />
                            <span dir="auto" className="truncate font-mono">
                              {name}
                            </span>
                          </button>
                        }
                        description={
                          name !== file.path && (
                            <p dir="auto" className="truncate font-mono" title={file.path}>
                              {file.path}
                            </p>
                          )
                        }
                        status={
                          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                            {(file.conflict || file.reverted) &&
                              t(
                                file.conflict
                                  ? GIT_ROLLBACK_CONFLICT_LABELS[file.conflict]
                                  : "任务改动已撤销",
                                locale,
                              )}
                            {checkpointSummaries[key] && (
                              <DiffNumbers summary={checkpointSummaries[key]} />
                            )}
                          </div>
                        }
                      >
                        {isExpanded && change && (
                          <GitCheckpointFilePreview
                            key={checkpoint.id + ":" + revision}
                            composerId={composerId}
                            checkpointId={checkpoint.id}
                            workingDirectory={workingDirectory}
                            request={{ path: file.path, area: change.area }}
                            busy={busy}
                            onApplied={refresh}
                            refreshToken={view}
                            onSummary={(summary) =>
                              setCheckpointSummaries((current) => ({
                                ...current,
                                [key]: summary,
                              }))
                            }
                          />
                        )}
                      </ResourceRow>
                    );
                  })}
                </ul>
              ) : filteredHasFiles ? (
                filteredGroups.map(({ area, files }) => {
                  if (!files.length) return null;
                  return (
                    <section key={area} data-git-area={area} aria-labelledby={`git-area-${area}`}>
                      <h3
                        id={`git-area-${area}`}
                        className={
                          groupsWithFiles.length > 1
                            ? "border-b border-border/65 px-3 py-1.5 text-xs font-medium text-muted-foreground"
                            : "sr-only"
                        }
                      >
                        {t(
                          area === "comparison" ? "已更改的文件" : GIT_CHANGE_AREA_LABELS[area],
                          locale,
                        )}
                      </h3>
                      <ul>
                        {files.map((change) => {
                          const key = gitFileKey(change);
                          const expanded = reading.expanded.has(key);
                          const blocked = busy || staging || Boolean(selectingPath);
                          const selecting = selectingPath === change.path;
                          const selection =
                            area === "staged"
                              ? selected.find((item) => item.path === change.path)
                              : undefined;
                          const selectable =
                            live && change.area === "staged" && change.kind !== "conflicted";
                          return (
                            <GitReviewFileRow
                              key={rangeKey + ":" + change.path + ":" + view?.phase}
                              change={change}
                              expanded={expanded}
                              onToggle={() => toggle(key)}
                              summary={change.stats ?? summaries?.[key]}
                              actions={
                                <DiffFileActions
                                  path={change.path}
                                  reviewed={reading.reviewed?.has(key) ?? false}
                                  onReviewed={(checked) => {
                                    const reviewed = new Set(reading.reviewed);
                                    if (checked) reviewed.add(key);
                                    else reviewed.delete(key);
                                    updateReading({ reviewed });
                                  }}
                                  scope={annotationScope}
                                  source={
                                    change.area === "comparison"
                                      ? comparisonLabel
                                      : t(GIT_CHANGE_AREA_LABELS[change.area], locale)
                                  }
                                  git={
                                    patchRequest && {
                                      composerId,
                                      request:
                                        change.area === "comparison"
                                          ? { ...patchRequest, path: change.path }
                                          : { range: change.area, path: change.path },
                                    }
                                  }
                                />
                              }
                              selectionControl={
                                selectable && (
                                  <label className="flex h-6 shrink-0 items-center gap-1 border-e px-1.5 text-xs text-muted-foreground">
                                    <input
                                      ref={(control) => {
                                        if (control)
                                          control.indeterminate = Boolean(selection?.hunks);
                                      }}
                                      type="checkbox"
                                      data-git-select-file
                                      className="size-3.5 shrink-0 rounded-sm accent-brand focus-visible:ring-2 focus-visible:ring-ring"
                                      aria-label={t("将 {0} 纳入提交", locale, [change.path])}
                                      title={t("提交整个文件", locale)}
                                      checked={Boolean(selection && !selection.hunks)}
                                      disabled={blocked && !selecting}
                                      aria-disabled={selecting || undefined}
                                      aria-busy={selecting || undefined}
                                      onChange={(event) =>
                                        void selectFile(change.path, event.currentTarget.checked)
                                      }
                                    />
                                    {t("提交", locale)}
                                  </label>
                                )
                              }
                            >
                              {expanded && (
                                <DeferredDiff defer={reading.expanded.size > 12}>
                                  {change.area === "comparison" ? (
                                    comparisonView && (
                                      <GitComparisonDiff
                                        key={JSON.stringify([
                                          comparisonView.before,
                                          comparisonView.after,
                                          revision,
                                        ])}
                                        composerId={composerId}
                                        workingDirectory={comparisonView.directory}
                                        before={comparisonView.before}
                                        after={comparisonView.after}
                                        selection={comparisonView.request}
                                        path={change.path}
                                        previousPath={change.previousPath}
                                      />
                                    )
                                  ) : (
                                    <GitDiffPreview
                                      key={revision}
                                      composerId={composerId}
                                      request={{ path: change.path, area: change.area, live }}
                                      blocked={blocked}
                                      selection={selection}
                                      onSelect={(checked) => select(change.path, checked)}
                                      onStage={(stageSelection) => void stage(stageSelection)}
                                      workingDirectory={workingDirectory}
                                      onAnnotate={setAnnotation}
                                      refreshToken={view}
                                      onSummary={(summary) =>
                                        setFileSummaries((current) => ({
                                          rangeKey,
                                          view,
                                          revision,
                                          files: {
                                            ...summariesForRange(current)?.files,
                                            [key]: summary,
                                          },
                                        }))
                                      }
                                    />
                                  )}
                                </DeferredDiff>
                              )}
                            </GitReviewFileRow>
                          );
                        })}
                      </ul>
                    </section>
                  );
                })
              ) : (
                !(error || changes === null) && (
                  <p role="status" className="px-3 py-4 text-xs text-muted-foreground">
                    {t(filter && hasFiles ? "没有匹配的文件" : emptyMessage, locale)}
                  </p>
                )
              )}
            </div>
          </div>
          <aside
            id={treeId}
            hidden={!reading.treeOpen}
            aria-label={t("变更文件目录", locale)}
            data-git-changes-tree
            className={cn(
              "relative flex min-h-0 min-w-0 flex-col",
              compact ? "flex-1" : "shrink-0 border-s",
            )}
            style={compact ? undefined : { width: "min(" + reading.treeWidth + "px, 45%)" }}
          >
            {!compact && (
              <div
                role="separator"
                aria-label={t("调整文件目录宽度", locale)}
                aria-orientation="vertical"
                aria-valuemin={TREE_MIN_WIDTH}
                aria-valuemax={TREE_MAX_WIDTH}
                aria-valuenow={reading.treeWidth}
                tabIndex={0}
                className="absolute inset-y-0 -inset-s-1 z-10 w-2 cursor-col-resize touch-none outline-none hover:bg-border focus-visible:bg-ring"
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                  event.preventDefault();
                  setTreeWidth(reading.treeWidth + (event.key === "ArrowLeft" ? 16 : -16));
                }}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = {
                    x: event.clientX,
                    width: event.currentTarget.parentElement?.offsetWidth ?? reading.treeWidth,
                  };
                }}
                onPointerMove={(event) => {
                  if (drag.current)
                    setTreeWidth(drag.current.width + drag.current.x - event.clientX);
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                }}
              />
            )}
            <div className="shrink-0 px-2 pt-2 pb-1">
              <InputGroup className="h-7 rounded-full bg-background dark:bg-transparent">
                <InputGroupAddon>
                  <SearchIcon aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  ref={filterInput}
                  type="search"
                  aria-label={filterLabel}
                  placeholder={filterLabel}
                  value={reading.filter}
                  onChange={(event) => updateReading({ filter: event.currentTarget.value })}
                />
              </InputGroup>
            </div>
            <div className="min-h-0 flex-1 scrollbar-thin overflow-y-auto overscroll-contain px-1 pb-1">
              {checkpoint ? (
                <GitChangesTree
                  files={(matchingCheckpoint ?? []).map(({ path }) => ({
                    path,
                    summary: checkpointSummaries[checkpointKey(path)],
                  }))}
                  area="checkpoint"
                  filter={filter}
                  selectedPath={
                    matchingCheckpoint?.find(
                      ({ path }) => checkpointKey(path) === reading.selectedKey,
                    )?.path
                  }
                  onActivate={(path) => navigateToFile(checkpointKey(path))}
                />
              ) : (
                filteredGroups.map(
                  ({ area, files }) =>
                    files.length > 0 && (
                      <div key={area}>
                        <h3 className="px-1.5 py-1 text-xs font-medium text-muted-foreground">
                          {t(
                            groupsWithFiles.length > 1 && area !== "comparison"
                              ? GIT_CHANGE_AREA_LABELS[area]
                              : "已更改的文件",
                            locale,
                          )}
                        </h3>
                        <GitChangesTree
                          files={files.map((file) => ({
                            path: file.path,
                            summary: file.stats ?? summaries?.[gitFileKey(file)],
                          }))}
                          area={area}
                          filter={filter}
                          selectedPath={
                            files.find((file) => gitFileKey(file) === selectedKey)?.path
                          }
                          onActivate={(path) => navigateToFile(gitFileKey({ path, area }))}
                        />
                      </div>
                    ),
                )
              )}
              {!filteredHasFiles && (
                <p role="status" className="px-1.5 py-1 text-xs text-muted-foreground">
                  {t(filter && hasFiles ? "没有匹配的文件" : emptyMessage, locale)}
                </p>
              )}
            </div>
          </aside>
        </div>
        {live && (stageError || commit) && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/70 px-3 py-2">
            {stageError && (
              <div className="flex basis-full flex-wrap items-center justify-between gap-2">
                <p role="alert" className="text-xs wrap-anywhere text-destructive">
                  {localizeError(stageError, locale)}
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setStageError("");
                    refresh();
                  }}
                >
                  {t("刷新变更", locale)}
                </Button>
              </div>
            )}
            {commit && (
              <div
                role="status"
                data-git-commit={commit.commit}
                className="flex basis-full items-start gap-1.5 text-xs text-success"
              >
                <CheckIcon aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                <div className="min-w-0">
                  <p className="wrap-anywhere">
                    {commit.branch
                      ? t("已提交到 {0}", locale, [commit.branch])
                      : t("已提交到游离 HEAD", locale)}
                  </p>
                  <p className="font-mono break-all text-muted-foreground select-all">
                    {commit.commit}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </DiffViewProvider>
  );
}
