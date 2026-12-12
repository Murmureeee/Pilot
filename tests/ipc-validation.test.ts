import { describe, expect, it } from "vitest";

import { parseIpcArgs } from "../src/main/ipc/validation";
import { IPC, type ProviderInput, type SettingsInput } from "../src/shared/contract";
import type { InvokeArgs, IpcChannel } from "../src/shared/ipc/types";

const sessionId = "48687a06-2cb0-43a1-a627-9752f1621f1b";
const run = { sessionId, runId: "7a6c4360-bb48-4cbd-ae92-b515fdd9ce8b" };
const image = {
  type: "image",
  name: "fixture.png",
  mimeType: "image/png",
  data: "iVBORw0KGgo=",
} as const;
const gitSelection = { path: "file.ts", revision: "a".repeat(64), hunks: [1] };
const comparisonSelection = { kind: "branch", ref: "refs/remotes/origin/main" } as const;
const comparisonDiff = {
  selection: comparisonSelection,
  before: "b".repeat(40),
  after: "c".repeat(40),
  path: "file.ts",
};
const pluginId = "f192288a6029c4eafd0bd219";
const pluginSource = { kind: "git", location: "https://example.test/plugin.git" } as const;
const draft: ProviderInput = {
  id: "local",
  kind: "openai-compatible",
  name: "Local provider",
  baseUrl: "http://127.0.0.1:11434/v1",
  modelId: "",
};
const settings: SettingsInput = {
  providers: [{ ...draft, modelId: "example" }],
  activeProviderId: "local",
  auxiliaryModel: { providerId: "local", modelId: "example" },
  subtaskModel: { providerId: "local", modelId: "example" },
  workingDirectory: null,
  commandShell: "bash",
  persona: "",
  skillsEnabled: ["example-skill"],
};

