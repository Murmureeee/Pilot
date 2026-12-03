// @env browser
import { ArrowLeftIcon, ChevronRightIcon, GitForkIcon, PlusIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type RefObject,
} from "react";

import { Button } from "@renderer/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@renderer/components/ui/code-block";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@renderer/components/ui/dialog";
import { Input } from "@renderer/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { showFeedback } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import { GIT_BRANCH_NAME_LIMIT } from "@shared/constants";
import type {
  GitWorktreeAction,
  GitWorktreeOptions,
  GitWorktreeRemainder,
  GitWorktreeReview,
} from "@shared/contract";

import { ResourceRow } from "./resource-row";

function WorktreeRemainder({
  report,
  collapseFiles = false,
}: {
  report: GitWorktreeRemainder;
  collapseFiles?: boolean;
}): JSX.Element {
  const locale = useLocale();
  const { worktree, commits, changes, omittedChanges, unavailable } = report;
  const files =
    changes.length > 0 ? (
      <ul aria-label={t("剩余文件", locale)} className="grid gap-1 rounded-md border px-3 py-2">
        {changes.map(({ path, status }) => (
          <li key={path} className="flex min-w-0 gap-2 text-xs">
            <code className="shrink-0 whitespace-pre text-muted-foreground">{status}</code>
            <span className="wrap-anywhere">{path}</span>
          </li>
        ))}
        {omittedChanges > 0 && <li>{t("另有 {0} 项文件。", locale, [omittedChanges])}</li>}
      </ul>
    ) : null;
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-xs wrap-anywhere text-muted-foreground">
        {t("任务分支 {0} 从 {1} 创建。", locale, [worktree.branch, worktree.baseBranch])}
      </p>
      <p className="font-mono text-xs wrap-anywhere text-muted-foreground">{worktree.directory}</p>
      {unavailable ? (
        <p role="status">{t("工作树当前无法访问。请从原项目检查目录。", locale)}</p>
      ) : (
        <>
          <p>{t("{0} 项提交尚未合并到基准分支。", locale, [commits])}</p>
          {collapseFiles && files ? (
            <Collapsible>
              <CollapsibleTrigger render={<Button size="sm" variant="ghost" className="group" />}>
                <ChevronRightIcon
                  data-icon="inline-start"
                  className="group-data-panel-open:rotate-90"
                  aria-hidden="true"
                />
                {t("剩余文件（{0}）", locale, [changes.length + omittedChanges])}
              </CollapsibleTrigger>
              <CollapsibleContent>{files}</CollapsibleContent>
            </Collapsible>
          ) : (
            (files ?? (
              <p className="text-xs text-muted-foreground">
                {t("没有剩余的本地文件改动。", locale)}
              </p>
            ))
          )}
        </>
      )}
    </div>
  );
}

