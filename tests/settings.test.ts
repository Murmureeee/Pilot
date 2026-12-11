import * as fs from "node:fs";
import { mkdtempDisposableSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { SETTINGS_FILE_NAME, SETTINGS_FORMAT_VERSION } from "../src/main/constants";
import {
  loadSettings,
  prepareSettingsChange,
  prepareSettingsInput,
  saveSettings,
  toPublicSettings,
  validateSettingsInput,
} from "../src/main/settings";
import { updateActiveModel } from "../src/main/settings/models";
import type { Settings } from "../src/main/settings/types";
import { CONVERSATION_DISPLAY_MODES } from "../src/shared/constants";
import type { ExternalEditor, SettingsInput } from "../src/shared/contract";
import { effectiveModelCapabilities } from "../src/shared/model-capabilities";
import { modelCatalogInput } from "../src/shared/providers";

vi.mock("electron", () => ({ safeStorage: { isEncryptionAvailable: () => false } }));
vi.mock("node:fs", { spy: true });

async function mergeSettingsInput(current: Settings, input: SettingsInput): Promise<Settings> {
  return (await prepareSettingsInput(input))(current);
}

it("defaults to standard conversation display and persists each selection across restarts", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-conversation-display-"));
  const defaults = loadSettings(profile.path);
  expect(toPublicSettings(defaults).conversationDisplay).toBe("standard");
  saveSettings(profile.path, defaults);
  expect(toPublicSettings(loadSettings(profile.path)).conversationDisplay).toBe("standard");

  for (const conversationDisplay of CONVERSATION_DISPLAY_MODES) {
    const select = await prepareSettingsChange({
      kind: "preferences",
      values: { conversationDisplay },
    });
    saveSettings(profile.path, select(loadSettings(profile.path)));
    expect(toPublicSettings(loadSettings(profile.path)).conversationDisplay).toBe(
      conversationDisplay,
    );
  }

  const preferences = await prepareSettingsChange({
    kind: "preferences",
    values: { persona: "test" },
  });
  saveSettings(profile.path, preferences(loadSettings(profile.path)));
  const saved = loadSettings(profile.path);
  expect(toPublicSettings(saved).conversationDisplay).toBe("detailed");
  fs.writeFileSync(
    join(profile.path, SETTINGS_FILE_NAME),
    JSON.stringify({
      ...saved,
      conversationDisplay: "invalid",
      formatVersion: SETTINGS_FORMAT_VERSION,
    }),
  );
  const recovered = toPublicSettings(loadSettings(profile.path));
  expect(recovered.conversationDisplay).toBe("standard");
  expect(recovered.persona).toBe("test");
  expect(recovered.recovery).toBeUndefined();
});

it("persists project model IDs through settings edits without exposing credentials", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-project-model-settings-"));
  const project = realpathSync.native(profile.path);
  const initial = loadSettings(profile.path);
  const provider = initial.providers[0];
  const selected = { providerId: provider.id, modelId: provider.modelId };
  expect(initial.projectModels).toBeUndefined();
  saveSettings(profile.path, {
    ...initial,
    providers: [{ ...provider, apiKey: "fixture-ciphertext" }],
    projectModels: { [project]: selected },
  });
  const saved = loadSettings(profile.path);
  const edited = (
    await prepareSettingsChange({ kind: "preferences", values: { persona: "fixture" } })
  )(saved);
  expect(edited.projectModels).toEqual({ [project]: selected });
  expect(toPublicSettings(edited).projectModels).toEqual({ [project]: selected });
  expect(toPublicSettings(edited).providers[0]).not.toHaveProperty("apiKey");
});

it("preserves native provider endpoints and separates credentials when the URL changes", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-native-endpoint-"));
  const claude = {
    id: "claude",
    kind: "anthropic" as const,
    name: "Claude",
    modelId: "claude-model",
  };
  const gemini = {
    id: "gemini",
    kind: "gemini" as const,
    name: "Gemini",
    modelId: "gemini-model",
  };
  const installed = {
    providers: [{ ...claude, apiKey: "fixture-ciphertext" }],
    activeProviderId: "claude",
  };
  const update = { providers: [claude, gemini], activeProviderId: "gemini" };
  const merged = await mergeSettingsInput(installed, update);
  expect(merged.providers[0]).toMatchObject({ apiKey: "fixture-ciphertext" });
  expect(merged.providers[1].baseUrl).toBeUndefined();
  const custom = await mergeSettingsInput(merged, {
    ...update,
    providers: [
      { ...claude, baseUrl: " https://relay.example.test " },
      { ...gemini, baseUrl: "https://google-relay.example.test/v1beta" },
    ],
  });
  saveSettings(profile.path, custom);
  expect(loadSettings(profile.path).providers).toMatchObject([
    { ...claude, baseUrl: "https://relay.example.test" },
    { ...gemini, baseUrl: "https://google-relay.example.test/v1beta" },
  ]);
  expect(custom.providers[0].apiKey).toBeUndefined();
});

