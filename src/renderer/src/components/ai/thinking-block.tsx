// @env browser
import { useState, type JSX } from "react";

import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from "@renderer/components/ui/trace";
import { t, useLocale } from "@renderer/lib/i18n";
import type { UiPart } from "@shared/contract";

import { Response } from "./response";

export function ThinkingBlock({
  part,
  showContent,
  reveal = false,
}: {
  part: Extract<UiPart, { type: "thinking" }>;
  showContent: boolean;
  reveal?: boolean;
}): JSX.Element {
  const locale = useLocale();
  const [open, setOpen] = useState<boolean | null>(null);
  const streaming = part.streaming === true;
  const seconds =
    part.durationMs === undefined ? null : Math.max(0.1, Math.round(part.durationMs / 100) / 10);
  const label = streaming ? t("正在思考…", locale) : t("思考摘要", locale);
  const line = (
    <TraceLine status={streaming ? "running" : undefined} className="gap-1.5 text-[13px]">
      <TraceTitle>{label}</TraceTitle>
      {!streaming && seconds !== null && (
        <span className="text-xs tabular-nums">{t("{0} 秒", locale, [seconds])}</span>
      )}
    </TraceLine>
  );
  if (!part.text.trim() || (!showContent && !reveal)) return line;

  return (
    <TraceCollapsible
      data-thinking-state={streaming ? "streaming" : "complete"}
      className="border-s ps-3"
      open={reveal || (open ?? showContent)}
      onOpenChange={setOpen}
    >
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="m-0 mt-1 border-0 p-0">
        <div className="min-w-0 text-[13px] leading-5 wrap-anywhere [&_:is(h1,h2,h3)]:text-[13px]">
          <Response content={part.text} />
        </div>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
