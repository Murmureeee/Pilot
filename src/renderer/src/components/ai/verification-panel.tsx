// @env browser
import { cn } from "cn";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronRightIcon,
  PencilIcon,
  PlayIcon,
  RotateCcwIcon,
  SquareIcon,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import { CodeBlock, CodeBlockContent } from "@renderer/components/ui/code-block";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Input } from "@renderer/components/ui/input";
import { VERIFICATION_LABELS, VERIFICATION_STATUS_LABELS } from "@renderer/lib/constants";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import {
  selectPlanReview,
  selectProjectDirectory,
  selectWorkingDirectory,
  selectWorkspaceRun,
  useAgentStore,
} from "@renderer/stores/agent";
import { useReviewStore } from "@renderer/stores/review";
import { LOCALE_DETAILS, VERIFICATION_COMMAND_LIMIT } from "@shared/constants";
import {
  VERIFICATION_KINDS,
  type VerificationKind,
  type VerificationResult,
  type VerificationRun,
  type VerificationState,
} from "@shared/contract";

import { ProjectConfigDialog, ProjectConfigSource } from "./project-config-details";
import { VerificationSettingsDialog } from "./verification-settings-dialog";

function isRunning(run: VerificationRun): boolean {
  return run.status === "running" || run.status === "stopping";
}

function mergeRuns(current: VerificationRun[], incoming: VerificationRun[]): VerificationRun[] {
  const runs = new Map(current.map((run) => [run.runId, run]));
  for (const run of incoming) {
    if ((runs.get(run.runId)?.revision ?? -1) <= run.revision) runs.set(run.runId, run);
  }
  return [...runs.values()].sort((a, b) => b.startedAt - a.startedAt);
}

function VerificationStatusText({ run }: { run: VerificationRun }): JSX.Element {
  const locale = useLocale();
  return (
    <span
      data-verification-status={run.status}
      className={cn(
        "text-xs text-muted-foreground",
        run.status === "failed" && "text-destructive",
        (run.status === "success" || run.status === "running") && "text-success",
      )}
    >
      {t(VERIFICATION_STATUS_LABELS[run.status], locale)}
    </span>
  );
}

function VerificationOutput({
  output,
  active,
  unavailable,
}: {
  output: string;
  active: boolean;
  unavailable: boolean;
}): JSX.Element {
  const locale = useLocale();
  const viewport = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    if (active && output && follow.current && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight;
  }, [active, output]);
  return (
    <CodeBlock size="sm">
      <CodeBlockContent
        ref={viewport}
        wrap
        tabIndex={0}
        aria-label={t("输出", locale)}
        className="max-h-[min(36dvh,22rem)] min-h-24 overscroll-contain text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        data-verification-output
        onScroll={(event) => {
          const node = event.currentTarget;
          follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 20;
        }}
      >
        {output || t(unavailable ? "没有可读取的验证输出。" : "暂无输出", locale)}
      </CodeBlockContent>
    </CodeBlock>
  );
}

