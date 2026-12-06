// @env browser
import { FolderOpenIcon, PinOffIcon, PlusIcon, SquarePenIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type JSX,
} from "react";

import { SessionDeleteDialog } from "@renderer/components/ai/session-delete-dialog";
import {
  SessionPersonaDialog,
  SessionRenameDialog,
} from "@renderer/components/ai/session-edit-dialogs";
import { WorkspaceEntryIcon } from "@renderer/components/ai/workspace-entry-icon";
import { Button } from "@renderer/components/ui/button";
import { IconButton } from "@renderer/components/ui/icon-button";
import { showFeedback, showFeedbackError } from "@renderer/lib/feedback";
import { t, useLocale } from "@renderer/lib/i18n";
import {
  loadCollapsedProjects,
  loadSidebarPreferences,
  saveCollapsedProjects,
  saveSidebarPreferences,
} from "@renderer/lib/preferences";
import {
  buildSidebarLists,
  moveSidebarItem,
  projectParents,
  sessionRowStatus,
  sidebarProjectDirectory,
} from "@renderer/lib/sidebar";
import type {
  SidebarPreferences,
  SidebarProject,
  SidebarSectionId,
  SidebarSort,
} from "@renderer/lib/types";
import { referenceName } from "@renderer/lib/workspace-links";
import { selectProjectGroup, selectWorkingDirectory, useAgentStore } from "@renderer/stores/agent";
import { usePinnedFiles } from "@renderer/stores/pinned-files";
import { openWorkspaceReference } from "@renderer/stores/review";
import type { SessionMeta } from "@shared/contract";
import type { ProjectRelocationPreview, ProjectRelocationResult } from "@shared/project-relocation";

import { SIDEBAR_ITEM_ICON_CLASS, SIDEBAR_ITEM_ICON_STROKE } from "./constants";
import { ProjectRelocationDialog } from "./ProjectRelocationDialog";
import { ProjectRow } from "./ProjectRow";
import { SessionRow } from "./SessionRow";
import { SidebarRecentOptions, SidebarSortMenu } from "./SidebarOptions";
import { SidebarSection } from "./SidebarSection";
import type { SidebarDragItem, SidebarDropTarget, SidebarRowOrder } from "./types";

const ACTION_CLASS =
  "w-full justify-start gap-2.5 rounded-lg text-[13px] font-normal text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";

function dropPlacement(event: DragEvent<HTMLDivElement>): SidebarDropTarget["placement"] {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
}