it("merges a scoped provider edit and preferences into the latest catalog", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-scoped-provider-"));
  const initial = loadSettings(profile.path);
  const primary = initial.providers[0]!;
  const utility = { ...primary, id: "utility", name: "Utility" };
  const applyEdit = await prepareSettingsChange({
    kind: "save-provider",
    provider: { ...primary, name: "Updated" },
  });
  const selection = { providerId: utility.id, modelId: utility.modelId };
  const latest = { ...initial, providers: [primary, utility], activeProviderId: utility.id };
  const updated = applyEdit(latest);
  expect(updated.providers.map(({ name }) => name)).toEqual(["Updated", "Utility"]);
  expect(updated.activeProviderId).toBe(utility.id);
  const applyPreferences = await prepareSettingsChange({
    kind: "preferences",
    values: { auxiliaryModel: selection, subtaskModel: selection },
  });
  const selected = applyPreferences(updated);
  expect(selected.providers).toEqual(updated.providers);
  expect(selected.auxiliaryModel).toEqual(selection);
  const remove = await prepareSettingsChange({ kind: "remove-provider", providerId: utility.id });
  const removed = remove(selected);
  expect(removed.activeProviderId).toBe(primary.id);
  expect(removed.auxiliaryModel).toBeUndefined();
  expect(removed.subtaskModel).toEqual(selection);
});

it("persists an auxiliary selection and clears it when its catalog entry is removed", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-aux-model-"));
  const defaults = loadSettings(profile.path);
  expect(toPublicSettings(defaults).auxiliaryModel).toBeNull();
  const selection = { providerId: "utility", modelId: "small" };
  const primary = defaults.providers[0]!;
  const settings = {
    activeProviderId: primary.id,
    providers: [
      primary,
      {
        id: "utility",
        name: "Utility",
        kind: "openai-compatible" as const,
        baseUrl: "http://127.0.0.1:8000/v1",
        modelId: "small",
      },
    ],
    auxiliaryModel: selection,
  };
  expect(validateSettingsInput(settings)).toBeUndefined();
  saveSettings(profile.path, await mergeSettingsInput(defaults, settings));
  const current = loadSettings(profile.path);
  expect(toPublicSettings(current).auxiliaryModel).toEqual(selection);
  const { auxiliaryModel: _selection, ...other } = settings;
  expect((await mergeSettingsInput(current, other)).auxiliaryModel).toEqual(selection);
  expect(
    (await mergeSettingsInput(current, { ...settings, auxiliaryModel: null })).auxiliaryModel,
  ).toBeUndefined();
  expect(
    (await mergeSettingsInput(current, { ...other, providers: [primary] })).auxiliaryModel,
  ).toBeUndefined();
  expect(validateSettingsInput({ ...settings, providers: [primary] })).toContain("辅助模型");
});

it("persists a subtask selection and preserves its identity if its model is removed", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-subtask-model-"));
  const defaults = loadSettings(profile.path);
  expect(toPublicSettings(defaults).subtaskModel).toBeNull();
  const primary = defaults.providers[0]!;
  const subtaskModel = { providerId: "utility", modelId: primary.modelId };
  const providers = [primary, { ...primary, id: subtaskModel.providerId, name: "Utility" }];
  const settings = { activeProviderId: primary.id, providers };
  const input = { ...settings, subtaskModel };
  expect(validateSettingsInput(input)).toBeUndefined();
  saveSettings(profile.path, await mergeSettingsInput(defaults, input));
  const current = loadSettings(profile.path);
  expect(toPublicSettings(current).subtaskModel).toEqual(subtaskModel);

  const withoutUtility = { ...settings, providers: [primary] };
  expect(validateSettingsInput({ ...withoutUtility, subtaskModel })).toContain(
    "子代理模型已不可用",
  );
  const removedModel = await mergeSettingsInput(current, withoutUtility);
  expect(toPublicSettings(removedModel).subtaskModel).toEqual(subtaskModel);
  const follow = await mergeSettingsInput(removedModel, { ...withoutUtility, subtaskModel: null });
  expect(toPublicSettings(follow).subtaskModel).toBeNull();
});

