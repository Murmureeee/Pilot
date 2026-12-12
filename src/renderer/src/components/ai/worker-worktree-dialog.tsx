// @env browser
import { GitForkIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type RefObject,
} from "react";

import { Alert } from "@renderer/components/ui/alert";
import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@renderer/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { Textarea } from "@renderer/components/ui/textarea";
import { showFeedback } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { GitWorktreeOptions, SessionMeta } from "@shared/contract";
import {
  WORKER_ASSIGNMENT_LIMIT,
  type WorkerSessionPreview,
  type WorkerSessionRequest,
} from "@shared/workers";

import { GitWorktreeFields } from "./git-worktree-fields";
import { ResourceRow } from "./resource-row";

function WorkerWorktreeReview({
  preview,
  candidate,
}: {
  preview: WorkerSessionPreview;
  candidate?: SessionMeta;
}): JSX.Element {
  const locale = useLocale();
  const { worktree, conflictingSessions, blocked, request } = preview;
  return (
    <>
      {blocked && (
        <Alert data-testid="worker-worktree-conflict" variant="warning">
          {t(
            blocked === "branch-exists"
              ? "此分支已经存在。请选择新的任务分支名称。"
              : "此工作树已被其他会话占用。请选择其他工作会话。",
            locale,
          )}
          {conflictingSessions.length > 0 && (
            <ul aria-label={t("冲突的会话", locale)}>
              {conflictingSessions.map((session) => (
                <ResourceRow key={session.id} icon={<GitForkIcon />} name={session.title} />
              ))}
            </ul>
          )}
        </Alert>
      )}
      <dl className="grid min-w-0 gap-3 wrap-anywhere">
        {candidate && (
          <div>
            <dt className="text-xs text-muted-foreground">{t("工作会话", locale)}</dt>
            <dd>{candidate.title}</dd>
          </div>
        )}
        <div>
          <dt className="text-xs text-muted-foreground">{t("基准分支", locale)}</dt>
          <dd className="font-mono text-xs">
            {worktree.baseBranch}{" "}
            <span className="text-muted-foreground">{worktree.baseCommit.slice(0, 12)}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("任务分支名称", locale)}</dt>
          <dd className="font-mono text-xs">{worktree.branch}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("工作树目录", locale)}</dt>
          <dd data-testid="worker-worktree-directory" className="font-mono text-xs">
            {worktree.directory}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("任务分工", locale)}</dt>
          <dd className="whitespace-pre-wrap">{request.assignment}</dd>
        </div>
      </dl>
    </>
  );
}

