// @env browser
import { useEffect, useRef, useState, type JSX } from "react";

import { Alert, AlertDescription } from "@renderer/components/ui/alert";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { ProjectRelocationPreview, ProjectRelocationResult } from "@shared/project-relocation";

const BLOCKED_LABELS: Record<NonNullable<ProjectRelocationPreview["blocked"]>, string> = {
  "target-conflict": "目标目录已有聊天或草稿。请选择其他文件夹。",
  running: "项目有正在运行的任务。结束任务后重新预览。",
  repository: "无法确认目标是同一 Git 仓库。请选择原项目移动后的文件夹。",
};

export function ProjectRelocationDialog({
  initial,
  opener,
  onClose,
  onRelocated,
  findProjectFocus,
}: {
  initial: ProjectRelocationPreview;
  opener: HTMLButtonElement | null;
  onClose(): void;
  onRelocated(result: ProjectRelocationResult): void;
  findProjectFocus(directory: string): HTMLElement | null;
}): JSX.Element {
  const locale = useLocale();
  const [preview, setPreview] = useState(initial);
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState<"preview" | "apply">();
  const [error, setError] = useState<string>();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const token = useRef<string | null>(initial.id);
  const relocated = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (token.current) void window.pi.cancelProjectRelocation(token.current).catch(() => {});
    },
    [],
  );

  const choose = async (): Promise<void> => {
    if (pending) return;
    setPending("preview");
    setError(undefined);
    try {
      const next = await window.pi.previewProjectRelocation(preview.source);
      if (next) {
        const previous = token.current;
        token.current = next.id;
        setPreview(next);
        if (previous && previous !== next.id) await window.pi.cancelProjectRelocation(previous);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(undefined);
      requestAnimationFrame(() => chooseButton.current?.focus({ preventScroll: true }));
    }
  };

  const apply = async (): Promise<void> => {
    if (pending || preview.blocked) return;
    setPending("apply");
    setError(undefined);
    try {
      const result = await window.pi.applyProjectRelocation(preview.id);
      token.current = null;
      relocated.current = result.destination;
      onRelocated(result);
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(undefined);
    }
  };

  return (
    <Dialog
      open={open}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (!next && pending) details.cancel();
        else setOpen(next);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        layout="scrollable"
        data-project-relocation
        showCloseButton={false}
        initialFocus={cancelButton}
        finalFocus={() =>
          relocated.current
            ? findProjectFocus(relocated.current)
            : opener?.isConnected
              ? opener
              : findProjectFocus(preview.source)
        }
        className="grid-rows-[auto_minmax(0,1fr)_auto] gap-3 transition-none sm:max-w-xl"
        aria-busy={pending !== undefined}
      >
        <DialogHeader>
          <DialogTitle>{t("重新定位项目", locale)}</DialogTitle>
          <DialogDescription>
            {t("核对项目移动后需要更新的聊天、草稿和工作树。", locale)}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 min-w-0 content-start gap-3 overflow-auto overscroll-contain p-1">
          <dl className="grid min-w-0 gap-2 rounded-md border p-2 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">{t("原项目路径", locale)}</dt>
              <dd className="font-mono wrap-anywhere">{preview.source}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t("新项目路径", locale)}</dt>
              <dd className="font-mono wrap-anywhere">{preview.destination}</dd>
            </div>
          </dl>
          <p className="text-sm">
            {t("{0} 个聊天，{1} 份草稿，{2} 个工作树", locale, [
              preview.sessionCount,
              preview.draftCount,
              preview.worktrees.length,
            ])}
          </p>
          {preview.worktrees.length > 0 && (
            <ul
              aria-label={t("工作树", locale)}
              className="min-w-0 divide-y rounded-md border px-2"
            >
              {preview.worktrees.map(({ id, directory, status }) => (
                <li
                  key={id}
                  data-project-relocation-worktree={status}
                  className="grid min-w-0 gap-0.5 py-1.5 text-xs"
                >
                  <code className="wrap-anywhere">{directory}</code>
                  <span className={status === "verified" ? "text-success" : "text-warning"}>
                    {t(
                      status === "verified" ? "已核对 Git 工作树" : "无法核对，保留原工作树记录",
                      locale,
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {preview.blocked && (
            <Alert variant="destructive" data-project-relocation-blocked={preview.blocked}>
              <AlertDescription>
                <p>{t(BLOCKED_LABELS[preview.blocked], locale)}</p>
                {preview.blocked === "target-conflict" && (
                  <p>
                    {t("目标目录已有 {0} 个聊天和 {1} 份草稿。", locale, [
                      preview.conflictSessionCount,
                      preview.conflictDraftCount,
                    ])}
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}
          {error && (
            <p role="alert" className="text-sm wrap-anywhere text-destructive">
              {localizeError(error, locale)}
            </p>
          )}
        </div>
        <DialogFooter className="flex-row flex-wrap justify-end">
          <Button
            ref={cancelButton}
            size="sm"
            variant="outline"
            disabled={pending !== undefined}
            onClick={() => setOpen(false)}
          >
            {t("取消", locale)}
          </Button>
          <Button
            ref={chooseButton}
            size="sm"
            variant="outline"
            disabled={pending !== undefined}
            onClick={() => void choose()}
          >
            {t("重新选择文件夹…", locale)}
          </Button>
          <Button
            size="sm"
            disabled={pending !== undefined || Boolean(preview.blocked)}
            onClick={() => void apply()}
          >
            {t(pending === "apply" ? "正在重新定位…" : "重新定位", locale)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
