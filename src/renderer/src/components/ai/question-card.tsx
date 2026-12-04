// @env browser
import { MessageCircleQuestionIcon, SquareIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@renderer/components/ui/radio-group";
import { Textarea } from "@renderer/components/ui/textarea";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import { QUESTION_RESPONSE_MAX_LENGTH } from "@shared/constants";
import type { QuestionRequest, QuestionResponse, RunRef } from "@shared/contract";

import { ComposerRequestCard } from "./composer-request-card";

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
  const prefix = useId();
  const { requestId, options, question } = request;
  const draft = useAgentStore((state) => state.questionDrafts[requestId]);
  const setDraft = useAgentStore((state) => state.setQuestionDraft);
  const abort = useAgentStore((state) => state.abort);
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState(false);
  const custom = "__custom__";
  const selection = draft?.selection ?? "";
  const text = draft?.text ?? "";
  const showText = options.length === 0 || selection === custom;

  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body || active.getClientRects().length === 0)
      card.current?.focus({ preventScroll: true });
  }, []);

  const respond = async (response: QuestionResponse): Promise<void> => {
    if (responding) return;
    setResponding(true);
    setError("");
    setInvalid(false);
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

  const answer = (): void => {
    if (showText && text.trim()) {
      void respond({ kind: "text", text });
    } else if (!showText && selection) {
      void respond({ kind: "option", optionId: selection });
    } else {
      setInvalid(true);
      setError(t(showText ? "请输入回答。" : "请选择一项或输入自定义答案。", locale));
      if (showText) answerInput.current?.focus();
      else card.current?.querySelector<HTMLElement>("[role=radio]")?.focus();
    }
  };

  return (
    <ComposerRequestCard
      ref={card}
      data-question-card
      icon={MessageCircleQuestionIcon}
      heading={t("等待回答", locale)}
      error={error}
      secondaryActions={
        <Button type="button" variant="ghost" size="sm" onClick={() => abort(run)}>
          <SquareIcon data-icon="inline-start" />
          {t("停止任务", locale)}
        </Button>
      }
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={responding}
            onClick={() => void respond({ kind: "skip" })}
          >
            {t("跳过", locale)}
          </Button>
          <Button type="submit" form={prefix} size="sm" disabled={responding}>
            {t("回答", locale)}
          </Button>
        </>
      }
    >
      <form
        id={prefix}
        className="flex min-w-0 flex-col gap-2 p-1"
        onSubmit={(event) => {
          event.preventDefault();
          answer();
        }}
      >
        <p
          id={prefix + "-question"}
          className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap"
        >
          {question}
        </p>
        {options.length > 0 && (
          <RadioGroup
            value={selection}
            onValueChange={(value) => {
              setDraft(requestId, { selection: value, text });
              setInvalid(false);
              setError("");
            }}
            aria-labelledby={prefix + "-question"}
            aria-invalid={invalid && !showText}
            disabled={responding}
            className="gap-1"
          >
            {[...options, { id: custom, label: t("自定义答案", locale) }].map((option, index) => {
              const id = prefix + "-option-" + index;
              return (
                <label
                  key={option.id}
                  htmlFor={id}
                  className="flex min-h-7 min-w-0 cursor-pointer items-start gap-2 py-1 text-sm"
                >
                  <RadioGroupItem id={id} value={option.id} className="mt-0.5" />
                  <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">{option.label}</span>
                </label>
              );
            })}
          </RadioGroup>
        )}
        {showText && (
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={prefix + "-answer"} className={options.length ? "sr-only" : undefined}>
              {t(options.length ? "自定义答案" : "你的回答", locale)}
            </label>
            <Textarea
              id={prefix + "-answer"}
              ref={answerInput}
              value={text}
              disabled={responding}
              maxLength={QUESTION_RESPONSE_MAX_LENGTH}
              aria-invalid={invalid}
              aria-describedby={prefix + "-question"}
              onChange={(event) => {
                setDraft(requestId, { selection, text: event.target.value });
                setInvalid(false);
                setError("");
              }}
            />
          </div>
        )}
      </form>
    </ComposerRequestCard>
  );
}