export function SidebarChatList(): JSX.Element {
  const locale = useLocale();
  const sessions = useAgentStore((s) => s.sessions);
  const sessionId = useAgentStore((s) => s.sessionId);
  const recentProjects = useAgentStore((s) => s.recentProjects);
  const projectDirectory = useAgentStore(selectProjectGroup);
  const workingDirectory = useAgentStore(selectWorkingDirectory);
  const pinnedFiles = usePinnedFiles((state) =>
    workingDirectory ? state.directories.get(workingDirectory) : undefined,
  );
  const [pinnedFilesOpen, setPinnedFilesOpen] = useState(true);
  const choosingProject = useAgentStore((s) => s.choosingProject);
  const activeRuns = useAgentStore((s) => s.activeRuns);
  const interruptedRun = useAgentStore((s) => s.interruptedRun);
  const failedRun = useAgentStore((s) => s.failedRun);
  const [renameTarget, setRenameTarget] = useState<SessionMeta | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SessionMeta | null>(null);
  const [personaTarget, setPersonaTarget] = useState<SessionMeta | null>(null);
  const [relocation, setRelocation] = useState<{
    preview: ProjectRelocationPreview;
    opener: HTMLButtonElement | null;
  } | null>(null);
  const [collapsed, setCollapsed] = useState(loadCollapsedProjects);
  const [preferences, setPreferences] = useState(loadSidebarPreferences);
  const [focusRequest, setFocusRequest] = useState<{
    attribute: "data-project-directory" | "data-session-id";
    value: string;
  } | null>(null);
  const [dragSource, setDragSource] = useState<SidebarDragItem | null>(null);
  const [dropTarget, setDropTarget] = useState<SidebarDropTarget | null>(null);
  const nav = useRef<HTMLElement>(null);
  const openProject = useRef<HTMLButtonElement>(null);
  const recentOptionsTrigger = useRef<HTMLButtonElement>(null);
  const openingRelocation = useRef(false);

  const { pinned, projects, recent } = useMemo(
    () => buildSidebarLists(sessions, recentProjects, preferences),
    [sessions, recentProjects, preferences],
  );
  const parents = useMemo(
    () =>
      projectParents([
        ...projects.map((project) => project.directory),
        ...pinned.flatMap((item) => (item.kind === "project" ? [item.project.directory] : [])),
      ]),
    [pinned, projects],
  );

  useEffect(() => saveCollapsedProjects(collapsed), [collapsed]);
  useEffect(() => saveSidebarPreferences(preferences), [preferences]);

  useLayoutEffect(() => {
    if (!focusRequest) return;
    const list = nav.current;
    if (!list || list.closest("[inert]")) return;
    if (document.activeElement !== document.body && !list.contains(document.activeElement)) return;
    const target = list.querySelector<HTMLButtonElement>(
      `[${focusRequest.attribute}="${CSS.escape(focusRequest.value)}"]`,
    );
    (target ?? openProject.current)?.focus({ preventScroll: !target });
  }, [focusRequest]);

  const changeSort = (scope: keyof typeof preferences.sort, value: SidebarSort): void => {
    setPreferences((current) => ({ ...current, sort: { ...current.sort, [scope]: value } }));
  };

  const changeSection = (section: SidebarSectionId, open: boolean): void => {
    setPreferences((current) => ({
      ...current,
      collapsedSections: open
        ? current.collapsedSections.filter((item) => item !== section)
        : [...current.collapsedSections, section],
    }));
  };

  const changeRecentView = (
    next: Partial<Pick<SidebarPreferences, "grouping" | "showProjectChats">>,
  ): void => {
    const trigger = recentOptionsTrigger.current;
    setPreferences((current) => ({ ...current, ...next }));
    requestAnimationFrame(() => {
      if (recentOptionsTrigger.current !== trigger) recentOptionsTrigger.current?.focus();
    });
  };

  const rowOrder = (
    scope: string,
    ids: string[],
    index: number,
    sort: SidebarSort,
  ): SidebarRowOrder | undefined => {
    const id = ids[index];
    if (id === undefined) return undefined;
    const manual = sort === "manual";
    const move = (
      source: string,
      target: string,
      placement: SidebarDropTarget["placement"],
    ): void => {
      setPreferences((current) => ({
        ...current,
        orders: {
          ...current.orders,
          [scope]: moveSidebarItem(current.orders[scope] ?? [], ids, source, target, placement),
        },
      }));
    };
    const clearDrag = (): void => {
      setDragSource(null);
      setDropTarget(null);
    };
    const previous = manual ? ids[index - 1] : undefined;
    const next = manual ? ids[index + 1] : undefined;
    return {
      dragging: dragSource?.scope === scope && dragSource.id === id,
      placement:
        manual && dropTarget?.scope === scope && dropTarget.id === id
          ? dropTarget.placement
          : undefined,
      moveUp: previous === undefined ? undefined : () => move(id, previous, "before"),
      moveDown: next === undefined ? undefined : () => move(id, next, "after"),
      drag: {
        draggable: true,
        onDragStart: (event) => {
          event.stopPropagation();
          setDragSource({ scope, id });
          event.dataTransfer.effectAllowed = manual ? "move" : "none";
          event.dataTransfer.setData("application/x-pilot-sidebar", "sidebar");
        },
        onDragOver: (event) => {
          const source = dragSource;
          if (!manual || !source || source.scope !== scope || source.id === id) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "move";
          const placement = dropPlacement(event);
          setDropTarget((current) =>
            current?.scope === scope && current.id === id && current.placement === placement
              ? current
              : { scope, id, placement },
          );
        },
        onDragLeave: (event) => {
          if (
            event.relatedTarget instanceof Node &&
            event.currentTarget.contains(event.relatedTarget)
          )
            return;
          setDropTarget((current) =>
            current?.scope === scope && current.id === id ? null : current,
          );
        },
        onDrop: (event) => {
          const source = dragSource;
          if (!manual || !source || source.scope !== scope || source.id === id) return;
          event.preventDefault();
          event.stopPropagation();
          move(source.id, id, dropPlacement(event));
          clearDrag();
        },
        onDragEnd: clearDrag,
      },
    };
  };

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
    const directory = sidebarProjectDirectory(session);
    if (session.pinned && directory)
      setCollapsed((current) =>
        current.includes(directory) ? current.filter((item) => item !== directory) : current,
      );
    setFocusRequest({ attribute: "data-session-id", value: session.id });
  };

  const pinProject = (directory: string, wasPinned: boolean): void => {
    setPreferences((current) => ({
      ...current,
      pinnedProjects: wasPinned
        ? current.pinnedProjects.filter((project) => project !== directory)
        : [...current.pinnedProjects, directory],
    }));
    setFocusRequest({ attribute: "data-project-directory", value: directory });
  };

  const findProjectFocus = (directory: string | null | undefined): HTMLElement | null => {
    if (!nav.current || nav.current.closest("[inert]"))
      return document.getElementById("sidebar-toggle");
    const row = directory
      ? nav.current?.querySelector<HTMLButtonElement>(
          '[data-project-directory="' + CSS.escape(directory) + '"]',
        )
      : null;
    return row ?? openProject.current;
  };

  const focusProjectOrOpenProject = (directory: string | null | undefined): void => {
    findProjectFocus(directory)?.focus({ preventScroll: true });
  };

  const startRelocation = async (
    directory: string,
    opener: HTMLButtonElement | null,
  ): Promise<void> => {
    if (relocation || openingRelocation.current) return;
    openingRelocation.current = true;
    try {
      const preview = await window.pi.previewProjectRelocation(directory);
      if (preview && nav.current) setRelocation({ preview, opener });
      else {
        if (preview) await window.pi.cancelProjectRelocation(preview.id);
        (opener?.isConnected ? opener : findProjectFocus(directory))?.focus({
          preventScroll: true,
        });
      }
    } catch (cause) {
      showFeedbackError("无法预览项目重定位。", cause);
      (opener?.isConnected ? opener : findProjectFocus(directory))?.focus({
        preventScroll: true,
      });
    } finally {
      openingRelocation.current = false;
    }
  };

  const finishRelocation = ({ source, destination }: ProjectRelocationResult): void => {
    const replaceDirectory = (values: string[]): string[] => [
      ...new Set(values.map((value) => (value === source ? destination : value))),
    ];
    setCollapsed(replaceDirectory);
    setPreferences((current) => {
      const projectNames = { ...current.projectNames };
      if (projectNames[source] && !projectNames[destination]) {
        projectNames[destination] = projectNames[source];
      }
      delete projectNames[source];
      const orders = { ...current.orders };
      if (orders.projects) orders.projects = replaceDirectory(orders.projects);
      if (orders.pinned) {
        orders.pinned = [
          ...new Set(
            orders.pinned.map((id) => (id === "project:" + source ? "project:" + destination : id)),
          ),
        ];
      }
      if (orders["project:" + source]) {
        orders["project:" + destination] = orders["project:" + source];
        delete orders["project:" + source];
      }
      return {
        ...current,
        pinnedProjects: replaceDirectory(current.pinnedProjects),
        removedProjects: current.removedProjects.filter(
          (item) => item !== source && item !== destination,
        ),
        projectNames,
        orders,
      };
    });
    showFeedback("已重新定位项目。");
  };

  const archiveSession = async (session: SessionMeta): Promise<void> => {
    await useAgentStore.getState().setSessionArchived(session.id, true);
    if (!useAgentStore.getState().sessions.some((chat) => chat.id === session.id && chat.archived))
      return;
    requestAnimationFrame(() => {
      if (!nav.current || document.activeElement !== document.body) return;
      if (nav.current.closest("[inert]")) {
        document.getElementById("sidebar-toggle")?.focus({ preventScroll: true });
        return;
      }
      focusProjectOrOpenProject(sidebarProjectDirectory(session));
    });
  };

  const renderSession = (
    session: SessionMeta,
    nested = false,
    order?: SidebarRowOrder,
  ): JSX.Element => (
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
      order={order}
      onPin={(chat) => void pinSession(chat)}
      onArchive={(chat) => void archiveSession(chat)}
      onRename={setRenameTarget}
      onDelete={setDeleteTarget}
      onPersona={setPersonaTarget}
    />
  );

  const renderProject = (
    project: SidebarProject,
    isPinned: boolean,
    order?: SidebarRowOrder,
  ): JSX.Element => {
    const { directory, hasChats, sessions: chats } = project;
    const chatCount =
      chats.length +
      pinned.filter(
        (item) => item.kind === "chat" && sidebarProjectDirectory(item.session) === directory,
      ).length;
    const chatIds = chats.map((chat) => chat.id);
    return (
      <ProjectRow
        key={directory}
        directory={directory}
        parent={parents.get(directory)}
        displayName={preferences.projectNames[directory]}
        chatCount={chatCount}
        current={!sessionId && projectDirectory === directory}
        expanded={hasChats && !collapsed.includes(directory)}
        hasChats={hasChats}
        choosing={choosingProject}
        pinned={isPinned}
        order={order}
        onToggle={() => toggleProject(directory)}
        onNewChat={() => void useAgentStore.getState().newSession({ directory })}
        onResume={() => void useAgentStore.getState().selectProject({ directory })}
        onPin={() => pinProject(directory, isPinned)}
        onRelocate={(opener) => void startRelocation(directory, opener)}
        onRename={(name) => {
          setPreferences((current) => {
            const projectNames = { ...current.projectNames };
            if (name) projectNames[directory] = name;
            else delete projectNames[directory];
            return { ...current, projectNames };
          });
        }}
        onArchive={async () => {
          await window.pi.sessionArchiveProject(directory);
          requestAnimationFrame(() => {
            if (document.activeElement === document.body) focusProjectOrOpenProject(directory);
          });
          showFeedback("项目聊天已归档");
        }}
        onRemove={async () => {
          await window.pi.sessionRemoveRecentProject(directory);
          setPreferences((current) => ({
            ...current,
            pinnedProjects: current.pinnedProjects.filter((item) => item !== directory),
            removedProjects: [...new Set([...current.removedProjects, directory])],
          }));
          requestAnimationFrame(() => openProject.current?.focus({ preventScroll: true }));
          showFeedback("已移除项目");
        }}
      >
        {chats.length > 0 ? (
          chats.map((chat, index) =>
            renderSession(
              chat,
              true,
              rowOrder(`project:${directory}`, chatIds, index, preferences.sort.chats),
            ),
          )
        ) : (
          <p className="py-1 ps-7 text-xs text-muted-foreground">{t("暂无聊天", locale)}</p>
        )}
      </ProjectRow>
    );
  };

  const pinnedIds = pinned.map((item) => item.id);
  const projectIds = projects.map((project) => project.directory);
  const recentIds = recent.map((chat) => chat.id);
  const pinnedLabel = t("置顶", locale);
  const projectsLabel = t("项目", locale);
  const recentLabel = t("最近", locale);
  const newStandalone = (): void => void useAgentStore.getState().newSession({ standalone: true });
  const recentOptions = (
    <SidebarRecentOptions
      preferences={preferences}
      onGroupingChange={(grouping) => changeRecentView({ grouping })}
      onSortChange={(value) => changeSort("chats", value)}
      onShowProjectChatsChange={(showProjectChats) => changeRecentView({ showProjectChats })}
      onOpenArchived={() => useAgentStore.getState().openSettings("archived")}
      onNewStandalone={recent.length === 0 ? newStandalone : undefined}
      triggerRef={recentOptionsTrigger}
    />
  );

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
          <FolderOpenIcon
            aria-hidden="true"
            data-icon="inline-start"
            className={SIDEBAR_ITEM_ICON_CLASS}
            strokeWidth={SIDEBAR_ITEM_ICON_STROKE}
          />{" "}
          {t("打开项目…", locale)}
        </Button>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            className={ACTION_CLASS}
            onClick={() => void useAgentStore.getState().newSession()}
          >
            <SquarePenIcon
              aria-hidden="true"
              data-icon="inline-start"
              className={SIDEBAR_ITEM_ICON_CLASS}
              strokeWidth={SIDEBAR_ITEM_ICON_STROKE}
            />{" "}
            {t("新聊天", locale)}
          </Button>
          {recent.length === 0 && recentOptions}
        </div>
      </div>
      <nav
        ref={nav}
        aria-label={t("聊天", locale)}
        className="grid min-h-0 flex-1 grid-cols-1 content-start gap-3 overflow-y-auto px-3 pb-3"
      >
        {workingDirectory && pinnedFiles?.length ? (
          <SidebarSection
            label={t("置顶文件", locale)}
            open={pinnedFilesOpen}
            onOpenChange={setPinnedFilesOpen}
            actions={null}
          >
            {pinnedFiles.map((path, index) => (
              <div
                key={path}
                className="group flex min-w-0 items-center rounded-lg hover:bg-sidebar-accent"
              >
                <Button
                  variant="ghost"
                  className="min-w-0 flex-1 justify-start gap-2 px-2 text-[13px] font-normal"
                  title={path}
                  data-sidebar-pinned-file={path}
                  onClick={(event) =>
                    void openWorkspaceReference(
                      { path, kind: "file" },
                      workingDirectory,
                      event.currentTarget,
                    )
                  }
                >
                  <WorkspaceEntryIcon path={path} className="size-3.5" />
                  <span className="truncate">{referenceName(path)}</span>
                </Button>
                <IconButton
                  size="icon-xs"
                  label={t("从侧边栏取消固定", locale)}
                  className="me-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => {
                    usePinnedFiles.getState().toggle(workingDirectory, path);
                    const neighbor = pinnedFiles[index + 1] ?? pinnedFiles[index - 1];
                    requestAnimationFrame(() => {
                      const next =
                        neighbor &&
                        nav.current?.querySelector<HTMLButtonElement>(
                          `[data-sidebar-pinned-file="${CSS.escape(neighbor)}"]`,
                        );
                      (next || openProject.current)?.focus({ preventScroll: true });
                    });
                  }}
                >
                  <PinOffIcon aria-hidden="true" />
                </IconButton>
              </div>
            ))}
          </SidebarSection>
        ) : null}
        {pinned.length > 0 && (
          <SidebarSection
            label={pinnedLabel}
            open={!preferences.collapsedSections.includes("pinned")}
            onOpenChange={(open) => changeSection("pinned", open)}
            actions={
              <SidebarSortMenu
                label={t("置顶排序", locale)}
                value={preferences.sort.pinned}
                onChange={(value) => changeSort("pinned", value)}
              />
            }
          >
            {pinned.map((item, index) => {
              const order = rowOrder("pinned", pinnedIds, index, preferences.sort.pinned);
              return item.kind === "project"
                ? renderProject(item.project, true, order)
                : renderSession(item.session, false, order);
            })}
          </SidebarSection>
        )}
        {projects.length > 0 && (
          <SidebarSection
            label={projectsLabel}
            open={!preferences.collapsedSections.includes("projects")}
            onOpenChange={(open) => changeSection("projects", open)}
            actions={
              <>
                <SidebarSortMenu
                  label={t("项目排序", locale)}
                  value={preferences.sort.projects}
                  onChange={(value) => changeSort("projects", value)}
                />
                <IconButton
                  size="icon-xs"
                  label={t("添加项目", locale)}
                  disabled={choosingProject}
                  onClick={() => void useAgentStore.getState().selectProject()}
                >
                  <PlusIcon aria-hidden="true" />
                </IconButton>
              </>
            }
          >
            <div className="flex flex-col gap-1">
              {projects.map((project, index) =>
                renderProject(
                  project,
                  false,
                  rowOrder("projects", projectIds, index, preferences.sort.projects),
                ),
              )}
            </div>
          </SidebarSection>
        )}
        {recent.length > 0 && (
          <SidebarSection
            label={recentLabel}
            open={!preferences.collapsedSections.includes("recent")}
            onOpenChange={(open) => changeSection("recent", open)}
            actions={
              <>
                {recentOptions}
                <IconButton
                  size="icon-xs"
                  label={t("新建无项目聊天", locale)}
                  onClick={newStandalone}
                >
                  <SquarePenIcon aria-hidden="true" />
                </IconButton>
              </>
            }
          >
            {recent.map((chat, index) =>
              renderSession(
                chat,
                false,
                rowOrder("recent", recentIds, index, preferences.sort.chats),
              ),
            )}
          </SidebarSection>
        )}
        {recent.length === 0 && projects.length === 0 && pinned.length === 0 && (
          <output className="flex flex-col gap-0.5 px-2.5 py-1">
            <span className="text-[13px]">{t("还没有聊天", locale)}</span>
            <span className="text-xs leading-5 text-sidebar-foreground/70">
              {t("打开项目或发送第一条消息后，聊天会出现在这里。", locale)}
            </span>
          </output>
        )}
      </nav>
      {relocation && (
        <ProjectRelocationDialog
          key={relocation.preview.id}
          initial={relocation.preview}
          opener={relocation.opener}
          onClose={() => setRelocation(null)}
          onRelocated={finishRelocation}
          findProjectFocus={findProjectFocus}
        />
      )}
      <SessionRenameDialog target={renameTarget} onClose={() => setRenameTarget(null)} />
      <SessionDeleteDialog target={deleteTarget} onClose={() => setDeleteTarget(null)} />
      <SessionPersonaDialog target={personaTarget} onClose={() => setPersonaTarget(null)} />
    </>
  );
}
