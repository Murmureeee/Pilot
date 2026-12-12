// @env browser
import {
  BookOpenIcon,
  GlobeIcon,
  ListTreeIcon,
  PencilIcon,
  PlugIcon,
  SearchIcon,
  TerminalIcon,
} from "lucide-react";
import { Activity, useState, type JSX, type ReactNode } from "react";

import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@renderer/components/ui/trace";
import { STEP_COUNT_LABELS } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import type { StepCount } from "@renderer/lib/types";

const STEP_ICONS = {
  read: BookOpenIcon,
  edit: PencilIcon,
  command: TerminalIcon,
  search: SearchIcon,
  web: GlobeIcon,
  subtask: ListTreeIcon,
  hook: TerminalIcon,
  other: PlugIcon,
};

/** 两段正文之间的连续步骤，折成一行「读取 5 个文件 · 运行 1 条命令」。 */
export function StepGroup({
  counts,
  failed,
  interrupted = 0,
  detailed,
  autoOpen,
  reveal,
  children,
}: {
  counts: readonly StepCount[];
  failed: number;
  interrupted?: number;
  detailed: boolean;
  autoOpen: boolean;
  reveal: boolean;
  children: ReactNode;
}): JSX.Element {
  const locale = useLocale();
  // 用户手动开合过就以用户为准，否则跟随回合进度自动收起。
  const [open, setOpen] = useState<boolean | null>(null);
  const [hasShownDetails, setHasShownDetails] = useState(detailed);
  if (detailed && !hasShownDetails) setHasShownDetails(true);
  const expanded = detailed || reveal || (open ?? autoOpen);
  const Icon = STEP_ICONS[counts[0]?.kind ?? "other"];
  const title = counts
    .map(({ kind, count }) => t(STEP_COUNT_LABELS[kind][count === 1 ? 0 : 1], locale, [count]))
    .join(" · ");
  return (
    <TraceCollapsible open={expanded} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger className={detailed ? "hidden" : undefined}>
        <TraceLine className="gap-1.5 text-[13px]">
          <TraceIcon>
            <Icon className="size-3.5" />
          </TraceIcon>
          <TraceTitle className="whitespace-normal" title={title}>
            {title}
          </TraceTitle>
          {failed > 0 && (
            <TraceDescription className="text-destructive">
              {t("{0} 步失败", locale, [failed])}
            </TraceDescription>
          )}
          {interrupted > 0 && (
            <TraceDescription>{t("{0} 步中断", locale, [interrupted])}</TraceDescription>
          )}
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent
        keepMounted={hasShownDetails}
        className={detailed ? "m-0 border-l-0 p-0" : "mt-1.5 pl-3"}
      >
        <Activity mode={hasShownDetails && !expanded ? "hidden" : "visible"}>
          <Trace className="gap-1.5 [&_[data-slot=trace-line]]:text-[13px]">{children}</Trace>
        </Activity>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  );
}