it("defaults older settings to VS Code and preserves a saved editor on other settings saves", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-editor-settings-"));
  const settings = loadSettings(profile.path);
  saveSettings(profile.path, settings);
  expect(toPublicSettings(loadSettings(profile.path)).externalEditor).toEqual({ kind: "vscode" });

  const externalEditor: ExternalEditor = {
    kind: "custom",
    command: "editor",
    args: ["--go", "{file}:{line}"],
  };
  saveSettings(profile.path, { ...settings, externalEditor });
  const reopened = loadSettings(profile.path);
  expect(toPublicSettings(reopened).externalEditor).toEqual(externalEditor);
  const updated = await mergeSettingsInput(reopened, {
    providers: reopened.providers,
    activeProviderId: reopened.activeProviderId,
    persona: "Keep the editor preference.",
  });
  saveSettings(profile.path, updated);
  expect(loadSettings(profile.path).externalEditor).toEqual(externalEditor);
});

it("defaults to automatic update downloads and preserves an explicit opt-out", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-update-settings-"));
  const settings = loadSettings(profile.path);
  saveSettings(profile.path, settings);
  expect(toPublicSettings(loadSettings(profile.path)).autoDownloadUpdates).toBe(true);

  saveSettings(profile.path, { ...settings, autoDownloadUpdates: false });
  const reopened = loadSettings(profile.path);
  expect(toPublicSettings(reopened).autoDownloadUpdates).toBe(false);
  saveSettings(
    profile.path,
    await mergeSettingsInput(reopened, {
      providers: reopened.providers,
      activeProviderId: reopened.activeProviderId,
      persona: "Keep the update preference.",
    }),
  );
  expect(toPublicSettings(loadSettings(profile.path)).autoDownloadUpdates).toBe(false);
});

it("keeps a project's after-turn command and shell through ordinary settings saves", async () => {
  using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-after-turn-settings-"));
  const settings = loadSettings(profile.path);
  const afterTurnVerification = {
    [profile.path]: { kind: "test", command: "node check.cjs", shell: "bash" },
  } as const;
  saveSettings(profile.path, { ...settings, afterTurnVerification });
  const reopened = loadSettings(profile.path);
  const updated = await mergeSettingsInput(reopened, {
    providers: reopened.providers,
    activeProviderId: reopened.activeProviderId,
    persona: "Keep the project settings.",
  });
  saveSettings(profile.path, updated);
  expect(loadSettings(profile.path).afterTurnVerification).toEqual(afterTurnVerification);
});

