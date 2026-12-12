// @env browser
import { useEffect, useRef, useState, type JSX } from "react";

import { Badge } from "@renderer/components/ui/badge";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { Textarea } from "@renderer/components/ui/textarea";
import { useWorkerLinks } from "@renderer/hooks/use-worker-links";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import type { SessionMeta } from "@shared/contract";
import type { WorkerSessionEvidence, WorkerSessionLink } from "@shared/workers";

export type WorkerDestination =
  | { type: "chat" }
  | { type: "file"; path: string }
  | { type: "verification"; runId: string }
  | { type: "merge" };

export function workerState(
  link: WorkerSessionLink,
  session: SessionMeta | undefined,
  activeStatus: string | undefined,
): string {
  if (!session) return "聊天已删除";
  if (link.worktreeState === "removed") return "工作树已移除";
  if (link.worktreeState === "unavailable") return "工作树当前无法访问。请从原项目检查目录。";
  if (session.archived) return "聊天已归档";
  if (activeStatus === "waiting_approval") return "待处理";
  if (activeStatus) return "运行中";
  if (session.lastRunResult === "success") return "已完成";
  if (session.lastRunResult === "failed") return "失败";
  if (session.lastRunResult === "interrupted") return "已中断";
  if (session.lastRunResult === "stopped") return "已停止";
  return "待开始";
}

function focusNote(input: HTMLTextAreaElement | null): void {
  input?.focus();
}

function WorkerRow({
  link,
  session,
  parentView,
  navigate,
  refresh,
}: {
  link: WorkerSessionLink;
  session: SessionMeta | undefined;
  parentView: boolean;
  navigate(destination: WorkerDestination): void;
  refresh(): void;
}): JSX.Element {
  const locale = useLocale();
  const active = useAgentStore((s) =>
    s.activeRuns.find(({ sessionId }) => sessionId === link.workerSessionId),
  );
  const state = workerState(link, session, active?.status);
  const [reading, setReading] = useState(false);
  const [evidence, setEvidence] = useState<WorkerSessionEvidence>();
  const [error, setError] = useState("");
  const [note, setNote] = useState<string>();
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const edit = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!reading || !session) return;
    let alive = true;
    const owner = parentView ? link.parentSessionId : link.workerSessionId;
    void window.pi.sessionWorkerEvidence(owner, link.id).then(
      (result) => {
        if (alive) {
          setEvidence(result);
          setError("");
        }
      },
      (cause: unknown) => {
        if (alive) setError(String(cause));
      },
    );
    return () => {
      alive = false;
    };
  }, [reading, session, parentView, link.id, link.parentSessionId, link.workerSessionId]);

  const saveNote = async (): Promise<void> => {
    if (pending.current || note === undefined) return;
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      await window.pi.sessionSaveWorkerHandoff(link.workerSessionId, note.trim());
      setNote(undefined);
      refresh();
      requestAnimationFrame(() => edit.current?.focus());
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSaving(false);
      pending.current = false;
    }
  };

  return (
    <article
      data-worker-session={link.workerSessionId}
      data-worker-state={link.worktreeState}
      data-worker-directory={link.workingDirectory}
      className="grid min-w-0 gap-2 rounded-md border p-3"
    >
      <div className="flex flex-wrap items-start gap-2">
        <h3 className="min-w-0 flex-1 font-medium wrap-anywhere">{link.workerTitle}</h3>
        <Badge variant="outline">{t(state, locale)}</Badge>
      </div>
      <p className="text-xs wrap-anywhere text-muted-foreground">
        {link.branch} · {link.workingDirectory}
      </p>
      <p className="text-sm wrap-anywhere whitespace-pre-wrap">{link.assignment}</p>
      {link.handoff && (
        <p data-worker-handoff className="text-sm wrap-anywhere whitespace-pre-wrap">
          {link.handoff.note}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {localizeError(error, locale)}
        </p>
      )}
      {!parentView &&
        (note !== undefined ? (
          <div className="grid gap-2">
            <Textarea
              ref={focusNote}
              value={note}
              maxLength={8000}
              aria-label={t("交接备注", locale)}
              onChange={(event) => setNote(event.target.value)}
            />
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" disabled={saving} onClick={() => void saveNote()}>
                {t("保存", locale)}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => {
                  setNote(undefined);
                  requestAnimationFrame(() => edit.current?.focus());
                }}
              >
                {t("取消", locale)}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            ref={edit}
            variant="outline"
            size="sm"
            className="w-fit"
            data-worker-edit-handoff
            onClick={() => setNote(link.handoff?.note ?? "")}
          >
            {t("编辑交接备注", locale)}
          </Button>
        ))}
      <div className="flex flex-wrap items-center gap-2">
        {parentView && (
          <Button
            variant="outline"
            size="sm"
            disabled={!session}
            data-worker-open-chat
            onClick={() => navigate({ type: "chat" })}
          >
            {t("打开会话", locale)}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={!session}
          aria-expanded={reading}
          data-worker-results
          onClick={() => setReading(!reading)}
        >
          {t("工作会话结果", locale)}
        </Button>
        {parentView && (
          <Button
            variant="outline"
            size="sm"
            disabled={link.worktreeState !== "available"}
            data-worker-merge
            onClick={() => navigate({ type: "merge" })}
          >
            {t("预览合并", locale)}
          </Button>
        )}
      </div>
      {reading && (
        <div data-worker-evidence className="grid gap-1.5 border-t pt-2">
          {evidence?.verification && (
            <Button
              size="xs"
              variant="outline"
              className="w-fit"
              data-worker-verification
              onClick={() => {
                if (evidence.verification)
                  navigate({ type: "verification", runId: evidence.verification.runId });
              }}
            >
              {t("查看验证", locale)}
            </Button>
          )}
          {evidence?.files.map(({ path }) => (
            <Button
              key={path}
              size="xs"
              variant="outline"
              className="w-fit max-w-full truncate"
              data-worker-file
              title={path}
              onClick={() => navigate({ type: "file", path })}
            >
              {path}
            </Button>
          ))}
          {evidence?.commit && (
            <Button
              size="xs"
              className="w-fit"
              variant="outline"
              title={evidence.commit.hash}
              data-worker-commit
              onClick={() =>
                void navigator.clipboard
                  .writeText(evidence.commit?.hash ?? "")
                  .catch((cause: unknown) => setError(String(cause)))
              }
            >
              {evidence.commit.hash.slice(0, 12)}
            </Button>
          )}
          <output className="text-xs text-muted-foreground">
            {!evidence && !error
              ? t("正在读取工作会话结果…", locale)
              : evidence && !evidence.verification && !evidence.files.length && !evidence.commit
                ? t("没有保存的工作会话结果", locale)
                : null}
          </output>
        </div>
      )}
    </article>
  );
}

