// @env browser
import { cn } from "cn";
import { ArrowLeftIcon, ChevronRightIcon, ListTreeIcon, LoaderCircleIcon } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@renderer/components/ui/empty";
import { SUBTASK_STATUS_LABELS } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import type { SubtaskTrace } from "@shared/contract";

import { SubtaskDetails } from "./tool-trace";

function SubtaskStatus({ status }: { status: SubtaskTrace["status"] }): JSX.Element {
  const locale = useLocale();
  return (
    <span
      data-subagent-status={status}
      className={cn(
        "flex w-fit items-center gap-1 text-xs text-muted-foreground",
        status === "running" && "text-emerald-700 dark:text-emerald-400",
        (status === "error" || status === "timed_out") && "text-destructive",
      )}
    >
      {status === "running" && (
        <LoaderCircleIcon className="size-3 motion-safe:animate-spin" aria-hidden="true" />
      )}
      {t(SUBTASK_STATUS_LABELS[status], locale)}
    </span>
  );
}

export function SubagentsPanel(): JSX.Element {
  const locale = useLocale();
  const messages = useAgentStore((state) => state.messages);
  const [selectedId, setSelectedId] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  const opener = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const subtasks = useMemo(
    () =>
      messages
        .flatMap((message) =>
          message.parts.flatMap((part) =>
            part.type === "tool" && part.subtask ? [{ ...part, trace: part.subtask }] : [],
          ),
        )
        .reverse(),
    [messages],
  );
  const selected = subtasks.find(({ callId }) => callId === selectedId);
  const showDetail = Boolean(selected);
  const groups = Map.groupBy(subtasks, ({ trace }) => trace.status === "running");

  useLayoutEffect(() => {
    if (showDetail) {
      back.current?.focus();
    } else if (opener.current && list.current) {
      list.current.scrollTop = listScroll.current;
      const callId = opener.current.dataset.subagentRow;
      const target = opener.current.isConnected
        ? opener.current
        : (list.current.querySelector<HTMLButtonElement>(
            `[data-subagent-row="${CSS.escape(callId ?? "")}"]`,
          ) ?? list.current.querySelector<HTMLButtonElement>("button"));
      target?.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [showDetail]);

  if (!subtasks.length) {
    return (
      <Empty data-subagents-panel className="px-4 py-6">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ListTreeIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle className="text-sm">{t("暂无子任务", locale)}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  const report = selected?.trace.conclusion || selected?.error || selected?.output;
  const failed = selected?.trace.status === "error" || selected?.trace.status === "timed_out";
  return (
    <div data-subagents-panel className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={list}
        hidden={showDetail}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2"
      >
        {[true, false].map((active) => {
          const items = groups.get(active);
          if (!items) return null;
          const label = t(active ? "运行中" : "已结束", locale);
          return (
            <section key={label} aria-label={label} className="mb-3">
              <h2 className="px-2 py-1 text-xs text-muted-foreground">{label}</h2>
              <ul>
                {items.map(({ callId, trace }) => (
                  <li key={callId}>
                    <Button
                      data-subagent-row={callId}
                      variant="ghost"
                      title={trace.question}
                      className="h-auto w-full min-w-0 justify-start gap-2 px-2 py-2 text-start font-normal"
                      onClick={(event) => {
                        opener.current = event.currentTarget;
                        listScroll.current = list.current?.scrollTop ?? 0;
                        setSelectedId(callId);
                      }}
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate">{trace.question}</span>
                        <SubtaskStatus status={trace.status} />
                      </span>
                      <ChevronRightIcon aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {selected && (
        <section
          data-subagent-detail={selected.callId}
          aria-label={selected.trace.question}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <header className="border-b border-border/65 px-2 py-1.5">
            <Button
              ref={back}
              data-subagents-back
              size="sm"
              variant="ghost"
              onClick={() => setSelectedId(undefined)}
            >
              <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
              {t("返回子任务列表", locale)}
            </Button>
          </header>
          <div className="grid min-h-0 min-w-0 content-start gap-3 overflow-y-auto overscroll-contain p-3">
            <div className="grid min-w-0 gap-1">
              <h2 className="text-sm font-medium wrap-anywhere">{selected.trace.question}</h2>
              <SubtaskStatus status={selected.trace.status} />
            </div>
            {report && report !== "(无输出)" && selected.trace.status !== "running" && (
              <div className="grid min-w-0 gap-1">
                <h3 className="text-xs text-muted-foreground">
                  {t(failed ? "错误详情" : "调研结论", locale)}
                </h3>
                <p
                  data-subagent-report
                  className={cn(
                    "text-sm wrap-anywhere whitespace-pre-wrap",
                    failed && "text-destructive",
                  )}
                >
                  {selected.trace.conclusion ? report : localizeError(report, locale)}
                </p>
              </div>
            )}
            <SubtaskDetails trace={selected.trace} />
          </div>
        </section>
      )}
    </div>
  );
}