function WorkerWorktreeForm({
  parentSessionId,
  operation: operationRef,
  onCancel,
  onConfirmed,
}: {
  parentSessionId: string;
  operation: RefObject<boolean>;
  onCancel(): void;
  onConfirmed(): void;
}): JSX.Element {
  const locale = useLocale();
  const fieldId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const assignmentField = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<WorkerSessionRequest["kind"]>("create");
  const [options, setOptions] = useState<GitWorktreeOptions>();
  const [candidates, setCandidates] = useState<SessionMeta[]>();
  const [base, setBase] = useState<string | null>(null);
  const [branch, setBranch] = useState("");
  const [candidateId, setCandidateId] = useState<string | null>(null);
  const [assignment, setAssignment] = useState("");
  const [preview, setPreview] = useState<WorkerSessionPreview>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [loadVersion, setLoadVersion] = useState(0);

  useEffect(() => {
    let active = true;
    const load = async (): Promise<void> => {
      try {
        if (mode === "create") {
          const next = await window.pi.sessionGitWorktrees(parentSessionId);
          if (!active) return;
          setOptions(next);
          const defaultBase =
            next.branches.find(({ name }) => name === next.currentBranch) ?? next.branches[0];
          setBase((selected) =>
            next.branches.some(({ name }) => name === selected)
              ? selected
              : (defaultBase?.name ?? null),
          );
          setBranch((selected) => selected || next.defaultBranchName);
        } else {
          const next = await window.pi.sessionWorkerCandidates(parentSessionId);
          if (!active) return;
          setCandidates(next);
          setCandidateId((selected) => (next.some(({ id }) => id === selected) ? selected : null));
        }
      } catch (reason) {
        if (active) setLoadError(String(reason));
      }
    };
    void load();
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Rechecking must read the latest worker and worktree candidates.
  }, [loadVersion, mode, parentSessionId]);

  useLayoutEffect(() => {
    if (!preview) return;
    if (body.current) body.current.scrollTop = 0;
    heading.current?.focus();
  }, [preview]);

  const changeMode = (value: string): void => {
    if (value !== "create" && value !== "attach") return;
    setMode(value);
    setLoadError("");
    setError("");
  };

  const reload = (): void => {
    setOptions(undefined);
    setCandidates(undefined);
    setLoadError("");
    setError("");
    setLoadVersion((version) => version + 1);
  };

  const baseCommit = options?.branches.find(({ name }) => name === base)?.commit;
  const candidate = candidates?.find(({ id }) => id === candidateId);
  const taskAssignment = assignment.trim();
  const taskBranch = branch.trim();
  let request: WorkerSessionRequest | undefined;
  if (mode === "create" && base && baseCommit && taskBranch) {
    request = {
      kind: "create",
      assignment: taskAssignment,
      worktree: { baseBranch: base, baseCommit, branch: taskBranch },
    };
  } else if (mode === "attach" && candidate) {
    request = { kind: "attach", assignment: taskAssignment, workerSessionId: candidate.id };
  }

  const perform = async (action: () => Promise<void>): Promise<void> => {
    if (operationRef.current) return;
    operationRef.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setPreview(undefined);
      setError(String(reason));
    } finally {
      operationRef.current = false;
      setPending(false);
    }
  };

  const confirm = (): void => {
    if (!preview || preview.blocked) return;
    void perform(async () => {
      await window.pi.sessionConfirmWorker(parentSessionId, preview.token);
      showFeedback(mode === "create" ? "工作会话已创建。" : "工作会话已关联。");
      onConfirmed();
    });
  };

  const back = (): void => {
    setPreview(undefined);
    requestAnimationFrame(() => assignmentField.current?.focus());
  };

  const loading = mode === "create" ? !options : !candidates;
  return (
    <>
      <DialogHeader className="pe-0!">
        <DialogTitle ref={heading} tabIndex={-1} className="focus:outline-none">
          {t(preview ? "确认工作会话" : "添加工作会话", locale)}
        </DialogTitle>
        <DialogDescription>{t("为当前任务分配独立工作树中的工作会话。", locale)}</DialogDescription>
      </DialogHeader>
      <div
        ref={body}
        className="grid min-h-0 min-w-0 content-start gap-3 overflow-y-auto overscroll-contain p-0.5"
      >
        {(pending || (loading && !loadError)) && (
          <output className="block text-xs text-muted-foreground">
            {t("正在处理工作树…", locale)}
          </output>
        )}
        {(error || loadError) && (
          <div className="grid gap-2">
            <Alert variant="destructive" className="wrap-anywhere whitespace-pre-wrap">
              {localizeError(error || loadError, locale)}
            </Alert>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-fit"
              onClick={reload}
              disabled={pending}
            >
              {t("刷新", locale)}
            </Button>
          </div>
        )}
        {preview ? (
          <WorkerWorktreeReview preview={preview} candidate={candidate} />
        ) : (
          <form
            id={fieldId}
            className="grid min-w-0 gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!request?.assignment || loadError) return;
              const next = request;
              void perform(async () =>
                setPreview(await window.pi.sessionPreviewWorker(parentSessionId, next)),
              );
            }}
          >
            <RadioGroup
              aria-label={t("添加工作会话", locale)}
              className="flex flex-wrap"
              value={mode}
              onValueChange={changeMode}
              disabled={pending}
            >
              <label className="flex items-center gap-2">
                <RadioGroupItem data-testid="worker-worktree-mode-create" value="create" />
                {t("创建工作树", locale)}
              </label>
              <label className="flex items-center gap-2">
                <RadioGroupItem data-testid="worker-worktree-mode-associate" value="attach" />
                {t("关联已有工作会话", locale)}
              </label>
            </RadioGroup>
            {mode === "create" &&
              options &&
              (options.branches.length > 0 ? (
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <GitWorktreeFields
                    options={options}
                    base={base}
                    branch={branch}
                    onBaseChange={setBase}
                    onBranchChange={setBranch}
                    disabled={pending}
                    baseTestId="worker-worktree-base"
                    branchTestId="worker-worktree-branch"
                  />
                </div>
              ) : (
                <output className="block">{t("请先在原项目创建一次提交。", locale)}</output>
              ))}
            {mode === "attach" &&
              candidates &&
              (candidates.length > 0 ? (
                <div className="grid min-w-0 gap-1">
                  <span id={fieldId + "-candidate"}>{t("工作会话", locale)}</span>
                  <Select value={candidateId} onValueChange={setCandidateId} disabled={pending}>
                    <SelectTrigger
                      data-testid="worker-worktree-candidate"
                      aria-labelledby={fieldId + "-candidate"}
                      className="w-full min-w-0"
                    >
                      <SelectValue placeholder={t("选择工作会话", locale)} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {candidates.map(({ id, title, worktree }) => (
                          <SelectItem key={id} value={id}>
                            {worktree ? `${title} · ${worktree.branch}` : title}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <output className="block text-muted-foreground">
                  {t("此项目没有可关联的工作会话。", locale)}
                </output>
              ))}
            <label className="grid min-w-0 gap-1">
              {t("任务分工", locale)}
              <Textarea
                ref={assignmentField}
                data-testid="worker-worktree-assignment"
                aria-describedby={mode === "create" ? fieldId + "-draft-note" : undefined}
                value={assignment}
                maxLength={WORKER_ASSIGNMENT_LIMIT}
                disabled={pending}
                className="max-h-36"
                onChange={(event) => setAssignment(event.target.value)}
              />
            </label>
            {mode === "create" && (
              <p id={fieldId + "-draft-note"} className="text-xs text-muted-foreground">
                {t("分工将保存为新会话的草稿。", locale)}
              </p>
            )}
          </form>
        )}
      </div>
      <DialogFooter className="flex-row flex-wrap justify-end">
        <Button
          data-testid="worker-worktree-cancel"
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={onCancel}
        >
          {t("取消", locale)}
        </Button>
        {preview ? (
          <>
            <Button
              data-testid="worker-worktree-back"
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={back}
            >
              {t("返回编辑", locale)}
            </Button>
            <Button
              data-testid="worker-worktree-submit"
              size="sm"
              disabled={pending || Boolean(preview.blocked)}
              onClick={confirm}
            >
              {t(mode === "create" ? "创建工作会话" : "关联工作会话", locale)}
            </Button>
          </>
        ) : (
          <Button
            data-testid="worker-worktree-preview"
            form={fieldId}
            type="submit"
            size="sm"
            disabled={pending || Boolean(loadError) || !request?.assignment}
          >
            {t("预览", locale)}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

export function WorkerWorktreeDialog({
  parentSessionId,
  open,
  onOpenChange,
  onChanged,
  returnFocus,
}: {
  parentSessionId: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  onChanged(): void;
  returnFocus?: () => HTMLElement | null;
}): JSX.Element {
  const operation = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next && operation.current) details.cancel();
        else onOpenChange(next);
      }}
    >
      <DialogContent
        data-testid="worker-worktree-dialog"
        layout="scrollable"
        className="sm:max-w-xl"
        finalFocus={returnFocus}
        showCloseButton={false}
      >
        <WorkerWorktreeForm
          key={parentSessionId}
          parentSessionId={parentSessionId}
          operation={operation}
          onCancel={() => onOpenChange(false)}
          onConfirmed={() => {
            onOpenChange(false);
            onChanged();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
