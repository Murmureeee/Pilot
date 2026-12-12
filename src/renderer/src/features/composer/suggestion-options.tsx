// @env browser
import { BlocksIcon, FolderIcon } from "lucide-react";

import { WorkspaceEntryIcon } from "@renderer/components/ai/workspace-entry-icon";
import { mentionKey } from "@renderer/lib/composer-editor";
import { matchesComposerQuery } from "@renderer/lib/composer-shortcuts";
import { t } from "@renderer/lib/i18n";
import type { ComposerSuggestion } from "@renderer/lib/types";
import type { PromptMention } from "@shared/contract";

import type { SuggestionOptions } from "./types";

export function suggestionOptions({
  mentions,
  rawTrigger,
  trigger,
  commands,
  locale,
  skills,
  workingDirectory,
  workspace,
  showWorkspace,
  choosingProject,
  sessionId,
}: SuggestionOptions): { options: ComposerSuggestion[]; commandMatch: boolean } {
  // Dismissing the picker must still prevent a matching command being sent as ordinary text.
  if (!rawTrigger && !showWorkspace) return { options: [], commandMatch: false };
  const mentionOpen = trigger?.kind === "mention";
  const options: ComposerSuggestion[] = [];
  const attached = new Set(mentions.map(mentionKey));
  const addMention = (
    mention: PromptMention,
    detail: string | undefined,
    icon: ComposerSuggestion["icon"],
    group?: string,
    shortcut?: string,
  ): void => {
    const id = mentionKey(mention);
    options.push({
      id,
      label: mention.label,
      detail,
      group,
      shortcut,
      icon,
      attached: attached.has(id),
      action: { kind: "mention", mention },
    });
  };
  const matchedCommands =
    rawTrigger?.kind === "command"
      ? commands.filter((command) => {
          if (!command.slash) return false;
          const query = rawTrigger.query;
          return [
            command.slash,
            ...(command.slashAliases ?? []),
            command.label,
            t(command.label, locale),
          ].some((label) => matchesComposerQuery(label, query));
        })
      : [];
  const matchedSkills = rawTrigger
    ? skills.filter((skill) => {
        const available = rawTrigger.kind === "command" || skill.enabled;
        return (
          available &&
          [skill.name, skill.id].some((label) => matchesComposerQuery(label, rawTrigger.query))
        );
      })
    : [];
  if (trigger?.kind === "command") {
    const term = trigger.query.normalize("NFKC").toLowerCase();
    for (const command of matchedCommands) {
      const name = command.slashAliases?.find((alias) => alias === term) ?? command.slash;
      const Icon = command.icon;
      options.push({
        id: command.id,
        label: t(command.label, locale),
        detail: command.description && t(command.description, locale),
        shortcut: "/" + name,
        icon: <Icon />,
        attached: command.checked,
        action: { kind: "command", command },
      });
    }
  }
  if (trigger) {
    for (const skill of matchedSkills) {
      addMention(
        {
          type: "skill",
          id: skill.id,
          label: skill.name,
          meta: {
            description: skill.description,
            workingDirectory:
              skill.source === "installed" ? undefined : (workingDirectory ?? undefined),
          },
        },
        [skill.description, skill.source === "installed" ? "" : skill.source]
          .filter(Boolean)
          .join(" · "),
        <BlocksIcon />,
        t("技能", locale),
        trigger.kind === "command" ? "/" + (skill.id.split("/").at(-1) ?? skill.id) : undefined,
      );
    }
  }
  if (showWorkspace) {
    if (workingDirectory === null) {
      if (!choosingProject)
        options.push({
          id: "working-directory",
          label: t(sessionId ? "关联项目…" : "打开项目…", locale),
          icon: <FolderIcon />,
          action: { kind: "directory" },
        });
    } else {
      for (const { path, kind } of workspace.entries) {
        const label = path.split("/").at(-1) ?? path;
        const detail = path === label && mentionOpen ? "./" + path : path;
        addMention(
          { type: kind, id: path, label, meta: { workingDirectory } },
          detail === label ? undefined : detail,
          <WorkspaceEntryIcon path={path} kind={kind} className="size-full" />,
          mentionOpen ? t("工作目录", locale) : undefined,
        );
      }
      if (workspace.canLoadMore || workspace.error) {
        options.push({
          id: "workspace-search-more",
          label: t(workspace.error ? "重试" : workspace.paging ? "加载中…" : "加载更多", locale),
          icon: <FolderIcon />,
          pagination: true,
          disabled: workspace.paging,
          action: { kind: "page" },
        });
      }
    }
  }

  return { options, commandMatch: matchedCommands.length > 0 || matchedSkills.length > 0 };
}
