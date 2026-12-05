import { describe, expect, it } from "vitest";

import {
  buildSidebarLists,
  moveSidebarItem,
  projectParents,
  sessionRowStatus,
} from "../src/renderer/src/lib/sidebar";
import type { SidebarPreferences } from "../src/renderer/src/lib/types";
import type { ActiveRun, InterruptedRun, SessionMeta } from "../src/shared/contract";

function run(status: ActiveRun["status"], sessionId = "a"): ActiveRun {
  return { runId: "r", sessionId, status, workingDirectory: null };
}

const interrupted: InterruptedRun = { runId: "r", sessionId: "a", workingDirectory: null };

describe("sessionRowStatus", () => {
  it("shows the run state of the session that owns the active run", () => {
    expect(sessionRowStatus({ id: "a" }, run("waiting_approval"), null)).toBe("approval");
    expect(sessionRowStatus({ id: "a" }, run("streaming"), null)).toBe("running");
    expect(sessionRowStatus({ id: "a" }, run("stopping"), null)).toBe("stopping");
  });

  it("puts the run state above interrupted and unread", () => {
    expect(sessionRowStatus({ id: "a", unread: true }, run("streaming"), interrupted)).toBe(
      "running",
    );
    expect(sessionRowStatus({ id: "a", unread: true }, null, interrupted)).toBe("interrupted");
  });

  it("falls back to unread for sessions without a run", () => {
    expect(sessionRowStatus({ id: "b", unread: true }, run("streaming"), interrupted)).toBe(
      "unread",
    );
    expect(sessionRowStatus({ id: "b" }, run("streaming"), interrupted)).toBeNull();
  });

  it("ranks a saved failure above interruption and unread until a later result replaces it", () => {
    const failed = { id: "a", unread: true, lastRunResult: "failed" } as const;
    expect(sessionRowStatus(failed, null, interrupted)).toBe("failed");
    expect(sessionRowStatus(failed, run("waiting_approval"), null)).toBe("approval");
    expect(sessionRowStatus(failed, run("streaming"), null)).toBe("running");
    expect(sessionRowStatus(failed, run("stopping"), null)).toBe("stopping");
    expect(sessionRowStatus(failed, run("streaming", "b"), null)).toBe("failed");
    expect(sessionRowStatus({ ...failed, lastRunResult: "interrupted" }, null, null)).toBe(
      "interrupted",
    );
    expect(sessionRowStatus({ ...failed, lastRunResult: "success" }, null, null)).toBe("unread");
    expect(
      sessionRowStatus({ ...failed, lastRunResult: "stopped", unread: false }, null, null),
    ).toBeNull();
  });
});

describe("projectParents", () => {
  it("adds the parent folder only for projects that share a name", () => {
    const parents = projectParents(["E:\\work\\app", "D:/clients/acme/app/", "E:\\work\\site"]);
    expect([...parents]).toEqual([
      ["E:\\work\\app", "work"],
      ["D:/clients/acme/app/", "acme"],
    ]);
  });

  it("leaves a same-named drive root without a suffix", () => {
    expect(projectParents(["app", "E:/app"]).get("app")).toBeUndefined();
  });
});

function chat(id: string, updatedAt: number, extra: Partial<SessionMeta> = {}): SessionMeta {
  return { id, title: id, createdAt: updatedAt, updatedAt, ...extra };
}

const sidebarDefaults: SidebarPreferences = {
  grouping: "project",
  collapsedSections: [],
  showProjectChats: false,
  pinnedProjects: [],
  removedProjects: [],
  projectNames: {},
  sort: { pinned: "updated", projects: "updated", chats: "updated" },
  orders: {},
};

