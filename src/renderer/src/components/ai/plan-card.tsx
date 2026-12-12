// @env browser
import { cn } from "cn";
import {
  ChevronUpIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  ListChecksIcon,
} from "lucide-react";
import { Popover } from "radix-ui";
import { useState, type JSX } from "react";

import { Button } from "@renderer/components/ui/button";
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

export function PlanBar({ steps }: { steps: PlanStep[] }): JSX.Element {
  const locale = useLocale();
  const [done, total] = progress(steps);
  const current =
    steps.find((step) => step.status === "in_progress") ??
    steps.find((step) => step.status === "pending");
  const title = t("任务计划", locale);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          data-plan-bar
          className="group/plan w-full min-w-0 justify-start gap-2 rounded-xl bg-muted/60 px-3 text-[13px] font-normal"
        >
          <ListChecksIcon aria-hidden="true" className="text-muted-foreground" />
          <span className="sr-only">{title}</span>
          <span className="min-w-0 flex-1 truncate text-left" title={current?.title}>
            {current?.title}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {done}/{total}
          </span>
          <ChevronUpIcon
            aria-hidden="true"
            className="text-muted-foreground group-aria-expanded/plan:rotate-180"
          />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={6}
          collisionPadding={8}
          aria-label={title}
          tabIndex={0}
          className="z-50 grid max-h-[min(45dvh,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) gap-3 overflow-y-auto overscroll-contain rounded-2xl border bg-popover p-4 text-popover-foreground shadow-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="flex items-center justify-between gap-2 text-sm font-medium">
            {title}
            <span className="text-xs font-normal text-muted-foreground">
              {t("已完成 {0}/{1}", locale, [done, total])}
            </span>
          </div>
          <PlanSteps steps={steps} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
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
