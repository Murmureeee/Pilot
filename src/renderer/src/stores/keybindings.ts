// @env browser
import { create } from "zustand";

import {
  keybindingResetConflict,
  keybindingsFor,
  normalizeKeybinding,
  restoreKeybindingOverrides,
  validateKeybinding,
  type KeybindingAction,
  type KeybindingIssue,
  type KeybindingOverrides,
} from "@renderer/lib/keybindings";

interface KeybindingStore {
  overrides: KeybindingOverrides;
  setBinding(action: KeybindingAction, binding: string, index?: number): KeybindingIssue | null;
  removeBinding(action: KeybindingAction, index: number): void;
  resetAction(action: KeybindingAction): KeybindingIssue | null;
  resetAll(): void;
}

const KEYBINDINGS_STORAGE_KEY = "pilot-keybindings";
const STORAGE_VERSION = 1;

function readKeybindings(): KeybindingOverrides {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEYBINDINGS_STORAGE_KEY) ?? "null");
    if (
      !data ||
      typeof data !== "object" ||
      !("version" in data) ||
      data.version !== STORAGE_VERSION
    )
      return {};
    return "overrides" in data ? restoreKeybindingOverrides(data.overrides) : {};
  } catch {
    return {};
  }
}

function saveKeybindings(overrides: KeybindingOverrides): void {
  try {
    localStorage.setItem(
      KEYBINDINGS_STORAGE_KEY,
      JSON.stringify({ version: STORAGE_VERSION, overrides }),
    );
  } catch {
    // Keep edited bindings active if the profile cannot save preferences.
  }
}

export const useKeybindingStore = create<KeybindingStore>((set, get) => {
  const update = (overrides: KeybindingOverrides): void => {
    saveKeybindings(overrides);
    set({ overrides });
  };

  return {
    overrides: readKeybindings(),
    setBinding(action, binding, index) {
      const { overrides } = get();
      const bindings = keybindingsFor(action, overrides);
      const value = normalizeKeybinding(binding);
      if (!value || (index !== undefined && !Object.hasOwn(bindings, index)))
        return { kind: "invalid" };
      const issue = validateKeybinding(value, action, overrides, index);
      if (issue) return issue;
      if (index !== undefined && bindings[index] === value) return null;
      const next = index === undefined ? [...bindings, value] : bindings.toSpliced(index, 1, value);
      update({ ...overrides, [action]: next });
      return null;
    },
    removeBinding(action, index) {
      const { overrides } = get();
      const bindings = keybindingsFor(action, overrides);
      if (Object.hasOwn(bindings, index))
        update({ ...overrides, [action]: bindings.toSpliced(index, 1) });
    },
    resetAction(action) {
      const { overrides } = get();
      if (overrides[action] === undefined) return null;
      const issue = keybindingResetConflict(action, overrides);
      if (issue) return issue;
      const next = { ...overrides };
      delete next[action];
      update(next);
      return null;
    },
    resetAll() {
      update({});
    },
  };
});
