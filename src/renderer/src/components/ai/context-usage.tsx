// @env browser
import { cn } from "cn";
import { GaugeIcon } from "lucide-react";
import { Popover, Progress } from "radix-ui";
import { useEffect, useId, useRef, useState, type JSX, type PointerEvent } from "react";

import { Button } from "@renderer/components/ui/button";
import { t, useLocale } from "@renderer/lib/i18n";
import {
  selectComposerProjectModel,
  selectComposerSettings,
  selectCurrentRun,
  useAgentStore,
} from "@renderer/stores/agent";
import { LOCALE_DETAILS } from "@shared/constants";
import { effectiveModelCapabilities, modelTokenLimit } from "@shared/model-capabilities";
import { selectedCatalogModel } from "@shared/providers";

export function ContextUsage(): JSX.Element {
  const locale = useLocale();
  const title = useId();
  const [open, setOpen] = useState(false);
  const openedByHover = useRef(false);
  const hoverTimer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  const tokens = useAgentStore((state) => state.contextTokens);
  const usage = useAgentStore((state) => state.usage);
  const sessionId = useAgentStore((state) => state.sessionId);
  const composerId = useAgentStore((state) => state.composerId);
  const run = useAgentStore(selectCurrentRun);
  const running = run !== null;
  const compact = useAgentStore((state) => state.compactContext);
  const snapshotCapacity = useAgentStore((state) => state.contextWindow);
  const selectedModel = useAgentStore((state) =>
    state.settings
      ? selectedCatalogModel(
          state.settings,
          selectComposerSettings(state).model,
          selectComposerProjectModel(state),
        )
      : undefined,
  );
  const capabilities = run
    ? run.modelCapabilities
    : selectedModel && effectiveModelCapabilities(selectedModel.automatic, selectedModel.overrides);
  const modelCapacity = capabilities?.contextWindow ?? (run ? snapshotCapacity : null);
  const capacity = modelTokenLimit(modelCapacity);
  const language = LOCALE_DETAILS[locale].htmlLang;
  const ratio = capacity === undefined ? 0 : Math.min(1, tokens / capacity);
  const percentage =
    capacity === undefined
      ? null
      : new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 }).format(
          ratio,
        );
  const number = new Intl.NumberFormat(language);
  const label = percentage ? t("上下文占用 {0}", locale, [percentage]) : t("会话用量", locale);
  const details =
    capacity === undefined
      ? t("已用 {0} tokens，上限未知", locale, [number.format(tokens)])
      : t("已用 {0} / {1} tokens", locale, [number.format(tokens), number.format(capacity)]);
  const high = ratio >= 0.8;

  const leave = (event: PointerEvent<HTMLElement>): void => {
    if (event.pointerType !== "mouse") return;
    window.clearTimeout(hoverTimer.current);
    if (openedByHover.current) {
      hoverTimer.current = window.setTimeout(() => setOpen(false), 150);
    }
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        window.clearTimeout(hoverTimer.current);
        if (next) openedByHover.current = false;
        setOpen(next);
      }}
    >
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          size="xs"
          aria-label={label}
          title={label}
          data-context-usage
          className={cn(
            "gap-1 px-1.5 text-muted-foreground tabular-nums",
            high && "text-warning hover:text-warning",
          )}
          onPointerEnter={(event) => {
            if (event.pointerType !== "mouse") return;
            window.clearTimeout(hoverTimer.current);
            if (!open) {
              hoverTimer.current = window.setTimeout(() => {
                openedByHover.current = true;
                setOpen(true);
              }, 300);
            }
          }}
          onPointerLeave={leave}
          onClick={(event) => {
            window.clearTimeout(hoverTimer.current);
            if (open && openedByHover.current) {
              event.preventDefault();
              openedByHover.current = false;
            }
          }}
        >
          <GaugeIcon aria-hidden="true" />
          {percentage}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-labelledby={title}
          onOpenAutoFocus={(event) => {
            if (openedByHover.current) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            if (openedByHover.current) event.preventDefault();
          }}
          onPointerEnter={() => window.clearTimeout(hoverTimer.current)}
          onPointerLeave={leave}
          className="z-50 grid w-64 max-w-(--radix-popover-content-available-width) gap-2 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-md"
        >
          <h2 id={title} className="text-sm font-medium">
            {t("上下文", locale)}
          </h2>
          {capacity !== undefined && (
            <>
              <p className="text-xs text-muted-foreground">{t("当前上下文", locale)}</p>
              <Progress.Root
                value={Math.min(tokens, capacity)}
                max={capacity}
                aria-label={t("当前上下文", locale)}
                getValueLabel={() => details}
                className="h-1.5 overflow-hidden rounded-full bg-muted"
              >
                <Progress.Indicator
                  className={cn("h-full rounded-full bg-primary", high && "bg-warning")}
                  style={{ width: ratio * 100 + "%" }}
                />
              </Progress.Root>
            </>
          )}
          <p className="text-xs tabular-nums">{details}</p>
          {capabilities?.contextWindowSource === "estimated" && (
            <p className="text-xs text-muted-foreground">{t("上下文上限为估算值。", locale)}</p>
          )}
          <p className="text-xs text-muted-foreground tabular-nums">
            {t("会话累计 {0} tokens，{1}", locale, [
              number.format(usage.input + usage.output + usage.cacheRead + usage.cacheWrite),
              "$" + usage.costTotal.toFixed(4),
            ])}
          </p>
          <Popover.Close asChild>
            <Button
              variant="outline"
              size="sm"
              className="justify-self-end"
              disabled={capacity === undefined || !sessionId || !composerId || running}
              onClick={() => {
                openedByHover.current = false;
                if (composerId) void compact(composerId);
              }}
            >
              {t("压缩上下文", locale)}
            </Button>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
