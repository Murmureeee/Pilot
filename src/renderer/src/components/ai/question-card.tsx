// @env browser
import { cn } from "cn";
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PencilIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Textarea } from "@renderer/components/ui/textarea";
import { COMPOSER_SURFACE_CLASS } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import { QUESTION_RESPONSE_MAX_LENGTH } from "@shared/constants";
import type { QuestionAnswer, QuestionRequest, QuestionResponse, RunRef } from "@shared/contract";

export function QuestionCard({
  request,
  run,
}: {
  request: QuestionRequest;
  run: RunRef;
}): JSX.Element {
  const locale = useLocale();
  const card = useRef<HTMLElement>(null);
  const answerInput = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const { requestId } = request;
  const questions = [request, ...(request.followUps ?? [])];
  const draft = useAgentStore((state) => state.questionDrafts[requestId]);
  const setDraft = useAgentStore((state) => state.setQuestionDraft);
  const abort = useAgentStore((state) => state.abort);
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState("");
  const index = draft?.index ?? 0;
  const entries = draft?.entries ?? questions.map(() => ({ text: "", answer: undefined }));
  const { question, options } = questions[index];
  const { text, answer } = entries[index];

  useEffect(() => {
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      active.getClientRects().length === 0 ||
      card.current?.contains(active)
    ) {
      const target = options.length ? card.current : answerInput.current;
      target?.focus({ preventScroll: true });
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Moving to a new question restores focus even if both questions have the same number of options.
  }, [index, options.length]);

  const respond = async (response: QuestionResponse): Promise<void> => {
    if (responding) return;
    setResponding(true);
    setError("");
    try {
      await window.pi.questionRespond(
        { runId: run.runId, sessionId: run.sessionId },
        requestId,
        response,
      );
    } catch (cause) {
      setError(localizeError(cause instanceof Error ? cause.message : String(cause), locale));
    } finally {
      setResponding(false);
    }
  };

  const choose = (value: QuestionAnswer): void => {
    if (responding) return;
    if (questions.length === 1) return void respond(value);
    const updated = entries.map((entry, position) =>
      position === index ? { text, answer: value } : entry,
    );
    const next = updated.findIndex((entry) => !entry.answer);
    setError("");
    setDraft(requestId, { index: next < 0 ? index : next, entries: updated });
    if (next < 0) void respond({ kind: "answers", answers: updated.map((entry) => entry.answer!) });
  };
  const submitText = (): void => {
    if (text.trim()) choose({ kind: "text", text });
    else {
      setError(t("请输入回答。", locale));
      answerInput.current?.focus();
    }
  };
  const move = (position: number): void => {
    setError("");
    setDraft(requestId, { index: position, entries });
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- The card dispatches numbered shortcuts and Escape across its child controls.
    <section
      ref={card}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users return here via Ctrl+L before choosing an answer.
      tabIndex={0}
      aria-labelledby={titleId}
      data-composer-request
      data-question-card
      className={cn(
        COMPOSER_SURFACE_CLASS,
        "flex max-h-[min(32rem,calc(100dvh-6.5rem))] min-h-0 min-w-0 flex-col overflow-hidden border outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset",
      )}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey
        )
          return;
        if (event.target === answerInput.current) {
          if (event.key === "Enter") {
            event.preventDefault();
            if (!event.repeat) submitText();
          }
          return;
        }
        const option = options[Number(event.key) - 1];
        if (!option) return;
        event.preventDefault();
        if (!event.repeat) choose({ kind: "option", optionId: option.id });
      }}
    >
      <div key={index} className="min-h-0 overflow-y-auto overscroll-contain px-3 pt-3 pb-2">
        <header className="flex items-start gap-2 px-1">
          <h2
            id={titleId}
            aria-live="polite"
            className="min-w-0 flex-1 py-0.5 text-sm leading-5 font-medium wrap-anywhere whitespace-pre-wrap"
          >
            {question}
          </h2>
          <div className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
            {questions.length > 1 && (
              <>
                <IconButton
                  size="icon-xs"
                  label={t("上一题", locale)}
                  disabled={responding || index === 0}
                  onClick={() => move(index - 1)}
                >
                  <ChevronLeftIcon />
                </IconButton>
                <span className="tabular-nums">
                  {index + 1} / {questions.length}
                </span>
                <IconButton
                  size="icon-xs"
                  label={t("下一题", locale)}
                  disabled={responding || index === questions.length - 1}
                  onClick={() => move(index + 1)}
                >
                  <ChevronRightIcon />
                </IconButton>
              </>
            )}
            <IconButton
              size="icon-xs"
              label={t("忽略问答", locale)}
              disabled={responding}
              onClick={() => void respond({ kind: "skip" })}
            >
              <XIcon />
            </IconButton>
          </div>
        </header>
        {options.length > 0 && (
          <fieldset aria-labelledby={titleId} className="mt-2 grid gap-0.5">
            {options.map((option, position) => {
              const selected = answer?.kind === "option" && answer.optionId === option.id;
              return (
                <Button
                  key={option.id}
                  variant="ghost"
                  type="button"
                  disabled={responding}
                  className={cn(
                    "h-auto min-h-9 min-w-0 justify-start gap-2.5 rounded-xl px-2 py-2 text-left font-normal whitespace-normal focus-visible:ring-inset",
                    (selected || option.recommended) && "bg-muted/70",
                  )}
                  aria-keyshortcuts={String(position + 1)}
                  onClick={() => choose({ kind: "option", optionId: option.id })}
                >
                  <kbd
                    aria-hidden="true"
                    className="grid size-5 shrink-0 place-items-center rounded-md border bg-background font-sans text-xs text-muted-foreground"
                  >
                    {position + 1}
                  </kbd>
                  <span className="min-w-0 flex-1 text-sm wrap-anywhere whitespace-pre-wrap">
                    {option.label}
                    {option.recommended && t("（推荐）", locale)}
                    {option.description && (
                      <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                        {option.description}
                      </span>
                    )}
                  </span>
                  {selected ? (
                    <CheckIcon className="text-success" />
                  ) : (
                    option.recommended && <ArrowRightIcon className="text-muted-foreground" />
                  )}
                </Button>
              );
            })}
          </fieldset>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="max-h-12 overflow-auto px-4 pb-1 text-xs wrap-anywhere text-destructive"
        >
          {error}
        </p>
      )}
      <footer className="flex shrink-0 items-center gap-1 border-t px-3 py-2">
        <PencilIcon aria-hidden="true" className="ms-1 size-3.5 shrink-0 text-muted-foreground" />
        <Textarea
          ref={answerInput}
          value={text}
          disabled={responding}
          rows={1}
          maxLength={QUESTION_RESPONSE_MAX_LENGTH}
          aria-label={t(options.length ? "自定义答案" : "你的回答", locale)}
          aria-describedby={titleId}
          placeholder={t(options.length ? "填写其他做法" : "你的回答", locale)}
          className="max-h-[min(7rem,20dvh)] min-h-8 min-w-0 flex-1 rounded-lg bg-transparent px-2 py-1.5 text-sm"
          onChange={(event) => {
            setDraft(requestId, {
              index,
              entries: entries.map((entry, position) =>
                position === index ? { text: event.target.value } : entry,
              ),
            });
            setError("");
          }}
        />
        <IconButton
          label={t("停止任务", locale)}
          size="icon-xs"
          className="text-muted-foreground"
          onClick={() => abort(run)}
        >
          <SquareIcon />
        </IconButton>
        <Button
          variant="ghost"
          size="sm"
          disabled={responding}
          className="rounded-full text-muted-foreground"
          onClick={() => choose({ kind: "skip" })}
        >
          {t("跳过", locale)}
        </Button>
        {(text.trim() || !options.length) && (
          <Button size="sm" disabled={responding} className="rounded-full" onClick={submitText}>
            {t("提交回答", locale)}
          </Button>
        )}
      </footer>
    </section>
  );
}