describe("settings recovery", () => {
  it("migrates unversioned settings on save while preserving credentials and authorization rules", () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-settings-version-"));
    const path = join(profile.path, "settings.json");
    const initial = {
      activeProviderId: "example",
      providers: [
        {
          id: "example",
          kind: "openai-compatible",
          name: "Example",
          baseUrl: "https://example.test/v1",
          modelId: "sample",
          apiKey: "fixture-ciphertext",
        },
      ],
      toolRules: [{ toolName: "read_file" }],
    };
    const bytes = JSON.stringify(initial);
    fs.writeFileSync(path, bytes);

    const loaded = loadSettings(profile.path);
    expect(fs.readFileSync(path, "utf8")).toBe(bytes);
    expect(loaded.providers[0].apiKey).toBe("fixture-ciphertext");
    saveSettings(profile.path, { ...loaded, logLevel: "warn" });
    expect(JSON.parse(fs.readFileSync(path, "utf8"))).toMatchObject({
      ...initial,
      formatVersion: SETTINGS_FORMAT_VERSION,
      logLevel: "warn",
    });
    expect(toPublicSettings(loadSettings(profile.path)).recovery).toBeUndefined();
  });

  it("does not recover, replace or back up newer settings even when the payload is unrecognized", () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-settings-version-"));
    const path = join(profile.path, "settings.json");
    const stale = loadSettings(profile.path);
    const version = SETTINGS_FORMAT_VERSION + 1;
    const bytes = JSON.stringify({
      formatVersion: version,
      newerSettings: { models: ["fixture"] },
    });
    fs.writeFileSync(path, bytes);

    const loaded = loadSettings(profile.path);
    expect(toPublicSettings(loaded).recovery).toEqual({ status: "upgrade", path, version });
    expect(() => saveSettings(profile.path, loaded)).toThrow(/升级 Pilot/);
    expect(() => saveSettings(profile.path, stale)).toThrow(/升级 Pilot/);
    expect(fs.readFileSync(path, "utf8")).toBe(bytes);
    expect(fs.readdirSync(profile.path)).toEqual(["settings.json"]);
  });

  it.each([
    Buffer.from('{"providers":[{"apiKey":"saved"}'),
    Buffer.from('{"providers":[null],"activeProviderId":"saved"}'),
  ])(
    "backs up invalid settings and keeps the notice through saves and reloads",
    async (original) => {
      using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-settings-recovery-"));
      const path = join(profile.path, "settings.json");
      fs.writeFileSync(path, original);

      const recovered = loadSettings(profile.path);
      expect(recovered.providers.map(({ id }) => id)).toEqual(["faux-default"]);
      const backup = recovered.recoveredFrom!;
      expect(backup).toMatch(/settings\.corrupt-\d{8}-\d{6}\.json$/);
      expect(fs.readFileSync(backup)).toEqual(original);
      expect(toPublicSettings(recovered).recovery).toEqual({ status: "recovered", path: backup });

      const edited = await mergeSettingsInput(recovered, {
        providers: recovered.providers,
        activeProviderId: recovered.activeProviderId,
        persona: "saved after recovery",
      });
      saveSettings(profile.path, edited);
      expect(loadSettings(profile.path)).toMatchObject({
        recoveredFrom: backup,
        persona: edited.persona,
      });
      expect(fs.readdirSync(profile.path)).toHaveLength(2);
    },
  );

  it("leaves the original intact and blocks saves until it can be backed up", () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-settings-blocked-"));
    const path = join(profile.path, "settings.json");
    const original = Buffer.from([0x7b, 0xff]);
    fs.writeFileSync(path, original);
    const backup = vi.mocked(fs.copyFileSync).mockImplementationOnce(() => {
      throw new Error("Simulated backup failure");
    });
    try {
      const defaults = loadSettings(profile.path);
      expect(toPublicSettings(defaults).recovery).toEqual({ status: "blocked", path });
      expect(() => saveSettings(profile.path, { providers: [], activeProviderId: "" })).toThrow(
        /无法保存设置/,
      );
      expect(fs.readFileSync(path)).toEqual(original);
      expect(fs.readdirSync(profile.path)).toEqual(["settings.json"]);
    } finally {
      backup.mockReset();
    }
    const recovered = loadSettings(profile.path);
    expect(fs.readFileSync(recovered.recoveredFrom!)).toEqual(original);
  });
});