describe("buildSidebarLists", () => {
  it("places standalone chats in Recents and worktrees under the parent project", () => {
    const worktree = chat("worktree", 4, {
      workingDirectory: "/worktree",
      worktree: {
        id: "work",
        directory: "/worktree",
        projectDirectory: "/project",
        branch: "work",
        baseBranch: "main",
        baseCommit: "base",
      },
    });
    const standalone = chat("standalone", 5, { workingDirectory: "/default", standalone: true });
    const lists = buildSidebarLists([worktree, standalone], ["/empty"], sidebarDefaults);
    expect(lists.projects).toEqual([
      { directory: "/project", sessions: [worktree], recent: false, hasChats: true },
      { directory: "/empty", sessions: [], recent: true, hasChats: false },
    ]);
    expect(lists.recent).toEqual([standalone]);
  });

  it("displays pinned projects once and can reuse the same chat in the project and Recents", () => {
    const member = chat("member", 4, { workingDirectory: "/project" });
    const pinned = chat("pinned", 3, { workingDirectory: "/project", pinned: true });
    const archived = chat("archived", 10, {
      workingDirectory: "/project",
      archived: true,
      pinned: true,
    });
    const preferences = {
      ...sidebarDefaults,
      showProjectChats: true,
      pinnedProjects: ["/project"],
    };
    const lists = buildSidebarLists([archived, pinned, member], ["/project"], preferences);
    expect(lists.projects).toEqual([]);
    expect(lists.pinned).toEqual([
      {
        id: "project:/project",
        kind: "project",
        project: { directory: "/project", sessions: [member], recent: true, hasChats: true },
      },
      { id: "chat:pinned", kind: "chat", session: pinned },
    ]);
    expect(lists.recent).toEqual([member]);
  });

  it("keeps a project expandable when every active chat is individually pinned", () => {
    const pinned = chat("pinned", 3, { workingDirectory: "/project", pinned: true });
    const lists = buildSidebarLists([pinned], [], sidebarDefaults);
    expect(lists.projects).toEqual([
      { directory: "/project", sessions: [], recent: false, hasChats: true },
    ]);
  });

  it("shows project chats in the merged list with the grouped filter switched off", () => {
    const member = chat("member", 2, { workingDirectory: "/project" });
    const unlinked = chat("unlinked", 1);
    const sessions = [unlinked, member];
    expect(buildSidebarLists(sessions, [], { ...sidebarDefaults, grouping: "list" })).toEqual({
      pinned: [],
      projects: [],
      recent: [member, unlinked],
    });
    expect(buildSidebarLists(sessions, [], sidebarDefaults).recent).toEqual([unlinked]);
  });

  it("applies separate saved orders and appends newly visible rows by activity", () => {
    const preferences: SidebarPreferences = {
      ...sidebarDefaults,
      showProjectChats: true,
      pinnedProjects: ["/pinned"],
      sort: { pinned: "manual", projects: "manual", chats: "manual" },
      orders: {
        pinned: ["project:/pinned", "chat:pinned"],
        projects: ["/second", "/first"],
        recent: ["b", "c"],
        "project:/first": ["b", "a"],
      },
    };
    const lists = buildSidebarLists(
      [
        chat("pinned", 10, { pinned: true }),
        chat("a", 9, { workingDirectory: "/first" }),
        chat("d", 8),
        chat("c", 5, { workingDirectory: "/second" }),
        chat("b", 1, { workingDirectory: "/first" }),
      ],
      ["/third", "/second", "/first"],
      preferences,
    );
    expect(lists.pinned.map(({ id }) => id)).toEqual(["project:/pinned", "chat:pinned"]);
    expect(lists.projects.map(({ directory }) => directory)).toEqual([
      "/second",
      "/first",
      "/third",
    ]);
    expect(lists.projects[1]?.sessions.map(({ id }) => id)).toEqual(["b", "a"]);
    expect(lists.recent.map(({ id }) => id)).toEqual(["b", "c", "a", "d"]);
  });
});

describe("moveSidebarItem", () => {
  it("places rows before or after another visible row", () => {
    expect(moveSidebarItem(undefined, ["a", "b", "c"], "c", "a", "before")).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(moveSidebarItem(["a", "b", "c"], ["a", "b", "c"], "a", "c", "after")).toEqual([
      "b",
      "c",
      "a",
    ]);
  });

  it("keeps positions of hidden rows and ignores moves across lists", () => {
    const saved = ["a", "hidden", "b"];
    expect(moveSidebarItem(saved, ["a", "b", "c"], "b", "a", "before")).toEqual([
      "b",
      "hidden",
      "a",
      "c",
    ]);
    expect(moveSidebarItem(saved, ["a", "b"], "hidden", "a", "before")).toEqual(saved);
    expect(moveSidebarItem(saved, ["a", "b"], "a", "a", "after")).toEqual(saved);
  });
});
