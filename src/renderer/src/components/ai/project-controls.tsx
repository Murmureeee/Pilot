// @env browser
import { cn } from "cn";
import {
  CheckIcon,
  ChevronDownIcon,
  FolderIcon,
  FolderOpenIcon,
  GitBranchIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
} from "lucide-react";
import type { JSX } from "react";

import { Button } from "@renderer/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/components/ui/dropdown-menu";
import { IconButton } from "@renderer/components/ui/icon-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { REVIEW_PANEL_ID, REVIEW_TRIGGER_ID } from "@renderer/lib/constants";
import { t, useLocale } from "@renderer/lib/i18n";
import { referenceName } from "@renderer/lib/workspace-links";
import { selectProjectBinding, useAgentStore } from "@renderer/stores/agent";
import { activateReview } from "@renderer/stores/review";
import type { ProjectGitHead } from "@shared/contract";

export function ProjectChip({
  projectDirectory,
  workingDirectory,
}: {
  projectDirectory: string | null;
  workingDirectory: string | null;
}): JSX.Element {
  const locale = useLocale();
  const recentProjects = useAgentStore((s) => s.recentProjects);
  const selectProject = useAgentStore((s) => s.selectProject);
  const choosingProject = useAgentStore((s) => s.choosingProject);
  const bindTo = useAgentStore(selectProjectBinding);
  const openFolderPicker = (): void => void selectProject({ sessionId: bindTo });
  const title =
    (projectDirectory && (workingDirectory ?? projectDirectory)) ??
    (workingDirectory
      ? t("未选择项目，当前使用默认工作目录 {0}", locale, [workingDirectory])
      : t("未选择项目", locale));
  const className = cn(
    "max-w-32 font-normal @lg:max-w-44",
    projectDirectory
      ? "text-muted-foreground"
      : "text-warning hover:text-warning aria-expanded:text-warning",
  );
  const Icon = projectDirectory ? FolderIcon : FolderOpenIcon;
  const label = (
    <>
      <Icon data-icon="inline-start" />
      <span className="truncate">
        {projectDirectory ? referenceName(projectDirectory) : t("选择项目", locale)}
      </span>
    </>
  );

  if (!recentProjects.length) {
    return (
      <Button
        size="xs"
        variant="ghost"
        title={title}
        disabled={choosingProject}
        onClick={openFolderPicker}
        className={className}
      >
        {label}
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="xs"
            variant="ghost"
            title={title}
            disabled={choosingProject}
            className={className}
          />
        }
      >
        {label}
        <ChevronDownIcon data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-[min(24rem,var(--available-width))]">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("最近项目", locale)}</DropdownMenuLabel>
          {recentProjects.map((directory) => (
            <DropdownMenuItem
              key={directory}
              title={directory}
              onClick={() => {
                if (directory !== projectDirectory || directory !== workingDirectory)
                  void selectProject({ sessionId: bindTo, directory });
              }}
              className="items-start gap-2.5 py-2"
            >
              <FolderIcon className="mt-0.5" aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate leading-5">{referenceName(directory)}</span>
                <span className="truncate text-left text-xs leading-4 text-muted-foreground [direction:rtl]">
                  <bdi dir="ltr">{directory}</bdi>
                </span>
              </span>
              {directory === projectDirectory && (
                <CheckIcon className="mt-0.5" aria-hidden="true" />
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={openFolderPicker}>
            <FolderOpenIcon aria-hidden="true" />
            {t("选择其他文件夹…", locale)}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ProjectBranch({ head }: { head: ProjectGitHead }): JSX.Element {
  const locale = useLocale();
  const label = "branch" in head ? head.branch : t("分离 HEAD {0}", locale, [head.detachedAt]);
  const description = "branch" in head ? t("Git 分支 {0}", locale, [head.branch]) : label;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- The truncated branch label must reveal its full tooltip on keyboard focus too.
          tabIndex={0}
          aria-label={description}
          className="hidden max-w-40 min-w-0 items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring @lg:flex"
        >
          <GitBranchIcon className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="wrap-anywhere">
        {description}
      </TooltipContent>
    </Tooltip>
  );
}

export function ReviewToggle({ open }: { open: boolean }): JSX.Element {
  const locale = useLocale();
  const label = t(open ? "隐藏标签页" : "显示标签页", locale);
  const Icon = open ? PanelRightCloseIcon : PanelRightOpenIcon;
  return (
    <IconButton
      id={REVIEW_TRIGGER_ID}
      variant={open ? "secondary" : "ghost"}
      label={label}
      side="bottom"
      align="end"
      shortcutAction="toggle-review"
      aria-expanded={open}
      aria-controls={open ? REVIEW_PANEL_ID : undefined}
      onClick={(event) => activateReview(undefined, event.currentTarget)}
    >
      <Icon aria-hidden="true" />
    </IconButton>
  );
}