export function GitWorktreeDialog({
  composerId,
  onChanged,
  menuActivation,
  returnFocus,
}: {
  composerId: string;
  onChanged(): void;
  menuActivation?: number;
  returnFocus?: RefObject<HTMLButtonElement | null>;
}): JSX.Element {
  const locale = useLocale();
  const labelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const createEntry = useRef<HTMLButtonElement>(null);
  const branchField = useRef<HTMLInputElement>(null);
  const cancelConfirmation = useRef<HTMLButtonElement>(null);
  const mergeAction = useRef<HTMLButtonElement>(null);
  const removeAction = useRef<HTMLButtonElement>(null);
  const listScroll = useRef(0);
  const detailScroll = useRef(0);
  const restoreList = useRef<{ row?: string }>(undefined);
  const restoreDetail = useRef<GitWorktreeAction>(undefined);
  const [open, setOpen] = useState(false);
  const openedFromMenu = useRef(0);
  const [pending, setPending] = useState(false);
  const [options, setOptions] = useState<GitWorktreeOptions>();
  const [review, setReview] = useState<GitWorktreeReview>();
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [confirmation, setConfirmation] = useState<GitWorktreeAction>();
  const [branch, setBranch] = useState("");
  const [base, setBase] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  const perform = async (action: () => Promise<void>): Promise<void> => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(false);
    }
  };

  const load = async (): Promise<void> => {
    const next = await window.pi.sessionGitWorktrees(composerId);
    setOptions(next);
    setBase((value) =>
      next.branches.some(({ name }) => name === value)
        ? value
        : (next.currentBranch ?? next.branches[0]?.name ?? null),
    );
    setBranch((value) => value || next.defaultBranchName);
  };

  const preview = (id: string): void => {
    setSelected(id);
    setReview(undefined);
    setFeedback("");
    void perform(async () => {
      setReview(await window.pi.sessionPreviewGitWorktree(composerId, id));
    });
  };

  const backToList = (): void => {
    restoreList.current = { row: selected };
    setSelected(undefined);
    setReview(undefined);
    setCreating(false);
    setError("");
  };

  const backToReview = (): void => {
    restoreDetail.current = confirmation;
    setConfirmation(undefined);
  };

  const confirmAction = (action: GitWorktreeAction): void => {
    detailScroll.current = body.current?.scrollTop ?? 0;
    setConfirmation(action);
  };

  const changeOpen = (next: boolean): void => {
    if (pending) return;
    if (!next && confirmation) {
      backToReview();
      return;
    }
    if (!next && (creating || selected)) {
      backToList();
      return;
    }
    setOpen(next);
    if (next) {
      setOptions(undefined);
      setSelected(undefined);
      setReview(undefined);
      setCreating(false);
      setConfirmation(undefined);
      listScroll.current = 0;
      detailScroll.current = 0;
      restoreList.current = undefined;
      restoreDetail.current = undefined;
      setFeedback("");
      setBase(null);
      setBranch("");
      void perform(load);
    }
  };

  useEffect(() => {
    if (!menuActivation || pending || openedFromMenu.current === menuActivation) return;
    openedFromMenu.current = menuActivation;
    changeOpen(true);
  }, [menuActivation, pending]);

  useLayoutEffect(() => {
    if (!open) return;
    const previousRow = restoreList.current;
    if (!creating && !selected) {
      if (!previousRow) return;
      restoreList.current = undefined;
      if (body.current) body.current.scrollTop = listScroll.current;
      const row = previousRow.row
        ? body.current?.querySelector<HTMLElement>(
            '[data-worktree-review="' + CSS.escape(previousRow.row) + '"]',
          )
        : undefined;
      (row ?? createEntry.current)?.focus({ preventScroll: true });
      return;
    }
    const previousAction = restoreDetail.current;
    if (!confirmation && previousAction) {
      restoreDetail.current = undefined;
      if (body.current) body.current.scrollTop = detailScroll.current;
      (previousAction === "merge" ? mergeAction.current : removeAction.current)?.focus({
        preventScroll: true,
      });
      return;
    }
    if (body.current) body.current.scrollTop = 0;
    const target = confirmation
      ? cancelConfirmation.current
      : creating
        ? branchField.current
        : heading.current;
    target?.focus({ preventScroll: true });
  }, [open, confirmation, creating, selected]);

  const baseCommit = options?.branches.find(({ name }) => name === base)?.commit;
  const create = (): void => {
    if (!base || !baseCommit) return;
    void perform(async () => {
      await window.pi.sessionCreateGitWorktree(composerId, {
        baseBranch: base,
        baseCommit,
        branch: branch.trim(),
      });
      setOpen(false);
    });
  };
  const openWorktree = (id: string): void => {
    void perform(async () => {
      await window.pi.sessionOpenGitWorktree(composerId, id);
      setOpen(false);
    });
  };
  const apply = (action: GitWorktreeAction): void => {
    if (!review) return;
    void perform(async () => {
      await window.pi.sessionApplyGitWorktree(composerId, review.token, action);
      onChanged();
      setConfirmation(undefined);
      setReview(undefined);
      setSelected(undefined);
      if (action === "merge") {
        showFeedback("任务分支已合并。");
        setOpen(false);
        return;
      }
      try {
        await load();
      } finally {
        setFeedback("工作树已移除。");
        requestAnimationFrame(() => {
          if (body.current) body.current.scrollTop = listScroll.current;
          (
            body.current?.querySelector<HTMLElement>("[data-worktree-review]") ??
            createEntry.current
          )?.focus({
            preventScroll: true,
          });
        });
      }
    });
  };

  const reviewBlocked = Boolean(error || !review);
  const selectedWorktree = options?.worktrees.find(({ id }) => id === selected);
  const confirmingRemoval = confirmation === "remove";
  const removalLabel =
    review && (review.changes.length || review.omittedChanges) ? "丢弃改动并移除" : "移除工作树";
  const confirmationBlock = confirmation === "merge" ? review?.mergeBlock : review?.removeBlock;
  const title = confirmingRemoval
    ? t("移除工作树", locale)
    : confirmation === "merge"
      ? t("确认合并工作树", locale)
      : creating
        ? t("创建工作树", locale)
        : selected
          ? (selectedWorktree?.branch ?? t("审查工作树…", locale))
          : t("并行工作树", locale);
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next, details) => {
          if (!next && (pending || creating || selected)) details.cancel();
          changeOpen(next);
        }}
      >
        {menuActivation === undefined && (
          <DialogTrigger render={<Button ref={trigger} size="xs" variant="outline" />}>
            <GitForkIcon data-icon="inline-start" aria-hidden="true" />
            {t("工作树…", locale)}
          </DialogTrigger>
        )}
        <DialogContent
          data-worktree-dialog
          data-worktree-step={confirmation ?? (creating ? "create" : selected ? "review" : "list")}
          showCloseButton={false}
          initialFocus={close}
          finalFocus={returnFocus ?? trigger}
          layout="scrollable"
          className="sm:max-w-xl"
        >
          <DialogHeader className="pe-0!">
            {(creating || (selected && !confirmation)) && (
              <Button
                size="sm"
                variant="ghost"
                className="w-fit"
                disabled={pending}
                onClick={backToList}
              >
                <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
                {t("返回工作树", locale)}
              </Button>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                ref={heading}
                tabIndex={-1}
                className="min-w-0 wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <DialogTitle>{title}</DialogTitle>
              </div>
              {!creating && !selected && (
                <Button
                  ref={createEntry}
                  size="sm"
                  disabled={pending || !options}
                  onClick={() => {
                    listScroll.current = body.current?.scrollTop ?? 0;
                    setFeedback("");
                    setError("");
                    setCreating(true);
                  }}
                >
                  <PlusIcon data-icon="inline-start" aria-hidden="true" />
                  {t("创建工作树…", locale)}
                </Button>
              )}
            </div>
            <DialogDescription className="wrap-anywhere">
              {confirmation
                ? confirmingRemoval
                  ? t("移除会删除工作树目录及其中的本地文件。任务分支和聊天记录会保留。", locale)
                  : t("合并到 {0}", locale, [review?.worktree.baseBranch ?? ""])
                : options?.projectDirectory}
            </DialogDescription>
          </DialogHeader>
          <div
            ref={body}
            className="grid min-h-0 min-w-0 content-start gap-3 overflow-y-auto overscroll-contain p-0.5"
          >
            {feedback && <p role="status">{t(feedback, locale)}</p>}
            {pending && (
              <p role="status" className="text-xs text-muted-foreground">
                {t("正在处理工作树…", locale)}
              </p>
            )}
            {error && (
              <div className="grid gap-2">
                <p
                  role="alert"
                  className="text-sm wrap-anywhere whitespace-pre-wrap text-destructive"
                >
                  {localizeError(error, locale)}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-fit"
                  disabled={pending}
                  onClick={() => {
                    if (selected) preview(selected);
                    else void perform(load);
                  }}
                >
                  {t("重新预览", locale)}
                </Button>
              </div>
            )}
            {confirmation && review && (
              <>
                <WorktreeRemainder report={review} />
                {confirmationBlock && (
                  <p role="status" className="text-sm wrap-anywhere text-muted-foreground">
                    {t(confirmationBlock, locale)}
                  </p>
                )}
              </>
            )}
            {selected && review && !confirmation && (
              <>
                <WorktreeRemainder report={review} collapseFiles />
                {review.patch && (
                  <Collapsible>
                    <CollapsibleTrigger
                      render={<Button size="sm" variant="ghost" className="group" />}
                    >
                      <ChevronRightIcon
                        data-icon="inline-start"
                        className="group-data-panel-open:rotate-90"
                        aria-hidden="true"
                      />
                      {t("已提交差异", locale)}
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <CodeBlock size="sm">
                        <CodeBlockContent tabIndex={0} className="max-h-56">
                          {review.patch}
                        </CodeBlockContent>
                      </CodeBlock>
                      {review.patchTruncated && (
                        <p className="text-xs text-muted-foreground">
                          {t("差异超过预览上限。可在工作树中查看完整差异。", locale)}
                        </p>
                      )}
                    </CollapsibleContent>
                  </Collapsible>
                )}
                {review.mergeBlock && (
                  <p className="text-xs text-muted-foreground">{t(review.mergeBlock, locale)}</p>
                )}
                {review.removeBlock && review.removeBlock !== review.mergeBlock && (
                  <p className="text-xs text-muted-foreground">{t(review.removeBlock, locale)}</p>
                )}
              </>
            )}
            {creating &&
              options &&
              (options.branches.length ? (
                <form
                  id={labelId + "-create"}
                  className="grid min-w-0 gap-3 sm:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!pending && branch.trim()) create();
                  }}
                >
                  <div className="grid min-w-0 content-start gap-1">
                    <label id={labelId}>{t("基准分支", locale)}</label>
                    <Select value={base} onValueChange={setBase} disabled={pending}>
                      <SelectTrigger aria-labelledby={labelId} className="w-full min-w-0">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {options.branches.map(({ name }) => (
                            <SelectItem key={name} value={name}>
                              {name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    {baseCommit && (
                      <span className="font-mono text-xs text-muted-foreground">
                        {baseCommit.slice(0, 12)}
                      </span>
                    )}
                  </div>
                  <label className="grid min-w-0 content-start gap-1">
                    {t("任务分支名称", locale)}
                    <Input
                      ref={branchField}
                      value={branch}
                      maxLength={GIT_BRANCH_NAME_LIMIT}
                      disabled={pending}
                      onChange={(event) => setBranch(event.target.value)}
                    />
                  </label>
                </form>
              ) : (
                <p>{t("请先在原项目创建一次提交。", locale)}</p>
              ))}
            {!creating &&
              !selected &&
              options &&
              (options.worktrees.length > 0 ? (
                <ul aria-label={t("项目工作树", locale)}>
                  {options.worktrees.map((worktree) => (
                    <ResourceRow
                      key={worktree.id}
                      icon={<GitForkIcon />}
                      name={worktree.branch}
                      description={
                        <>
                          <p className="font-mono wrap-anywhere">{worktree.directory}</p>
                          <p>{t("基准分支 {0}", locale, [worktree.baseBranch])}</p>
                        </>
                      }
                      actions={
                        <Button
                          data-worktree-review={worktree.id}
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() => {
                            listScroll.current = body.current?.scrollTop ?? 0;
                            preview(worktree.id);
                          }}
                        >
                          {t("审查工作树…", locale)}
                        </Button>
                      }
                    />
                  ))}
                </ul>
              ) : (
                <p role="status" className="py-3 text-sm text-muted-foreground">
                  {t("暂无工作树", locale)}
                </p>
              ))}
          </div>
          <DialogFooter className="flex-row flex-wrap justify-end">
            {confirmation && (
              <>
                <Button
                  ref={cancelConfirmation}
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={backToReview}
                >
                  {t("取消", locale)}
                </Button>
                <Button
                  size="sm"
                  variant={confirmingRemoval ? "destructive" : "default"}
                  disabled={pending || reviewBlocked || Boolean(confirmationBlock)}
                  onClick={() => apply(confirmation)}
                >
                  {t(confirmingRemoval ? removalLabel : "确认合并", locale)}
                </Button>
              </>
            )}
            {creating && (
              <>
                <Button size="sm" variant="outline" disabled={pending} onClick={backToList}>
                  {t("取消", locale)}
                </Button>
                <Button
                  form={labelId + "-create"}
                  type="submit"
                  size="sm"
                  disabled={pending || !baseCommit || !branch.trim()}
                >
                  {t("创建工作树", locale)}
                </Button>
              </>
            )}
            {selected && !confirmation && (
              <>
                {review && (
                  <>
                    <Button
                      ref={removeAction}
                      variant="ghost"
                      size="sm"
                      disabled={pending || reviewBlocked || Boolean(review.removeBlock)}
                      onClick={() => confirmAction("remove")}
                    >
                      {t("移除工作树…", locale)}
                    </Button>
                    <Button
                      ref={mergeAction}
                      variant="outline"
                      size="sm"
                      disabled={pending || reviewBlocked || Boolean(review.mergeBlock)}
                      onClick={() => confirmAction("merge")}
                    >
                      {t("合并到 {0}…", locale, [review.worktree.baseBranch])}
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  disabled={pending || Boolean(review?.unavailable)}
                  onClick={() => openWorktree(selected)}
                >
                  {t("打开聊天", locale)}
                </Button>
              </>
            )}
            {!selected && !creating && (
              <Button
                ref={close}
                size="sm"
                variant="outline"
                disabled={pending}
                focusableWhenDisabled
                onClick={() => changeOpen(false)}
              >
                {t("关闭", locale)}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function WorktreeArchiveDialog({ sessionId }: { sessionId: string }): JSX.Element {
  const locale = useLocale();
  const title = useAgentStore((state) => state.sessions.find(({ id }) => id === sessionId)?.title);
  const close = useAgentStore((state) => state.dismissWorktreeArchive);
  const [report, setReport] = useState<GitWorktreeRemainder>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState(0);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    void window.pi.sessionPreviewWorktreeArchive(sessionId).then(
      (next) => {
        if (active) setReport(next);
      },
      (cause: unknown) => {
        if (active) setError(String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, [sessionId, request]);
  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      await window.pi.sessionArchive(sessionId, true);
      close();
    } catch (cause) {
      setError(String(cause));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        data-worktree-archive
        showCloseButton={false}
        initialFocus={cancel}
        finalFocus={() =>
          document.querySelector<HTMLElement>(
            '[data-session-id="' + CSS.escape(sessionId) + '"]',
          ) ?? document.querySelector<HTMLElement>("[data-composer-editor]")
        }
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-3 p-4 sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>{t("归档工作树聊天", locale)}</DialogTitle>
          <DialogDescription>
            {t("归档「{0}」后，工作树中的文件和分支仍保留。", locale, [
              title ?? t("新会话", locale),
            ])}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain">
          {error ? (
            <p role="alert" className="text-sm wrap-anywhere text-destructive">
              {localizeError(error, locale)}
            </p>
          ) : report ? (
            <WorktreeRemainder report={report} />
          ) : (
            <p role="status" className="text-xs text-muted-foreground">
              {t("加载中…", locale)}
            </p>
          )}
        </div>
        <DialogFooter className="flex-row flex-wrap justify-end">
          <Button ref={cancel} size="sm" variant="outline" disabled={busy} onClick={close}>
            {t("取消", locale)}
          </Button>
          {error && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setError("");
                setReport(undefined);
                setRequest((value) => value + 1);
              }}
            >
              {t("重试", locale)}
            </Button>
          )}
          <Button
            size="sm"
            disabled={busy || !report || Boolean(error)}
            onClick={() => void confirm()}
          >
            {t("确认归档", locale)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
