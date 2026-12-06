// @env browser
import { ClipboardCheckIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { Textarea } from "@renderer/components/ui/textarea";
import { APPROVAL_MODE_OPTIONS } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { PlanCriterionDraft } from "@renderer/lib/types";
import { PLAN_PROPOSAL_MAX_LENGTH } from "@shared/constants";
import type { ApprovalMode, PlanDecision, PlanProposal } from "@shared/contract";

import { ComposerRequestCard } from "./composer-request-card";
import { PlanCriteria, PlanCriteriaEditor } from "./plan-criteria";
import { Response } from "./response";

export function PlanReviewCard({
  composerId,
  proposal,
  executionMode,
}: {
  composerId: string;
  proposal: PlanProposal;
  executionMode: ApprovalMode;
}): JSX.Element {
  const locale = useLocale();
  const card = useRef<HTMLElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const openedEditor = useRef(false);
  const [draft, setDraft] = useState<{
    markdown: string;
    criteria: PlanCriterionDraft[];
  } | null>(null);
  const [pending, setPending] = useState<PlanDecision["type"] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editing = draft !== null;

  useEffect(() => {
    if (editing) {
      textarea.current?.focus();
      return;
    }
    const active = document.activeElement;
    if (!active || active === document.body || active.getClientRects().length === 0) {
      const target = openedEditor.current ? editButton.current : card.current;
      target?.focus({ preventScroll: true });
    }
  }, [editing]);

  const respond = async (decision: PlanDecision): Promise<void> => {
    if (pending) return;
    setPending(decision.type);
    setError(null);
    try {
      await window.pi.sessionReviewPlan(composerId, proposal.id, decision);
      if (decision.type === "save") setDraft(null);
    } catch (cause) {
      setError(localizeError(cause instanceof Error ? cause.message : String(cause), locale));
    } finally {
      setPending(null);
    }
  };

  const cancelEdit = (): void => {
    setError(null);
    setDraft(null);
  };

  return (
    <ComposerRequestCard
      ref={card}
      data-plan-review
      icon={ClipboardCheckIcon}
      heading={t("等待确认计划", locale)}
      description={t("确认后使用「{0}」执行此计划。", locale, [
        t(APPROVAL_MODE_OPTIONS[executionMode].label, locale),
      ])}
      error={
        error && (
          <>
            {t("操作失败，请重试。", locale)} {error}
          </>
        )
      }
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          !editing ||
          pending ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !event.currentTarget.contains(event.target as Node)
        )
          return;
        event.preventDefault();
        cancelEdit();
      }}
      secondaryActions={
        !editing && (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending !== null}
            onClick={() => void respond({ type: "discard" })}
          >
            {t("放弃计划", locale)}
          </Button>
        )
      }
      actions={
        draft !== null ? (
          <Fragment key="edit">
            <Button size="sm" variant="outline" disabled={pending !== null} onClick={cancelEdit}>
              {t("取消编辑", locale)}
            </Button>
            <Button
              size="sm"
              disabled={
                !draft.markdown.trim() ||
                draft.criteria.some(({ title }) => !title.trim()) ||
                pending !== null
              }
              onClick={() =>
                void respond({
                  type: "save",
                  markdown: draft.markdown,
                  criteria: draft.criteria.map(({ title, verification, path }) => ({
                    title: title.trim(),
                    verification,
                    path: path?.trim() || undefined,
                  })),
                })
              }
            >
              {t(pending === "save" ? "保存中…" : "保存计划", locale)}
            </Button>
          </Fragment>
        ) : (
          <Fragment key="review">
            <Button
              ref={editButton}
              size="sm"
              variant="outline"
              disabled={pending !== null}
              onClick={() => {
                openedEditor.current = true;
                setError(null);
                setDraft({
                  markdown: proposal.markdown,
                  criteria: (proposal.criteria ?? []).map((criterion) => ({
                    ...criterion,
                    id: crypto.randomUUID(),
                  })),
                });
              }}
            >
              {t("编辑计划", locale)}
            </Button>
            <Button
              size="sm"
              disabled={pending !== null}
              onClick={() => void respond({ type: "execute" })}
            >
              {t(pending === "execute" ? "正在启动…" : "确认并执行", locale)}
            </Button>
          </Fragment>
        )
      }
    >
      {draft !== null ? (
        <>
          <Textarea
            ref={textarea}
            aria-label={t("计划内容", locale)}
            className="field-sizing-fixed min-h-20 shrink-0"
            maxLength={PLAN_PROPOSAL_MAX_LENGTH}
            rows={4}
            value={draft.markdown}
            readOnly={pending === "save"}
            onChange={(event) => setDraft({ ...draft, markdown: event.currentTarget.value })}
          />
          <PlanCriteriaEditor
            criteria={draft.criteria}
            pending={pending === "save"}
            onChange={(criteria) => setDraft({ ...draft, criteria })}
          />
        </>
      ) : (
        <>
          <div
            role="region"
            aria-label={t("计划内容", locale)}
            tabIndex={0}
            className="min-h-16 shrink-0 rounded-md px-2 py-1 text-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <Response content={proposal.markdown} />
          </div>
          <PlanCriteria criteria={proposal.criteria ?? []} />
        </>
      )}
    </ComposerRequestCard>
  );
}