export function WorkerSessionsDialog({
  contextSessionId,
  opener,
  onClose,
  onAdd,
  onOpenParent,
  onNavigate,
}: {
  contextSessionId: string;
  opener(): HTMLElement | null;
  onClose(): void;
  onAdd(): void;
  onOpenParent(sessionId: string): void;
  onNavigate(link: WorkerSessionLink, destination: WorkerDestination): void;
}): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState(true);
  const { links, error, refresh } = useWorkerLinks(open);
  const sessions = useAgentStore((state) => state.sessions);
  const afterClose = useRef<() => void>(undefined);
  const choose = (action: () => void): void => {
    afterClose.current = action;
    setOpen(false);
  };
  const related = links.filter(
    (link) =>
      link.parentSessionId === contextSessionId || link.workerSessionId === contextSessionId,
  );
  const childOf = related.find((link) => link.workerSessionId === contextSessionId);
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={(next) => {
        if (next) return;
        onClose();
        afterClose.current?.();
      }}
    >
      <DialogContent
        data-worker-sessions-dialog
        layout="scrollable"
        className="gap-3 sm:max-w-2xl"
        closeLabel={t("关闭", locale)}
        finalFocus={opener}
      >
        <DialogHeader>
          <DialogTitle>{t("工作会话", locale)}</DialogTitle>
          {childOf && (
            <DialogDescription>
              {t("父任务", locale)} · {childOf.parentTitle}
            </DialogDescription>
          )}
        </DialogHeader>
        <div className="grid min-h-0 content-start gap-3 overflow-y-auto p-0.5">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" data-worker-add onClick={() => choose(onAdd)}>
              {t("添加工作会话", locale)}
            </Button>
            {childOf && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!sessions.some(({ id }) => id === childOf.parentSessionId)}
                onClick={() => choose(() => onOpenParent(childOf.parentSessionId))}
              >
                {t("打开父任务", locale)}
              </Button>
            )}
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {localizeError(error, locale)}
            </p>
          )}
          {!related.length && !error && (
            <output className="text-muted-foreground">{t("没有关联的工作会话", locale)}</output>
          )}
          {related.map((link) => (
            <WorkerRow
              key={link.id}
              link={link}
              session={sessions.find(({ id }) => id === link.workerSessionId)}
              parentView={link.parentSessionId === contextSessionId}
              refresh={refresh}
              navigate={(destination) => choose(() => onNavigate(link, destination))}
            />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
