// @env browser
import { FileUpIcon, FolderOpenIcon } from "lucide-react";
import { useEffect, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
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
} from "@renderer/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@renderer/components/ui/select";
import { showFeedbackError } from "@renderer/lib/feedback";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import { useAgentStore } from "@renderer/stores/agent";
import { LOCALE_DETAILS } from "@shared/constants";
import type {
  SessionImportEntry,
  SessionImportPreview,
  SessionImportResult,
} from "@shared/session-import";

import { SettingsGroup } from "./SettingsGroup";

const ENTRY_STATUS: Record<SessionImportEntry["status"], string> = {
  ready: "可导入",
  imported: "已导入",
  unsupported: "无法识别的会话格式",
  malformed: "会话文件已损坏",
  empty: "没有可导入的文字",
  unavailable: "无法读取会话文件",
};

const RESULT_STATUS: Record<SessionImportResult["status"], string> = {
  imported: "导入成功",
  duplicate: "已导入",
  skipped: "已跳过",
  failed: "导入失败",
};

const RESULT_REASON: Record<NonNullable<SessionImportResult["reason"]>, string> = {
  changed: "源文件已更改，请重新预览。",
  project: "项目目录不可用，请重新选择归属。",
  write: "无法保存聊天，请重试。",
  unavailable: "来源不可用，请重新选择。",
};

function ProjectChoice({
  label,
  projects,
  project,
  allowDefault,
  disabled,
  onChange,
  onPick,
}: {
  label: string;
  projects: readonly string[];
  project: string | null | undefined;
  allowDefault?: boolean;
  disabled: boolean;
  onChange(project: string | null | undefined): void;
  onPick(): Promise<void>;
}): JSX.Element {
  const locale = useLocale();
  const value = project === undefined ? "default" : project === null ? "standalone" : project;
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next === "choose") void onPick();
        else if (next)
          onChange(next === "default" ? undefined : next === "standalone" ? null : next);
      }}
    >
      <SelectTrigger aria-label={label} className="w-full min-w-0" size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {allowDefault && <SelectItem value="default">{t("使用本批默认项目", locale)}</SelectItem>}
        <SelectItem value="standalone">{t("未关联项目", locale)}</SelectItem>
        {projects.map((path) => (
          <SelectItem
            key={path}
            value={path}
            className="min-w-0 [&_span]:shrink [&_span]:wrap-anywhere [&_span]:whitespace-normal"
          >
            {path}
          </SelectItem>
        ))}
        <SelectItem value="choose">{t("选择项目文件夹…", locale)}</SelectItem>
      </SelectContent>
    </Select>
  );
}

