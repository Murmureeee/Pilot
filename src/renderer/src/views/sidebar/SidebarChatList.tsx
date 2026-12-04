// @env browser
import { FolderOpenIcon, SquarePenIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from "react";

import { SessionDeleteDialog } from "@renderer/components/ai/session-delete-dialog";
import {
  SessionPersonaDialog,
  SessionRenameDialog,
} from "@renderer/components/ai/session-edit-dialogs";
import { Button } from "@renderer/components/ui/button";
import { showFeedbackError } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";
import { loadCollapsedProjects, saveCollapsedProjects } from "@renderer/lib/preferences";
import { projectParents, sessionRowStatus } from "@renderer/lib/sidebar";
import { referenceName } from "@renderer/lib/workspace-links";
import { selectProjectGroup, useAgentStore } from "@renderer/stores/agent";
import type { SessionMeta } from "@shared/contract";

import { ProjectRow } from "./ProjectRow";
import { SessionRow } from "./SessionRow";

const ACTION_CLASS =
  "w-full justify-start gap-2.5 rounded-lg text-[13px] font-normal text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";

export function SidebarChatList(): JSX.Element {
  const locale = useLocale();
  const sessions = useAgentStore((s) => s.sessions);
  const sessionId = useAgentStore((s) => s.sessionId);
  const recentProjects = useAgentStore((s) => s.recentProjects);
  const projectDirectory = useAgentStore(selectProjectGroup);
  const choosingProject = useAgentStore((s) => s.choosingProject);
  const activeRuns = useAgentStore((s) => s.activeRuns);
  const interruptedRun = useAgentStore((s) => s.interruptedRun);
  const failedRun = useAgentStore((s) => s.failedRun);
  const [renameTarget, setRenameTarget] = useState<SessionMeta | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SessionMeta | null>(null);
  const [personaTarget, setPersonaTarget] = useState<SessionMeta | null>(null);
  const [collapsed, setCollapsed] = useState(loadCollapsedProjects);
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null);
  const nav = useRef<HTMLElement>(null);
  const openProject = useRef<HTMLButtonElement>(null);

  const { active, archived, pinned, projects, parents, recent } = useMemo(() => {
    const regular = sessions.filter((session) => !session.archived);
    const sessionsByProject = Map.groupBy(
      regular,
      (session) => session.worktree?.projectDirectory ?? session.workingDirectory ?? null,
    );
    const recentDirectories = new Set(recentProjects);
    const projectDirectories = [
      ...new Set([...recentDirectories, ...sessionsByProject.keys()]),
    ].filter((directory) => directory !== null);
    return {
      active: sessionsByProject,
      archived: Map.groupBy(
        sessions.filter((session) => session.archived),
        (session) => session.worktree?.projectDirectory ?? session.workingDirectory ?? null,
      ),
      pinned: regular.filter((session) => session.pinned),
      projects: projectDirectories,
      parents: projectParents(projectDirectories),
      recent: recentDirectories,
    };
  }, [recentProjects, sessions]);

  useEffect(() => saveCollapsedProjects(collapsed), [collapsed]);

  useLayoutEffect(() => {
    if (!focusRequest) return;
    const list = nav.current;
    if (!list || list.closest("[inert]")) return;
    if (document.activeElement !== document.body && !list.contains(document.activeElement)) return;
    list
      .querySelector<HTMLButtonElement>('[data-session-id="' + CSS.escape(focusRequest.id) + '"]')
      ?.focus();
  }, [focusRequest]);

  const toggleProject = (directory: string): void =>
    setCollapsed((current) =>
      current.includes(directory)
        ? current.filter((item) => item !== directory)
        : [...current, directory],
    );

  const pinSession = async (session: SessionMeta): Promise<void> => {
    try {
      await useAgentStore.getState().setSessionPinned(session.id, !session.pinned);
    } catch (cause) {
      showFeedbackError("无法更新置顶状态。请重试。", cause);
      return;
    }
    const directory = session.worktree?.projectDirectory ?? session.workingDirectory;
    if (session.pinned && directory)
      setCollapsed((current) =>
        current.includes(directory) ? current.filter((item) => item !== directory) : current,
      );
    setFocusRequest({ id: session.id });
  };

  const focusRemovedProject = (directory: string): void => {
    requestAnimationFrame(() => {
      const row = nav.current?.querySelector<HTMLButtonElement>(
        '[data-project-directory="' + CSS.escape(directory) + '"]',
      );
      (row ?? openProject.current)?.focus({ preventScroll: true });
    });
  };

  const renderSession = (session: SessionMeta, nested = false): JSX.Element => (
    <SessionRow
      key={session.id}
      session={session}
      current={session.id === sessionId}
      status={sessionRowStatus(
        session,
        activeRuns.find((run) => run.sessionId === session.id) ?? null,
        interruptedRun,
        failedRun,
      )}
      nested={nested}
      onPin={(chat) => void pinSession(chat)}
      onRename={setRenameTarget}
      onDelete={setDeleteTarget}
      onPersona={setPersonaTarget}
    />
  );

  const unlinked = active.get(null)?.filter((session) => !session.pinned) ?? [];
  const pinnedLabel = t("置顶", locale);
  const projectsLabel = t("项目", locale);
  const recentLabel = t("最近", locale);

  return (
    <>
      <div className="shrink-0 px-3 pb-3">
        <Button
          ref={openProject}
          variant="ghost"
          className={ACTION_CLASS}
          disabled={choosingProject}
          onClick={() => void useAgentStore.getState().selectProject()}
        >
          <FolderOpenIcon data-icon="inline-start" strokeWidth={1.7} /> {t("打开项目…", locale)}
        </Button>
        <Button
          variant="ghost"
          className={ACTION_CLASS}
          onClick={() => void useAgentStore.getState().newSession()}
        >
          <SquarePenIcon data-icon="inline-start" strokeWidth={1.7} /> {t("新聊天", locale)}
        </Button>
      </div>
      <nav
        ref={nav}
        aria-label={t("聊天", locale)}
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-3"
      >
        {pinned.length > 0 && (
          <section className="pb-3" aria-label={pinnedLabel}>
            <h3 className="px-2.5 py-1 text-xs text-sidebar-foreground/70">{pinnedLabel}</h3>
            {pinned.map((chat) => renderSession(chat))}
          </section>
        )}
        {projects.length > 0 && (
          <section aria-label={projectsLabel} className="flex flex-col gap-1 pb-3">
            <h3 className="px-2.5 py-1 text-xs text-sidebar-foreground/70">{projectsLabel}</h3>
            {projects.map((directory) => {
              const projectChats = active.get(directory);
              const chats = projectChats?.filter((session) => !session.pinned) ?? [];
              return (
                <ProjectRow
                  key={directory}
                  directory={directory}
                  parent={parents.get(directory)}
                  recent={recent.has(directory)}
                  current={!sessionId && projectDirectory === directory}
                  expanded={Boolean(projectChats) && !collapsed.includes(directory)}
                  hasChats={Boolean(projectChats)}
                  choosing={choosingProject}
                  onToggle={() => toggleProject(directory)}
                  onNewChat={() => void useAgentStore.getState().selectProject({ directory })}
                  onRemoved={() => focusRemovedProject(directory)}
                >
                  {chats.length > 0 ? (
                    chats.map((chat) => renderSession(chat, true))
                  ) : (
                    <p className="py-1 ps-7 text-xs text-muted-foreground">
                      {t("暂无聊天", locale)}
                    </p>
                  )}
                </ProjectRow>
              );
            })}
          </section>
        )}
        {unlinked.length > 0 && (
          <section className="pb-3" aria-label={recentLabel}>
            <h3 className="px-2.5 py-1 text-xs text-sidebar-foreground/70">{recentLabel}</h3>
            {unlinked.map((chat) => renderSession(chat))}
          </section>
        )}
        {sessions.length === 0 && recentProjects.length === 0 && (
          <output className="flex flex-col gap-0.5 px-2.5 py-1">
            <span className="text-[13px]">{t("还没有聊天", locale)}</span>
            <span className="text-xs leading-5 text-sidebar-foreground/70">
              {t("打开项目或发送第一条消息后，聊天会出现在这里。", locale)}
            </span>
          </output>
        )}
        {archived.size > 0 && (
          <section aria-label={t("已归档", locale)}>
            <h3 className="px-2.5 py-1 text-xs text-sidebar-foreground/70">
              {t("已归档", locale)}
            </h3>
            {[...archived].map(([directory, chats]) => (
              <section key={directory ?? ""}>
                <h4
                  className="truncate px-2.5 py-1 text-xs text-muted-foreground"
                  title={directory ?? undefined}
                >
                  {directory ? referenceName(directory) : t("未关联项目", locale)}
                </h4>
                {chats.map((chat) => renderSession(chat))}
              </section>
            ))}
          </section>
        )}
      </nav>
      <SessionRenameDialog target={renameTarget} onClose={() => setRenameTarget(null)} />
      <SessionDeleteDialog target={deleteTarget} onClose={() => setDeleteTarget(null)} />
      <SessionPersonaDialog target={personaTarget} onClose={() => setPersonaTarget(null)} />
    </>
  );
}