function VerificationDetails({
  result,
  visible,
  busy,
  pending,
  canRepair,
  readError,
  retryingRead,
  onRerun,
  onRepair,
  onRetryRead,
}: {
  result: VerificationResult;
  visible: boolean;
  busy: boolean;
  pending: boolean;
  canRepair: boolean;
  readError?: string;
  retryingRead: boolean;
  onRerun(): void;
  onRepair(): void;
  onRetryRead(): void;
}): JSX.Element {
  const locale = useLocale();
  const active = isRunning(result);
  const [now, setNow] = useState(Date.now);
  const [outputOpen, setOutputOpen] = useState<boolean>();
  const outputButton = useRef<HTMLButtonElement>(null);
  const restoreOutputFocus = useRef(false);
  const readFailed = Boolean(readError) || result.outputIssue === "read-failed";
  const saveFailed = result.outputIssue === "save-failed" || Boolean(result.saveError);
  const showOutput = outputOpen ?? (result.status !== "success" || readFailed || saveFailed);
  useLayoutEffect(() => {
    if (readFailed || !restoreOutputFocus.current) return;
    restoreOutputFocus.current = false;
    if (document.activeElement === document.body) outputButton.current?.focus();
  }, [readFailed]);
  useEffect(() => {
    if (!active || !visible) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [active, visible]);
  const duration = active ? Math.max(result.durationMs, now - result.startedAt) : result.durationMs;
  return (
    <div
      className="grid min-w-0 content-start gap-2.5"
      data-verification-detail={result.runId}
      data-verification-trigger={result.trigger}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">{t(VERIFICATION_LABELS[result.kind], locale)}</h3>
          <VerificationStatusText run={result} />
        </div>
        {!active && (
          <Button size="sm" variant="outline" disabled={pending || busy} onClick={onRerun}>
            <RotateCcwIcon data-icon="inline-start" />
            {t("重跑", locale)}
          </Button>
        )}
      </div>
      {result.trigger === "after-turn" && (
        <p className="text-xs text-muted-foreground">{t("回合后验证", locale)}</p>
      )}
      <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 text-xs">
        <div className="col-span-2 min-w-0">
          <dt className="text-muted-foreground">{t("工作目录", locale)}</dt>
          <dd className="font-mono wrap-anywhere" data-verification-cwd>
            {result.workingDirectory}
          </dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className="text-muted-foreground">{t("命令", locale)}</dt>
          <dd className="font-mono break-all whitespace-pre-wrap" data-verification-command>
            {result.command}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("退出码", locale)}</dt>
          <dd className="tabular-nums" data-verification-exit-code>
            {result.exitCode ?? "—"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("耗时", locale)}</dt>
          <dd className="tabular-nums" data-verification-duration={duration}>
            {t("{0} 秒", locale, [(duration / 1000).toFixed(2)])}
          </dd>
        </div>
        {result.task.title && (
          <div className="col-span-2 min-w-0">
            <dt className="text-muted-foreground">{t("所属任务", locale)}</dt>
            <dd className="truncate" title={result.task.title}>
              {result.task.title}
            </dd>
          </div>
        )}
      </dl>
      {result.status === "interrupted" && !result.error && (
        <p data-verification-interrupted className="text-xs text-muted-foreground">
          {t("验证进程在完成前中断。", locale)}
        </p>
      )}
      {saveFailed && (
        <p
          role="alert"
          data-verification-output-issue="save-failed"
          className="text-xs wrap-anywhere text-destructive"
        >
          {localizeError(result.saveError ?? "无法保存此验证结果。", locale)}
          {result.outputIssue === "save-failed" && result.outputIssueCode
            ? ` (${result.outputIssueCode})`
            : null}
        </p>
      )}
      {readFailed && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role="alert"
            data-verification-output-issue="read-failed"
            className="min-w-0 text-xs wrap-anywhere text-destructive"
          >
            {localizeError(readError ?? "无法读取此验证结果。", locale)}
            {result.outputIssue === "read-failed" && result.outputIssueCode
              ? ` (${result.outputIssueCode})`
              : null}
            {result.output && (
              <span className="block">{t("下方显示仍可读取的输出。", locale)}</span>
            )}
          </p>
          <Button
            variant="outline"
            size="xs"
            aria-disabled={retryingRead || undefined}
            aria-busy={retryingRead || undefined}
            onClick={(event) => {
              if (retryingRead) return;
              restoreOutputFocus.current = document.activeElement === event.currentTarget;
              onRetryRead();
            }}
          >
            {t("重新读取验证输出", locale)}
          </Button>
        </div>
      )}
      <Collapsible open={showOutput} onOpenChange={setOutputOpen}>
        <CollapsibleTrigger
          render={<Button ref={outputButton} size="sm" variant="ghost" className="group px-2" />}
        >
          <ChevronRightIcon data-icon="inline-start" className="group-aria-expanded:rotate-90" />
          {t("输出", locale)}
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          <VerificationOutput
            output={result.output}
            active={visible && showOutput}
            unavailable={readFailed}
          />
          {result.truncated && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("输出较长，已省略前段。", locale)}
            </p>
          )}
        </CollapsibleContent>
      </Collapsible>
      {result.error && (
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {localizeError(result.error, locale)}
        </p>
      )}
      {result.status === "failed" && (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          disabled={pending || !canRepair}
          onClick={onRepair}
        >
          <ArrowUpRightIcon data-icon="inline-start" />
          {t("交给 Agent 修复", locale)}
        </Button>
      )}
    </div>
  );
}

