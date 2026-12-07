// @env browser
import { ClipboardCheckIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { Textarea } from "@renderer/components/ui/textarea";
import { APPROVAL_MODE_OPTIONS } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { PlanReviewEditor } from "@renderer/lib/types";
import { useAgentStore } from "@renderer/stores/agent";
import { PLAN_PROPOSAL_MAX_LENGTH } from "@shared/constants";
import type { ApprovalMode, PlanDecision, PlanProposal } from "@shared/contract";

import { ComposerRequestCard } from "./composer-request-card";
import { PlanCriteria, PlanCriteriaEditor } from "./plan-criteria";
import { Response } from "./response";

export function PlanReviewCard({
  composerId,
  proposal,
  executionMode,
  revisionError,
}: {
  composerId: string;
  proposal: PlanProposal;
  executionMode: ApprovalMode;
  revisionError?: string;
}): JSX.Element {
  const locale = useLocale();
  const hasOpenGoal = useAgentStore(
    (state) =>
      state.sessions
        .find(({ id }) => id === composerId)
        ?.goals?.some(({ status }) => status !== "completed") ?? false,
  );
  const card = useRef<HTMLElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const reviseButton = useRef<HTMLButtonElement>(null);
  const openedEditor = useRef<"edit" | "revise">(null);
  const submitting = useRef(false);
  const [editor, setEditor] = useState<PlanReviewEditor | null>(null);
  const [pending, setPending] = useState<PlanDecision["type"] | "goal" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const currentEditor = editor?.proposalId === proposal.id ? editor : null;
  const draft = currentEditor?.type === "edit" ? currentEditor : null;
  const revision = currentEditor?.type === "revise" ? currentEditor : null;
  const editing = currentEditor !== null;

  useEffect(() => {
    if (pending) return;
    if (editing) {
      textarea.current?.focus();
      return;
    }
    const active = document.activeElement;
    if (!active || active === document.body || active.getClientRects().length === 0) {
      const target =
        openedEditor.current === "edit"
          ? editButton.current
          : openedEditor.current === "revise"
            ? reviseButton.current
            : card.current;
      target?.focus({ preventScroll: true });
    }
    openedEditor.current = null;
  }, [editing, pending]);

  const respond = async (decision: PlanDecision | { type: "goal" }): Promise<void> => {
    if (submitting.current) return;
    submitting.current = true;
    setPending(decision.type);
    setError(null);
    try {
      if (decision.type === "goal") {
        await window.pi.sessionSaveGoal(composerId, proposal.id);
      } else {
        await window.pi.sessionReviewPlan(composerId, proposal.id, decision);
        if (decision.type === "save" || decision.type === "revise") setEditor(null);
      }
    } catch (cause) {
      setError(localizeError(cause instanceof Error ? cause.message : String(cause), locale));
    } finally {
      submitting.current = false;
      setPending(null);
    }
  };

  const cancelEditor = (): void => {
    setError(null);
    setEditor(null);
  };

  const planError = error ?? (revisionError && localizeError(revisionError, locale));

  return (
    <ComposerRequestCard
      ref={card}
      data-plan-review
      data-plan-proposal-id={proposal.id}
      icon={ClipboardCheckIcon}
      heading={t(proposal.revision ? "等待确认修订后的计划" : "等待确认计划", locale)}
      description={t("确认后使用「{0}」执行此计划。", locale, [
        t(APPROVAL_MODE_OPTIONS[executionMode].label, locale),
      ])}
      error={
        planError && (
          <>
            {error && <>{t("操作失败，请重试。", locale)} </>}
            {planError}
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
        cancelEditor();
      }}
      secondaryActions={
        !editing && (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={pending !== null}
              onClick={() => void respond({ type: "discard" })}
            >
              {t("放弃计划", locale)}
            </Button>
            <Button
              data-plan-save-goal
              size="sm"
              variant="outline"
              disabled={pending !== null || hasOpenGoal}
              onClick={() => void respond({ type: "goal" })}
            >
              {t(pending === "goal" ? "保存中…" : "保存为目标", locale)}
            </Button>
          </>
        )
      }
      actions={
        draft !== null ? (
          <Fragment key="edit">
            <Button size="sm" variant="outline" disabled={pending !== null} onClick={cancelEditor}>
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
        ) : revision !== null ? (
          <Fragment key="revise">
            <Button size="sm" variant="outline" disabled={pending !== null} onClick={cancelEditor}>
              {t("取消", locale)}
            </Button>
            <Button
              data-plan-revision-submit
              size="sm"
              disabled={pending !== null || !revision.feedback.trim()}
              onClick={() => void respond({ type: "revise", feedback: revision.feedback.trim() })}
            >
              {t(pending === "revise" ? "正在启动…" : "发送修订意见", locale)}
            </Button>
          </Fragment>
        ) : (
          <Fragment key="review">
            <Button
              ref={reviseButton}
              size="sm"
              variant="outline"
              disabled={pending !== null}
              onClick={() => {
                openedEditor.current = "revise";
                setError(null);
                setEditor({ type: "revise", proposalId: proposal.id, feedback: "" });
              }}
            >
              {t("请求修订", locale)}
            </Button>
            <Button
              ref={editButton}
              size="sm"
              variant="outline"
              disabled={pending !== null}
              onClick={() => {
                openedEditor.current = "edit";
                setError(null);
                setEditor({
                  type: "edit",
                  proposalId: proposal.id,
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
            onChange={(event) => setEditor({ ...draft, markdown: event.currentTarget.value })}
          />
          <PlanCriteriaEditor
            criteria={draft.criteria}
            pending={pending === "save"}
            onChange={(criteria) => setEditor({ ...draft, criteria })}
          />
        </>
      ) : (
        <>
          {revision !== null && (
            <label className="grid shrink-0 gap-1 text-sm font-medium">
              {t("修订意见", locale)}
              <Textarea
                ref={textarea}
                data-plan-revision-feedback
                className="field-sizing-fixed min-h-20 font-normal"
                maxLength={PLAN_PROPOSAL_MAX_LENGTH}
                rows={3}
                value={revision.feedback}
                readOnly={pending === "revise"}
                onChange={(event) =>
                  setEditor({ ...revision, feedback: event.currentTarget.value })
                }
              />
            </label>
          )}
          <div
            role="region"
            aria-label={t("计划内容", locale)}
            tabIndex={0}
            className="min-h-16 shrink-0 rounded-md px-2 py-1 text-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <Response content={proposal.markdown} />
          </div>
          <PlanCriteria
            criteria={proposal.criteria ?? []}
            previousCriteria={proposal.revision && (proposal.revision.previousCriteria ?? [])}
          />
        </>
      )}
    </ComposerRequestCard>
  );
}
