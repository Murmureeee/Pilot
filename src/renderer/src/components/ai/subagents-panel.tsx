// @env browser
import { BotIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from "react";
import { createStore, useStore, type StoreApi } from "zustand";

import { Button } from "@renderer/components/ui/button";
import { SUBAGENTS_RECENT_LIMIT } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import { relativeTime } from "@renderer/lib/relative-time";
import type { SubagentReading } from "@renderer/lib/types";
import { useAgentStore } from "@renderer/stores/agent";
import type { SubtaskTrace, UiPart } from "@shared/contract";

import { SubagentDetail, SubagentStatus } from "./subagent-detail";

type SubagentTool = Extract<UiPart, { type: "tool" }> & { trace: SubtaskTrace };

interface SubagentsReading {
  selectedId?: string;
  showAllFinished: boolean;
  listScrollTop: number;
  details: ReadonlyMap<string, StoreApi<SubagentReading>>;
}

const scopedReading = new Map<string, StoreApi<SubagentsReading>>();

function readState(
  composerId: string,
  workingDirectory: string | null,
): StoreApi<SubagentsReading> {
  const key = JSON.stringify([composerId, workingDirectory]);
  const previous = scopedReading.get(key);
  if (previous) return previous;
  const initial = createStore<SubagentsReading>(() => ({
    showAllFinished: false,
    listScrollTop: 0,
    details: new Map(),
  }));
  scopedReading.set(key, initial);
  return initial;
}

function taskTime(trace: SubtaskTrace): number | undefined {
  return trace.status === "running" ? trace.startedAt : trace.endedAt;
}

function sortRecent(a: SubagentTool, b: SubagentTool): number {
  return (taskTime(b.trace) ?? 0) - (taskTime(a.trace) ?? 0);
}

function SubagentRow({
  tool,
  now,
  onOpen,
}: {
  tool: SubagentTool;
  now: number;
  onOpen(id: string): void;
}): JSX.Element {
  const locale = useLocale();
  const { callId, trace } = tool;
  const time = taskTime(trace);
  return (
    <li>
      <Button
        data-subagent-row={callId}
        variant="ghost"
        title={trace.question}
        className="h-auto min-h-10 w-full min-w-0 justify-start gap-2 px-2 py-1.5 text-start font-normal"
        onClick={() => onOpen(callId)}
      >
        <BotIcon aria-hidden="true" className="shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate">{trace.question}</span>
          <SubagentStatus status={trace.status} />
        </span>
        {time !== undefined && (
          <time data-subagent-time className="shrink-0 text-xs font-normal text-muted-foreground">
            {relativeTime(time, locale, now)}
          </time>
        )}
      </Button>
    </li>
  );
}

export function SubagentsPanel({
  composerId,
  workingDirectory,
  active,
  onRetrySubtask,
}: {
  composerId: string;
  workingDirectory: string | null;
  active: boolean;
  onRetrySubtask?(question: string): void;
}): JSX.Element {
  const locale = useLocale();
  const messages = useAgentStore((state) => state.streamingLayout ?? state.messages);
  const [reading] = useState(() => readState(composerId, workingDirectory));
  const selectedId = useStore(reading, (state) => state.selectedId);
  const showAll = useStore(reading, (state) => state.showAllFinished);
  const [now, setNow] = useState(Date.now);
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const listFocus = useRef<{ id: string; restore: boolean }>(null);
  const focusBack = useRef(false);

  const groups = useMemo(() => {
    const running: SubagentTool[] = [];
    const finished: SubagentTool[] = [];
    for (const message of messages) {
      for (const part of message.parts) {
        if (part.type !== "tool" || !part.subtask) continue;
        const { subtask: trace } = part;
        (trace.status === "running" ? running : finished).push({ ...part, trace });
      }
    }
    return {
      active: running.reverse().sort(sortRecent),
      finished: finished.reverse().sort(sortRecent),
    };
  }, [messages]);

  const selectedIdTool = selectedId
    ? (groups.active.find(({ callId }) => callId === selectedId) ??
      groups.finished.find(({ callId }) => callId === selectedId))
    : undefined;
  const selectedReading = useStore(reading, (state) =>
    selectedIdTool ? state.details.get(selectedIdTool.callId) : undefined,
  );
  const showDetail = Boolean(selectedIdTool && selectedReading);
  const visibleFinished = showAll
    ? groups.finished
    : groups.finished.slice(0, SUBAGENTS_RECENT_LIMIT);
  const remaining = groups.finished.length - visibleFinished.length;

  useEffect(() => {
    if (!active || showDetail) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [active, showDetail]);

  useLayoutEffect(() => {
    if (!active) return;
    if (showDetail) {
      if (focusBack.current) back.current?.focus({ preventScroll: true });
      focusBack.current = false;
      return;
    }
    const viewport = list.current;
    if (!viewport) return;
    const target = listFocus.current;
    if (!target || target.restore) viewport.scrollTop = reading.getState().listScrollTop;
    if (!target) return;
    listFocus.current = null;
    const row = viewport.querySelector<HTMLElement>(
      `[data-subagent-row="${CSS.escape(target.id)}"]`,
    );
    const fallback = viewport.querySelector<HTMLElement>("[data-subagent-row], h2");
    (row ?? fallback)?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }, [active, reading, showAll, showDetail]);

  function openTask(id: string): void {
    focusBack.current = true;
    reading.setState(({ details, listScrollTop }) => ({
      listScrollTop: list.current?.scrollTop ?? listScrollTop,
      details: details.has(id)
        ? details
        : new Map(details).set(
            id,
            createStore<SubagentReading>(() => ({ scrollTop: 0 })),
          ),
      selectedId: id,
    }));
  }

  function showFinished(): void {
    reading.setState({ showAllFinished: true });
  }

  function returnToList(): void {
    if (selectedId) {
      listFocus.current = { id: selectedId, restore: true };
      if (
        groups.finished.findIndex(({ callId }) => callId === selectedId) >= SUBAGENTS_RECENT_LIMIT
      )
        showFinished();
    }
    reading.setState({ selectedId: undefined });
  }

  return (
    <div data-subagents-panel className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={list}
        data-subagents-list
        hidden={showDetail}
        onScroll={(event) => {
          if (active && !showDetail)
            reading.setState({ listScrollTop: event.currentTarget.scrollTop });
        }}
        className="min-h-0 flex-1 scrollbar-thin overflow-y-auto overscroll-contain p-2"
      >
        {(["active", "finished"] as const).map((group) => {
          const label = t(group === "active" ? "活跃" : "已结束", locale);
          const items = group === "active" ? groups.active : visibleFinished;
          return (
            <section
              key={group}
              aria-label={label}
              data-subagent-group={group}
              data-subagent-count={groups[group].length}
              className="mb-3"
            >
              <h2 tabIndex={-1} className="px-2 py-1 text-xs font-medium text-muted-foreground">
                {label} <span aria-hidden="true">·</span> {groups[group].length}
              </h2>
              {items.length > 0 ? (
                <ul>
                  {items.map((tool) => (
                    <SubagentRow key={tool.callId} tool={tool} now={now} onOpen={openTask} />
                  ))}
                </ul>
              ) : (
                <p className="px-2 py-2 text-xs text-muted-foreground">
                  {t(group === "active" ? "暂无活跃的子智能体" : "暂无子任务", locale)}
                </p>
              )}
              {group === "finished" && remaining > 0 && (
                <Button
                  data-subagents-show-more
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    listFocus.current = {
                      id: groups.finished[SUBAGENTS_RECENT_LIMIT].callId,
                      restore: false,
                    };
                    showFinished();
                  }}
                >
                  {t("再显示 {0} 个", locale, [remaining])}
                </Button>
              )}
            </section>
          );
        })}
      </div>
      {selectedIdTool && selectedReading && (
        <SubagentDetail
          key={selectedIdTool.callId}
          tool={selectedIdTool}
          reading={selectedReading}
          backRef={back}
          active={active}
          onBack={returnToList}
          onRetrySubtask={onRetrySubtask}
        />
      )}
    </div>
  );
}