const valid: InvokeArgs = {
  [IPC.scheduledTasksList]: [],
  [IPC.scheduledTasksSave]: [
    {
      title: "Daily check",
      prompt: "Summarize README",
      directory: "C:/project",
      frequency: "daily",
      start: "2026-11-28T07:30",
      timeZone: "Asia/Shanghai",
      paused: false,
      model: { providerId: "local", modelId: "example" },
      thinkingLevel: "high",
    },
    null,
  ],
  [IPC.scheduledTasksDelete]: [sessionId],
  [IPC.scheduledTasksRun]: [sessionId, null],
  [IPC.ping]: [{ payload: "hello" }],
  [IPC.runAgentSmoke]: [],
  [IPC.appInfo]: [],
  [IPC.menuAction]: ["undo"],
  [IPC.appOpenPath]: ["logs"],
  [IPC.appDiagnosticEvents]: [],
  [IPC.appStorageUsage]: [],
  [IPC.appClearHttpCache]: [sessionId],
  [IPC.appExportDiagnostics]: ["en"],
  [IPC.appExportBackup]: [],
  [IPC.appPreviewBackup]: [],
  [IPC.appCancelBackup]: [sessionId],
  [IPC.appRestoreBackup]: [sessionId],
  [IPC.appBackupResult]: [],
  [IPC.appSetTitlebarTheme]: ["system"],
  [IPC.appSetLocale]: ["en"],
  [IPC.appSetConversationVisible]: [true],
  [IPC.appTaskNotificationHistory]: [],
  [IPC.appRevealTaskNotification]: ["a".repeat(64)],
  [IPC.appGetUpdateStatus]: [],
  [IPC.appCheckForUpdates]: [],
  [IPC.appDownloadUpdate]: [],
  [IPC.appInstallUpdate]: [],
  [IPC.appShowUpdatePackage]: [],
  [IPC.appPreparePagePreview]: ["http://localhost:5173/"],
  [IPC.appPagePreviewReport]: [2, true],
  [IPC.agentPrompt]: ["  preserve prompt whitespace  "],
  [IPC.agentSearchWorkspace]: ["src/报告", "E:/projects/Pilot", sessionId, run.runId],
  [IPC.agentMoreWorkspaceSearch]: [run.runId, 40],
  [IPC.agentCancelWorkspaceSearch]: [run.runId],
  [IPC.agentResolveDroppedPaths]: [sessionId, "E:/project", ["E:/project/report.txt"]],
  [IPC.agentPreviewWorkspaceReference]: [
    { path: "src/报告.md", workingDirectory: "E:/projects/Pilot" },
  ],
  [IPC.agentAbort]: [run],
  [IPC.agentStopSubtask]: [run, "subtask-call"],
  [IPC.agentResume]: [run],
  [IPC.agentCompact]: [sessionId],
  [IPC.agentClearQueue]: [run],
  [IPC.agentNextTurnQueue]: [sessionId],
  [IPC.agentQueueNextTurn]: [sessionId, run.runId, { text: "Later", mentions: [] }, null],
  [IPC.agentWithdrawNextTurn]: [sessionId, run.runId],
  [IPC.agentSteerNextTurn]: [run, sessionId],
  [IPC.agentMoveNextTurn]: [sessionId, run.runId, sessionId, "before"],
  [IPC.agentContinueNextTurns]: [sessionId],
  [IPC.agentGetSnapshot]: [],
  [IPC.agentSyncSnapshot]: [],
  [IPC.sessionNew]: [],
  [IPC.sessionImportPreview]: ["files"],
  [IPC.sessionImportApply]: [sessionId, null, [{ id: run.runId }]],
  [IPC.sessionImportCancel]: [sessionId],
  [IPC.sessionImportPickProject]: [],
  [IPC.sessionCanRelocateProject]: ["E:/project"],
  [IPC.sessionPreviewProjectRelocation]: ["E:/project"],
  [IPC.sessionApplyProjectRelocation]: [sessionId],
  [IPC.sessionCancelProjectRelocation]: [sessionId],
  [IPC.sessionSaveDraft]: [
    sessionId,
    [
      "Review ",
      { type: "file", id: "note.md", label: "note.md", meta: { workingDirectory: "E:/project" } },
    ],
  ],
  [IPC.sessionSaveDraftImages]: [sessionId, [image]],
  [IPC.sessionUpdateSettings]: [
    sessionId,
    { model: { providerId: "local", modelId: "example" }, approvalMode: null },
  ],
  [IPC.sessionSetPlanMode]: [sessionId, true],
  [IPC.sessionSetProjectModel]: [
    sessionId,
    "E:/projects/Pilot",
    { providerId: "local", modelId: "example" },
  ],
  [IPC.sessionReviewPlan]: [sessionId, run.runId, { type: "save", markdown: "1. Inspect a file." }],
  [IPC.sessionPlanAcceptance]: [sessionId, run.runId],
  [IPC.sessionPlanAcceptanceDiff]: [sessionId, run.runId, 0],
  [IPC.sessionSaveGoal]: [sessionId, run.runId],
  [IPC.sessionContinueGoal]: [sessionId, run.runId],
  [IPC.sessionSetGoalStatus]: [sessionId, run.runId, "paused"],
  [IPC.sessionReviewGoalCriterion]: [sessionId, run.runId, 0, "Checked manually"],
  [IPC.sessionGoalEvidence]: [sessionId, run.runId],
  [IPC.sessionGoalDiff]: [sessionId, run.runId, run.runId, 0],
  [IPC.sessionSelectProject]: ["zh"],
  [IPC.sessionOpenDroppedProject]: ["E:/projects/space folder"],
  [IPC.sessionUseRecentProject]: ["E:/projects/Pilot"],
  [IPC.sessionOpenProjectFolder]: ["E:/projects/Pilot"],
  [IPC.sessionRemoveRecentProject]: ["E:/projects/Pilot"],
  [IPC.sessionGitHead]: ["E:/projects/Pilot"],
  [IPC.sessionGitChanges]: [sessionId],
  [IPC.sessionGitDiff]: [sessionId, { path: "file.ts", area: "unstaged" }],
  [IPC.sessionGitPatch]: [sessionId, { range: "comparison", ...comparisonDiff }],
  [IPC.sessionGitComparisonOptions]: [sessionId],
  [IPC.sessionGitComparison]: [sessionId, comparisonSelection],
  [IPC.sessionGitComparisonDiff]: [sessionId, comparisonDiff],
  [IPC.sessionGitDiffContext]: [
    sessionId,
    { revision: sessionId, gapIndex: 0, offset: 0, direction: "backward" },
  ],
  [IPC.sessionStageGit]: [sessionId, { ...gitSelection, area: "unstaged" }],
  [IPC.sessionPreviewGitCommit]: [sessionId, [gitSelection]],
  [IPC.sessionCommitGit]: [sessionId, sessionId, "feat: review changes\n\nDetails"],
  [IPC.sessionGitBranches]: [sessionId],
  [IPC.sessionGitWorktrees]: [sessionId],
  [IPC.sessionWorkerLinks]: [],
  [IPC.sessionWorkerCandidates]: [sessionId],
  [IPC.sessionPreviewWorker]: [
    sessionId,
    { kind: "attach", assignment: "Review docs", workerSessionId: sessionId },
  ],
  [IPC.sessionConfirmWorker]: [sessionId, run.runId],
  [IPC.sessionSaveWorkerHandoff]: [sessionId, "Finished review"],
  [IPC.sessionWorkerEvidence]: [sessionId, run.runId],
  [IPC.sessionCreateGitWorktree]: [
    sessionId,
    { branch: "codex/task", baseBranch: "main", baseCommit: "a".repeat(40) },
  ],
  [IPC.sessionOpenGitWorktree]: [sessionId, sessionId],
  [IPC.sessionPreviewGitWorktree]: [sessionId, sessionId],
  [IPC.sessionApplyGitWorktree]: [sessionId, sessionId, "merge"],
  [IPC.sessionPreviewWorktreeArchive]: [sessionId],
  [IPC.sessionSwitchGitBranch]: [sessionId, sessionId, { kind: "create", branch: "feature/stage" }],
  [IPC.sessionPreviewGitPush]: [sessionId],
  [IPC.sessionPushGit]: [sessionId, sessionId],
  [IPC.sessionPreviewGitPullRequest]: [sessionId],
  [IPC.sessionGitPullRequestChecks]: [sessionId],
  [IPC.sessionCreateGitPullRequest]: [
    sessionId,
    sessionId,
    { base: "main", title: "Changes", body: "First line\n\nSecond line" },
  ],
  [IPC.sessionGitCheckpointDiff]: [sessionId, sessionId, "file.ts"],
  [IPC.sessionPreviewGitRollback]: [
    sessionId,
    { checkpointId: sessionId, revision: sessionId, path: "file.ts", hunks: [0, 1] },
  ],
  [IPC.sessionApplyGitRollback]: [sessionId, sessionId],
  [IPC.sessionOpenGitLine]: [sessionId, { path: "file.ts", area: "staged" }, 4],
  [IPC.sessionOpenWorkspaceFile]: [sessionId, { path: "file.ts", workingDirectory: "E:/project" }],
  [IPC.sessionWorkspaceFileGitHubUrl]: [
    sessionId,
    { path: "file.ts", workingDirectory: "E:/project" },
  ],
  [IPC.sessionRevealWorkspaceFile]: [
    sessionId,
    { path: "file.ts", workingDirectory: "E:/project" },
  ],
  [IPC.sessionSaveWorkspaceFileAs]: [
    sessionId,
    { path: "file.ts", workingDirectory: "E:/project" },
    "en",
  ],
  [IPC.sessionLoad]: [sessionId],
  [IPC.sessionReadImage]: [sessionId, "a".repeat(64)],
  [IPC.sessionReadThumbnail]: [sessionId, "a".repeat(64)],
  [IPC.sessionRename]: [sessionId, "标题"],
  [IPC.sessionDelete]: [sessionId],
  [IPC.sessionPin]: [sessionId, true],
  [IPC.sessionArchive]: [sessionId, false],
  [IPC.sessionArchiveProject]: ["E:/project"],
  [IPC.sessionUnread]: [sessionId, true],
  [IPC.sessionFork]: [sessionId],
  [IPC.sessionBranchMessage]: [sessionId, "s-1", "edit"],
  [IPC.sessionPreviewMessageRollback]: [sessionId, "s-2"],
  [IPC.sessionApplyMessageRollback]: [sessionId, sessionId],
  [IPC.sessionCopy]: [sessionId],
  [IPC.sessionSearch]: ["readme.md"],
  [IPC.sessionExportMarkdown]: [sessionId, "en"],
  [IPC.sessionPersona]: [sessionId, null],
  [IPC.sessionInstructionSources]: [sessionId],
  [IPC.sessionProjectConfig]: [sessionId],
  [IPC.sessionReconnectProjectMcp]: [
    sessionId,
    "E:/project",
    "a".repeat(64),
    "project:1234567890abcdef",
  ],
  [IPC.sessionPreviewProjectExtension]: [sessionId, pluginId],
  [IPC.sessionInstallProjectExtension]: [sessionId, pluginId, pluginId],
  [IPC.sessionSetProjectTrust]: [sessionId, "E:/project", "a".repeat(64)],
  [IPC.sessionPreviewMemory]: [sessionId, "E:/project", "project", "Use pnpm."],
  [IPC.sessionSaveMemory]: [sessionId, run.runId],
  [IPC.sessionUndoMemory]: [sessionId, run.runId],
  [IPC.sessionFileDiff]: [sessionId, sessionId],
  [IPC.sessionUndoFileChange]: [sessionId, sessionId],
  [IPC.sessionVerification]: [sessionId],
  [IPC.sessionRecentVerifications]: [],
  [IPC.sessionSetAfterTurnVerification]: [
    sessionId,
    "E:/project",
    { kind: "test", command: "pnpm test", shell: "powershell" },
  ],
  [IPC.sessionRepairVerification]: [sessionId, run.runId, "en"],
  [IPC.sessionVerificationRun]: [sessionId, sessionId],
  [IPC.sessionStartVerification]: [
    sessionId,
    { workingDirectory: "E:/project", kind: "test", command: "pnpm test --run" },
  ],
  [IPC.sessionStopVerification]: [sessionId, sessionId],
  [IPC.sessionRerunVerification]: [sessionId, sessionId],
  [IPC.sessionTerminals]: [sessionId],
  [IPC.sessionOpenTerminal]: [sessionId, "E:/project", { columns: 80, rows: 24 }],
  [IPC.sessionTerminalOutput]: [sessionId, run.runId],
  [IPC.sessionWriteTerminal]: [sessionId, run.runId, " \x03\r"],
  [IPC.sessionResizeTerminal]: [sessionId, run.runId, { columns: 120, rows: 40 }],
  [IPC.sessionStopTerminal]: [sessionId, run.runId],
  [IPC.sessionContinueBackgroundCommand]: [sessionId, run.runId, "en"],
  [IPC.settingsModelCatalog]: [draft],
  [IPC.settingsTestProvider]: ["local"],
  [IPC.settingsPickWorkingDirectory]: ["zh"],
  [IPC.settingsPickImportDirectory]: ["en"],
  [IPC.settingsPreviewExternalImport]: ["mcp", null],
  [IPC.settingsImportExternal]: ["mcp", null, ["f192288a6029c4eafd0bd219"]],
  [IPC.settingsImportedPlugins]: [],
  [IPC.settingsToggleImportedPlugin]: [pluginId, true],
  [IPC.settingsPickPluginPackage]: ["zip", "en"],
  [IPC.settingsPreviewPluginPackage]: [pluginSource],
  [IPC.settingsInstallPluginPackage]: [pluginSource, pluginId],
  [IPC.settingsUninstallPlugin]: [pluginId],
  [IPC.settingsPluginMarketplaces]: [],
  [IPC.settingsBrowsePluginMarketplace]: ["https://example.test/market.git", true],
  [IPC.settingsRemovePluginMarketplace]: ["https://example.test/market.git"],
  [IPC.settingsSearchMcpRegistry]: ["filesystem"],
  [IPC.settingsMcpRegistrySources]: [],
  [IPC.settingsMarketplaceMcpServers]: [],
  [IPC.settingsAddMcpRegistrySource]: ["https://example.test/v0.1/servers"],
  [IPC.settingsRemoveMcpRegistrySource]: ["https://example.test/v0.1/servers"],
  [IPC.settingsSearchMarketplaceSkills]: ["review"],
  [IPC.settingsResolveMarketplaceSkill]: ["example/skills", "review"],
  [IPC.skillsList]: [sessionId],
  [IPC.skillsRead]: [
    sessionId,
    ".agents/skills/example-skill",
    "E:/project/.agents/skills/example-skill",
  ],
  [IPC.skillsDelete]: [sessionId, "example-skill", "E:/pilot/skills/example-skill"],
  [IPC.skillsImport]: ["en", sessionId],
  [IPC.skillsToggle]: [sessionId, "example-skill", true],
  [IPC.settingsGet]: [],
  [IPC.settingsExportMigration]: [["providers", "workflow"]],
  [IPC.settingsPreviewMigration]: [],
  [IPC.settingsApplyMigration]: [sessionId, { providers: "merge", workflow: "skip" }],
  [IPC.settingsCancelMigration]: [sessionId],
  [IPC.settingsSetProjectHooks]: ["E:/project", "bash", { beforeTool: "git status" }],
  [IPC.settingsUsageReport]: [],
  [IPC.settingsDesktopBackground]: [],
  [IPC.settingsSetDesktopBackground]: ["closeToTray", true],
  [IPC.settingsSetPromptTemplates]: [[{ name: "audit", text: "Review {{file}}." }]],
  [IPC.settingsSave]: [settings],
  [IPC.settingsSetLogLevel]: ["debug"],
  [IPC.settingsSetNotificationsEnabled]: [false],
  [IPC.settingsSetAutoDownloadUpdates]: [false],
  [IPC.settingsSetExternalEditor]: [{ kind: "custom", command: "editor", args: ["{file}:{line}"] }],
  [IPC.settingsSelectModel]: ["local", "example"],
  [IPC.settingsSetThinkingLevel]: ["high"],
  [IPC.settingsRevokeToolRule]: [
    { toolName: "bash", commandPrefix: { shell: "bash", args: ["git", "status"] } },
  ],
  [IPC.settingsDismissRecovery]: [],
  [IPC.settingsMcpList]: [],
  [IPC.settingsMcpSave]: [
    {
      id: sessionId,
      name: "Example MCP",
      enabled: false,
      policy: "confirm",
      transport: { type: "http", url: "http://127.0.0.1:9876/mcp" },
    },
  ],
  [IPC.settingsMcpReconnect]: [sessionId],
  [IPC.settingsMcpOAuthStart]: [{ id: sessionId, revision: "a".repeat(64) }, sessionId, "en"],
  [IPC.settingsMcpOAuthCancel]: [sessionId],
  [IPC.settingsMcpOAuthSignOut]: [{ id: sessionId, revision: "a".repeat(64) }],
  [IPC.settingsMcpRemove]: [sessionId],
  [IPC.toolPermissionRespond]: [run, sessionId, "once"],
  [IPC.toolQuestionRespond]: [run, sessionId, { kind: "text", text: "Use the short version" }],
  [IPC.toolProjectTrustRespond]: [run, sessionId, "trust"],
};

