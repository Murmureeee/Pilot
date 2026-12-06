// @env browser
import { COMPOSER_SHORTCUTS, REVIEW_SHORTCUTS } from "./constants";
import { isTerminalShortcut, windowShortcutAction } from "./window-shortcuts";

export const KEYBINDING_ACTIONS = [
  { id: "command-palette", label: "搜索与命令面板", key: "K" },
  { id: "find-chat", label: COMPOSER_SHORTCUTS["find-chat"].label, key: "F" },
  { id: "new-chat", label: "新聊天", key: "N" },
  { id: "open-project", label: "打开项目…", key: "O" },
  { id: "settings", label: "设置", key: "," },
  { id: "nav-back", label: "后退", key: "[" },
  { id: "nav-forward", label: "前进", key: "]" },
  { id: "sidebar", label: "显示或隐藏侧边栏", key: "Shift+S" },
  { id: "toggle-review", label: REVIEW_SHORTCUTS.toggle.label, key: "Shift+B" },
  { id: "changes", label: REVIEW_SHORTCUTS.changes.label, key: "Shift+D" },
  { id: "verification", label: REVIEW_SHORTCUTS.verification.label, key: "Shift+T" },
  { id: "terminal", label: REVIEW_SHORTCUTS.terminal.label, key: "`" },
  { id: "focus-composer", label: COMPOSER_SHORTCUTS["focus-composer"].label, key: "L" },
] as const;

export type KeybindingAction = (typeof KEYBINDING_ACTIONS)[number]["id"];
export type KeybindingOverrides = Partial<Record<KeybindingAction, readonly string[]>>;
export type KeybindingIssue =
  | { kind: "invalid" | "reserved" | "duplicate" }
  | { kind: "conflict"; action: KeybindingAction };

type Platform = "mac" | "windows" | "linux";
type Modifier = "Control" | "Meta" | "Alt" | "Shift";
type KeyEvent = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
> &
  Partial<Pick<KeyboardEvent, "getModifierState" | "isComposing" | "keyCode">>;

const MODIFIERS: readonly Modifier[] = ["Control", "Meta", "Alt", "Shift"];
const MODIFIER_NAMES = new Map<string, Modifier>([
  ["control", "Control"],
  ["ctrl", "Control"],
  ["meta", "Meta"],
  ["cmd", "Meta"],
  ["command", "Meta"],
  ["win", "Meta"],
  ["super", "Meta"],
  ["alt", "Alt"],
  ["shift", "Shift"],
]);
const SPECIAL_KEYS = new Map([
  ["plus", "Plus"],
  ["space", "Space"],
  ["spacebar", "Space"],
  ["enter", "Enter"],
  ["escape", "Escape"],
  ["esc", "Escape"],
  ["tab", "Tab"],
  ["backspace", "Backspace"],
  ["delete", "Delete"],
  ["insert", "Insert"],
  ["home", "Home"],
  ["end", "End"],
  ["pageup", "PageUp"],
  ["pagedown", "PageDown"],
  ["arrowleft", "ArrowLeft"],
  ["arrowright", "ArrowRight"],
  ["arrowup", "ArrowUp"],
  ["arrowdown", "ArrowDown"],
]);
const EDITOR_KEYS = new Set([
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
]);
const EDITING_COMMAND_KEYS = new Set(["A", "C", "V", "X", "Y", "Z"]);
const SHIFT_COMPATIBLE_ACTIONS = new Set<KeybindingAction>([
  "command-palette",
  "new-chat",
  "open-project",
  "settings",
  "nav-back",
  "nav-forward",
]);
const DISPLAY_KEYS = new Map([
  ["Escape", "Esc"],
  ["Plus", "+"],
  ["ArrowLeft", "←"],
  ["ArrowRight", "→"],
  ["ArrowUp", "↑"],
  ["ArrowDown", "↓"],
]);

const ACTIONS = new Map(KEYBINDING_ACTIONS.map(({ id, key }) => [id, key]));
const DEFAULT_MATCHES = new Map<string, KeybindingAction>();
for (const { id, key } of KEYBINDING_ACTIONS) {
  for (const mod of ["Control", "Meta", "Control+Meta"]) {
    DEFAULT_MATCHES.set(mod + "+" + key, id);
    if (SHIFT_COMPATIBLE_ACTIONS.has(id)) DEFAULT_MATCHES.set(mod + "+Shift+" + key, id);
  }
}

function currentPlatform(): Platform {
  const platform = globalThis.navigator?.platform ?? "";
  return /mac/i.test(platform) ? "mac" : /win/i.test(platform) ? "windows" : "linux";
}

function normalizeKey(key: string): string | null {
  if (key === " ") return "Space";
  if (key === "+") return "Plus";
  const special = SPECIAL_KEYS.get(key.toLowerCase());
  if (special) return special;
  if (/^f(?:[1-9]|1[0-9]|2[0-4])$/i.test(key)) return key.toUpperCase();
  if (!/^[\p{L}\p{N}\p{P}\p{S}]$/u.test(key)) return null;
  const upper = key.toUpperCase();
  return Array.from(upper).length === 1 ? upper : key;
}

export function normalizeKeybinding(binding: string): string | null {
  const parts = binding.trim().replace(/\+\+$/, "+Plus").split("+");
  const key = normalizeKey(parts.pop()?.trim() ?? "");
  if (!key) return null;
  const modifiers = new Set<Modifier>();
  for (const part of parts) {
    const modifier = MODIFIER_NAMES.get(part.trim().toLowerCase());
    if (!modifier || modifiers.has(modifier)) return null;
    modifiers.add(modifier);
  }
  return [...MODIFIERS.filter((modifier) => modifiers.has(modifier)), key].join("+");
}

