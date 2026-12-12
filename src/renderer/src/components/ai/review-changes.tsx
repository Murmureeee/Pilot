// @env browser
import { useEffect, useRef, useState, type JSX } from "react";
import { createStore, useStore, type StoreApi } from "zustand";

import { Button } from "@renderer/components/ui/button";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type {
  AppendGitAnnotations,
  GitChangesRange,
  GitReview,
  GitReviewNavigation,
} from "@renderer/lib/types";
import { useAgentStore } from "@renderer/stores/agent";
import { useFileChangesStore } from "@renderer/stores/file-changes";
import type { GitComparisonRequest } from "@shared/contract";

import { ChangesScopeSelect, gitChangeRanges } from "./changes-scope-select";
import { FileChangesPanel } from "./file-changes-panel";
import { GitChangesPanel } from "./git-changes-panel";
import { GitComparisonDialog } from "./git-comparison-dialog";
import { GitWorktreeDialog } from "./git-worktree-dialog";

const savedScopes = new Map<string, StoreApi<GitReviewNavigation>>();

export function ReviewChanges({
  composerId,
  sessionId,
  workingDirectory,
  active,
  git,
  latestReply,
  onAppendAnnotations,
}: {
  composerId: string;
  sessionId: string | null;
  workingDirectory: string | null;
  active: boolean;
  git: GitReview;
  latestReply?: string;
  onAppendAnnotations?: AppendGitAnnotations;
}): JSX.Element {
  const locale = useLocale();
  const panel = useRef<HTMLDivElement>(null);
  const pickerTrigger = useRef<HTMLElement | null>(null);
  const [picker, setPicker] = useState<GitComparisonRequest["kind"]>();
  const [navigation] = useState(() => {
    const key = JSON.stringify([composerId, workingDirectory]);
    const saved = savedScopes.get(key);
    if (saved) return saved;
    const initial = createStore<GitReviewNavigation>(() => ({ gitRange: "live" }));
    savedScopes.set(key, initial);
    return initial;
  });
  const range = useStore(navigation, (state) => state.gitRange);
  const comparison = useStore(navigation, (state) => state.comparison);
  const review = useFileChangesStore((state) =>
    state.review?.sessionId === sessionId ? state.review : null,
  );
  const gitAvailable = Boolean(git.view);
  const currentWorktree = useAgentStore((state) => state.worktree);
  const loading = workingDirectory && git.view === undefined && !git.error;
  const showFileChanges = !gitAvailable || Boolean(review);
  const canShowTurn = Boolean(sessionId && (latestReply || review));
  const options: GitChangesRange[] = git.view ? gitChangeRanges(git.view, canShowTurn) : ["turn"];
  const gitRange = options.includes(range) ? range : "live";

  useEffect(() => {
    if (review) navigation.setState({ turnReplyId: review.replyId });
    else if (active && sessionId) {
      const replyId =
        navigation.getState().turnReplyId ?? (git.view === null ? latestReply : undefined);
      if (replyId) useFileChangesStore.getState().open({ sessionId, replyId });
    }
  }, [active, git.view, latestReply, navigation, review, sessionId]);

  function changeRange(next: GitChangesRange): void {
    const switchedPanel = showFileChanges !== (next === "turn");
    if (next === "turn") {
      if (!review && sessionId && latestReply)
        useFileChangesStore.getState().open({ sessionId, replyId: latestReply });
    } else {
      navigation.setState({ gitRange: next, turnReplyId: undefined });
      if (review) useFileChangesStore.getState().close();
    }
    if (switchedPanel)
      requestAnimationFrame(() => findScopeControl()?.focus({ preventScroll: true }));
  }

  function openComparison(kind: GitComparisonRequest["kind"], trigger?: HTMLElement): void {
    pickerTrigger.current = trigger ?? findScopeControl();
    requestAnimationFrame(() => setPicker(kind));
  }

  function findScopeControl(): HTMLElement | null {
    const controls = panel.current?.querySelectorAll<HTMLElement>("[data-changes-scope]");
    return (
      Array.from(controls ?? []).find((control) => control.getClientRects().length > 0) ?? null
    );
  }

  function chooseRange(next: GitChangesRange): void {
    if (next === "compare-branch" || next === "compare-commit") {
      openComparison(next === "compare-branch" ? "branch" : "commit");
    } else changeRange(next);
  }

  const scopeControl = <ChangesScopeSelect value="turn" options={options} onChange={chooseRange} />;

  return (
    <div ref={panel} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {picker && active && workingDirectory && (
        <GitComparisonDialog
          composerId={composerId}
          kind={picker}
          workingDirectory={workingDirectory}
          finalFocus={() =>
            pickerTrigger.current?.getClientRects().length
              ? pickerTrigger.current
              : findScopeControl()
          }
          onCancel={() => setPicker(undefined)}
          onCompare={(request) => {
            navigation.setState({ comparison: request });
            changeRange(request.kind === "branch" ? "compare-branch" : "compare-commit");
            setPicker(undefined);
          }}
        />
      )}
      {gitAvailable && (
        <div hidden={showFileChanges} className="flex min-h-0 flex-1 flex-col">
          <GitChangesPanel
            key={workingDirectory}
            composerId={composerId}
            workingDirectory={workingDirectory}
            active={active && !showFileChanges}
            liveReview={git}
            range={gitRange}
            onRangeChange={chooseRange}
            comparison={
              gitRange === "compare-branch" || gitRange === "compare-commit"
                ? comparison
                : undefined
            }
            onChooseComparison={openComparison}
            canShowTurn={canShowTurn}
            onAppendAnnotations={onAppendAnnotations}
          />
        </div>
      )}
      {showFileChanges && (
        <>
          {!gitAvailable && currentWorktree && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/65 px-3 py-2">
              <p role="status" className="text-xs text-muted-foreground">
                {t("工作树当前无法访问。请从原项目检查目录。", locale)}
              </p>
              <GitWorktreeDialog composerId={composerId} onChanged={git.refresh} />
            </div>
          )}
          {!gitAvailable && git.error && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/65 px-3 py-2">
              <p role="alert" className="text-xs wrap-anywhere text-destructive">
                {localizeError(git.error, locale)}
              </p>
              <Button size="xs" variant="outline" onClick={git.refresh}>
                {t("重试", locale)}
              </Button>
            </div>
          )}
          {review ? (
            <FileChangesPanel
              key={review.replyId}
              review={review}
              active={active}
              scopeControl={scopeControl}
              workingDirectory={workingDirectory}
            />
          ) : (
            <>
              {git.view === null && (
                <div className="shrink-0 border-b border-border/65 px-3 py-1.5">{scopeControl}</div>
              )}
              <p role="status" className="px-3 py-4 text-xs text-muted-foreground">
                {t(
                  loading ? "加载中…" : workingDirectory ? "暂无文件变更" : "请先选择工作目录。",
                  locale,
                )}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
