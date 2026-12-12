// @env browser
import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/components/ui/dialog";
import { Input } from "@renderer/components/ui/input";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { GitComparisonOptions, GitComparisonRequest } from "@shared/contract";

export function GitComparisonDialog({
  composerId,
  workingDirectory,
  kind,
  finalFocus,
  onCancel,
  onCompare,
}: {
  composerId: string;
  workingDirectory: string;
  kind: GitComparisonRequest["kind"];
  finalFocus(): HTMLElement | null;
  onCancel(): void;
  onCompare(request: GitComparisonRequest): void;
}): JSX.Element {
  const locale = useLocale();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  function moveOption(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = Array.from(
      list.current?.querySelectorAll<HTMLButtonElement>("[data-git-comparison-option]") ?? [],
    );
    const current = buttons.indexOf(event.currentTarget);
    if (current < 0) return;
    event.preventDefault();
    const next = current + (event.key === "ArrowDown" ? 1 : -1);
    (next < 0 ? input.current : buttons[next])?.focus();
  }
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ options?: GitComparisonOptions; error?: string }>();
  useEffect(() => {
    let disposed = false;
    void window.pi.sessionGitComparisonOptions(composerId).then(
      (options) => {
        if (!disposed) setResult({ options });
      },
      (reason: unknown) => {
        if (!disposed)
          setResult({ error: reason instanceof Error ? reason.message : String(reason) });
      },
    );
    return () => {
      disposed = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A project change or explicit retry invalidates choices, even for the same composer.
  }, [composerId, workingDirectory, attempt]);

  const search = query.trim().toLowerCase();
  const branches = result?.options?.branches.filter(({ name }) =>
    name.toLowerCase().includes(search),
  );
  const commits = result?.options?.commits.filter(
    ({ id, subject }) => id.startsWith(search) || subject.toLowerCase().includes(search),
  );
  const exactId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(search) ? search : undefined;
  const isBranch = kind === "branch";
  const label = t(isBranch ? "筛选基准分支" : "查找提交", locale);
  const showExactCommit = !isBranch && exactId && !commits?.some(({ id }) => id === exactId);
  const hasResults = isBranch ? branches?.length : commits?.length || showExactCommit;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent
        layout="scrollable"
        initialFocus={input}
        finalFocus={finalFocus}
        closeLabel={t("关闭", locale)}
      >
        <DialogHeader>
          <DialogTitle>{t(isBranch ? "选择基准分支" : "选择要查看的提交", locale)}</DialogTitle>
          <DialogDescription>
            {t(
              isBranch
                ? "查看当前分支自共同祖先以来的改动。"
                : "可选当前 HEAD 可达的最近 100 条提交，或输入完整提交哈希。",
              locale,
            )}
          </DialogDescription>
          <p className="truncate text-xs text-muted-foreground" title={workingDirectory}>
            {t("工作树 {0}", locale, [workingDirectory])}
          </p>
          <Input
            ref={input}
            type="search"
            aria-label={label}
            placeholder={label}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                list.current
                  ?.querySelector<HTMLButtonElement>("[data-git-comparison-option]")
                  ?.focus();
              }
              if (event.key === "Enter" && !isBranch && exactId && result?.options) {
                event.preventDefault();
                onCompare({ kind: "commit", id: exactId });
              }
            }}
          />
        </DialogHeader>
        <div ref={list} className="min-h-0 scrollbar-thin space-y-1 overflow-y-auto">
          {result?.error ? (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-destructive">
                {localizeError(result.error, locale)}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setResult(undefined);
                  setAttempt((previous) => previous + 1);
                  input.current?.focus();
                }}
              >
                {t("重试", locale)}
              </Button>
            </div>
          ) : !result?.options ? (
            <output className="block text-sm text-muted-foreground">{t("加载中…", locale)}</output>
          ) : !hasResults ? (
            <output className="block text-sm text-muted-foreground">
              {t(
                search ? "没有匹配的比较对象" : isBranch ? "暂无可比较的分支" : "暂无提交",
                locale,
              )}
            </output>
          ) : isBranch ? (
            (["local", "remote"] as const).map((source) => {
              const items = branches?.filter((branch) => branch.kind === source);
              if (!items?.length) return null;
              return (
                <section
                  key={source}
                  aria-label={t(source === "local" ? "本地分支" : "远端跟踪分支", locale)}
                >
                  <h3 className="px-2 py-1 text-xs text-muted-foreground">
                    {t(source === "local" ? "本地分支" : "远端跟踪分支", locale)}
                  </h3>
                  <ul>
                    {items.map(({ ref, name }) => (
                      <li key={ref}>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="w-full min-w-0 justify-start"
                          data-git-comparison-option
                          onKeyDown={moveOption}
                          title={name}
                          onClick={() => onCompare({ kind: "branch", ref })}
                        >
                          <bdi className="truncate">{name}</bdi>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          ) : (
            <ul>
              {commits?.map(({ id, subject }) => (
                <li key={id}>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full min-w-0 justify-start"
                    data-git-comparison-option
                    onKeyDown={moveOption}
                    title={id + " " + subject}
                    onClick={() => onCompare({ kind: "commit", id })}
                  >
                    <code className="shrink-0 text-muted-foreground">{id.slice(0, 10)}</code>
                    <bdi className="truncate">{subject}</bdi>
                  </Button>
                </li>
              ))}
              {showExactCommit && (
                <li>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full min-w-0 justify-start"
                    data-git-comparison-option
                    onKeyDown={moveOption}
                    title={exactId}
                    onClick={() => onCompare({ kind: "commit", id: exactId })}
                  >
                    <span>{t("查看提交", locale)}</span>
                    <code className="truncate text-muted-foreground">{exactId}</code>
                  </Button>
                </li>
              )}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {t("取消", locale)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