function EntryMetadata({ entry }: { entry: SessionImportEntry }): JSX.Element {
  const locale = useLocale();
  const date =
    entry.timestamp === undefined
      ? null
      : new Intl.DateTimeFormat(LOCALE_DETAILS[locale].htmlLang, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(entry.timestamp);
  return (
    <div className="grid min-w-0 gap-1 text-xs wrap-anywhere text-muted-foreground">
      <p className="flex flex-wrap gap-x-2 gap-y-0.5">
        {entry.source && <span>{entry.source === "codex" ? "Codex" : "Claude Code"}</span>}
        {date && <span>{date}</span>}
        {entry.messageCount !== undefined && (
          <span>{t("{0} 条消息", locale, [entry.messageCount])}</span>
        )}
      </p>
      <p className="font-mono">{entry.path}</p>
      {entry.workingDirectory && (
        <p>
          {t("原项目路径", locale)} <code>{entry.workingDirectory}</code>
        </p>
      )}
      {Boolean(entry.omittedAttachments || entry.omittedTools) && (
        <p>
          {t("省略 {0} 个附件和 {1} 条工具记录", locale, [
            entry.omittedAttachments ?? 0,
            entry.omittedTools ?? 0,
          ])}
        </p>
      )}
      {entry.excerpt && (
        <Collapsible>
          <CollapsibleTrigger render={<Button size="xs" variant="ghost" />}>
            {t("查看节选", locale)}
          </CollapsibleTrigger>
          <CollapsibleContent className="rounded-md bg-muted/50 px-2 py-1.5 whitespace-pre-wrap">
            {entry.excerpt}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

export function SessionImportSettings(): JSX.Element {
  const locale = useLocale();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const resultSummary = useRef<HTMLOutputElement>(null);
  const mounted = useRef(false);
  const token = useRef<string | null>(null);
  const [mode, setMode] = useState<"files" | "folder">("files");
  const [preview, setPreview] = useState<SessionImportPreview | null>(null);
  const [pending, setPending] = useState<"preview" | "project" | "apply" | "open" | null>(null);
  const [defaultProject, setDefaultProject] = useState<string | null>(null);
  const [projects, setProjects] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [assignments, setAssignments] = useState<Map<string, string | null>>(new Map());
  const [results, setResults] = useState<SessionImportResult[] | null>(null);
  const [retryIds, setRetryIds] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string>();
  const showingResults = results !== null && retryIds === null;
  const visibleEntries = preview?.entries.filter(({ id }) => !retryIds || retryIds.has(id)) ?? [];
  const ready = visibleEntries.filter(({ status }) => status === "ready");
  const entries = new Map(preview?.entries.map((entry) => [entry.id, entry]));
  const canRetry = results?.some(
    ({ status, reason }) => status === "failed" && (reason === "project" || reason === "write"),
  );
  const needsReselect = results?.some(
    ({ reason }) => reason === "changed" || reason === "unavailable",
  );
  const counts = { imported: 0, duplicate: 0, skipped: 0, failed: 0 };
  for (const result of results ?? []) counts[result.status]++;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (token.current) void window.pi.cancelSessionImport(token.current).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (showingResults) resultSummary.current?.focus({ preventScroll: true });
    else if (retryIds) closeButton.current?.focus({ preventScroll: true });
  }, [showingResults, retryIds]);

  async function start(nextMode: "files" | "folder"): Promise<void> {
    if (pending) return;
    setPending("preview");
    setError(undefined);
    try {
      const incoming = await window.pi.previewSessionImport(nextMode);
      if (!incoming) return;
      if (!mounted.current) {
        await window.pi.cancelSessionImport(incoming.id);
        return;
      }
      const previous = token.current;
      token.current = incoming.id;
      setMode(nextMode);
      setPreview(incoming);
      setProjects(incoming.projects);
      setDefaultProject(null);
      setAssignments(new Map());
      setSelected(
        new Set(incoming.entries.filter(({ status }) => status === "ready").map(({ id }) => id)),
      );
      setResults(null);
      setRetryIds(null);
      if (previous && previous !== incoming.id) await window.pi.cancelSessionImport(previous);
    } catch (cause) {
      if (preview) setError(cause instanceof Error ? cause.message : String(cause));
      else showFeedbackError("无法预览旧会话。", cause);
    } finally {
      if (mounted.current) setPending(null);
    }
  }

  function close(): void {
    const previous = token.current;
    token.current = null;
    setPreview(null);
    setResults(null);
    setRetryIds(null);
    setError(undefined);
    if (previous)
      void window.pi
        .cancelSessionImport(previous)
        .catch((cause: unknown) => showFeedbackError("操作失败，请重试。", cause));
  }

  function assign(id: string, project: string | null | undefined): void {
    setAssignments((previous) => {
      const next = new Map(previous);
      if (project === undefined) next.delete(id);
      else next.set(id, project);
      return next;
    });
  }

  async function pickProject(id?: string): Promise<void> {
    if (pending) return;
    setPending("project");
    setError(undefined);
    try {
      const project = await window.pi.pickSessionImportProject();
      if (!project || !mounted.current) return;
      setProjects((previous) => (previous.includes(project) ? previous : [...previous, project]));
      if (id === undefined) setDefaultProject(project);
      else assign(id, project);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (mounted.current) setPending(null);
    }
  }

  async function apply(): Promise<void> {
    if (pending || !preview || !selected.size) return;
    setPending("apply");
    setError(undefined);
    try {
      const imported = await window.pi.applySessionImport(
        preview.id,
        defaultProject,
        [...selected].map((id) => ({ id, project: assignments.get(id) })),
      );
      if (!mounted.current) return;
      const previous = new Map(results?.map((item) => [item.id, item]));
      const current = new Map(imported.map((item) => [item.id, item]));
      setResults(
        preview.entries.map(
          ({ id, status }) =>
            current.get(id) ??
            previous.get(id) ?? { id, status: status === "imported" ? "duplicate" : "skipped" },
        ),
      );
      setRetryIds(null);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (mounted.current) setPending(null);
    }
  }

  function retryFailed(): void {
    const ids = new Set(
      results
        ?.filter(
          ({ status, reason }) =>
            status === "failed" && (reason === "project" || reason === "write"),
        )
        .map(({ id }) => id),
    );
    setRetryIds(ids);
    setSelected(ids);
    setError(undefined);
  }

  function backOrClose(): void {
    if (retryIds) {
      setRetryIds(null);
      setError(undefined);
    } else close();
  }

  async function openChat(id: string): Promise<void> {
    if (pending) return;
    setPending("open");
    const store = useAgentStore.getState();
    if (
      await store.loadSession(id, true, true, {
        title: "无法打开聊天。",
        unavailable: "聊天已不可用。",
      })
    ) {
      close();
      store.setView("chat");
    }
    if (mounted.current) setPending(null);
  }

  return (
    <SettingsGroup
      id="settings-session-import"
      searchTarget="导入旧会话"
      title={t("导入旧会话", locale)}
      description={t("从 Codex 或 Claude Code 的本地文件导入文本聊天。", locale)}
    >
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={pending !== null}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            void start("files");
          }}
        >
          <FileUpIcon data-icon="inline-start" aria-hidden="true" />
          {t("选择会话文件…", locale)}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={pending !== null}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            void start("folder");
          }}
        >
          <FolderOpenIcon data-icon="inline-start" aria-hidden="true" />
          {t("选择文件夹…", locale)}
        </Button>
      </div>
      <Dialog
        open={preview !== null}
        disablePointerDismissal
        onOpenChange={(open) => {
          if (!open && !pending) backOrClose();
        }}
      >
        <DialogContent
          layout="scrollable"
          showCloseButton={false}
          initialFocus={closeButton}
          finalFocus={trigger}
          className="grid-rows-[auto_minmax(0,1fr)_auto] gap-3 sm:max-w-2xl"
          aria-busy={pending === "apply"}
        >
          <DialogHeader>
            <DialogTitle>{t(showingResults ? "导入结果" : "预览导入会话", locale)}</DialogTitle>
            <DialogDescription>
              {t(
                showingResults
                  ? "可以打开已保存的聊天，或重试失败项。"
                  : "核对文本、来源和项目归属，然后选择要导入的会话。",
                locale,
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="grid min-h-0 min-w-0 content-start gap-3 overflow-auto overscroll-contain p-1">
            {showingResults ? (
              <>
                <output
                  ref={resultSummary}
                  tabIndex={-1}
                  className="text-sm focus-visible:ring-2 focus-visible:ring-ring"
                  data-session-import-summary
                >
                  {t("成功 {0}，已导入 {1}，跳过 {2}，失败 {3}", locale, [
                    counts.imported,
                    counts.duplicate,
                    counts.skipped,
                    counts.failed,
                  ])}
                </output>
                <ul className="grid divide-y rounded-md border px-2">
                  {results.map(({ id, status, reason, sessionId }) => {
                    const entry = entries.get(id);
                    return (
                      <li
                        key={id}
                        data-session-import-result={status}
                        className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 py-2"
                      >
                        <div className="min-w-0 flex-1 basis-40 text-sm wrap-anywhere">
                          <p className="font-medium">{entry?.title ?? entry?.path}</p>
                          <p
                            className={
                              status === "failed" ? "text-destructive" : "text-muted-foreground"
                            }
                          >
                            {t(RESULT_STATUS[status], locale)}
                          </p>
                          {reason && <p className="text-xs">{t(RESULT_REASON[reason], locale)}</p>}
                        </div>
                        {sessionId && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={pending !== null}
                            onClick={() => void openChat(sessionId)}
                          >
                            {t("打开聊天", locale)}
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <>
                {ready.length > 0 && (
                  <div className="grid gap-1">
                    <p className="text-sm font-medium">{t("本批默认项目", locale)}</p>
                    <ProjectChoice
                      label={t("本批默认项目", locale)}
                      projects={projects}
                      project={defaultProject}
                      disabled={pending !== null}
                      onChange={(project) => setDefaultProject(project ?? null)}
                      onPick={() => pickProject()}
                    />
                  </div>
                )}
                {visibleEntries.length ? (
                  <ul className="grid min-w-0 divide-y rounded-md border px-2">
                    {visibleEntries.map((entry) => (
                      <li
                        key={entry.id}
                        data-session-import-entry={entry.status}
                        className="grid min-w-0 gap-1.5 py-2"
                      >
                        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-2 gap-y-1">
                          <label className="flex min-w-0 flex-1 items-start gap-2 text-sm font-medium wrap-anywhere">
                            {entry.status === "ready" && (
                              <input
                                type="checkbox"
                                className="mt-0.5 size-4 shrink-0 accent-brand"
                                checked={selected.has(entry.id)}
                                disabled={pending !== null}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  setSelected((previous) => {
                                    const next = new Set(previous);
                                    if (checked) next.add(entry.id);
                                    else next.delete(entry.id);
                                    return next;
                                  });
                                }}
                              />
                            )}
                            {entry.title ?? entry.path}
                          </label>
                          <span className="text-xs text-muted-foreground">
                            {t(ENTRY_STATUS[entry.status], locale)}
                          </span>
                        </div>
                        <EntryMetadata entry={entry} />
                        {selected.has(entry.id) && (
                          <div className="grid gap-1 sm:max-w-xs">
                            <p className="text-xs font-medium">{t("导入到项目", locale)}</p>
                            <ProjectChoice
                              label={t("导入到项目", locale)}
                              projects={projects}
                              project={assignments.get(entry.id)}
                              allowDefault
                              disabled={pending !== null}
                              onChange={(project) => assign(entry.id, project)}
                              onPick={() => pickProject(entry.id)}
                            />
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">{t("未找到会话文件。", locale)}</p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-xs wrap-anywhere text-destructive">
                {localizeError(error, locale)}
              </p>
            )}
          </div>
          <DialogFooter className="flex-wrap">
            <Button
              ref={closeButton}
              variant="outline"
              size="sm"
              disabled={pending !== null}
              onClick={backOrClose}
            >
              {t(showingResults ? "关闭" : "取消", locale)}
            </Button>
            {showingResults ? (
              <>
                {needsReselect && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending !== null}
                    onClick={() => void start(mode)}
                  >
                    {t("重新选择来源", locale)}
                  </Button>
                )}
                {canRetry && (
                  <Button size="sm" disabled={pending !== null} onClick={retryFailed}>
                    {t("重试失败项", locale)}
                  </Button>
                )}
              </>
            ) : (
              <Button
                size="sm"
                disabled={!selected.size || pending !== null}
                onClick={() => void apply()}
              >
                {t(pending === "apply" ? "正在导入…" : "导入所选", locale)}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsGroup>
  );
}