describe("IPC argument validation", () => {
  it("requires a single project directory for batch archive", () => {
    expect(parseIpcArgs(IPC.sessionArchiveProject, ["E:/project"])).toEqual(["E:/project"]);
    for (const args of [[], [" "], ["E:/bad\0project"], ["E:/project", true]]) {
      expect(() => parseIpcArgs(IPC.sessionArchiveProject, args)).toThrow(/Invalid IPC arguments/);
    }
  });

  it("validates the optional project or standalone target for a new chat", () => {
    for (const target of [{ directory: "E:/project" }, { standalone: true }]) {
      expect(parseIpcArgs(IPC.sessionNew, [target])).toEqual([target]);
    }
    for (const target of [
      { directory: " " },
      { directory: "E:/bad\0project" },
      { standalone: false },
      { directory: "E:/project", standalone: true },
    ]) {
      expect(() => parseIpcArgs(IPC.sessionNew, [target])).toThrow(/Invalid IPC arguments/);
    }
  });

  it("validates the project preview revision and the run-scoped trust decision", () => {
    expect(parseIpcArgs(IPC.sessionSetProjectTrust, [sessionId, "E:/project", null])).toEqual([
      sessionId,
      "E:/project",
      null,
    ]);
    expect(() =>
      parseIpcArgs(IPC.sessionSetProjectTrust, [sessionId, "E:/project", "old"]),
    ).toThrow(/Invalid IPC arguments/);
    expect(() => parseIpcArgs(IPC.toolProjectTrustRespond, [run, sessionId, "global"])).toThrow(
      /Invalid IPC arguments/,
    );
  });
  it("checks registry query lengths, cursors and Git subdirectories", () => {
    expect(parseIpcArgs(IPC.settingsSearchMcpRegistry, [""])).toEqual([""]);
    expect(parseIpcArgs(IPC.settingsSearchMcpRegistry, [" search ", "next"])).toEqual([
      "search",
      "next",
    ]);
    const registry = "https://example.test/v0.1/servers";
    expect(parseIpcArgs(IPC.settingsSearchMcpRegistry, ["", undefined, registry])).toEqual([
      "",
      undefined,
      registry,
    ]);
    expect(() => parseIpcArgs(IPC.settingsSearchMarketplaceSkills, ["  "])).toThrow(
      /Invalid IPC arguments/,
    );
    expect(() => parseIpcArgs(IPC.settingsSearchMcpRegistry, ["ab"])).toThrow(
      /Invalid IPC arguments/,
    );
    expect(() => parseIpcArgs(IPC.settingsSearchMcpRegistry, ["search", ""])).toThrow(
      /Invalid IPC arguments/,
    );
    const source = { ...pluginSource, path: "plugins/notes", ref: "v1.0.0", sha: "c".repeat(40) };
    expect(parseIpcArgs(IPC.settingsPreviewPluginPackage, [source])).toEqual([source]);
    for (const invalid of [
      { ...source, path: "../notes" },
      { ...source, path: "/notes" },
      { ...source, ref: "refs/main:other" },
      { ...source, sha: "deadbeef" },
      { ...source, kind: "zip" },
    ])
      expect(() => parseIpcArgs(IPC.settingsPreviewPluginPackage, [invalid])).toThrow(
        /Invalid IPC arguments/,
      );
  });
  it("checks package source types and requires a preview token before installation", () => {
    expect(parseIpcArgs(IPC.settingsPreviewPluginPackage, [pluginId])).toEqual([pluginId]);
    expect(parseIpcArgs(IPC.settingsInstallPluginPackage, [pluginId, pluginId])).toEqual([
      pluginId,
      pluginId,
    ]);
    expect(() => parseIpcArgs(IPC.settingsPickPluginPackage, ["git", "en"])).toThrow(
      /Invalid IPC arguments/,
    );
    expect(() => parseIpcArgs(IPC.settingsInstallPluginPackage, [pluginSource, "stale"])).toThrow(
      /Invalid IPC arguments/,
    );
    for (const source of [
      { kind: "tar", location: "E:/plugin.tar" },
      { kind: "zip", location: " " },
      { kind: "directory", location: "E:/plugin\0folder" },
      { ...pluginSource, token: pluginId },
    ])
      expect(() => parseIpcArgs(IPC.settingsPreviewPluginPackage, [source])).toThrow(
        /Invalid IPC arguments/,
      );
  });

  it("requires an exact command and shell for after-turn verification and allows removal", () => {
    const args = [sessionId, "E:/project"];
    expect(parseIpcArgs(IPC.sessionSetAfterTurnVerification, [...args, null])).toEqual([
      ...args,
      null,
    ]);
    for (const config of [
      { kind: "test", command: " ", shell: "bash" },
      { kind: "test", command: "node check.cjs\0", shell: "bash" },
      { kind: "test", command: "node check.cjs" },
    ])
      expect(() => parseIpcArgs(IPC.sessionSetAfterTurnVerification, [...args, config])).toThrow(
        /Invalid IPC arguments/,
      );
  });

  it("limits memory previews to the supported scopes and checks their text and tokens", () => {
    expect(
      parseIpcArgs(IPC.sessionPreviewMemory, [sessionId, null, "global", "Use pnpm."]),
    ).toEqual([sessionId, null, "global", "Use pnpm."]);
    for (const args of [
      [sessionId, null, "file", "Use pnpm."],
      [sessionId, null, "global", "bad\0text"],
      [sessionId, null, "global", "a".repeat(12_001)],
    ])
      expect(() => parseIpcArgs(IPC.sessionPreviewMemory, args)).toThrow(/Invalid IPC arguments/);
    expect(() => parseIpcArgs(IPC.sessionSaveMemory, [sessionId, "stale"])).toThrow(
      /Invalid IPC arguments/,
    );
  });

  it("requires at least one image for a blank prompt and checks attachment formats", () => {
    const input = { text: "", mentions: [], images: [image] };
    expect(parseIpcArgs(IPC.agentPrompt, [input])).toEqual([input]);
    expect(() => parseIpcArgs(IPC.agentPrompt, [{ ...input, images: [] }])).toThrow(
      /Invalid IPC arguments/,
    );
    expect(() =>
      parseIpcArgs(IPC.sessionSaveDraftImages, [
        sessionId,
        [{ ...image, mimeType: "image/svg+xml" }],
      ]),
    ).toThrow(/Invalid IPC arguments/);
    expect(() =>
      parseIpcArgs(IPC.sessionSaveDraftImages, [sessionId, [{ ...image, mimeType: "image/jpeg" }]]),
    ).toThrow(/Invalid IPC arguments/);
    expect(() =>
      parseIpcArgs(IPC.sessionSaveDraftImages, [
        sessionId,
        Array.from({ length: 5 }, () => ({ ...image })),
      ]),
    ).toThrow(/Invalid IPC arguments/);
  });

  it("accepts all-project, unlinked, and project-scoped transcript searches", () => {
    for (const project of [null, "E:/projects/Pilot"]) {
      const args = ["readme.md", project];
      expect(parseIpcArgs(IPC.sessionSearch, args)).toEqual(args);
    }
  });
  it("preserves valid inputs and enforces argument counts on every invoke channel", () => {
    for (const channel of Object.values(IPC)) {
      const args = valid[channel];
      expect(parseIpcArgs(channel, args)).toEqual(args);
      expect(() => parseIpcArgs(channel, [...args, null, null])).toThrow(/Invalid IPC arguments/);
    }
    for (const channel of Object.values(IPC).filter((name) => valid[name].length > 0)) {
      expect(() => parseIpcArgs(channel, valid[channel].slice(0, -1))).toThrow(
        /Invalid IPC arguments/,
      );
    }
  });

  it("accepts a compaction focus and a context-overflow retry flag", () => {
    expect(parseIpcArgs(IPC.agentCompact, [sessionId, "保留重点"])).toEqual([
      sessionId,
      "保留重点",
    ]);
    expect(parseIpcArgs(IPC.agentResume, [run, true])).toEqual([run, true]);
  });

  it("toggles plan mode independently and requires a proposal revision for review decisions", () => {
    expect(parseIpcArgs(IPC.sessionSetPlanMode, [sessionId, false])).toEqual([sessionId, false]);
    expect(() =>
      parseIpcArgs(IPC.sessionUpdateSettings, [sessionId, { approvalMode: "plan" }]),
    ).toThrow(/Invalid IPC arguments/);
    const decision = [sessionId, run.runId, { type: "execute" }];
    expect(parseIpcArgs(IPC.sessionReviewPlan, decision)).toEqual(decision);
    expect(
      parseIpcArgs(IPC.sessionReviewPlan, [
        sessionId,
        run.runId,
        { type: "revise", feedback: " Refine the plan. " },
      ]),
    ).toEqual([sessionId, run.runId, { type: "revise", feedback: "Refine the plan." }]);
    expect(() =>
      parseIpcArgs(IPC.sessionReviewPlan, [
        sessionId,
        run.runId,
        { type: "revise", feedback: " " },
      ]),
    ).toThrow(/Invalid IPC arguments/);
    expect(() => parseIpcArgs(IPC.settingsSave, [{ ...settings, approvalMode: "plan" }])).toThrow(
      /Invalid IPC arguments/,
    );
  });

  it("accepts Responses providers for catalog, connection tests, and settings", () => {
    const responses = { ...draft, kind: "openai-responses", modelId: "test-model" };
    expect(parseIpcArgs(IPC.settingsModelCatalog, [responses])).toEqual([responses]);
    expect(parseIpcArgs(IPC.settingsTestProvider, [responses])).toEqual([responses]);
    const input = { ...settings, providers: [responses] };
    expect(parseIpcArgs(IPC.settingsSave, [input])).toEqual([input]);
  });

  it("accepts native Gemini and custom Claude endpoints for provider operations", () => {
    const claude = { ...draft, kind: "anthropic", baseUrl: "https://relay.example.test" };
    const gemini = { ...draft, id: "gemini", kind: "gemini", baseUrl: undefined };
    for (const provider of [claude, gemini]) {
      expect(parseIpcArgs(IPC.settingsModelCatalog, [provider])).toEqual([provider]);
      expect(parseIpcArgs(IPC.settingsTestProvider, [provider])).toEqual([provider]);
    }
    const input = { ...settings, providers: [claude, gemini] };
    expect(parseIpcArgs(IPC.settingsSave, [input])).toEqual([input]);
    expect(() =>
      parseIpcArgs(IPC.settingsModelCatalog, [{ ...gemini, baseUrl: "file:///models" }]),
    ).toThrow(/Invalid IPC arguments/);
  });

  it("accepts the directory the composer used for a prompt or file search", () => {
    const args = ["review the selected file", "E:/projects/Pilot"];
    expect(parseIpcArgs(IPC.agentPrompt, args)).toEqual(args);
    expect(parseIpcArgs(IPC.agentPrompt, [args[0], null])).toEqual([args[0], null]);
    const search = [...args, sessionId, run.runId];
    expect(parseIpcArgs(IPC.agentSearchWorkspace, search)).toEqual(search);
  });

  it("accepts a session ID when choosing a project for an existing chat", () => {
    expect(parseIpcArgs(IPC.sessionSelectProject, ["en", sessionId])).toEqual(["en", sessionId]);
    const recent = ["E:/projects/Pilot", sessionId];
    expect(parseIpcArgs(IPC.sessionUseRecentProject, recent)).toEqual(recent);
  });

  it("receives typed mentions and rejects invalid source metadata", () => {
    const input = {
      text: "Read @[file:src/index.ts] with @[skill:review]",
      mentions: [
        {
          type: "file",
          id: "src/index.ts",
          label: "index.ts",
          offset: 5,
          meta: { workingDirectory: "E:/projects/Pilot" },
        },
        { type: "skill", id: "review", label: "Review", meta: { description: "Review changes" } },
      ],
    };
    expect(parseIpcArgs(IPC.agentPrompt, [input])).toEqual([input]);
    for (const mention of [
      { ...input.mentions[0], type: "browserTab" },
      { ...input.mentions[0], meta: {} },
      { ...input.mentions[0], id: "src\0index.ts" },
      { ...input.mentions[0], offset: -1 },
    ]) {
      expect(() => parseIpcArgs(IPC.agentPrompt, [{ ...input, mentions: [mention] }])).toThrow(
        /Invalid IPC arguments/,
      );
    }
  });

  it("accepts diff comments in drafts and prompts with ordered ranges on the correct side", () => {
    const diff = {
      area: "unstaged",
      before: { first: 8, last: 9 },
      after: { first: 8, last: 10 },
      openLine: 8,
    };
    const mention = {
      type: "file",
      id: "notes.txt",
      label: "notes.txt:8–10",
      meta: { workingDirectory: "E:/projects/Pilot", diff },
    };
    const draftArgs = [sessionId, [mention]];
    expect(parseIpcArgs(IPC.sessionSaveDraft, draftArgs)).toEqual(draftArgs);
    const line = { ...mention, meta: { workingDirectory: "E:/projects/Pilot", line: 8 } };
    expect(parseIpcArgs(IPC.sessionSaveDraft, [sessionId, [line]])).toEqual([sessionId, [line]]);
    const reference = { path: "notes.txt", workingDirectory: line.meta.workingDirectory, line: 8 };
    expect(parseIpcArgs(IPC.agentPreviewWorkspaceReference, [reference])).toEqual([reference]);
    expect(() =>
      parseIpcArgs(IPC.agentPreviewWorkspaceReference, [{ ...reference, line: 0 }]),
    ).toThrow(/Invalid IPC arguments/);
    expect(() =>
      parseIpcArgs(IPC.sessionSaveDraft, [sessionId, [{ ...line, meta: { ...line.meta, diff } }]]),
    ).toThrow(/Invalid IPC arguments/);
    const promptArgs = [{ text: "Review the diff", mentions: [{ ...mention, offset: 0 }] }];
    expect(parseIpcArgs(IPC.agentPrompt, promptArgs)).toEqual(promptArgs);
    for (const invalid of [
      { ...diff, before: { first: 9, last: 8 } },
      { ...diff, after: undefined },
      { ...diff, area: "untracked" },
      { area: "staged" },
    ]) {
      expect(() =>
        parseIpcArgs(IPC.sessionSaveDraft, [
          sessionId,
          [{ ...mention, meta: { ...mention.meta, diff: invalid } }],
        ]),
      ).toThrow(/Invalid IPC arguments/);
    }
  });

  it.each([
    [IPC.toolPermissionRespond, [run, sessionId, "later"]],
    [IPC.toolQuestionRespond, [run, sessionId, { kind: "option", optionId: "" }]],
    [IPC.toolQuestionRespond, [run, sessionId, { kind: "skip", text: "unexpected" }]],
    [IPC.toolQuestionRespond, [run, sessionId, { kind: "answers", answers: [{ kind: "skip" }] }]],
    [
      IPC.toolQuestionRespond,
      [
        run,
        sessionId,
        { kind: "answers", answers: Array.from({ length: 4 }, () => ({ kind: "skip" })) },
      ],
    ],
    [IPC.toolQuestionRespond, [run, "stale", { kind: "skip" }]],
    [IPC.agentAbort, [{ sessionId }]],
    [IPC.agentResume, [{ sessionId, runId: "other" }]],
    [IPC.agentClearQueue, [{ ...run, runId: "stale" }]],
    [IPC.sessionLoad, ["not-a-session-id"]],
    [IPC.sessionReadImage, ["not-a-session-id", "a".repeat(64)]],
    [IPC.sessionReadImage, [sessionId, "../image.png"]],
    [IPC.sessionReadImage, [sessionId, "x".repeat(64)]],
    [IPC.sessionReadThumbnail, ["not-a-session-id", "a".repeat(64)]],
    [IPC.sessionReadThumbnail, [sessionId, "../image.png"]],
    [IPC.sessionReadThumbnail, [sessionId, "0".repeat(64), "file.png"]],
    [IPC.sessionSearch, ["   "]],
    [IPC.sessionSearch, ["x".repeat(513)]],
    [IPC.sessionExportMarkdown, [sessionId, "fr"]],
    [IPC.sessionSelectProject, ["zh", "C:/projects/Pilot"]],
    [IPC.sessionOpenDroppedProject, [""]],
    [IPC.sessionOpenDroppedProject, ["E:/projects/bad\0folder"]],
    [IPC.sessionUseRecentProject, ["E:/projects/Pilot", "another-folder"]],
    [IPC.sessionOpenProjectFolder, [" "]],
    [IPC.sessionRemoveRecentProject, ["E:/projects/Pilot", true]],
    [IPC.sessionGitHead, [" "]],
    [IPC.sessionGitChanges, ["E:/projects/Pilot"]],
    [IPC.sessionGitComparison, [sessionId, { kind: "branch", ref: "HEAD" }]],
    [IPC.sessionGitComparison, [sessionId, { kind: "commit", id: "deadbeef" }]],
    [IPC.sessionGitComparisonDiff, [sessionId, { ...comparisonDiff, after: "HEAD" }]],
    [IPC.sessionGitPatch, [sessionId, { range: "comparison", ...comparisonDiff, before: "HEAD" }]],
    [IPC.sessionGitPatch, [sessionId, { range: "history" }]],
    [IPC.sessionGitPatch, [sessionId, { range: "staged", args: ["--ext-diff"] }]],
    [
      IPC.sessionGitDiffContext,
      [sessionId, { revision: sessionId, gapIndex: 0, offset: -1, direction: "forward" }],
    ],
    [IPC.sessionStageGit, [sessionId, { ...gitSelection, area: "staged" }]],
    [IPC.sessionPreviewGitCommit, [sessionId, []]],
    [IPC.sessionCommitGit, [sessionId, sessionId, "  "]],
    [
      IPC.sessionCreateGitWorktree,
      [
        sessionId,
        {
          branch: "codex/task",
          baseBranch: "main",
          baseCommit: "HEAD",
          directory: "C:/elsewhere",
        },
      ],
    ],
    [IPC.sessionApplyGitWorktree, [sessionId, sessionId, "force"]],
    [IPC.sessionOpenGitWorktree, [sessionId, "C:/elsewhere"]],
    [IPC.sessionSwitchGitBranch, [sessionId, sessionId, { kind: "switch", branch: "--detach" }]],
    [IPC.sessionSwitchGitBranch, [sessionId, sessionId, { kind: "reset", branch: "main" }]],
    [IPC.sessionPushGit, [sessionId, sessionId, { force: true }]],
    [
      IPC.sessionCreateGitPullRequest,
      [sessionId, sessionId, { base: "main", title: "a\nb", body: "" }],
    ],
    [
      IPC.sessionCreateGitPullRequest,
      [sessionId, sessionId, { base: "main", title: "PR", body: "a\0b" }],
    ],
    [
      IPC.sessionPreviewGitRollback,
      [sessionId, { checkpointId: sessionId, revision: sessionId, path: "file.ts", hunks: [-1] }],
    ],
    [IPC.sessionOpenGitLine, [sessionId, { path: "file.ts", area: "staged" }, 0]],
    [IPC.sessionOpenWorkspaceFile, [sessionId, { path: "file.ts" }, 0]],
    [IPC.sessionOpenWorkspaceFile, [sessionId, { path: "file.ts", command: "node" }]],
    [IPC.sessionOpenWorkspaceFile, [sessionId, { path: "file.ts" }, undefined, "custom"]],
    [IPC.sessionWorkspaceFileGitHubUrl, [sessionId, { path: "file.ts" }, 0]],
    [IPC.sessionRevealWorkspaceFile, [sessionId, { path: "file\0.ts" }]],
    [IPC.sessionSaveWorkspaceFileAs, [sessionId, { path: "file.ts", target: "elsewhere" }, "en"]],
    [IPC.settingsSetExternalEditor, [{ kind: "cursor", command: "node" }]],
    [IPC.settingsSetExternalEditor, [{ kind: "jetbrains", command: " " }]],
    [IPC.settingsSetExternalEditor, [{ kind: "custom", command: "editor", args: ["{line}"] }]],
    [IPC.settingsSetExternalEditor, [{ kind: "custom", command: "editor", args: ["{file}\0"] }]],
    [IPC.sessionSaveDraft, [sessionId, [{ type: "file", id: "note" }]]],
    [IPC.sessionUpdateSettings, [sessionId, { model: { providerId: "local", modelId: "" } }]],
    [IPC.sessionUpdateSettings, [sessionId, { approvalMode: "unknown" }]],
    [IPC.sessionSetProjectModel, [sessionId, " ", null]],
    [
      IPC.sessionSetProjectModel,
      [sessionId, "E:/projects/Pilot", { providerId: "local", modelId: "" }],
    ],
    [IPC.sessionSetPlanMode, [sessionId, "on"]],
    [IPC.sessionReviewPlan, [sessionId, "stale", { type: "execute" }]],
    [IPC.sessionReviewPlan, [sessionId, run.runId, { type: "execute", markdown: "other" }]],
    [
      IPC.sessionReviewPlan,
      [
        sessionId,
        run.runId,
        { type: "save", markdown: "Plan", criteria: [{ title: "Check", path: "../other.txt" }] },
      ],
    ],
    [IPC.sessionPlanAcceptanceDiff, [sessionId, run.runId, -1]],
    [IPC.sessionUndoFileChange, [sessionId, "C:/some/path"]],
    [
      IPC.sessionStartVerification,
      [sessionId, { workingDirectory: "E:/project", kind: "test", command: " " }],
    ],
    [
      IPC.sessionStartVerification,
      [sessionId, { workingDirectory: "E:/project", kind: "other", command: "pnpm test" }],
    ],
    [IPC.sessionStopVerification, [sessionId, "invalid-run"]],
    [IPC.sessionOpenTerminal, [sessionId, " ", { columns: 80, rows: 24 }]],
    [IPC.sessionResizeTerminal, [sessionId, run.runId, { columns: 1001, rows: 24 }]],
    [IPC.sessionWriteTerminal, [sessionId, run.runId, ""]],
    [IPC.sessionStopTerminal, [sessionId, "invalid-terminal"]],
    [IPC.sessionContinueBackgroundCommand, [sessionId, "invalid-terminal", "en"]],
    [IPC.sessionPin, [sessionId, "true"]],
    [IPC.appOpenPath, ["other-directory"]],
    [IPC.appStorageUsage, ["../sessions"]],
    [IPC.appClearHttpCache, ["../logs"]],
    [IPC.appClearHttpCache, [sessionId, "backups"]],
    [IPC.appSetTitlebarTheme, ["other-theme"]],
    [IPC.appSetLocale, ["fr"]],
    [IPC.agentPrompt, [" \t\n"]],
    [IPC.agentSearchWorkspace, ["x".repeat(513), "E:/projects/Pilot", sessionId, run.runId]],
    [IPC.agentMoreWorkspaceSearch, [run.runId, 41]],
    [IPC.agentMoreWorkspaceSearch, [run.runId, 20_000]],
    [IPC.agentPreviewWorkspaceReference, [{ path: "src\0index.ts" }]],
    [IPC.skillsImport, ["other-language", sessionId]],
    [IPC.skillsRead, [sessionId, "odd\0skill", "E:/project"]],
    [IPC.skillsDelete, [sessionId, "example-skill", " "]],
    [IPC.settingsPreviewExternalImport, ["unsupported", null]],
    [IPC.settingsImportExternal, ["codex", null]],
    [IPC.settingsImportExternal, ["mcp", {}, ["f192288a6029c4eafd0bd219"]]],
    [IPC.settingsImportExternal, ["skill", null, []]],
    [IPC.settingsImportExternal, ["mcp", null, ["../invalid"]]],
    [IPC.settingsToggleImportedPlugin, ["../../other-plugin", false]],
    [IPC.settingsSave, [{ ...settings, approvalMode: "other-mode" }]],
    [IPC.settingsSetLogLevel, ["verbose"]],
    [IPC.appSetConversationVisible, ["true"]],
    [IPC.settingsSetNotificationsEnabled, [0]],
    [IPC.settingsSetAutoDownloadUpdates, ["false"]],
    [IPC.appDownloadUpdate, ["https://example.com/update.exe"]],
    [IPC.settingsSelectModel, ["local", ""]],
    [IPC.settingsSetThinkingLevel, ["ultra"]],
    [IPC.settingsSetPromptTemplates, [[{ name: "two words", text: "Review" }]]],
    [IPC.settingsSetPromptTemplates, [[{ name: "audit", text: "  " }]]],
    [
      IPC.settingsSetPromptTemplates,
      [
        [
          { name: "Audit", text: "One" },
          { name: "audit", text: "Two" },
        ],
      ],
    ],
    [IPC.settingsSave, [{ ...settings, thinkingLevels: [] }]],
    [IPC.settingsSave, [{ ...settings, toolRules: [{ toolName: "bash" }] }]],
    [IPC.settingsRevokeToolRule, [{ toolName: "write_file", pathPrefix: 7 }]],
    [
      IPC.settingsRevokeToolRule,
      [{ toolName: "bash", commandPrefix: { shell: "bash", args: [] } }],
    ],
    [IPC.settingsSave, [{ ...settings, providers: [null] }]],
    [IPC.settingsSave, [{ ...settings, providers: [{ ...draft, hasKey: true }] }]],
  ] satisfies [IpcChannel, unknown[]][])("rejects invalid arguments to %s", (channel, args) => {
    expect(() => parseIpcArgs(channel, args)).toThrow(/Invalid IPC arguments/);
  });

  it("reports the invalid settings field without echoing an API key", () => {
    expect(() =>
      parseIpcArgs(IPC.settingsSave, [
        {
          ...settings,
          providers: [{ ...draft, apiKey: "test-secret-value", modelId: false }],
        },
      ]),
    ).toThrow(/^Invalid IPC arguments for settings:save at 0\.providers\.0\.modelId$/);
  });

  it("accepts optional backup tabs and rejects invalid paths or selections", () => {
    const settingsTabs = {
      sessionId,
      workingDirectory: "E:/project",
      files: [{ path: "src/index.ts", line: 3 }],
      selectedPath: "src/index.ts",
    };
    expect(parseIpcArgs(IPC.appExportBackup, [[settingsTabs]])).toEqual([[settingsTabs]]);
    for (const invalid of [
      { ...settingsTabs, files: [{ path: "../another/file.ts" }] },
      { ...settingsTabs, workingDirectory: "relative/project" },
      { ...settingsTabs, selectedPath: "src/missing.ts" },
    ]) {
      expect(() => parseIpcArgs(IPC.appPreviewBackup, [[invalid]])).toThrow(
        "Invalid IPC arguments",
      );
    }
  });

  it("validates conversation display updates inside the preferences form", () => {
    const input = { kind: "preferences", values: { conversationDisplay: "thinking" } };
    expect(parseIpcArgs(IPC.settingsSave, [input])).toEqual([input]);
    expect(() =>
      parseIpcArgs(IPC.settingsSave, [
        { kind: "preferences", values: { conversationDisplay: "invalid" } },
      ]),
    ).toThrow(/^Invalid IPC arguments for settings:save at 0\.values\.conversationDisplay$/);
  });

  it("validates scoped provider edits and rejects unauthorized settings fields", () => {
    const edit = { kind: "save-provider", provider: draft, makeDefault: true };
    expect(parseIpcArgs(IPC.settingsSave, [edit])).toEqual([edit]);
    const activate = { kind: "activate-provider", providerId: draft.id };
    expect(parseIpcArgs(IPC.settingsSave, [activate])).toEqual([activate]);
    expect(() => parseIpcArgs(IPC.settingsSave, [{ ...activate, provider: draft }])).toThrow(
      /Invalid IPC arguments/,
    );
    expect(() =>
      parseIpcArgs(IPC.settingsSave, [
        { ...edit, provider: { ...draft, apiKey: "fixture-only", modelId: false } },
      ]),
    ).toThrow(/^Invalid IPC arguments for settings:save at 0\.provider\.modelId$/);
    expect(() =>
      parseIpcArgs(IPC.settingsSave, [{ kind: "preferences", values: { providers: [] } }]),
    ).toThrow(/Invalid IPC arguments/);
  });
});
