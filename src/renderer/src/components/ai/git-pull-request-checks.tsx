// @env browser
import { cn } from "cn";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleMinusIcon,
  CircleXIcon,
  ClockIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useId, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { GitPullRequestChecks, GitPullRequestCheck } from "@shared/contract";

const CHECK_STATUS = {
  success: { label: "检查通过", icon: CheckIcon, tone: "text-emerald-700 dark:text-emerald-400" },
  failure: { label: "检查失败", icon: CircleXIcon, tone: "text-destructive" },
  running: {
    label: "检查运行中",
    icon: LoaderCircleIcon,
    tone: "text-emerald-700 dark:text-emerald-400",
  },
  pending: { label: "检查排队中", icon: ClockIcon, tone: "text-muted-foreground" },
  skipped: { label: "检查已跳过", icon: CircleMinusIcon, tone: "text-muted-foreground" },
  cancelled: { label: "检查已取消", icon: CircleMinusIcon, tone: "text-muted-foreground" },
  unknown: { label: "检查状态未知", icon: CircleMinusIcon, tone: "text-muted-foreground" },
} as const;
const EXTERNAL_LINK =
  "rounded-sm text-brand underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring";
const SUMMARY_PRIORITY = [
  "failure",
  "running",
  "pending",
  "unknown",
  "cancelled",
  "success",
  "skipped",
] as const;

function CheckRow({ check }: { check: GitPullRequestCheck }): JSX.Element {
  const locale = useLocale();
  const { icon: Icon, tone, label } = CHECK_STATUS[check.status];
  return (
    <li className="grid min-w-0 gap-0.5 border-t border-border/65 py-1.5">
      <div className={cn("flex min-w-0 items-start gap-1.5", tone)}>
        <Icon aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
        <div className="min-w-0">
          <p dir="auto" className="text-xs font-medium wrap-anywhere">
            {check.name}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(label, locale)}
            {check.workflow && (
              <>
                {" · "}
                <bdi>{check.workflow}</bdi>
              </>
            )}
          </p>
        </div>
      </div>
      {check.url && (
        <a
          href={check.url}
          target="_blank"
          rel="noreferrer"
          className={cn("w-fit pl-4.5 text-xs wrap-anywhere", EXTERNAL_LINK)}
        >
          {t("查看 {0} 的详情", locale, [check.name])}
        </a>
      )}
      {check.status === "failure" && !check.url && (
        <p className="pl-4.5 text-xs text-muted-foreground">
          {t("在 GitHub PR 中查看失败的检查。", locale)}
        </p>
      )}
    </li>
  );
}

export function GitPullRequestChecksPanel({ composerId }: { composerId: string }): JSX.Element {
  const locale = useLocale();
  const heading = useId();
  const [refresh, setRefresh] = useState(0);
  const [response, setResponse] = useState<
    { refresh: number; result: GitPullRequestChecks } | { refresh: number; error: string }
  >();
  useEffect(() => {
    let current = true;
    void window.pi.sessionGitPullRequestChecks(composerId).then(
      (result) => {
        if (current) setResponse({ refresh, result });
      },
      (cause: unknown) => {
        const error = cause instanceof Error ? cause.message : String(cause);
        if (current) setResponse({ refresh, error: error.split("\n")[0] ?? "" });
      },
    );
    return () => {
      current = false;
    };
  }, [composerId, refresh]);

  const visible = response?.refresh === refresh ? response : undefined;
  const result = visible && "result" in visible ? visible.result : undefined;
  const primaryStatus =
    result?.kind === "open"
      ? SUMMARY_PRIORITY.find((status) => result.checks.some((check) => check.status === status))
      : undefined;
  const summary = primaryStatus && CHECK_STATUS[primaryStatus];
  const SummaryIcon = summary ? summary.icon : null;
  return (
    <section
      aria-labelledby={heading}
      aria-busy={!visible}
      className="grid min-w-0 gap-1.5 border-b border-border/65 px-3 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h3 id={heading} className="text-xs font-medium">
          {t("PR 检查", locale)}
        </h3>
        <Button
          size="xs"
          variant="ghost"
          disabled={!visible}
          aria-label={t("刷新 PR 检查", locale)}
          onClick={() => setRefresh((value) => value + 1)}
        >
          <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
          {t("刷新", locale)}
        </Button>
      </div>
      {!visible && (
        <p role="status" className="text-xs text-muted-foreground">
          {t("正在读取 PR 检查…", locale)}
        </p>
      )}
      {visible && "error" in visible && (
        <p role="alert" className="text-xs wrap-anywhere text-destructive">
          {localizeError(visible.error, locale)}
        </p>
      )}
      {result?.kind === "unavailable" && (
        <p className="text-xs text-muted-foreground">
          {t("切换到有提交和 GitHub.com 推送远端的分支以查看 PR。", locale)}
        </p>
      )}
      {result?.kind === "none" && (
        <p role="status" className="text-xs wrap-anywhere text-muted-foreground">
          {t("分支 {0} 暂无打开的 PR。", locale, [result.branch])}
        </p>
      )}
      {result?.kind === "open" && (
        <>
          <a
            href={result.url}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "inline-flex w-fit max-w-full items-start gap-1.5 text-xs",
              EXTERNAL_LINK,
            )}
          >
            <span dir="auto" className="min-w-0 wrap-anywhere">
              #{result.number} {result.title}
            </span>
            <ExternalLinkIcon aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
          </a>
          <p className="text-xs wrap-anywhere text-muted-foreground">
            {t(result.draft ? "草稿 PR" : "打开的 PR", locale)}
            {" · "}
            <bdi>{result.branch}</bdi>
          </p>
          {!result.localHeadMatches && (
            <p className="text-xs text-muted-foreground">
              {t("以下是 GitHub 提交 {0} 的检查。当前本地提交不同。", locale, [
                result.remoteHead.slice(0, 12),
              ])}
            </p>
          )}
          {result.checks.length ? (
            <Collapsible defaultOpen={primaryStatus === "failure"}>
              <CollapsibleTrigger
                render={<Button size="xs" variant="ghost" className="group pl-0" />}
              >
                <ChevronRightIcon
                  data-icon="inline-start"
                  className="group-data-panel-open:rotate-90"
                  aria-hidden="true"
                />
                {t("查看 {0} 项检查", locale, [result.checks.length])}
              </CollapsibleTrigger>
              {summary && SummaryIcon && (
                <p className={cn("flex min-w-0 items-center gap-1.5 pb-1.5 text-xs", summary.tone)}>
                  <SummaryIcon className="size-3 shrink-0" aria-hidden="true" />
                  {t(summary.label, locale)}
                </p>
              )}
              <CollapsibleContent>
                <ul>
                  {result.checks.map((check, index) => (
                    <CheckRow key={check.name + ":" + index} check={check} />
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("GitHub 尚未报告检查结果。", locale)}
            </p>
          )}
        </>
      )}
    </section>
  );
}
