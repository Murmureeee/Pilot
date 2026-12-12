// @env browser
import { ChevronDownIcon, FileDiffIcon, Undo2Icon } from "lucide-react";
import { useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { IconButton } from "@renderer/components/ui/icon-button";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@renderer/components/ui/trace";
import { changesForReply, summarizeChanges } from "@renderer/lib/file-changes";
import { t, useLocale } from "@renderer/lib/i18n";
import { showFileChanges } from "@renderer/stores/review";
import type { FileChangeSummary, UiMessage } from "@shared/contract";

import { DiffStats } from "./diff-stats";

export function LiveFileChanges({
  sessionId,
  messages,
}: {
  sessionId: string;
  messages: readonly UiMessage[];
}): JSX.Element | null {
  const locale = useLocale();
  const replyId = messages[0].id;
  const changes = changesForReply(messages, replyId);
  const { count, stats } = summarizeChanges(changes);
  if (!count) return null;
  const single = changes.length === 1 ? changes[0] : undefined;
  return (
    <Button
      variant="outline"
      size="sm"
      className="max-w-full self-center rounded-full px-3 font-normal shadow-xs"
      data-live-changes
      onClick={(event) =>
        showFileChanges(
          { sessionId, replyId, changeId: single?.id, changePath: single?.path },
          event.currentTarget,
        )
      }
    >
      <span className="truncate">{t("变更了 {0} 个文件", locale, [count])}</span>
      {stats && <DiffStats stats={stats} />}
    </Button>
  );
}

export function FileChangesCard({
  changes,
  sessionId,
  replyId,
  busy,
}: {
  changes: readonly FileChangeSummary[];
  sessionId: string | null;
  replyId: string;
  busy: boolean;
}): JSX.Element {
  const locale = useLocale();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? changes : changes.slice(0, 3);
  const { count, stats } = summarizeChanges(changes);
  const show = (trigger: HTMLElement, changeId?: string, confirmUndo = false): void => {
    if (!sessionId) return;
    const changePath = changes.find((change) => change.id === changeId)?.path;
    showFileChanges({ sessionId, replyId, changeId, changePath, confirmUndo }, trigger);
  };

  return (
    <Trace data-file-changes>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <FileDiffIcon />
            </TraceIcon>
            <TraceTitle>{t("变更了 {0} 个文件", locale, [count])}</TraceTitle>
            {stats && <DiffStats stats={stats} />}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="grid gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={!sessionId}
            data-review-overview={replyId}
            onClick={(event) =>
              show(event.currentTarget, changes.length === 1 ? changes[0]?.id : undefined)
            }
          >
            {t("查看更改", locale)}
          </Button>
          <ul className="divide-y divide-border/65">
            {visible.map((change) => (
              <li key={change.id} className="flex min-w-0 items-center gap-2 py-1.5">
                <button
                  type="button"
                  title={change.path}
                  data-review-file={change.id}
                  disabled={!sessionId}
                  onClick={(event) => show(event.currentTarget, change.id)}
                  className="min-h-6 min-w-0 flex-1 truncate rounded-sm text-left font-mono text-xs outline-none hover:text-brand hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {change.path}
                </button>
                {change.reverted ? (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {t("已撤销", locale)}
                  </span>
                ) : (
                  change.stats && <DiffStats stats={change.stats} />
                )}
                {!change.reverted && change.stats && (
                  <IconButton
                    size="icon-xs"
                    disabled={!sessionId || busy}
                    label={t("撤销 {0} 的变更", locale, [change.path])}
                    tooltip={t("撤销", locale)}
                    onClick={(event) => show(event.currentTarget, change.id, true)}
                  >
                    <Undo2Icon aria-hidden="true" />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
          {changes.length > 3 && (
            <Button
              variant="ghost"
              size="xs"
              className="justify-self-start"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded
                ? t("收起列表", locale)
                : t("显示其余 {0} 项变更", locale, [changes.length - 3])}
              <ChevronDownIcon aria-hidden="true" className={expanded ? "rotate-180" : undefined} />
            </Button>
          )}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
