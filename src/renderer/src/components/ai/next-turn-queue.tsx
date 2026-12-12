// @env browser
import { cn } from "cn";
import {
  CornerDownRightIcon,
  EllipsisIcon,
  GripVerticalIcon,
  ListEndIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";

import { ImageAttachments } from "@renderer/components/ai/image-attachments";
import { ProjectConfigDialog } from "@renderer/components/ai/project-config-details";
import { Button } from "@renderer/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { PERMISSION_ATTENTION_TEXT } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { selectCurrentRun, useAgentStore } from "@renderer/stores/agent";
import type { NextTurnQueuePause, NextTurnQueueState, PromptInput } from "@shared/contract";
import { mentionToken } from "@shared/mentions";

const PAUSE_LABELS: Record<NextTurnQueuePause["kind"], string> = {
  stopped: "任务停止后，待发消息已暂停。",
  failed: "任务失败后，待发消息已暂停。",
  restart: "重启后，待发消息已暂停。",
  blocked: "待发消息已暂停。",
};

function previewText(input: PromptInput): string {
  const mentions = input.mentions
    .map((mention) => {
      const token = mentionToken(mention);
      return {
        token,
        label: mention.label,
        offset: mention.offset ?? input.text.indexOf(token),
      };
    })
    .sort((left, right) => left.offset - right.offset);
  let start = 0;
  let preview = "";
  for (const { token, label, offset } of mentions) {
    if (offset < start || !input.text.startsWith(token, offset)) continue;
    preview += input.text.slice(start, offset) + "@" + label;
    start = offset + token.length;
  }
  return preview + input.text.slice(start);
}

export function NextTurnQueue({
  sessionId,
  onReturnFocus,
}: {
  sessionId: string;
  onReturnFocus(): void;
}): JSX.Element | null {
  const locale = useLocale();
  const run = useAgentStore(selectCurrentRun);
  const running = Boolean(run);
  const [queue, setQueue] = useState<NextTurnQueueState>();
  const [readError, setReadError] = useState<string>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState<string>();
  const [dragged, setDragged] = useState<string>();
  const [drop, setDrop] = useState<{ id: string; placement: "before" | "after" }>();
  const trigger = useRef<HTMLElement>(null);
  const movingHandle = useRef<HTMLButtonElement | null>(null);
  const projectConfig = useRef<HTMLButtonElement>(null);
  const focusOnDrain = useRef(false);
  const entries = queue?.entries ?? [];
  const pause = queue?.pause;
  const needsTrust = pause?.action === "project-trust";

  useEffect(() => {
    let latestRequest = 0;
    const refresh = (): void => {
      const request = ++latestRequest;
      void window.pi.getNextTurnQueue(sessionId).then(
        (value) => {
          if (request !== latestRequest) return;
          setQueue(value);
          setReadError(undefined);
        },
        (cause: unknown) => {
          if (request !== latestRequest || useAgentStore.getState().sessionId !== sessionId) return;
          setReadError(cause instanceof Error ? cause.message : String(cause));
        },
      );
    };
    const unsubscribe = window.pi.onAgentEvent((event) => {
      if (event.type === "next_turn_queue" && event.sessionId === sessionId) refresh();
    });
    refresh();
    return () => {
      latestRequest++;
      unsubscribe();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Retry must reload a failed queue for the same session.
  }, [sessionId, reload]);

  useEffect(() => {
    if (!queue) return;
    const handle = movingHandle.current;
    movingHandle.current = null;
    if (
      handle?.isConnected &&
      (document.activeElement === document.body || document.activeElement === handle)
    ) {
      handle.focus({ preventScroll: true });
      handle.scrollIntoView({ block: "nearest" });
    }
  }, [queue]);

  useEffect(() => {
    if (entries.length !== 0 || !focusOnDrain.current) return;
    focusOnDrain.current = false;
    if (document.activeElement === document.body) onReturnFocus();
  }, [entries.length, onReturnFocus]);

  const operate = async (action: () => Promise<unknown>): Promise<void> => {
    if (pending) return;
    const origin = document.activeElement;
    const sorting = !!movingHandle.current;
    setPending(true);
    setError(undefined);
    try {
      await action();
      if (
        useAgentStore.getState().sessionId === sessionId &&
        !sorting &&
        (document.activeElement === document.body ||
          (document.activeElement === origin && trigger.current?.contains(origin)))
      ) {
        if (trigger.current) trigger.current.focus({ preventScroll: true });
        else onReturnFocus();
      }
    } catch (cause) {
      movingHandle.current = null;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };

  const move = (source: string, target: string, placement: "before" | "after"): void => {
    void operate(() => window.pi.moveNextTurn(sessionId, source, target, placement));
  };
  const clearDrag = (): void => {
    setDragged(undefined);
    setDrop(undefined);
  };

  if (!entries.length && !readError) return null;

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Track focus entering and leaving child controls so a drained queue can return focus to the editor.
    <section
      ref={trigger}
      tabIndex={-1}
      data-next-turn-queue={entries.length}
      aria-label={t("下一轮待发", locale)}
      onFocus={() => {
        focusOnDrain.current = true;
      }}
      onBlur={(event) => {
        if (event.relatedTarget) focusOnDrain.current = false;
      }}
      className="@container/queue mx-3.5 -mb-4 max-h-[min(30dvh,12rem)] min-w-0 shrink-0 overflow-y-auto overscroll-contain rounded-t-2xl border border-b-0 bg-muted/25 px-2 pb-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      {entries.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 not-empty:pt-1">
            {pause && (
              <>
                <output className={PERMISSION_ATTENTION_TEXT}>
                  {t(PAUSE_LABELS[pause.kind], locale)}
                </output>
                {needsTrust && (
                  <Button
                    ref={projectConfig}
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => setConfigOpen(true)}
                  >
                    {t("项目配置…", locale)}
                  </Button>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  aria-disabled={pending || running || undefined}
                  onClick={() =>
                    !running && void operate(() => window.pi.continueNextTurns(sessionId))
                  }
                >
                  {t("继续发送", locale)}
                </Button>
              </>
            )}
          </div>
          {pause?.detail && (
            <output className="mt-1 block wrap-anywhere text-muted-foreground">
              {localizeError(pause.detail, locale)}
            </output>
          )}
          {needsTrust && (
            <p className="mt-1 text-muted-foreground">
              {t("请审阅并信任当前项目配置，再继续发送。", locale)}
            </p>
          )}
          <ol className="min-w-0 divide-y divide-border/50">
            {entries.map(({ id, input }, index) => {
              const preview = previewText(input);
              const open = expanded === id;
              const multiple = entries.length > 1;
              const toggle = (): void => setExpanded(open ? undefined : id);
              return (
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Each row is a drop target. Its drag handle also supports arrow-key reordering.
                <li
                  key={id}
                  data-queued-id={id}
                  className={cn(
                    "relative min-w-0",
                    dragged === id && "opacity-45",
                    drop?.id === id &&
                      "before:absolute before:inset-x-0 before:h-0.5 before:bg-ring",
                    drop?.id === id &&
                      (drop.placement === "before" ? "before:top-0" : "before:bottom-0"),
                  )}
                  onDragOver={(event) => {
                    if (!dragged || dragged === id) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    const bounds = event.currentTarget.getBoundingClientRect();
                    const placement =
                      event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
                    if (drop?.id !== id || drop.placement !== placement) setDrop({ id, placement });
                  }}
                  onDragLeave={(event) => {
                    if (
                      event.relatedTarget instanceof Node &&
                      event.currentTarget.contains(event.relatedTarget)
                    )
                      return;
                    if (drop?.id === id) setDrop(undefined);
                  }}
                  onDrop={(event) => {
                    if (!dragged || drop?.id !== id) return;
                    event.preventDefault();
                    move(dragged, id, drop.placement);
                    clearDrag();
                  }}
                >
                  <div className="flex min-h-8 min-w-0 items-center gap-1 text-muted-foreground">
                    {multiple ? (
                      <IconButton
                        size="icon-xs"
                        label={t("拖动排序", locale)}
                        aria-keyshortcuts="ArrowUp ArrowDown"
                        className="-ms-1 cursor-grab active:cursor-grabbing"
                        draggable={!pending}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("application/x-pilot-queue", id);
                          const row = event.currentTarget.closest("li");
                          if (row) {
                            const bounds = row.getBoundingClientRect();
                            event.dataTransfer.setDragImage(
                              row,
                              event.clientX - bounds.left,
                              event.clientY - bounds.top,
                            );
                          }
                          setDragged(id);
                        }}
                        onDragEnd={clearDrag}
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                          event.preventDefault();
                          const up = event.key === "ArrowUp";
                          const target = entries[index + (up ? -1 : 1)];
                          if (!target || event.repeat || pending) return;
                          movingHandle.current = event.currentTarget;
                          move(id, target.id, up ? "before" : "after");
                        }}
                      >
                        <GripVerticalIcon />
                      </IconButton>
                    ) : (
                      <ListEndIcon aria-hidden="true" className="mx-0.5 size-3.5 shrink-0" />
                    )}
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={toggle}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm py-1 text-left text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {preview && (
                        <span className={open ? "wrap-anywhere whitespace-pre-wrap" : "truncate"}>
                          {preview}
                        </span>
                      )}
                      {input.images?.length ? (
                        <span className="max-w-32 truncate text-xs text-muted-foreground">
                          {input.images.map((image) => image.name).join(", ")}
                        </span>
                      ) : null}
                    </button>
                    {run?.status === "streaming" && (
                      <IconButton
                        label={t("引导", locale)}
                        size="xs"
                        disabled={pending}
                        className="font-normal @max-[16rem]/queue:size-6 @max-[16rem]/queue:px-0"
                        onClick={() =>
                          void operate(() =>
                            window.pi.steerNextTurn({ sessionId, runId: run.runId }, id),
                          )
                        }
                      >
                        <CornerDownRightIcon aria-hidden="true" />
                        <span className="@max-[16rem]/queue:hidden">{t("引导", locale)}</span>
                      </IconButton>
                    )}
                    <IconButton
                      size="icon-xs"
                      disabled={pending}
                      label={t("撤回第 {0} 条待发消息", locale, [index + 1])}
                      onClick={() => void operate(() => window.pi.withdrawNextTurn(sessionId, id))}
                    >
                      <Trash2Icon />
                    </IconButton>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton size="icon-xs" disabled={pending} label={t("更多操作", locale)}>
                          <EllipsisIcon />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" side="top">
                        <DropdownMenuItem onSelect={toggle}>
                          {t(open ? "收起消息" : "展开消息", locale)}
                        </DropdownMenuItem>
                        {preview && (
                          <DropdownMenuItem
                            onSelect={() =>
                              void operate(() => navigator.clipboard.writeText(preview))
                            }
                          >
                            {t("复制消息", locale)}
                          </DropdownMenuItem>
                        )}
                        {multiple && (
                          <>
                            <DropdownMenuItem
                              disabled={index === 0}
                              onSelect={() => move(id, entries[index - 1].id, "before")}
                            >
                              {t("上移", locale)}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={index === entries.length - 1}
                              onSelect={() => move(id, entries[index + 1].id, "after")}
                            >
                              {t("下移", locale)}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  {open && input.images?.length ? <ImageAttachments images={input.images} /> : null}
                </li>
              );
            })}
          </ol>
        </>
      )}
      {(readError || error) && (
        <div className="flex flex-wrap items-center gap-1">
          <span role="alert" className="wrap-anywhere text-destructive">
            {localizeError(readError ?? error ?? "", locale)}
          </span>
          {readError && (
            <Button type="button" size="xs" variant="ghost" onClick={() => setReload(reload + 1)}>
              {t("重试", locale)}
            </Button>
          )}
        </div>
      )}
      <ProjectConfigDialog
        composerId={sessionId}
        open={configOpen}
        onOpenChange={setConfigOpen}
        finalFocus={projectConfig}
      />
    </section>
  );
}
