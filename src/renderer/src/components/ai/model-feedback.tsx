// @env browser
import { ChevronDownIcon, CircleAlertIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useState, type JSX } from "react";

import { Alert, AlertTitle } from "@renderer/components/ui/alert";
import { Button } from "@renderer/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@renderer/components/ui/collapsible";
import { MODEL_FAILURE_LABELS } from "@renderer/lib/constants";
import { formatDuration } from "@renderer/lib/duration";
import { localizeError, t, useLocale } from "@renderer/lib/i18n";
import type { Locale, ModelFailure, ModelRetryProgress } from "@shared/contract";

export function ModelRetryLabel({
  retry,
  locale,
}: {
  retry: ModelRetryProgress;
  locale: Locale;
}): string {
  const { attempt, maxAttempts, retryAt } = retry;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (retryAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  if (retryAt === null) return t("正在重试模型请求（{0}/{1}）", locale, [attempt, maxAttempts]);
  const remaining = Math.max(1000, Math.ceil((retryAt - now) / 1000) * 1000);
  return t("{2}后重试模型请求（{0}/{1}）", locale, [
    attempt,
    maxAttempts,
    formatDuration(remaining, locale),
  ]);
}

export function ModelFailureCard({
  failure,
  disabled,
  onRetry,
  onOpenSettings,
}: {
  failure: ModelFailure;
  disabled: boolean;
  onRetry: () => void;
  onOpenSettings: () => void;
}): JSX.Element {
  const locale = useLocale();
  const settings =
    failure.kind === "credentials" || failure.kind === "quota" || failure.kind === "capability";
  return (
    <Alert variant="destructive" data-model-failure={failure.kind}>
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t(MODEL_FAILURE_LABELS[failure.kind], locale)}</AlertTitle>
      <Collapsible className="col-start-2 flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {settings && (
            <Button size="xs" variant="outline" onClick={onOpenSettings}>
              {t("打开模型设置", locale)}
            </Button>
          )}
          <Button
            size="xs"
            variant={settings ? "ghost" : "outline"}
            disabled={disabled}
            onClick={onRetry}
          >
            <RotateCcwIcon data-icon="inline-start" />
            {t(failure.kind === "context-limit" ? "压缩并重试" : "重试", locale)}
          </Button>
          <CollapsibleTrigger
            render={<Button size="xs" variant="ghost" className="group/details" />}
          >
            <ChevronDownIcon
              data-icon="inline-start"
              className="group-data-panel-open/details:rotate-180"
            />
            {t("错误详情", locale)}
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent className="min-w-0">
          <pre
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The preformatted error can overflow in either direction and must scroll by keyboard.
            tabIndex={0}
            aria-label={t("错误详情", locale)}
            className="max-h-28 overflow-auto overscroll-contain rounded-md bg-muted/60 p-2 text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {localizeError(failure.detail, locale)}
          </pre>
        </CollapsibleContent>
      </Collapsible>
    </Alert>
  );
}