describe("tool environment settings", () => {
  it("loads old settings, persists the folder and preserves it on unrelated saves", async () => {
    using appData = mkdtempDisposableSync(join(tmpdir(), "pi-settings-"));
    using project = mkdtempDisposableSync(join(tmpdir(), "pi-project-"));
    const legacy = { providers: [], activeProviderId: "" };
    saveSettings(appData.path, legacy);
    const current = loadSettings(appData.path);
    expect(toPublicSettings(current)).toMatchObject({
      workingDirectory: null,
      commandShell: process.platform === "win32" ? "powershell" : "bash",
      logLevel: "info",
    });
    const configured = await mergeSettingsInput(current, {
      ...legacy,
      workingDirectory: project.path,
      commandShell: "bash",
    });
    saveSettings(appData.path, configured);
    const edited = await mergeSettingsInput(loadSettings(appData.path), {
      ...legacy,
      persona: "hello",
    });
    expect(toPublicSettings(edited)).toMatchObject({
      workingDirectory: realpathSync(project.path),
      commandShell: "bash",
    });
    expect(
      (await mergeSettingsInput(edited, { ...legacy, workingDirectory: null })).workingDirectory,
    ).toBeUndefined();
    await expect(
      mergeSettingsInput(edited, { ...legacy, workingDirectory: "relative" }),
    ).rejects.toThrow(/无法使用该工作目录/);
    expect(validateSettingsInput({ ...legacy, commandShell: "unknown" as never })).toBe(
      "不支持此命令环境。",
    );
  });

  it("keeps the saved log level when other preferences are updated", async () => {
    using appData = mkdtempDisposableSync(join(tmpdir(), "pilot-log-settings-"));
    const legacy = { providers: [], activeProviderId: "" };
    saveSettings(appData.path, { ...legacy, logLevel: "off" });
    const edited = await mergeSettingsInput(loadSettings(appData.path), {
      ...legacy,
      persona: "hello",
    });
    expect(toPublicSettings(edited).logLevel).toBe("off");
    expect(toPublicSettings({ ...legacy, logLevel: "invalid" as never }).logLevel).toBe("info");
  });

  it("round-trips shell-specific approvals and keeps legacy entries available to revoke", async () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-command-rules-"));
    const settings: Settings = {
      providers: [],
      activeProviderId: "",
      toolRules: [
        { toolName: "bash" },
        { toolName: "bash", commandPrefix: { shell: "powershell", args: ["pnpm", "test"] } },
        { toolName: "bash", commandPrefix: { shell: "bash", args: ["git", "status"] } },
        { toolName: "edit_file", pathPrefix: "src/" },
      ],
    };
    saveSettings(profile.path, settings);
    const edited = await mergeSettingsInput(loadSettings(profile.path), {
      ...settings,
      persona: "updated",
    });
    saveSettings(profile.path, edited);
    expect(toPublicSettings(loadSettings(profile.path)).toolRules).toEqual(settings.toolRules);
  });

  it("preserves a saved credential only while the provider type and endpoint stay the same", async () => {
    const original: Settings = {
      activeProviderId: "compatible",
      providers: [
        {
          id: "compatible",
          name: "Original endpoint",
          kind: "openai-compatible",
          baseUrl: "https://example.test/v1",
          modelId: "sample",
          apiKey: "saved-ciphertext",
        },
      ],
    };
    const { apiKey: _savedKey, ...provider } = original.providers[0];
    expect(
      (
        await mergeSettingsInput(original, {
          ...original,
          providers: [{ ...provider, modelId: "next" }],
        })
      ).providers[0].apiKey,
    ).toBe("saved-ciphertext");
    expect(
      (
        await mergeSettingsInput(original, {
          ...original,
          providers: [{ ...provider, baseUrl: "http://127.0.0.1:11434/v1" }],
        })
      ).providers[0].apiKey,
    ).toBeUndefined();
  });

  it("requires system encryption for new API keys and only exposes credential presence", async () => {
    const previous: Settings = {
      activeProviderId: "example",
      providers: [
        {
          id: "example",
          name: "Example",
          kind: "openai-responses",
          modelId: "sample",
          baseUrl: "https://example.test/v1",
          apiKey: "existing-ciphertext",
        },
      ],
    };
    const [provider] = previous.providers;
    await expect(
      mergeSettingsInput(previous, {
        ...previous,
        providers: [{ ...provider, apiKey: "new-secret" }],
      }),
    ).rejects.toThrow("系统密钥服务不可用，无法保存密钥。");
    expect(previous.providers[0].apiKey).toBe("existing-ciphertext");
    expect(toPublicSettings(previous).providers[0]).toMatchObject({ hasKey: true });
    expect(toPublicSettings(previous).providers[0]).not.toHaveProperty("apiKey");
  });
});

