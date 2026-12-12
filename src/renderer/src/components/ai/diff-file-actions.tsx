// @env browser
import { CopyIcon, EllipsisIcon, FileIcon, MessageSquarePlusIcon } from "lucide-react";
import { useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@renderer/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Textarea } from "@renderer/components/ui/textarea";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";
import { referenceName } from "@renderer/lib/workspace-links";
import { useGitAnnotationStore } from "@renderer/stores/git-annotations";
import type { GitPatchRequest } from "@shared/contract";

import { CopyPatchItem } from "./diff-controls";

export function DiffFileActions({
  path,
  scope,
  source,
  reviewed,
  onReviewed,
  git,
}: {
  path: string;
  scope: string;
  source?: string;
  reviewed: boolean;
  onReviewed(checked: boolean): void;
  git?: { composerId: string; request: GitPatchRequest };
}): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const reference = source ? `${path} (${source})` : path;
  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text).then(
      () => showFeedback("已复制"),
      (cause: unknown) => showFeedbackError("无法复制路径。", cause),
    );
  };
  return (
    <div className="flex shrink-0 items-center text-muted-foreground">
      <label className="grid size-6 cursor-pointer place-items-center" title={t("已审阅", locale)}>
        <input
          type="checkbox"
          data-diff-reviewed
          aria-label={t("将 {0} 标记为已审阅", locale, [path])}
          checked={reviewed}
          onChange={(event) => onReviewed(event.currentTarget.checked)}
          className="size-3.5 cursor-pointer accent-brand focus-visible:ring-2 focus-visible:ring-ring"
        />
      </label>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <IconButton data-diff-comment label={t("批注文件…", locale)} size="icon-xs">
            <MessageSquarePlusIcon aria-hidden="true" />
          </IconButton>
        </DialogTrigger>
        {open && (
          <DialogContent
            initialFocus={input}
            closeLabel={t("关闭", locale)}
            className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto sm:max-w-md"
          >
            <DialogHeader>
              <DialogTitle>{t("添加文件批注", locale)}</DialogTitle>
              <DialogDescription className="pe-6 wrap-anywhere">{reference}</DialogDescription>
            </DialogHeader>
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!message.trim()) return;
                useGitAnnotationStore.getState().save(scope, {
                  id: crypto.randomUUID(),
                  reference,
                  message: message.trim(),
                  excerpt: "",
                });
                setMessage("");
                setOpen(false);
              }}
            >
              <Textarea
                ref={input}
                rows={4}
                aria-label={t("批注内容", locale)}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  {t("取消", locale)}
                </Button>
                <Button type="submit" disabled={!message.trim()}>
                  {t("保存批注", locale)}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        )}
      </Dialog>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton data-diff-file-menu label={t("更多操作", locale)} size="icon-xs">
            <EllipsisIcon aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => copy(path)}>
              <CopyIcon aria-hidden="true" />
              {t("复制路径", locale)}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(referenceName(path))}>
              <FileIcon aria-hidden="true" />
              {t("复制文件名", locale)}
            </DropdownMenuItem>
            {git && <CopyPatchItem {...git} />}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