function isTextComposition(event: KeyEvent): boolean {
  return Boolean(
    event.isComposing || event.keyCode === 229 || event.getModifierState?.("AltGraph"),
  );
}

export function keybindingFromEvent(event: KeyEvent): string | null {
  if (isTextComposition(event)) return null;
  const key = normalizeKey(event.key);
  if (!key) return null;
  return [
    ...(event.ctrlKey ? ["Control"] : []),
    ...(event.metaKey ? ["Meta"] : []),
    ...(event.altKey ? ["Alt"] : []),
    ...(event.shiftKey ? ["Shift"] : []),
    key,
  ].join("+");
}

export function keybindingsFor(
  action: KeybindingAction,
  overrides: KeybindingOverrides = {},
  platform: Platform = currentPlatform(),
): readonly string[] {
  return overrides[action] ?? [(platform === "mac" ? "Meta+" : "Control+") + ACTIONS.get(action)];
}

export function formatKeybinding(binding: string, platform: Platform = currentPlatform()): string {
  return binding
    .split("+")
    .map((part) => {
      if (part === "Control") return "Ctrl";
      if (part === "Meta")
        return platform === "mac" ? "⌘" : platform === "windows" ? "Win" : "Super";
      return DISPLAY_KEYS.get(part) ?? part;
    })
    .join("+");
}

export function ariaKeyshortcuts(bindings: readonly string[]): string | undefined {
  return bindings.length ? bindings.join(" ") : undefined;
}

export function keybindingLabel(
  action: KeybindingAction,
  overrides: KeybindingOverrides,
): string | undefined {
  const bindings = keybindingsFor(action, overrides);
  return bindings.length
    ? bindings.map((binding) => formatKeybinding(binding)).join(" / ")
    : undefined;
}

function isReserved(binding: string): boolean {
  const parts = binding.split("+");
  const key = parts.pop()!;
  const ctrlKey = parts.includes("Control");
  const metaKey = parts.includes("Meta");
  const shiftKey = parts.includes("Shift");
  const altKey = parts.includes("Alt");
  return (
    (!ctrlKey && !metaKey) ||
    EDITOR_KEYS.has(key) ||
    (!altKey && EDITING_COMMAND_KEYS.has(key)) ||
    (!altKey && shiftKey && key === "Space") ||
    Boolean(
      windowShortcutAction({ key: key === "Plus" ? "+" : key, ctrlKey, metaKey, shiftKey, altKey }),
    )
  );
}

export function validateKeybinding(
  binding: string,
  action: KeybindingAction,
  overrides: KeybindingOverrides,
  index?: number,
): KeybindingIssue | null {
  const normalized = normalizeKeybinding(binding);
  if (!normalized) return { kind: "invalid" };
  if (isReserved(normalized)) return { kind: "reserved" };
  if (
    keybindingsFor(action, overrides).some(
      (value, position) => value === normalized && position !== index,
    )
  )
    return { kind: "duplicate" };
  const defaultAction = DEFAULT_MATCHES.get(normalized);
  if (defaultAction && defaultAction !== action && overrides[defaultAction] === undefined)
    return { kind: "conflict", action: defaultAction };
  for (const { id } of KEYBINDING_ACTIONS)
    if (id !== action && overrides[id]?.includes(normalized))
      return { kind: "conflict", action: id };
  return null;
}

export function resolveKeybinding(
  event: KeyEvent,
  overrides: KeybindingOverrides,
): KeybindingAction | undefined {
  if (isTextComposition(event)) return;
  const binding = keybindingFromEvent(event);
  if (binding) {
    for (const { id } of KEYBINDING_ACTIONS) if (overrides[id]?.includes(binding)) return id;
    const action = DEFAULT_MATCHES.get(binding);
    if (action && overrides[action] === undefined) return action;
  }
  if (overrides.terminal === undefined && isTerminalShortcut(event)) return "terminal";
}

export function keybindingResetConflict(
  action: KeybindingAction,
  overrides: KeybindingOverrides,
): KeybindingIssue | null {
  for (const { id } of KEYBINDING_ACTIONS)
    if (id !== action && overrides[id]?.some((binding) => DEFAULT_MATCHES.get(binding) === action))
      return { kind: "conflict", action: id };
  return null;
}

export function restoreKeybindingOverrides(value: unknown): KeybindingOverrides {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const record = value as Record<string, unknown>;
  const overrides: KeybindingOverrides = {};
  for (const { id } of KEYBINDING_ACTIONS) {
    const values = record[id];
    if (!Array.isArray(values)) continue;
    const bindings = values
      .flatMap((item) => (typeof item === "string" ? (normalizeKeybinding(item) ?? []) : []))
      .filter((binding) => !isReserved(binding));
    if (values.length === 0 || bindings.length > 0) overrides[id] = [...new Set(bindings)];
  }
  const taken = new Set<string>();
  for (const [binding, action] of DEFAULT_MATCHES)
    if (overrides[action] === undefined) taken.add(binding);
  for (const { id } of KEYBINDING_ACTIONS) {
    const bindings = overrides[id];
    if (!bindings) continue;
    overrides[id] = bindings.filter((binding) => {
      if (taken.has(binding)) return false;
      taken.add(binding);
      return true;
    });
  }
  return overrides;
}