describe("saved models and thinking levels", () => {
  it("changes only the active provider and rejects activation without a saved model", async () => {
    const primary = { id: "primary", kind: "faux" as const, name: "Primary", modelId: "default" };
    const secondary = { ...primary, id: "secondary", apiKey: "encrypted", modelId: "other" };
    const empty = { ...primary, id: "empty", modelId: "" };
    const current: Settings = {
      providers: [primary, secondary, empty],
      activeProviderId: primary.id,
      persona: "saved while switching",
    };
    const activate = await prepareSettingsChange({
      kind: "activate-provider",
      providerId: secondary.id,
    });
    expect(activate(current)).toEqual({ ...current, activeProviderId: secondary.id });
    const activateEmpty = await prepareSettingsChange({
      kind: "activate-provider",
      providerId: empty.id,
    });
    expect(() => activateEmpty(current)).toThrow(/至少一个模型/);
  });

  it("migrates legacy single-model providers and persists a multi-model selection", async () => {
    using appData = mkdtempDisposableSync(join(tmpdir(), "pilot-model-settings-"));
    const provider = {
      id: "local",
      kind: "openai-compatible" as const,
      name: "Local",
      baseUrl: "http://localhost:11434/v1",
      modelId: "legacy",
    };
    const other = { ...provider, id: "other", modelId: "other-model" };
    saveSettings(appData.path, {
      providers: [{ ...provider, apiKey: "ciphertext" }, other],
      activeProviderId: "local",
    });
    const legacy = loadSettings(appData.path);
    expect(toPublicSettings(legacy).providers[0].models).toEqual([
      {
        id: "legacy",
        name: "legacy",
        automatic: {
          contextWindow: 128000,
          contextWindowSource: "estimated",
          maxTokens: 8192,
          supportsImages: false,
          supportsThinking: false,
        },
      },
    ]);
    const updated = await mergeSettingsInput(legacy, {
      providers: [
        {
          ...provider,
          models: [
            { id: "legacy", name: "Legacy" },
            { id: "next", name: "New model" },
          ],
        },
        other,
      ],
      activeProviderId: "local",
      thinkingLevels: ["max", "high", "high"],
    });
    const selected = updateActiveModel(updated, "local", "next");
    saveSettings(appData.path, selected);
    const restored = loadSettings(appData.path);
    expect(restored.activeProviderId).toBe("local");
    expect(restored.providers[0]).toMatchObject({ modelId: "next", apiKey: "ciphertext" });
    expect(restored.providers[1].modelId).toBe("other-model");
    expect(toPublicSettings(restored)).toMatchObject({
      thinkingLevels: ["high", "max"],
      thinkingLevel: "high",
    });
    expect(toPublicSettings(restored).providers[0].models).toHaveLength(2);
    expect(toPublicSettings(restored).providers[0]).not.toHaveProperty("apiKey");
    expect(() => updateActiveModel(restored, "other", "other-model")).toThrow(/当前提供方/);
    expect(() => updateActiveModel(restored, "local", "other-model")).toThrow(/当前提供方/);
  });

  it("keeps model lists through unrelated changes and requires a model for the active provider", async () => {
    const provider = {
      id: "s",
      kind: "faux" as const,
      name: "Demo",
      modelId: "current",
      models: [
        { id: "current", name: "Current" },
        { id: "second", name: "Second" },
      ],
    };
    const current = { providers: [provider], activeProviderId: "s" };
    const edited = await mergeSettingsInput(current, {
      providers: [{ ...provider, models: undefined }],
      activeProviderId: "s",
      persona: "sample",
    });
    expect(edited.providers[0].models).toEqual(provider.models);
    expect(
      validateSettingsInput({
        providers: [{ ...provider, modelId: "", models: [] }],
        activeProviderId: "s",
      }),
    ).toMatch(/至少一个模型/);
  });

  it("persists reported capabilities separately from explicit overrides and clearing them", async () => {
    using profile = mkdtempDisposableSync(join(tmpdir(), "pilot-capability-settings-"));
    const model = {
      id: "vision",
      name: "Vision",
      contextWindow: 32_768,
      maxTokens: 4096,
      supportsImages: true,
      supportsThinking: true,
      cost: { input: 1.5 },
      overrides: { contextWindow: 8192, supportsImages: false },
    };
    const settings: Settings = {
      activeProviderId: "local",
      providers: [
        {
          id: "local",
          kind: "openai-compatible",
          baseUrl: "http://localhost:1234/v1",
          modelId: model.id,
          name: "Local",
          models: [model],
        },
      ],
    };
    saveSettings(profile.path, settings);
    const loaded = loadSettings(profile.path);
    const publicModel = toPublicSettings(loaded).providers[0].models[0];
    expect(effectiveModelCapabilities(publicModel.automatic, publicModel.overrides)).toEqual({
      contextWindow: 8192,
      contextWindowSource: "override",
      maxTokens: 4096,
      supportsImages: false,
      supportsThinking: true,
    });
    expect(modelCatalogInput([publicModel])).toEqual([model]);
    const cleared = await mergeSettingsInput(loaded, {
      activeProviderId: "local",
      providers: [{ ...loaded.providers[0], models: [{ ...model, overrides: undefined }] }],
    });
    saveSettings(profile.path, cleared);
    const restored = toPublicSettings(loadSettings(profile.path)).providers[0].models[0];
    expect(restored.overrides).toBeUndefined();
    expect(restored.automatic).toEqual({
      contextWindow: 32_768,
      contextWindowSource: "provider",
      maxTokens: 4096,
      supportsImages: true,
      supportsThinking: true,
    });
    expect(restored.cost).toEqual({ input: 1.5 });
  });
});
