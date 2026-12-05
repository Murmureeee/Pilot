// @env browser
import type { ActiveRun, FailedRun, InterruptedRun, SessionMeta } from "@shared/contract";

import type {
  SessionRowStatus,
  SidebarLists,
  SidebarPinnedItem,
  SidebarPreferences,
  SidebarProject,
} from "./types";

/** 侧栏状态位每行只显示优先级最高的一种，顺序与 DESIGN 的状态模型一致。 */
export function sessionRowStatus(
  session: Pick<SessionMeta, "id" | "unread" | "lastRunResult" | "planMode">,
  activeRun: ActiveRun | null,
  interruptedRun: InterruptedRun | null,
  failedRun: FailedRun | null = null,
): SessionRowStatus | null {
  if (activeRun?.sessionId === session.id) {
    if (activeRun.status === "waiting_approval")
      return activeRun.approvalKind === "question" ? "question" : "approval";
    return activeRun.status === "stopping" ? "stopping" : "running";
  }
  if (failedRun?.sessionId === session.id || session.lastRunResult === "failed") return "failed";
  if (interruptedRun?.sessionId === session.id || session.lastRunResult === "interrupted")
    return "interrupted";
  if (session.planMode?.proposal) return "plan";
  return session.unread ? "unread" : null;
}

function segments(directory: string): string[] {
  return directory.replaceAll("\\", "/").replace(/\/+$/, "").split("/");
}

/** 只有文件夹同名的项目才需要上一级目录来区分，返回 目录 → 上一级目录名。 */
export function projectParents(directories: readonly string[]): Map<string, string> {
  const byName = Map.groupBy(directories, (directory) => segments(directory).at(-1) ?? "");
  const parents = new Map<string, string>();
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    for (const directory of group) {
      const parent = segments(directory).at(-2);
      if (parent) parents.set(directory, parent);
    }
  }
  return parents;
}

export function sidebarProjectDirectory(session: SessionMeta): string | null {
  return session.standalone
    ? null
    : (session.worktree?.projectDirectory ?? session.workingDirectory ?? null);
}

function applySidebarOrder<Item>(
  items: Item[],
  order: readonly string[] | undefined,
  id: (item: Item) => string,
): Item[] {
  if (!order?.length) return items;
  const positions = new Map(order.map((item, index) => [item, index]));
  return items.sort(
    (a, b) => (positions.get(id(a)) ?? order.length) - (positions.get(id(b)) ?? order.length),
  );
}

export function buildSidebarLists(
  sessions: readonly SessionMeta[],
  recentDirectories: readonly string[],
  preferences: SidebarPreferences,
): SidebarLists {
  const active = sessions
    .filter((session) => !session.archived)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const projectSessions = Map.groupBy(active, sidebarProjectDirectory);
  const recentProjects = new Set(recentDirectories);
  const pinnedDirectories = new Set(preferences.pinnedProjects);
  const removedDirectories = new Set(preferences.removedProjects);
  const directories = new Set([...pinnedDirectories, ...recentProjects, ...projectSessions.keys()]);

  const projects: SidebarProject[] = [];
  const pinned: SidebarPinnedItem[] = [];
  for (const directory of directories) {
    if (directory === null || (removedDirectories.has(directory) && !recentProjects.has(directory)))
      continue;
    const directoryChats = projectSessions.get(directory) ?? [];
    const projectChats = directoryChats.filter((session) => !session.pinned);
    const project: SidebarProject = {
      directory,
      hasChats: directoryChats.length > 0,
      sessions: applySidebarOrder(
        projectChats,
        preferences.sort.chats === "manual"
          ? preferences.orders[`project:${directory}`]
          : undefined,
        (session) => session.id,
      ),
      recent: recentProjects.has(directory),
    };
    if (pinnedDirectories.has(directory)) {
      pinned.push({ kind: "project", id: `project:${directory}`, project });
    } else if (preferences.grouping === "project") {
      projects.push(project);
    }
  }

  for (const session of active) {
    if (session.pinned) pinned.push({ kind: "chat", id: `chat:${session.id}`, session });
  }

  const projectTime = (directory: string): number =>
    projectSessions.get(directory)?.[0]?.updatedAt ?? 0;
  const pinnedTime = (item: SidebarPinnedItem): number =>
    item.kind === "chat" ? item.session.updatedAt : projectTime(item.project.directory);
  const orderedProjects = projects.sort(
    (a, b) => projectTime(b.directory) - projectTime(a.directory),
  );
  const orderedPinned = pinned.sort((a, b) => pinnedTime(b) - pinnedTime(a));
  const showAllChats = preferences.grouping === "list" || preferences.showProjectChats;
  const recent = (showAllChats ? active : (projectSessions.get(null) ?? [])).filter(
    (session) => !session.pinned,
  );

  return {
    pinned: applySidebarOrder(
      orderedPinned,
      preferences.sort.pinned === "manual" ? preferences.orders.pinned : undefined,
      (item) => item.id,
    ),
    projects: applySidebarOrder(
      orderedProjects,
      preferences.sort.projects === "manual" ? preferences.orders.projects : undefined,
      (project) => project.directory,
    ),
    recent: applySidebarOrder(
      recent,
      preferences.sort.chats === "manual" ? preferences.orders.recent : undefined,
      (session) => session.id,
    ),
  };
}

export function moveSidebarItem(
  savedOrder: readonly string[] | undefined,
  visibleOrder: readonly string[],
  source: string,
  target: string,
  placement: "before" | "after",
): string[] {
  const visible = new Set(visibleOrder);
  if (source === target || !visible.has(source) || !visible.has(target))
    return [...(savedOrder ?? [])];

  const reordered = [...visible].filter((id) => id !== source);
  reordered.splice(reordered.indexOf(target) + (placement === "after" ? 1 : 0), 0, source);

  // A view may omit saved entries while its filters are active.
  let index = 0;
  return [...new Set([...(savedOrder ?? []), ...visible])].map((id) =>
    visible.has(id) ? (reordered[index++] ?? id) : id,
  );
}
