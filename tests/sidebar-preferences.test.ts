// @env browser
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  loadMarketplaceShortcut,
  loadSidebarCollapsed,
  loadSidebarPreferences,
  loadSidebarWidth,
  saveMarketplaceShortcut,
  saveSidebarCollapsed,
  saveSidebarPreferences,
  saveSidebarWidth,
} from "../src/renderer/src/lib/preferences";

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});

it("defaults to grouped chats and empty manual orders", () => {
  expect(loadSidebarPreferences()).toEqual({
    grouping: "project",
    collapsedSections: [],
    showProjectChats: false,
    pinnedProjects: [],
    removedProjects: [],
    projectNames: {},
    sort: { pinned: "updated", projects: "updated", chats: "updated" },
    orders: {},
  });
});

it("persists the grouping, collapsed sections, pinned projects, and separate manual list orders", () => {
  const preferences = loadSidebarPreferences();
  preferences.grouping = "list";
  preferences.collapsedSections = ["pinned", "recent"];
  preferences.showProjectChats = true;
  preferences.pinnedProjects = ["/repo"];
  preferences.removedProjects = ["/old"];
  preferences.projectNames = { "/repo": "Research" };
  preferences.sort.pinned = "manual";
  preferences.sort.chats = "manual";
  preferences.orders.pinned = ["project:/repo", "chat:a"];
  preferences.orders["project:/repo"] = ["b", "c"];
  saveSidebarPreferences(preferences);
  expect(loadSidebarPreferences()).toEqual(preferences);
});

it("restores usable sidebar preferences from invalid storage", () => {
  localStorage.setItem(
    "pilot-sidebar-preferences",
    '{"grouping":"folders","collapsedSections":["recent","unknown","recent"],"showProjectChats":1,"pinnedProjects":["/repo","/repo",null],"sort":{"chats":"manual"},"orders":{"recent":["a",1,"a"],"unknown":["b"]}}',
  );
  expect(loadSidebarPreferences()).toEqual({
    grouping: "project",
    collapsedSections: ["recent"],
    showProjectChats: false,
    pinnedProjects: ["/repo"],
    removedProjects: [],
    projectNames: {},
    sort: { pinned: "updated", projects: "updated", chats: "manual" },
    orders: { recent: ["a"] },
  });
  localStorage.setItem("pilot-sidebar-preferences", "invalid");
  expect(loadSidebarPreferences().orders).toEqual({});
});

afterEach(() => vi.unstubAllGlobals());

it("shows the marketplace shortcut by default and remembers hiding and restoring it", () => {
  expect(loadMarketplaceShortcut()).toBe(true);
  saveMarketplaceShortcut(false);
  expect(loadMarketplaceShortcut()).toBe(false);
  saveMarketplaceShortcut(true);
  expect(loadMarketplaceShortcut()).toBe(true);
});

it("keeps the remembered width through collapse and expansion", () => {
  expect(loadSidebarWidth()).toBe(262);
  expect(loadSidebarCollapsed()).toBe(false);
  saveSidebarWidth(388);
  saveSidebarCollapsed(true);
  expect(loadSidebarWidth()).toBe(388);
  expect(loadSidebarCollapsed()).toBe(true);
  saveSidebarCollapsed(false);
  expect(loadSidebarWidth()).toBe(388);
  expect(loadSidebarCollapsed()).toBe(false);
});

it("recovers invalid values and clamps widths to the supported range", () => {
  localStorage.setItem("pilot-sidebar-width", "not a width");
  localStorage.setItem("pilot-sidebar-collapsed", "not a boolean");
  expect(loadSidebarWidth()).toBe(262);
  expect(loadSidebarCollapsed()).toBe(false);
  saveSidebarWidth(600);
  expect(loadSidebarWidth()).toBe(520);
  saveSidebarWidth(1);
  expect(loadSidebarWidth()).toBe(220);
});
