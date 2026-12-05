// @env browser
import {
  REVIEW_MIN_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_PREFERENCES_STORAGE_KEY,
} from "./constants";
import type { SendKey, SidebarPreferences, SidebarSort } from "./types";

const SEND_KEY_STORAGE_KEY = "pilot-send-key";

export function loadSendKey(): SendKey {
  return localStorage.getItem(SEND_KEY_STORAGE_KEY) === "mod-enter" ? "mod-enter" : "enter";
}

export function saveSendKey(sendKey: SendKey): void {
  localStorage.setItem(SEND_KEY_STORAGE_KEY, sendKey);
}

const COLLAPSED_PROJECTS_STORAGE_KEY = "pilot-collapsed-projects";

export function loadCollapsedProjects(): string[] {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(COLLAPSED_PROJECTS_STORAGE_KEY) ?? "[]",
    );
    return Array.isArray(stored) ? stored.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function saveCollapsedProjects(directories: readonly string[]): void {
  localStorage.setItem(COLLAPSED_PROJECTS_STORAGE_KEY, JSON.stringify(directories));
}

const SIDEBAR_WIDTH_STORAGE_KEY = "pilot-sidebar-width";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "pilot-sidebar-collapsed";
const REVIEW_WIDTH_STORAGE_KEY = "pilot-review-width";
const MARKETPLACE_SHORTCUT_STORAGE_KEY = "pilot-marketplace-shortcut";

function readLayoutPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLayoutPreference(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the current layout usable if the profile cannot save preferences.
  }
}

function preferenceRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string" && !!item))];
}

function sidebarSort(value: unknown): SidebarSort {
  return value === "manual" ? "manual" : "updated";
}

export function loadSidebarPreferences(): SidebarPreferences {
  let value: unknown;
  try {
    value = JSON.parse(readLayoutPreference(SIDEBAR_PREFERENCES_STORAGE_KEY) ?? "null");
  } catch {
    value = null;
  }
  const record = preferenceRecord(value);
  const sort = preferenceRecord(record.sort);
  const orders = Object.entries(preferenceRecord(record.orders)).filter(
    ([key]) =>
      key === "pinned" || key === "projects" || key === "recent" || key.startsWith("project:"),
  );
  return {
    grouping: record.grouping === "list" ? "list" : "project",
    collapsedSections: stringList(record.collapsedSections).filter(
      (section) => section === "pinned" || section === "projects" || section === "recent",
    ),
    showProjectChats: record.showProjectChats === true,
    pinnedProjects: stringList(record.pinnedProjects),
    removedProjects: stringList(record.removedProjects),
    projectNames: Object.fromEntries(
      Object.entries(preferenceRecord(record.projectNames))
        .filter(([, name]) => typeof name === "string" && name.trim())
        .map(([directory, name]) => [directory, (name as string).trim()]),
    ),
    sort: {
      pinned: sidebarSort(sort.pinned),
      projects: sidebarSort(sort.projects),
      chats: sidebarSort(sort.chats),
    },
    orders: Object.fromEntries(orders.map(([key, order]) => [key, stringList(order)])),
  };
}

export function saveSidebarPreferences(preferences: SidebarPreferences): void {
  writeLayoutPreference(SIDEBAR_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
}

export function loadSidebarWidth(): number {
  const value = readLayoutPreference(SIDEBAR_WIDTH_STORAGE_KEY)?.trim();
  const width = Number(value);
  if (!value || !Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(width)));
}

export function saveSidebarWidth(width: number): void {
  writeLayoutPreference(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
}

export function loadSidebarCollapsed(): boolean {
  return readLayoutPreference(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
}

export function saveSidebarCollapsed(collapsed: boolean): void {
  writeLayoutPreference(SIDEBAR_COLLAPSED_STORAGE_KEY, String(collapsed));
}

export function loadMarketplaceShortcut(): boolean {
  return readLayoutPreference(MARKETPLACE_SHORTCUT_STORAGE_KEY) !== "false";
}

export function saveMarketplaceShortcut(visible: boolean): void {
  writeLayoutPreference(MARKETPLACE_SHORTCUT_STORAGE_KEY, String(visible));
}

export function loadReviewWidth(): number | null {
  const value = readLayoutPreference(REVIEW_WIDTH_STORAGE_KEY)?.trim();
  const width = Number(value);
  return value && Number.isFinite(width) ? Math.max(REVIEW_MIN_WIDTH, Math.round(width)) : null;
}

export function saveReviewWidth(width: number): void {
  writeLayoutPreference(REVIEW_WIDTH_STORAGE_KEY, String(width));
}
