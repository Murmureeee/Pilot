// @env browser
import { useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@renderer/components/ui/dialog";
import { Textarea } from "@renderer/components/ui/textarea";
import { goalHandoff } from "@renderer/features/chat/goal-handoff";
import { t, useLocale } from "@renderer/lib/i18n";
import type { SessionGoal, SessionGoalEvidence } from "@shared/goals";

export function GoalHandoffDialog({
  goal,
  evidence,
}: {
  goal: SessionGoal;
  evidence: SessionGoalEvidence | undefined;
}): JSX.Element {
  const locale = useLocale();
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const preview = useRef(0);
  const [draft, setDraft] = useState("");
  const [copy, setCopy] = useState<"ready" | "copying" | "copied" | "failed">("ready");

  const copyDraft = async (): Promise<void> => {
    // A clipboard request can finish after the user has opened another preview.
    const current = preview.current;
    setCopy("copying");
    try {
      await navigator.clipboard.writeText(draft);
      if (preview.current === current) setCopy("copied");
    } catch {
      if (preview.current === current) setCopy("failed");
    }
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        preview.current++;
        if (open && evidence) {
          setDraft(goalHandoff(goal, evidence, locale, new Date()));
          setCopy("ready");
        }
      }}
      onOpenChangeComplete={(open) => {
        if (!open) setDraft("");
      }}
    >
      <DialogTrigger asChild>
        <Button ref={trigger} data-goal-handoff variant="outline" size="xs" disabled={!evidence}>
          {t("交接摘要…", locale)}
        </Button>
      </DialogTrigger>
      <DialogContent
        data-goal-handoff-dialog
        layout="scrollable"
        className="h-[min(32rem,calc(100dvh-2rem))] gap-3 p-4 sm:max-w-xl"
        closeLabel={t("关闭", locale)}
        initialFocus={editor}
        finalFocus={trigger}
      >
        <DialogHeader>
          <DialogTitle>{t("目标交接摘要", locale)}</DialogTitle>
          <DialogDescription>
            {t("可补充下一步或删去敏感信息。编辑仅用于本次复制。", locale)}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          ref={editor}
          aria-label={t("交接内容", locale)}
          className="field-sizing-fixed h-full min-h-0 font-mono text-xs"
          spellCheck={false}
          value={draft}
          readOnly={copy === "copying"}
          onChange={(event) => {
            setDraft(event.target.value);
            setCopy("ready");
          }}
        />
        <DialogFooter className="flex-row flex-wrap items-center justify-end">
          {copy === "copied" && <output className="me-auto text-sm">{t("已复制", locale)}</output>}
          {copy === "failed" && (
            <p role="alert" className="me-auto text-sm text-destructive">
              {t("复制失败，可重试或手动复制。", locale)}
            </p>
          )}
          <DialogClose asChild>
            <Button variant="outline">{t("关闭", locale)}</Button>
          </DialogClose>
          <Button
            data-copy-handoff
            disabled={copy === "copying" || !draft.trim()}
            onClick={() => void copyDraft()}
          >
            {t("复制 Markdown", locale)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
