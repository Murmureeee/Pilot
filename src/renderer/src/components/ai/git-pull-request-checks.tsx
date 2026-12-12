// @env browser
import { cn } from "cn";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleMinusIcon,
  CircleXIcon,
  ClockIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@renderer/components/ui/dialog";
import { IconButton } from "@renderer/components/ui/icon-button";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { GitPullRequestChecks, GitPullRequestCheck } from "@shared/contract";

const CHECK_STATUS = {
  success: { label: "检查通过", icon: CheckIcon, tone: "text-success" },
  failure: { label: "检查失败", icon: CircleXIcon, tone: "text-destructive" },
  running: {
    label: "检查运行中",
    icon: LoaderCircleIcon,
    tone: "text-success",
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

export function GitPullRequestChecksButton({
  composerId,
  requestKey,
}: {
  composerId: string;
  requestKey: string;
}): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = t("PR 检查", locale);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <IconButton ref={trigger} label={label} className="rounded-full" data-git-pr-checks>
            <EllipsisIcon aria-hidden="true" />
          </IconButton>
        }
      />
      <DialogContent finalFocus={trigger} className="max-w-md">
        <DialogTitle>{label}</DialogTitle>
        {open && <GitPullRequestChecksPanel key={requestKey} composerId={composerId} />}
      </DialogContent>
    </Dialog>
  );
}

function GitPullRequestChecksPanel({ composerId }: { composerId: string }): JSX.Element {
  const locale = useLocale();
  const heading = useId();
  const [refresh, setRefresh] = useState(0);
  const [expanded, setExpanded] = useState<boolean>();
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

  const loading = response?.refresh !== refresh;
  const result = response && "result" in response ? response.result : undefined;
  const error = response && "error" in response ? response.error : "";
  const primaryStatus =
    result?.kind === "open"
      ? SUMMARY_PRIORITY.find((status) => result.checks.some((check) => check.status === status))
      : undefined;
  const summary = primaryStatus && CHECK_STATUS[primaryStatus];
  const SummaryIcon = summary ? summary.icon : null;
  return (
    <section aria-labelledby={heading} aria-busy={loading} className="min-w-0">
      <Collapsible
        open={expanded ?? (primaryStatus === "failure" || Boolean(error))}
        onOpenChange={setExpanded}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2">
          <h3 id={heading} className="sr-only">
            {t("PR 检查", locale)}
          </h3>
          <CollapsibleTrigger render={<Button size="xs" variant="ghost" className="group" />}>
            <ChevronRightIcon
              data-icon="inline-start"
              className="group-data-panel-open:rotate-90"
              aria-hidden="true"
            />
            {t("PR 检查", locale)}
          </CollapsibleTrigger>
          {summary && SummaryIcon && (
            <p className={cn("flex min-w-0 items-center gap-1.5 text-xs", summary.tone)}>
              <SummaryIcon className="size-3 shrink-0" aria-hidden="true" />
              {t(summary.label, locale)}
            </p>
          )}
          {!response && (
            <output className="block text-xs text-muted-foreground">
              {t("正在读取 PR 检查…", locale)}
            </output>
          )}
          {result?.kind === "none" && (
            <output className="block text-xs wrap-anywhere text-muted-foreground">
              {t("分支 {0} 暂无打开的 PR。", locale, [result.branch])}
            </output>
          )}
        </div>
        <CollapsibleContent className="grid max-h-[min(32dvh,18rem)] min-w-0 content-start gap-1.5 overflow-y-auto overscroll-contain px-1 pb-1">
          <Button
            size="xs"
            variant="ghost"
            className="justify-self-end"
            disabled={loading}
            focusableWhenDisabled
            aria-label={t("刷新 PR 检查", locale)}
            onClick={() => {
              setExpanded(true);
              setRefresh((value) => value + 1);
            }}
          >
            <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
            {t("刷新", locale)}
          </Button>
          {error && (
            <p role="alert" className="text-xs wrap-anywhere text-destructive">
              {localizeError(error, locale)}
            </p>
          )}
          {result?.kind === "unavailable" && (
            <p className="text-xs text-muted-foreground">
              {t("切换到有提交和 GitHub.com 推送远端的分支以查看 PR。", locale)}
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
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
