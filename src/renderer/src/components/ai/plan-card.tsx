// @env browser
import { cn } from "cn";
import { CircleCheckIcon, CircleDashedIcon, CircleDotIcon, ListChecksIcon } from "lucide-react";
import { useState, type JSX } from "react";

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
import { t, useLocale } from "@renderer/lib/i18n";
import type { PlanStep } from "@shared/contract";

const STATUS = {
  pending: { label: "待处理", Icon: CircleDashedIcon },
  in_progress: { label: "进行中", Icon: CircleDotIcon },
  completed: { label: "已完成", Icon: CircleCheckIcon },
} as const;

function PlanSteps({ steps }: { steps: PlanStep[] }): JSX.Element {
  const locale = useLocale();
  return (
    <ol className="grid gap-2">
      {steps.map((step, index) => {
        const { label, Icon } = STATUS[step.status];
        return (
          <li
            key={index}
            className="flex min-w-0 items-start gap-2 text-[13px] leading-5 text-muted-foreground"
            aria-current={step.status === "in_progress" ? "step" : undefined}
          >
            <Icon
              aria-hidden="true"
              className={cn(
                "mt-0.5 size-4 shrink-0",
                step.status === "completed" && "text-success",
                step.status === "in_progress" && "text-foreground",
              )}
            />
            <span
              className={cn(
                "min-w-0 wrap-anywhere",
                step.status === "in_progress" && "font-medium text-foreground",
                step.status === "completed" && "line-through",
              )}
            >
              {step.title}
            </span>
            <span className="sr-only">{t(label, locale)}</span>
          </li>
        );
      })}
    </ol>
  );
}

function progress(steps: PlanStep[]): [number, number] {
  return [steps.filter((step) => step.status === "completed").length, steps.length];
}

export function PlanCard({
  location,
  steps,
  reveal = false,
}: {
  location: string;
  steps: PlanStep[];
  reveal?: boolean;
}): JSX.Element {
  const locale = useLocale();
  const [done, total] = progress(steps);
  const [open, setOpen] = useState<boolean | null>(null);
  return (
    <Trace data-turn-plan data-transcript-part={location}>
      {/* 全部完成的计划和成功的步骤一样收起；还有没做完的步骤才值得直接摆出来。 */}
      <TraceCollapsible open={reveal || (open ?? done < total)} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceIcon>
              <ListChecksIcon />
            </TraceIcon>
            <TraceTitle>{t("任务计划", locale)}</TraceTitle>
            <TraceDescription>{t("已完成 {0}/{1}", locale, [done, total])}</TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <PlanSteps steps={steps} />
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
