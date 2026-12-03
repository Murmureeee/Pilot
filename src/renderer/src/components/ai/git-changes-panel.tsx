// @env browser
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon, HistoryIcon } from "lucide-react";
import { useRef, useState, type JSX } from "react";

import { Badge } from "@renderer/components/ui/badge";
import { Button } from "@renderer/components/ui/button";
import { DropdownMenuItem } from "@renderer/components/ui/dropdown-menu";
import { useGitReview } from "@renderer/hooks/use-git-review";
import { useProjectGitHead } from "@renderer/hooks/use-project-git-head";
import {
  GIT_CHANGE_AREAS,
  GIT_CHANGE_AREA_LABELS,
  GIT_CHANGE_KIND_LABELS,
  GIT_CHANGE_ORIGIN_LABELS,
  GIT_ROLLBACK_CONFLICT_LABELS,
  GIT_REVIEW_PHASE_LABELS,
} from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { AppendGitAnnotations, GitAnnotationSource, GitReview } from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";
import { selectWorkspaceRun, useAgentStore } from "@renderer/stores/agent";
import { useGitAnnotationStore } from "@renderer/stores/git-annotations";
import type {
  GitChange,
  GitCommitResult,
  GitPatchSelection,
  GitStageSelection,
} from "@shared/contract";

import { GitAnnotationEditor, GitAnnotationQueue } from "./git-annotations";
import { GitBranchActions } from "./git-branch-actions";
import { GitCommitDialog } from "./git-commit-dialog";
import { GitCheckpointFilePreview, GitDiffPreview } from "./git-diff-preview";
import { GitPullRequestChecksPanel } from "./git-pull-request-checks";
import { ResourceRow } from "./resource-row";

function GitChangeRow({
  change,
  composerId,
  expanded,
  live,
  revision,
  blocked,
  selecting,
  selection,
  onToggle,
  onSelectFile,
  onSelect,
  onStage,
  workingDirectory,
  onAnnotate,
}: {
  change: GitChange;
  composerId: string;
  expanded: boolean;
  live: boolean;
  revision: number;
  blocked: boolean;
  selecting: boolean;
  selection?: GitPatchSelection;
  onToggle(): void;
  onSelectFile(checked: boolean): void;
  onSelect(selection?: GitPatchSelection): void;
  onStage(selection: GitStageSelection): void;
  workingDirectory: string | null;
  onAnnotate(source: GitAnnotationSource): void;
}): JSX.Element {
  const locale = useLocale();
  const name = referenceName(change.path);
  const selectable = live && change.area === "staged" && change.kind !== "conflicted";
  return (
    <ResourceRow
      data-git-file={change.path}
      data-git-origin={change.origin}
      className="px-3 py-2"
      name={
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          title={change.path}
          data-git-diff-toggle
          className="flex min-h-7 max-w-full items-center gap-1.5 rounded-md px-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={expanded ? "size-4 shrink-0 rotate-90" : "size-4 shrink-0"}
          />
          <span dir="auto" className="truncate font-mono">
            {name}
          </span>
        </button>
      }
      description={
        (name !== change.path || change.previousPath) && (
          <>
            {name !== change.path && (
              <div dir="auto" className="truncate font-mono" title={change.path}>
                {change.path}
              </div>
            )}
            {change.previousPath && (
              <div dir="auto" className="truncate" title={change.previousPath}>
                {t("原路径 {0}", locale, [change.previousPath])}
              </div>
            )}
          </>
        )
      }
      status={
        <div className="flex flex-wrap items-center justify-end gap-2 text-muted-foreground">
          <span>
            {t(change.resolved ? "任务期间移出清单" : GIT_CHANGE_KIND_LABELS[change.kind], locale)}
          </span>
          <Badge variant={change.origin === "mixed" ? "outline" : "secondary"}>
            {t(
              change.taskReverted ? "任务改动已撤销" : GIT_CHANGE_ORIGIN_LABELS[change.origin],
              locale,
            )}
          </Badge>
          {selectable && (
            <input
              ref={(control) => {
                if (control) control.indeterminate = Boolean(selection?.hunks);
              }}
              type="checkbox"
              data-git-select-file
              className="size-4 rounded-sm accent-brand focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t("将 {0} 纳入提交", locale, [change.path])}
              title={t("提交整个文件", locale)}
              checked={Boolean(selection && !selection.hunks)}
              disabled={blocked && !selecting}
              aria-disabled={selecting || undefined}
              aria-busy={selecting || undefined}
              onChange={(event) => onSelectFile(event.currentTarget.checked)}
            />
          )}
        </div>
      }
    >
      {expanded && (
        <GitDiffPreview
          key={revision}
          composerId={composerId}
          request={{ path: change.path, area: change.area, live }}
          blocked={blocked}
          selection={selection}
          onSelect={onSelect}
          onStage={onStage}
          workingDirectory={workingDirectory}
          onAnnotate={onAnnotate}
        />
      )}
    </ResourceRow>
  );
}

