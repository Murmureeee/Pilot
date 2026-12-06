// @env browser
import { ChevronRightIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";

import { ImageAttachments } from "@renderer/components/ai/image-attachments";
import { ProjectConfigDialog } from "@renderer/components/ai/project-config-details";
import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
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
  const running = useAgentStore((state) => selectCurrentRun(state) !== null);
  const [queue, setQueue] = useState<NextTurnQueueState>();
  const [readError, setReadError] = useState<string>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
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
  }, [sessionId, reload]);

  useEffect(() => {
    if (entries.length !== 0 || !focusOnDrain.current) return;
    focusOnDrain.current = false;
    if (document.activeElement === document.body) onReturnFocus();
  }, [entries.length, onReturnFocus]);

  const operate = async (id?: string): Promise<void> => {
    if (pending || (id === undefined && running)) return;
    const origin = document.activeElement;
    setPending(true);
    setError(undefined);
    try {
      if (id !== undefined) await window.pi.withdrawNextTurn(sessionId, id);
      else await window.pi.continueNextTurns(sessionId);
      if (
        useAgentStore.getState().sessionId === sessionId &&
        (document.activeElement === origin || document.activeElement === document.body)
      ) {
        if (trigger.current) trigger.current.focus({ preventScroll: true });
        else onReturnFocus();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };

  if (!entries.length && !readError) return null;

  return (
    <section aria-label={t("下一轮待发", locale)} className="min-w-0 px-2 text-xs">
      {entries.length > 0 && (
        <Collapsible>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <CollapsibleTrigger
              onFocus={() => {
                focusOnDrain.current = true;
              }}
              onBlur={(event) => {
                if (event.relatedTarget) focusOnDrain.current = false;
              }}
              render={<Button ref={trigger} size="xs" variant="ghost" className="group" />}
            >
              <ChevronRightIcon
                data-icon="inline-start"
                aria-hidden="true"
                className="group-data-[state=open]:rotate-90"
              />
              {t("下一轮待发（{0} 条）", locale, [entries.length])}
            </CollapsibleTrigger>
            {pause && (
              <>
                <span role="status" className={PERMISSION_ATTENTION_TEXT}>
                  {t(PAUSE_LABELS[pause.kind], locale)}
                </span>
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
                  onClick={() => void operate()}
                >
                  {t("继续发送", locale)}
                </Button>
              </>
            )}
          </div>
          {pause?.detail && (
            <p className="mt-1 wrap-anywhere text-muted-foreground" role="status">
              {localizeError(pause.detail, locale)}
            </p>
          )}
          {needsTrust && (
            <p className="mt-1 text-muted-foreground">
              {t("请审阅并信任当前项目配置，再继续发送。", locale)}
            </p>
          )}
          <CollapsibleContent>
            <ol
              role="list"
              className="mt-1 grid max-h-[min(25dvh,10rem)] min-w-0 divide-y overflow-y-auto overscroll-contain rounded-md border px-2"
            >
              {entries.map(({ id, input }, index) => (
                <li key={id} className="flex min-w-0 items-start gap-2 py-1.5">
                  <div className="min-w-0 flex-1">
                    {input.text && (
                      <p className="text-sm wrap-anywhere whitespace-pre-wrap">
                        {previewText(input)}
                      </p>
                    )}
                    {input.images && <ImageAttachments images={input.images} />}
                  </div>
                  <IconButton
                    size="icon-xs"
                    type="button"
                    aria-disabled={pending || undefined}
                    label={t("撤回第 {0} 条待发消息", locale, [index + 1])}
                    onClick={() => void operate(id)}
                  >
                    <XIcon aria-hidden="true" />
                  </IconButton>
                </li>
              ))}
            </ol>
          </CollapsibleContent>
        </Collapsible>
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