export function VerificationPanel({
  composerId,
  visible,
  onRepairStarted,
}: {
  composerId: string;
  visible: boolean;
  onRepairStarted(): void;
}): JSX.Element {
  const locale = useLocale();
  const projectDirectory = useAgentStore(selectProjectDirectory);
  const workingDirectory = useAgentStore(selectWorkingDirectory);
  const shell = useAgentStore((store) => store.settings?.commandShell);
  const canRepair = useAgentStore(
    (store) =>
      store.sessionId === composerId && !selectWorkspaceRun(store) && !selectPlanReview(store),
  );
  const [state, setState] = useState<VerificationState>();
  const [runs, setRuns] = useState<VerificationRun[]>([]);
  const [latest, setLatest] = useState<VerificationResult>();
  const [loaded, setLoaded] = useState<VerificationResult>();
  const target = useReviewStore((review) =>
    review.composerId === composerId ? review.verificationTarget : undefined,
  );
  const [selected, setSelected] = useState(target?.runId);
  const [appliedTarget, setAppliedTarget] = useState(target);
  const [kind, setKind] = useState<VerificationKind>("test");
  const [drafts, setDrafts] = useState<Partial<Record<VerificationKind, string>>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [readError, setReadError] = useState<{ runId: string; message: string }>();
  const [readRetry, setReadRetry] = useState(0);
  const [retryingRun, setRetryingRun] = useState<string>();
  const [configuring, setConfiguring] = useState(false);
  const [editingCommand, setEditingCommand] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [showProject, setShowProject] = useState(false);
  const configure = useRef<HTMLButtonElement>(null);
  const projectDetails = useRef<HTMLButtonElement>(null);
  const project = state?.project?.directory === projectDirectory ? state?.project : undefined;
  const command = drafts[kind] ?? state?.commands[kind] ?? "";
  const projectRevision =
    drafts[kind] === undefined && project?.commandSources?.includes(kind)
      ? project.configRevision
      : undefined;
  const activeRun = runs.find(isRunning);
  const busy = Boolean(activeRun);
  const newestRun = activeRun ?? runs[0];
  const selectedId = selected ?? newestRun?.runId;
  const failedRead = readError?.runId === selectedId ? readError?.message : undefined;
  const retryingRead = retryingRun !== undefined && retryingRun === selectedId;
  const selectedSummary = failedRead ? runs.find((run) => run.runId === selectedId) : undefined;
  const current = loaded?.runId === selectedId ? loaded : undefined;
  const result =
    latest && latest.runId === selectedId && latest.revision > (current?.revision ?? -1)
      ? latest
      : (current ?? (selectedSummary && { ...selectedSummary, output: "" }));

  if (target !== appliedTarget) {
    setAppliedTarget(target);
    if (target) {
      setError("");
      setSelected(target.runId);
    }
  }

  const receive = useCallback((next: VerificationResult): void => {
    const { output: _output, truncated: _truncated, ...run } = next;
    setRuns((items) => mergeRuns(items, [run]));
    setLatest((previous) =>
      previous?.runId === next.runId && previous.revision > next.revision ? previous : next,
    );
  }, []);

  useEffect(() => {
    return window.pi.onAgentEvent((event) => {
      if (event.type === "verification_updated" && event.result.sessionId === composerId)
        receive(event.result);
      if (
        (event.type === "snapshot" && event.snapshot.composerId === composerId) ||
        (event.type === "project_trust_resolved" && event.run.sessionId === composerId)
      )
        setRetry((value) => value + 1);
    });
  }, [composerId, receive]);

  useEffect(() => {
    let active = true;
    void window.pi.sessionVerification(composerId).then(
      (value) => {
        if (!active) return;
        setState(value);
        setRuns((items) => mergeRuns(items, value.runs));
      },
      (cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new execution context, opening the panel or retrying invalidates saved commands and run history.
  }, [composerId, projectDirectory, retry, shell, visible, workingDirectory]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    void window.pi.sessionVerificationRun(composerId, selectedId).then(
      (value) => {
        if (!active) return;
        setLoaded(value);
        setReadError(undefined);
        setRetryingRun(undefined);
      },
      (cause: unknown) => {
        if (!active) return;
        setReadError({
          runId: selectedId,
          message: cause instanceof Error ? cause.message : String(cause),
        });
        setRetryingRun(undefined);
      },
    );
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Reload the same run after a read retry or refresh of the session.
  }, [composerId, readRetry, retry, selectedId]);

  const retryRead = (): void => {
    if (!selectedId || retryingRead) return;
    setRetryingRun(selectedId);
    setReadRetry((value) => value + 1);
  };

  const perform = async (action: () => Promise<VerificationResult | void>): Promise<void> => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const next = await action();
      if (next) {
        receive(next);
        setSelected(next.runId);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      data-verification-panel
      className="@container min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
    >
      <div className="flex min-w-0 flex-col gap-3 p-3">
        {state?.workingDirectory && (
          <form
            className="grid gap-2 border-b border-border pb-3"
            onSubmit={(event) => {
              event.preventDefault();
              const directory = state.workingDirectory;
              if (directory && command.trim() && !busy) {
                void perform(() =>
                  window.pi.sessionStartVerification(composerId, {
                    workingDirectory: directory,
                    kind,
                    command,
                    projectRevision,
                  }),
                );
              }
            }}
          >
            <fieldset className="flex flex-wrap gap-1.5" aria-label={t("验证类型", locale)}>
              {VERIFICATION_KINDS.map((item) => (
                <Button
                  key={item}
                  type="button"
                  size="sm"
                  variant={item === kind ? "secondary" : "ghost"}
                  aria-pressed={item === kind}
                  onClick={() => setKind(item)}
                >
                  {t(VERIFICATION_LABELS[item], locale)}
                </Button>
              ))}
            </fieldset>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 basis-28 truncate text-xs" title={command}>
                {command || t("输入验证命令", locale)}
              </code>
              <IconButton
                label={t("编辑验证命令", locale)}
                aria-expanded={editingCommand}
                onClick={() => setEditingCommand(!editingCommand)}
              >
                <PencilIcon aria-hidden="true" />
              </IconButton>
              {activeRun ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={pending || activeRun.status === "stopping"}
                  onClick={() =>
                    void perform(() =>
                      window.pi.sessionStopVerification(composerId, activeRun.runId),
                    )
                  }
                >
                  <SquareIcon data-icon="inline-start" />
                  {t(activeRun.status === "stopping" ? "正在停止…" : "停止", locale)}
                </Button>
              ) : (
                <Button type="submit" size="sm" disabled={pending || !command.trim()}>
                  <PlayIcon data-icon="inline-start" />
                  {t("运行", locale)}
                </Button>
              )}
            </div>
            {editingCommand && (
              <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
                {t("命令", locale)}
                <Input
                  value={command}
                  onChange={(event) =>
                    setDrafts((values) => ({ ...values, [kind]: event.target.value }))
                  }
                  placeholder={t("输入验证命令", locale)}
                  maxLength={VERIFICATION_COMMAND_LIMIT}
                  className="font-mono text-sm"
                />
              </label>
            )}
            {projectRevision && <ProjectConfigSource />}
          </form>
        )}
        {state && !state.workingDirectory && (
          <p className="text-xs text-muted-foreground">{t("请先选择工作目录。", locale)}</p>
        )}
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="min-w-0 text-xs wrap-anywhere text-destructive">
              {localizeError(error, locale)}
            </p>
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setError("");
                setRetry((value) => value + 1);
              }}
            >
              {t("刷新验证记录", locale)}
            </Button>
          </div>
        )}
        {!state && !error && (
          <output className="block text-xs text-muted-foreground">{t("加载中…", locale)}</output>
        )}
        {state && runs.length === 0 && !selectedId && (
          <p className="text-xs text-muted-foreground">
            {t("运行验证后，结果会显示在这里。", locale)}
          </p>
        )}
        {(runs.length > 0 || selectedId) && (
          <div className="grid min-w-0 gap-3">
            {selectedId !== newestRun?.runId && (
              <Button
                size="sm"
                variant="ghost"
                className="justify-self-start"
                onClick={() => setSelected(undefined)}
              >
                {t(activeRun ? "查看当前运行" : "查看最新结果", locale)}
              </Button>
            )}
            {result ? (
              <VerificationDetails
                key={result.runId}
                result={result}
                visible={visible}
                busy={busy}
                pending={pending}
                canRepair={canRepair}
                readError={failedRead}
                retryingRead={retryingRead}
                onRetryRead={retryRead}
                onRerun={() =>
                  void perform(() => window.pi.sessionRerunVerification(composerId, result.runId))
                }
                onRepair={() =>
                  void perform(async () => {
                    await window.pi.sessionRepairVerification(composerId, result.runId, locale);
                    onRepairStarted();
                  })
                }
              />
            ) : failedRead ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p
                  role="alert"
                  data-verification-output-issue="read-failed"
                  className="min-w-0 text-xs wrap-anywhere text-destructive"
                >
                  {localizeError(failedRead, locale)}
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  aria-disabled={retryingRead || undefined}
                  onClick={retryRead}
                >
                  {t("重新读取验证输出", locale)}
                </Button>
              </div>
            ) : (
              !error && (
                <output className="block text-xs text-muted-foreground">
                  {t("加载中…", locale)}
                </output>
              )
            )}
            <Collapsible open={historyOpen} onOpenChange={setHistoryOpen}>
              <CollapsibleTrigger render={<Button size="sm" variant="ghost" className="group" />}>
                <ChevronRightIcon
                  data-icon="inline-start"
                  className="group-aria-expanded:rotate-90"
                />
                {t("验证记录", locale)}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul
                  aria-label={t("验证记录", locale)}
                  className="max-h-48 min-w-0 overflow-y-auto overscroll-contain rounded-lg border border-border/65"
                  data-verification-history
                >
                  {runs.map((run) => (
                    <li key={run.runId}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-current={run.runId === selectedId ? "true" : undefined}
                        onClick={() => {
                          setError("");
                          setSelected(run.runId);
                        }}
                        className="h-auto w-full min-w-0 items-start justify-start gap-2 px-2 py-1.5 text-left font-normal"
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span>{t(VERIFICATION_LABELS[run.kind], locale)}</span>
                          <VerificationStatusText run={run} />
                          <span className="truncate text-xs text-muted-foreground">
                            {new Date(run.startedAt).toLocaleString(
                              LOCALE_DETAILS[locale].htmlLang,
                              {
                                dateStyle: "short",
                                timeStyle: "medium",
                              },
                            )}
                          </span>
                        </span>
                        {run.runId === selectedId && (
                          <CheckIcon aria-hidden="true" className="mt-0.5" />
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          </div>
        )}
        {project && (
          <div
            className="grid min-w-0 gap-2 border-t border-border pt-2"
            data-after-turn-verification={project.afterTurn ? "enabled" : "disabled"}
          >
            <Collapsible>
              <CollapsibleTrigger render={<Button size="sm" variant="ghost" className="group" />}>
                <ChevronRightIcon
                  data-icon="inline-start"
                  className="group-aria-expanded:rotate-90"
                />
                {t("验证设置", locale)}
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 pt-2">
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <h3 className="text-sm font-medium">{t("回合后验证", locale)}</h3>
                    <p className="text-xs wrap-anywhere text-muted-foreground">
                      {project.afterTurn?.command ?? t("已停用", locale)}
                    </p>
                    {project.afterTurnSource === "project" && <ProjectConfigSource />}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      ref={configure}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setConfiguring(true)}
                    >
                      {t("配置回合后验证…", locale)}
                    </Button>
                    <Button
                      ref={projectDetails}
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowProject(true)}
                    >
                      {t("项目配置…", locale)}
                    </Button>
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>
            <ProjectConfigDialog
              composerId={composerId}
              open={showProject}
              onOpenChange={setShowProject}
              finalFocus={projectDetails}
            />
            {configuring && (
              <VerificationSettingsDialog
                key={project.directory}
                composerId={composerId}
                project={project}
                commands={state?.workingDirectory === project.directory ? state.commands : {}}
                defaultKind={kind}
                finalFocus={configure}
                onClose={() => setConfiguring(false)}
                onSaved={() => setRetry((value) => value + 1)}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