export function GitChangesPanel({
  composerId,
  workingDirectory,
  active,
  liveReview,
  onAppendAnnotations,
}: {
  composerId: string;
  workingDirectory: string | null;
  active: boolean;
  liveReview: GitReview;
  onAppendAnnotations?: AppendGitAnnotations;
}): JSX.Element {
  const locale = useLocale();
  const [showCheckpoint, setShowCheckpoint] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [pullRequestRevision, setPullRequestRevision] = useState(0);
  const [selections, setSelections] = useState<GitPatchSelection[]>([]);
  const [staging, setStaging] = useState(false);
  const [selectingPath, setSelectingPath] = useState<string>();
  const [stageError, setStageError] = useState("");
  const [commit, setCommit] = useState<GitCommitResult>();
  const [annotation, setAnnotation] = useState<GitAnnotationSource>();
  const panel = useRef<HTMLDivElement>(null);
  const annotationScope = JSON.stringify([composerId, workingDirectory]);
  const busy = useAgentStore((state) => selectWorkspaceRun(state) !== null);
  const live = !showCheckpoint && !showHistory;
  const head = useProjectGitHead(active && live ? workingDirectory : null);
  const branch = head ? ("branch" in head ? head.branch : head.detachedAt) : undefined;
  const history = useGitReview(live ? null : composerId, workingDirectory, false);
  const review = live ? liveReview : history;
  const view = review.view;
  const phase = (view ?? liveReview.view)?.phase;
  const changes = view?.changes;
  const staged = new Set(
    changes?.filter((change) => change.area === "staged").map((change) => change.path),
  );
  const selected = selections.filter((item) => staged.has(item.path));
  const checkpoint = showCheckpoint ? view?.checkpoint : undefined;
  const refresh = (): void => {
    liveReview.refresh();
    if (!live) history.refresh();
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
  const changeRange = (range: "live" | "history" | "checkpoint"): void => {
    setExpanded(undefined);
    setShowHistory(range === "history");
    setShowCheckpoint(range === "checkpoint");
    requestAnimationFrame(() => {
      panel.current
        ?.querySelector<HTMLButtonElement>(
          range === "live" ? "[data-git-branch-actions] button" : "[data-git-range-return]",
        )
        ?.focus({ preventScroll: true });
    });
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
      setExpanded(
        selection.hunks ? selection.area + ":" + selection.path : "staged:" + selection.path,
      );
    } catch (error) {
      setStageError(String(error));
    } finally {
      refresh();
      setStaging(false);
    }
  };
  const toggle = (key: string): void =>
    setExpanded((current) => (current === key ? undefined : key));
  const emptyMessage =
    view === undefined ? "加载中…" : !view ? "当前目录没有 Git 工作树" : "暂无文件变更";
  return (
    <div ref={panel} data-git-changes className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-border/65 px-3 py-1.5">
        {live ? (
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
              setExpanded(undefined);
              setStageError("");
              setCommit(undefined);
              refreshSelection();
            }}
          />
        ) : (
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <Button
              data-git-range-return
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => changeRange("live")}
            >
              <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
              {t("返回实时变更", locale)}
            </Button>
            <p className="text-xs font-medium">
              {t(showCheckpoint ? "任务检查点" : "任务变更记录", locale)}
            </p>
          </div>
        )}
        {phase && (
          <p className="text-xs text-muted-foreground">
            {t(GIT_REVIEW_PHASE_LABELS[phase], locale)}
          </p>
        )}
        {workingDirectory && (
          <GitAnnotationQueue scope={annotationScope} onAppend={onAppendAnnotations} />
        )}
      </div>
      {annotation && (
        <GitAnnotationEditor
          key={annotation.id}
          source={annotation}
          onClose={() => setAnnotation(undefined)}
          onSave={(note) => useGitAnnotationStore.getState().save(annotationScope, note)}
        />
      )}
      {(review.error || changes === null) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/65 px-3 py-2">
          <p role="alert" className="min-w-0 text-xs wrap-anywhere text-destructive">
            {review.error ? localizeError(review.error, locale) : t("无法读取 Git 变更", locale)}
          </p>
          <Button variant="outline" size="xs" onClick={refresh}>
            {t("重试", locale)}
          </Button>
        </div>
      )}
      <div
        data-git-changes-scroll
        className="min-h-0 flex-1 [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] overflow-y-auto overscroll-contain"
      >
        {active && live && workingDirectory && (
          <GitPullRequestChecksPanel
            key={JSON.stringify([composerId, workingDirectory, branch, pullRequestRevision])}
            composerId={composerId}
          />
        )}
        {checkpoint ? (
          <ul aria-label={t("任务检查点", locale)} data-git-checkpoint>
            {checkpoint.files.map((file) => {
              const key = "checkpoint:" + file.path;
              const selected = expanded === key;
              const change =
                changes?.find((item) => item.path === file.path && item.area !== "staged") ??
                changes?.find((item) => item.path === file.path);
              const name = referenceName(file.path);
              return (
                <ResourceRow
                  key={file.path}
                  className="px-3 py-2"
                  data-checkpoint-file={file.path}
                  name={
                    <button
                      type="button"
                      aria-expanded={selected}
                      title={file.path}
                      onClick={() => toggle(key)}
                      className="flex min-h-7 max-w-full items-center gap-1.5 rounded-md px-1 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ChevronRightIcon
                        aria-hidden="true"
                        className={selected ? "size-4 shrink-0 rotate-90" : "size-4 shrink-0"}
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
                    (file.conflict || file.reverted) &&
                    t(
                      file.conflict
                        ? GIT_ROLLBACK_CONFLICT_LABELS[file.conflict]
                        : "任务改动已撤销",
                      locale,
                    )
                  }
                >
                  {selected && change && (
                    <GitCheckpointFilePreview
                      key={checkpoint.id + ":" + revision}
                      composerId={composerId}
                      checkpointId={checkpoint.id}
                      request={{ path: file.path, area: change.area }}
                      busy={busy}
                      onApplied={refresh}
                    />
                  )}
                </ResourceRow>
              );
            })}
          </ul>
        ) : changes?.length ? (
          GIT_CHANGE_AREAS.map((area) => {
            const files = changes.filter((change) => change.area === area);
            if (!files.length) return null;
            return (
              <section key={area} data-git-area={area} aria-labelledby={`git-area-${area}`}>
                <h3
                  id={`git-area-${area}`}
                  className="border-b border-border/65 bg-muted/45 px-3 py-1.5 text-xs font-medium"
                >
                  {t(GIT_CHANGE_AREA_LABELS[area], locale)}
                </h3>
                <ul>
                  {files.map((change) => {
                    const key = area + ":" + change.path;
                    return (
                      <GitChangeRow
                        key={change.path + ":" + view?.phase}
                        composerId={composerId}
                        change={change}
                        expanded={expanded === key}
                        live={live}
                        revision={revision}
                        blocked={busy || staging || Boolean(selectingPath)}
                        selecting={selectingPath === change.path}
                        selection={
                          area === "staged"
                            ? selected.find((item) => item.path === change.path)
                            : undefined
                        }
                        onToggle={() => toggle(key)}
                        onSelectFile={(checked) => void selectFile(change.path, checked)}
                        onSelect={(selection) => select(change.path, selection)}
                        onStage={(selection) => void stage(selection)}
                        workingDirectory={workingDirectory}
                        onAnnotate={setAnnotation}
                      />
                    );
                  })}
                </ul>
              </section>
            );
          })
        ) : (
          !(review.error || changes === null) && (
            <p role="status" className="px-3 py-4 text-xs text-muted-foreground">
              {t(emptyMessage, locale)}
            </p>
          )
        )}
      </div>
      {live && changes && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/70 px-3 py-2">
          <p className="text-xs text-muted-foreground">
            {t("暂存区 {0} 个文件", locale, [staged.size])}
          </p>
          <GitCommitDialog
            composerId={composerId}
            selections={selected}
            disabled={busy || staging || Boolean(selectingPath)}
            onRefresh={refreshSelection}
            onApplied={(result) => {
              setCommit(result);
              setExpanded(undefined);
              setStageError("");
              refreshSelection();
            }}
          />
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
              className="flex basis-full items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-400"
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
  );
}
