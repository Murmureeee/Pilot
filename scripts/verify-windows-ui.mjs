// @env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { repository, withDesktop as withApp } from "./windows-ui/desktop.mjs";
import { startModelFixture } from "./windows-ui/model.mjs";
import { seedScheduleRecovery, verifyRecoveredSchedules, verifyScheduledTasks } from "./windows-ui/scheduled-tasks.mjs";
import { startMcpOAuthFixture } from "./windows-ui/mcp-oauth.mjs";
import { startMcpRecoveryFixture } from "./windows-ui/mcp-recovery.mjs";
import { verifyPagePreview } from "./windows-ui/page-preview.mjs";
import { createPullRequestCheckFixture, verifyPullRequestChecks } from "./windows-ui/pr-checks.mjs";
import {
  prepareTerminalExit,
  seedBackupProfile,
  seedBackupMigrationProfile,
  seedConversationDisplay,
  seedDiagnosticProfile,
  seedPlanAcceptanceHistory,
  seedProjectRelocation,
  seedStorageProfiles,
  seedSubagentHistory,
  seedScopedModelChats,
  seedVerificationRecovery,
  seedWorkbenchRestoreSessions,
  verifyAgentMemory,
  verifyAfterTurnVerification,
  verifyApprovals,
  verifyAuxiliaryModels,
  verifyBackgroundCommandResults,
  verifyBackgroundTerminal,
  verifyBackupExport,
  verifyBackupImport,
  verifyBackupRestored,
  verifyBackupSameProfile,
  verifyBackupMigrationExport,
  verifyBackupMigrationRestore,
  verifyBackupMigrationRestored,
  verifySelectiveBackupMigration,
  verifyCommandsAndTemplates,
  verifyConversationDisplay,
  verifyComposerSuggestions,
  verifyCredentialMigration,
  verifyDiagnostics,
  verifyDiscovery,
  verifyEditableShortcuts,
  verifyExternalEditor,
  verifyFileTabContextMenu,
  verifyFileLineReferences,
  verifyInvalidatedFileLineReference,
  verifyRestoredFileLineReferences,
  verifyWorkbenchRestorePreparation,
  verifyWorkbenchRestore,
  verifyFirstRun,
  verifyGitAnnotations,
  verifyGitComparison,
  verifyGitPublishing,
  verifyGitWorktrees,
  verifyWorkerWorktrees,
  verifyRestoredWorkerWorktrees,
  verifyImageConversation,
  verifyImageDraft,
  verifyInstructionSourceLayouts,
  verifyInterruptedMcpCall,
  verifyInteractiveTerminal,
  verifyLayouts,
  verifyManualVerification,
  verifyMcpOAuth,
  verifyNextTurnOrder,
  verifyNextTurnRestart,
  verifyNextTurnStopAndExit,
  verifyNotificationHistory,
  verifyTaskOverview,
  verifyOperationFeedback,
  verifyParallelSessions,
  verifyRestoredMcpOAuth,
  verifyRestoredMcpCall,
  verifyRestoredNotificationHistory,
  verifyRestoredTaskOverview,
  verifyVerificationRecovery,
  verifyGoalAcceptance,
  verifyRestoredGoalAcceptance,
  verifyPlanAcceptance,
  verifyRestoredPlanAcceptance,
  verifyPlanDraft,
  verifyPlanExecution,
  verifyPluginPackages,
  verifyProjectConfiguration,
  verifyProjectExtensions,
  verifyProjectInstructions,
  verifyProjectRelocation,
  verifyProjectSearchIgnores,
  verifyProjectEntry,
  verifyProjectHooks,
  verifySessionImport,
  verifySessionImportRestored,
  verifyQuickMemory,
  verifyRestoredMemory,
  verifyRestoredAfterTurnVerification,
  verifyRestoredPromptTemplates,
  verifyRestoredSettings,
  verifyRestoredExternalEditor,
  verifyRestoredPinnedFile,
  verifyRestoredAuxiliaryModels,
  verifyRestoredBackgroundCommandResults,
  verifyRestoredConversationDisplay,
  verifyRestoredSendScrollRequests,
  verifyRestoredPluginPackages,
  verifyRestoredDiscovery,
  verifyRestoredProjectConfiguration,
  verifyRestoredProjectRelocation,
  verifySearchAndExport,
  verifySendScrollRequests,
  verifySettingLocations,
  verifySettings,
  verifyScopedModels,
  verifyRestoredScopedModels,
  verifySidebarOrganization,
  verifyStreamingReply,
  verifyStorageUpgradeNotice,
  verifySubagentHistory,
  verifySubtasks,
  verifySubtaskControls,
  verifyUnsentDraft,
  verifyVersionedStorage,
  verifyWebTools,
  verifyWslProject,
} from "./windows-ui/scenarios.mjs";

const require = createRequire(import.meta.url);
const timings = [];

async function runScene(label, verify) {
  const startedAt = performance.now();
  try {
    await verify();
    console.log("PASS " + label);
  } catch (error) {
    throw new Error(label + " failed", { cause: error });
  } finally {
    const duration = Math.round(performance.now() - startedAt);
    timings.push({ label, duration });
    console.log(`TIMING scene ${label}: ${duration} ms`);
  }
}

const args = process.argv.slice(2);
let shard;
if (args.includes("--shard")) {
  assert.ok(
    args.length === 2 && args[0] === "--shard" && ["core", "integrations"].includes(args[1]),
    "Use --shard core or --shard integrations by itself",
  );
  shard = args[1];
}

const portableScenes = ["--images", "--next-turn-queue", "--plan-acceptance"];
if (process.platform !== "win32" &&
    !(process.platform === "linux" && args.length === 1 && portableScenes.includes(args[0]))) {
  throw new Error(`The full desktop UI suite requires Windows. Linux supports: ${portableScenes.join(", ")}`);
}
assert.ok(
  existsSync(join(repository, "out", "renderer", "index.html")),
  "Run pnpm build before verifying the desktop UI",
);

const temp = realpathSync.native(tmpdir());
const scratch = realpathSync.native(mkdtempSync(join(temp, "pilot-windows-ui-")));
const profile = join(scratch, "profile");
const utilityProfile = join(scratch, "auxiliary-model-profile");
const pluginProfile = join(scratch, "plugin-profile");
const discoveryProfile = join(scratch, "discovery-profile");
const projectConfigProfile = join(scratch, "project-config-profile");
const oauthProfile = join(scratch, "mcp-oauth-profile");
const diagnosticsProfile = join(scratch, "diagnostics-profile");
const legacyStorageProfile = join(scratch, "legacy-storage-profile");
const newerStorageProfile = join(scratch, "newer-storage-profile");
const backupSource = join(scratch, "backup-source");
const backupDestination = join(scratch, "backup-destination");
const backupFile = join(scratch, "Pilot 数据.pilot-backup");
const parallelProfile = join(scratch, "parallel-profile");
const worktreeProfile = join(scratch, "worktree-profile");
const worktreeProject = join(scratch, "Worktree project");
const hooksProfile = join(scratch, "hooks-profile");
const hooksProject = join(scratch, "hooks-project");
const subtaskProfile = join(scratch, "subtask-profile");
const subtaskProject = join(scratch, "Subtask project");
const parallelProjects = ["Parallel project A", "Parallel project B", "Parallel project C"].map(
  (name) => join(scratch, name),
);
const oauthProject = join(scratch, "oauth-project");
const configurableProject = join(scratch, "configurable-project");
const discoveryMarket = join(scratch, "catalog fixture");
const pluginFixture = {
  root: join(scratch, "plugin fixture"),
  archive: join(scratch, "plugin-fixture.zip"),
  marker: join(scratch, "plugin-process.json"),
};
const project = join(scratch, "fixture-project");
const feedbackProject = join(scratch, "feedback-project");
const commandProject = join(scratch, "commands-project");
const instructionProject = join(scratch, "instructions-project");
const memoryProject = join(scratch, "memory-project");
const verificationProject = join(scratch, "verification-project");
const gitProject = join(scratch, "publishing-project");
const gitRemote = join(scratch, "publishing-remote.git");
const annotationRepository = join(scratch, "annotation-repository");
const externalEditorFixture = {
  launcher: process.execPath,
  script: join(scratch, "external editor capture.cjs"),
  output: join(scratch, "external editor arguments.json"),
  missing: join(scratch, "missing editor.exe"),
};
const entryProject = join(scratch, "启动 项目");
const secondEntryProject = join(scratch, "Next project & notes");
const imageFixture = {
  chosen: join(scratch, "chosen.png"),
  dropped: join(scratch, "dropped.png"),
  reference: join(commandProject, "image-context.txt"),
  outside: join(scratch, "outside.txt"),
};
let model;
let oauthFixture;
let instructionSession;
let memorySession;
let verificationSession;
async function runMarketplaceScenes() {
  mkdirSync(discoveryProfile);
  await withApp(discoveryProfile, async (page, window, app) => {
    await runScene("Browse the Extensions Marketplace and preview, install, and manage skills and MCP", () =>
      verifyDiscovery(page, window, app, discoveryMarket),
    );
  });
  await withApp(discoveryProfile, async (page, _window, app) => {
    await runScene("Restore marketplace sources, installed items, and the hidden shortcut after restarting", () =>
      verifyRestoredDiscovery(page, app, discoveryMarket),
    );
  });
}

async function runComposerWorkbenchScenes() {
  model = await startModelFixture();
  mkdirSync(project);
  mkdirSync(configurableProject);
  mkdirSync(secondEntryProject);
  await withApp(profile, async (page, window) => {
    await page.evaluate(async ({ baseUrl, modelId }) => {
      await window.pi.settingsSave({
        providers: [{ id: "composer-workbench-model", kind: "openai-compatible",
          name: "Composer workbench fixture", baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
        activeProviderId: "composer-workbench-model",
      });
      await window.pi.settingsSetNotificationsEnabled(false);
      localStorage.setItem("pilot-locale", "zh-CN");
    }, { baseUrl: model.baseUrl, modelId: model.modelId });
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    await runScene("Allow and deny file writes", () => verifyApprovals(page, window, model, project));
    await page.evaluate(() => localStorage.setItem("pilot-locale", "en"));
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === "en");
    await runScene("Choose a model and draft and edit a read-only plan", () =>
      verifyPlanDraft(page, window, model, project),
    );
  }, project);
  await withApp(profile, async (page) => {
    await runScene("Restore and execute the approved plan", () => verifyPlanExecution(page, model, project));
  });
  let trustedSession;
  await withApp(projectConfigProfile, async (page, window) => {
    await runScene("Review and expand project trust, skip once, then apply the settings", async () => {
      trustedSession = await verifyProjectConfiguration(page, window, model, configurableProject);
    });
  }, configurableProject);
  await withApp(projectConfigProfile, async (page, _window, app) => {
    await runScene("Restore project trust and revoke it", () =>
      verifyRestoredProjectConfiguration(page, app, model, trustedSession, secondEntryProject),
    );
  });
  await runParallelSessionScene();
  await runComposerSuggestionScene();
}

async function runComposerSuggestionScene() {
  const suggestionProfile = join(scratch, "composer-suggestions-profile");
  const suggestionProject = join(scratch, "composer-suggestions-project");
  mkdirSync(suggestionProfile);
  mkdirSync(suggestionProject);
  await withApp(suggestionProfile, async (page, window) => {
    await runScene("Align composer suggestions and select commands and files", () =>
      verifyComposerSuggestions(page, window, suggestionProject),
    );
    await runScene("Apply project ignore rules to file discovery and open an explicit reference", () =>
      verifyProjectSearchIgnores(page, window, suggestionProject),
    );
  }, suggestionProject);
}

async function runParallelSessionScene() {
  for (const directory of parallelProjects) {
    mkdirSync(directory);
    execFileSync("git", ["init", "-q", "--template="], { cwd: directory });
    execFileSync("git", [
      "-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid",
      "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-qm", "Fixture baseline",
    ], { cwd: directory });
  }
  await withApp(parallelProfile, async (page, window, app) => {
    await runScene("Find and focus pending approvals, then settle parallel tasks independently", () =>
      verifyParallelSessions(page, window, app, model, parallelProjects, scratch),
    );
  }, parallelProjects[0]);
}

async function runImageScenes(prepare, initialProject) {
  await withApp(profile, async (page, window) => {
    await prepare(page);
    for (const path of [imageFixture.chosen, imageFixture.dropped])
      copyFileSync(join(repository, "resources", "icon.png"), path);
    writeFileSync(imageFixture.reference, "Project context for the image test.");
    writeFileSync(imageFixture.outside, "Outside the project.");
    await runScene("Choose, paste and drop images and reference project files", () =>
      verifyImageDraft(page, window, model, commandProject, imageFixture),
    );
  }, initialProject);
  await withApp(profile, async (page) => {
    await runScene("Restore an image draft and reopen the multimodal chat", () =>
      verifyImageConversation(page, model, commandProject),
    );
  });
}

async function runNextTurnQueueScenes() {
  const queueProfile = join(scratch, "next-turn-queue-profile");
  const queueProject = join(scratch, "next-turn-queue-project");
  mkdirSync(queueProfile);
  mkdirSync(queueProject);
  execFileSync("git", ["init", "-q", "--template=", "--initial-branch=main"], { cwd: queueProject });
  execFileSync("git", [
    "-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-qm", "Fixture baseline",
  ], { cwd: queueProject });
  const imageData = readFileSync(join(repository, "resources", "icon.png"), "base64");
  let sessionId;
  await withApp(queueProfile, async (page, window, app) => {
    await runScene("Steer the active turn and send queued messages in order after switching worktrees", async () => {
      sessionId = await verifyNextTurnOrder(page, window, model, queueProject, imageData);
    });
    await runScene("Pause a queue on stop, continue it, and quit with a queued turn", () =>
      verifyNextTurnStopAndExit(page, app, model, sessionId),
    );
  }, queueProject);
  await withApp(queueProfile, async (page) => {
    await runScene("Restore the paused queue and resume its interrupted predecessor independently", () =>
      verifyNextTurnRestart(page, model, sessionId),
    );
  });
}

function acceptanceWorkspace(name) {
  const profile = join(scratch, name + "-profile");
  const project = join(scratch, name + "-project");
  mkdirSync(profile);
  mkdirSync(project);
  const gitOptions = { cwd: project };
  execFileSync("git", ["init", "-q", "--template=", "--initial-branch=main"], gitOptions);
  writeFileSync(join(project, "acceptance.txt"), "Baseline\n");
  execFileSync("git", ["-c", "core.autocrlf=false", "add", "acceptance.txt"], gitOptions);
  execFileSync("git", [
    "-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "-qm", "Fixture baseline",
  ], gitOptions);
  return { profile, project };
}

async function runPlanAcceptanceScene() {
  const { profile: acceptanceProfile, project: acceptanceProject } = acceptanceWorkspace("plan-acceptance");
  let acceptance;
  await withApp(acceptanceProfile, async (page, window) => {
    await runScene("Verify the original plan and record a later task", async () => {
      acceptance = await verifyPlanAcceptance(page, window, model, acceptanceProject);
    });
  }, acceptanceProject);
  seedPlanAcceptanceHistory(acceptanceProfile, acceptance.sessionId);
  await withApp(acceptanceProfile, async (page, window) => {
    await runScene("Reveal an old plan in a long chat, review its evidence, and branch from it", () =>
      verifyRestoredPlanAcceptance(page, window, acceptance),
    );
  }, acceptanceProject);
}

async function runGoalAcceptanceScene() {
  const { profile, project } = acceptanceWorkspace("goal-acceptance");
  let goal;
  await withApp(profile, async (page, window, app) => {
    await runScene("Revise and save a goal, then verify its dock, acceptance, and chronological turn plan", async () => {
      goal = await verifyGoalAcceptance(page, window, app, model, project);
    });
  }, project);
  await withApp(profile, async (page, window) => {
    await runScene("Restore the turn plan, resume the goal, and reopen its completion from the original reply", () =>
      verifyRestoredGoalAcceptance(page, window, model, project, goal),
    );
  }, project);
}

async function runSubtaskControlScene() {
  const profile = join(scratch, "subtask-control-profile");
  const project = join(scratch, "subtask-control-project");
  mkdirSync(profile);
  mkdirSync(project);
  await withApp(profile, async (page) => {
    await runScene("Stop one subtask, finish its sibling, and reuse the saved question", () =>
      verifySubtaskControls(page, model, project),
    );
  }, project);
}

async function runSubtaskScene() {
  mkdirSync(subtaskProject);
  await withApp(subtaskProfile, async (page, window, app) => {
    await runScene("Delegate read-only research, restore its trace and open file evidence", () =>
      verifySubtasks(page, window, app, model, subtaskProject),
    );
  }, subtaskProject);
  const historyProfile = join(scratch, "subagent-history-profile");
  const fixture = seedSubagentHistory(historyProfile, subtaskProject);
  await withApp(historyProfile, async (page, window) => {
    await runScene("Review recent and older subtasks with keyboard focus and chat isolation", () =>
      verifySubagentHistory(page, window, fixture),
    );
  }, subtaskProject);
}

async function runScheduledTaskScenes() {
  const scheduledProfile = join(scratch, "scheduled-task-profile");
  await withApp(scheduledProfile, async (page, _window, app) => {
    await runScene("Use the same model and thinking effort for manual and timed read-only tasks", () =>
      verifyScheduledTasks(page, app, model, project),
    );
  });
  seedScheduleRecovery(scheduledProfile);
  await withApp(scheduledProfile, async (page) => {
    await runScene("Recover scheduled configuration and report an unavailable model after restart", () =>
      verifyRecoveredSchedules(page, model),
    );
  });
}

async function runAuxiliaryModelScenes() {
  let utilityChats;
  await withApp(utilityProfile, async (page, window) => {
    await runScene("Choose a utility model for titles and compaction while preserving manual titles", async () => {
      utilityChats = await verifyAuxiliaryModels(page, window, model);
    });
  });
  await withApp(utilityProfile, async (page) => {
    await runScene("Restore the utility setting and use the current chat model by default", () =>
      verifyRestoredAuxiliaryModels(page, model, utilityChats),
    );
  });
}

async function runSettingsWorkbenchScenes() {
  mkdirSync(profile);
  mkdirSync(utilityProfile);
  mkdirSync(pluginProfile);
  mkdirSync(project);
  model = await startModelFixture();
  await withApp(profile, async (page, window, app) => {
    await runScene("Edit, discard and remove a provider before configuring its replacement", () =>
      verifyFirstRun(page, window, app, model, project),
    );
    await runScene("Locate settings by keyboard in each language", () =>
      verifySettingLocations(page, window),
    );
  }, project);
  await runConversationDisplayScenes();
  await runAuxiliaryModelScenes();
  await runScheduledTaskScenes();
  await runInstalledPluginScenes();
}

async function runConversationDisplayScenes() {
  const displayProfile = join(scratch, "conversation-display-profile");
  const fixture = seedConversationDisplay(displayProfile);
  await withApp(displayProfile, async (page, window) => {
    await runScene("Switch conversation display by keyboard and retain the conversation position", () =>
      verifyConversationDisplay(page, window, fixture),
    );
  });
  await withApp(displayProfile, async (page, window) => {
    await runScene("Restore conversation display after restart and apply it to older conversations", () =>
      verifyRestoredConversationDisplay(page, window, fixture),
    );
  });
}

async function runSendScrollRequestScenes() {
  const requestProject = join(scratch, "chat-request-project");
  const requestProfile = join(scratch, "chat-request-profile");
  mkdirSync(join(requestProject, ".pilot"), { recursive: true });
  writeFileSync(join(requestProject, ".pilot", "config.json"), JSON.stringify({
    permissions: { allow: [{ tool: "write_file", path: "drafts" }] },
  }));
  let sessionId;
  await withApp(requestProfile, (page, window) =>
    runScene("Send, follow the stream and respond to requests in one chat", async () => {
      sessionId = await verifySendScrollRequests(page, window, model, requestProject);
    }), requestProject,
  );
  await withApp(requestProfile, (page) =>
    runScene("Restore the chat with its request outcomes and draft", () =>
      verifyRestoredSendScrollRequests(page, sessionId),
    ),
  );
}

async function runInstalledPluginScenes() {
  await withApp(pluginProfile, async (page) => {
    await runScene("Use a plugin through the Agent and verify the package update through the preload bridge", () =>
      verifyPluginPackages(page, model, pluginFixture),
    );
  });
  await withApp(pluginProfile, async (page) => {
    await runScene("Restore an updated plugin and remove its files, commands, and server", () =>
      verifyRestoredPluginPackages(page, pluginFixture, pluginProfile),
    );
  });
}

async function runProjectExtensionScene() {
  const extensionProfile = join(scratch, "project-extension-profile");
  const extensionProject = join(scratch, "project-extension-project");
  const extensionRepository = join(scratch, "project extension source");
  mkdirSync(extensionProfile);
  mkdirSync(extensionProject);
  await withApp(extensionProfile, async (page, window) => {
    await runScene("Review and install pinned project extensions with no side effects on cancel", () =>
      verifyProjectExtensions(page, window, extensionProject, extensionRepository),
    );
  }, extensionProject);
}

function seedWorktreeRepository(directory) {
  mkdirSync(directory);
  const options = { cwd: directory };
  execFileSync("git", ["init", "-q", "--template=", "--initial-branch=main"], options);
  execFileSync("git", ["config", "user.name", "Pilot Desktop Test"], options);
  execFileSync("git", ["config", "user.email", "pilot@example.invalid"], options);
  execFileSync("git", ["config", "commit.gpgSign", "false"], options);
  execFileSync("git", ["config", "core.autocrlf", "false"], options);
  writeFileSync(join(directory, "initial.txt"), "Baseline\n");
  execFileSync("git", ["add", "initial.txt"], options);
  execFileSync("git", ["commit", "-qm", "Fixture baseline"], options);
}

async function runGitWorktreeScene() {
  seedWorktreeRepository(worktreeProject);
  await withApp(worktreeProfile, async (page, window) => {
    await runScene("Review evidence, annotate and commit in one worktree, then merge and discard in isolation", () =>
      verifyGitWorktrees(page, window, model, worktreeProject),
    );
  }, worktreeProject);
}

async function runWorkerWorktreeScenes() {
  const workerProfile = join(scratch, "worker-worktrees-profile");
  const workerProject = join(scratch, "Worker worktrees project");
  seedWorktreeRepository(workerProject);
  let workers;
  await withApp(workerProfile, async (page, window) => {
    await runScene("Link two worktrees to one task and isolate their work and approvals", async () => {
      workers = await verifyWorkerWorktrees(page, window, model, workerProject);
    });
  }, workerProject);
  await withApp(workerProfile, async (page, window) => {
    await runScene("Restore worker links and inspect their evidence and merge blockers", () =>
      verifyRestoredWorkerWorktrees(page, window, workerProject, workers),
    );
  }, workerProject);
}

async function runReviewWorkbenchScenes() {
  model = await startModelFixture();
  const manualVerificationProject = join(scratch, "manual-verification-project");
  for (const directory of [manualVerificationProject, verificationProject, memoryProject, gitProject, annotationRepository])
    mkdirSync(directory);
  await withApp(profile, async (page, window, app) => {
    await runScene("Stop a verification while viewing a saved result", () =>
      verifyManualVerification(page, window, manualVerificationProject),
    );
    await page.evaluate(async ({ baseUrl, modelId }) => {
      await window.pi.settingsSave({
        providers: [{ id: "review-workbench-model", kind: "openai-compatible",
          name: "Review workbench fixture", baseUrl, modelId }],
        activeProviderId: "review-workbench-model",
      });
    }, { baseUrl: model.baseUrl, modelId: model.modelId });
    await page.keyboard.press("Control+l");
    await runScene("Configure after-turn verification and send a failed result to the original chat", async () => {
      verificationSession = await verifyAfterTurnVerification(page, window, app, model, verificationProject, memoryProject);
    });
  }, manualVerificationProject);
  await withApp(profile, async (page, window, app) => {
    await runScene("Restore automatic verification history and turn off the project command", () =>
      verifyRestoredAfterTurnVerification(page, model, verificationSession),
    );
    await runScene("Create and switch branches, preview commits, and push to a bare Git remote", () =>
      verifyGitPublishing(page, window, app, gitProject, gitRemote),
    );
    let annotations;
    await runScene("Select a file for committing, then send selected Git diff comments", async () => {
      annotations = await verifyGitAnnotations(page, window, app, model, annotationRepository);
    });
    await runScene("Open a workspace file tab and a Git line in the configured external editor", () =>
      verifyExternalEditor(page, window, externalEditorFixture, annotations),
    );
  });
  await runGitWorktreeScene();
  await runGitComparisonScene();
  await runPullRequestCheckScene();
}

async function runReviewResourceScenes() {
  model = await startModelFixture();
  mkdirSync(commandProject);
  await withApp(join(scratch, "page-preview-profile"), async (page, _window, app) => {
    await runScene("Preview a local page and attach its screenshot", () =>
      verifyPagePreview(page, app),
    );
  }, commandProject);
  await withApp(join(scratch, "terminal-profile"), async (page, window, app) => {
    await page.evaluate(() => localStorage.setItem("pilot-locale", "en"));
    await page.reload();
    await runScene("Use terminal controls in PowerShell and Git Bash", () =>
      verifyInteractiveTerminal(page, window, app, commandProject),
    );
  }, commandProject);
  await runGitWorktreeScene();
  await runSubtaskScene();
  await runFileTabContextScene();
}

async function runFileTabContextScene() {
  const project = join(scratch, "file-tab-menu-project");
  const worktree = join(scratch, "file-tab-menu-worktree");
  const profile = join(scratch, "file-tab-menu-profile");
  const copy = join(scratch, "file-tab-menu-export.txt");
  mkdirSync(project);
  const git = (...args) => execFileSync("git", args, { cwd: project, windowsHide: true });
  git("init", "-q", "--initial-branch=main");
  git("config", "user.name", "Pilot Desktop Test");
  git("config", "user.email", "pilot@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  writeFileSync(join(project, "source.txt"), "File tab menu fixture\n");
  writeFileSync(join(project, "second.txt"), "Second fixture\n");
  git("add", ".");
  git("commit", "-qm", "File tab menu fixtures");
  git("remote", "add", "origin", "https://github.com/pilot-fixtures/file-tabs.git");
  git("worktree", "add", "-qb", "codex/file-tab-fixture", worktree);
  writeFileSync(join(project, "untracked.txt"), "Untracked fixture\n");
  const chats = seedWorkbenchRestoreSessions(profile, project, worktree, git("rev-parse", "HEAD").toString().trim());
  await withApp(profile, async (page, window, app) => {
    await runScene("Use the file tab context menu on the selected and inactive tabs", () =>
      verifyFileTabContextMenu(page, window, app, project, copy),
    );
    await runScene("Record independent workbench file tabs and reading positions", () =>
      verifyWorkbenchRestorePreparation(page, window, chats),
    );
  }, project);
  await withApp(profile, async (page, window, app) => {
    await runScene("Restore pinned files within their worktree after restart", () =>
      verifyRestoredPinnedFile(page, window, app, project, worktree),
    );
    await runScene("Restore workbench file tabs and handle unavailable and stale references", () =>
      verifyWorkbenchRestore(page, chats),
    );
  }, worktree);
}

async function runDesktopScenes(shard) {
  mkdirSync(profile);
  mkdirSync(utilityProfile);
  mkdirSync(pluginProfile);
  mkdirSync(projectConfigProfile);
  mkdirSync(oauthProfile);
  mkdirSync(diagnosticsProfile);
  mkdirSync(oauthProject);
  mkdirSync(configurableProject);
  mkdirSync(project);
  mkdirSync(commandProject);
  mkdirSync(instructionProject);
  mkdirSync(memoryProject);
  mkdirSync(verificationProject);
  mkdirSync(gitProject);
  mkdirSync(annotationRepository);
  mkdirSync(entryProject);
  mkdirSync(secondEntryProject);
  execFileSync("git", ["init", "-q", commandProject]);
  writeFileSync(join(commandProject, "package.json"), JSON.stringify({
    scripts: { test: 'node -e "console.log(123456789)"' },
  }));
  model = await startModelFixture();
  // Preserve the full suite order while keeping every shared profile on one runner.
  if (shard !== "core") await runInitialIntegrationScenes();
  if (shard !== "integrations") {
    await runConversationDisplayScenes();
    await runSendScrollRequestScenes();
    await runCoreDesktopScenes();
  }
  if (shard !== "core") await runRemainingIntegrationScenes();
}

async function runInitialIntegrationScenes() {
  await runScheduledTaskScenes();
  mkdirSync(hooksProject);
  await withApp(hooksProfile, async (page, window) => {
    await runScene("Configure project hooks and restore their traces", () =>
      verifyProjectHooks(page, window, model, hooksProject),
    );
  }, hooksProject);
  await withApp(join(scratch, "page-preview-profile"), async (page, _window, app) => {
    await runScene("Preview an isolated local page and attach a screenshot with console errors", () =>
      verifyPagePreview(page, app),
    );
  }, commandProject);
  if (process.env.PILOT_TEST_WSL_DIRECTORY) {
    const wslProfile = join(scratch, "wsl-profile");
    const wslProject = realpathSync.native(process.env.PILOT_TEST_WSL_DIRECTORY);
    await withApp(wslProfile, async (page, _window, app) => {
      await runScene("Open a WSL project and run a command in its Linux directory", () =>
        verifyWslProject(page, app, model, wslProject),
      );
    });
  }
  await runSubtaskScene();
  await runFileTabContextScene();
  await runGitWorktreeScene();
  await runParallelSessionScene();
  await runWorkerWorktreeScenes();
}

async function runCoreDesktopScenes() {
  await runMcpRecoveryScenes();
  await runGitComparisonScene();
  await runScopedModelScenes();
  await runFileLineReferenceScene();
  await runVerificationRecoveryScene();
  await runBackgroundCommandResultsScene();
  await runNotificationHistoryScenes();
  await runTaskOverviewScenes();
  await runSessionImportScenes();
  await runPlanAcceptanceScene();
  await runGoalAcceptanceScene();
  await withApp(profile, async (page, window, app) => {
    await runScene("First-run model configuration", () =>
      verifyFirstRun(page, window, app, model, project),
    );
    await runScene("Edit a draft without starting a chat", () => verifyUnsentDraft(page));
  });
  await withApp(profile, async (page, window) => {
    await runScene("Restore the draft and create a chat on first send", () =>
      verifyStreamingReply(page, model),
    );
    await runScene("Allow and deny file writes", () =>
      verifyApprovals(page, window, model, project),
    );
    await runScene("Navigate settings and save", () => verifySettings(page));
    await runScene("Locate settings by keyboard in each language", () =>
      verifySettingLocations(page, window),
    );
    await runScene("Wide and narrow workbench layouts", () => verifyLayouts(page, window));
    await runScene("Organize the sidebar and choose a new chat project", () =>
      verifySidebarOrganization(page, window, project),
    );
    await runScene("Draft and edit a read-only plan", () =>
      verifyPlanDraft(page, window, model, project),
    );
  });
  await withApp(profile, async (page, _window, app) => {
    await runScene("Restore preferences and conversation after restarting", () =>
      verifyRestoredSettings(page, model),
    );
    await runScene("Find transcript matches and export Markdown", () =>
      verifySearchAndExport(page, app, model, project),
    );
    await runScene("Restore and execute the approved plan", () =>
      verifyPlanExecution(page, model, project),
    );
    await runScene("Run shared commands and expand a prompt template", () =>
      verifyCommandsAndTemplates(page, app, model, project, commandProject),
    );
  });
  await runImageScenes((page) =>
    runScene("Restore, edit, and remove a prompt template", () =>
      verifyRestoredPromptTemplates(page),
    ),
  );
  let terminalPid;
  await withApp(profile, async (page, window, app) => {
    await runScene("Type in PowerShell and Git Bash and check terminal controls", () =>
      verifyInteractiveTerminal(page, window, app, commandProject),
    );
    await runScene("Approve, read, and clean up Agent background commands", () =>
      verifyBackgroundTerminal(page, model, commandProject),
    );
    terminalPid = await prepareTerminalExit(page, app);
  });
  await runScene("Cancel exit with a terminal open, then quit and stop its shell", () =>
    assert.throws(() => process.kill(terminalPid, 0), { code: "ESRCH" }),
  );
  await withApp(profile, async (page, window, app) => {
    await runScene("Approve web requests, read sources, and revoke a domain grant", () =>
      verifyWebTools(page, window, app, model),
    );
    await runScene("Load project instructions for draft references and tool targets", async () => {
      instructionSession = await verifyProjectInstructions(page, app, model, instructionProject);
    });
  });
  await withApp(profile, async (page, window, app) => {
    await runScene("Restore instruction scopes and check wide and narrow dialog layouts", () =>
      verifyInstructionSourceLayouts(page, window, instructionSession),
    );
    await runScene("Preview, cancel, save and undo quick memory without creating a chat", () =>
      verifyQuickMemory(page, window, app, memoryProject),
    );
    await runScene("Review and save an Agent memory proposal to global personalization", async () => {
      memorySession = await verifyAgentMemory(page, model, memoryProject);
    });
  });
  await withApp(profile, async (page, window, app) => {
    await runScene("Restore saved memory and send a literal hash heading", () =>
      verifyRestoredMemory(page, model, memoryProject, memorySession),
    );
    await runScene("Configure after-turn verification and send a failed result to the original chat", async () => {
      verificationSession = await verifyAfterTurnVerification(page, window, app, model, verificationProject, memoryProject);
    });
  });
  await withApp(profile, async (page, window, app) => {
    await runScene("Restore automatic verification history and turn off the project command", () =>
      verifyRestoredAfterTurnVerification(page, model, verificationSession),
    );
    await runScene("Create and switch branches, preview commits, and push to a bare Git remote", () =>
      verifyGitPublishing(page, window, app, gitProject, gitRemote),
    );
    let annotations;
    await runScene("Send selected Git diff comments in one message with line references", async () => {
      annotations = await verifyGitAnnotations(page, window, app, model, annotationRepository);
    });
    await runScene("Save an external editor and open both a file preview and a Git line", () =>
      verifyExternalEditor(page, window, externalEditorFixture, annotations),
    );
  });
  await withApp(profile, async (page, window, app) => {
    await runScene("Restore the external editor preference after restarting", () =>
      verifyRestoredExternalEditor(page, externalEditorFixture),
    );
    await runScene("Open a cold and running window from the command line and drop a project", () =>
      verifyProjectEntry(page, window, app, {
        electron: require("electron"),
        repository,
        profile,
        caller: scratch,
        firstProject: entryProject,
        secondProject: secondEntryProject,
      }),
    );
  }, entryProject);
}

async function runSessionImportScenes() {
  const importProfile = join(scratch, "session-import-profile");
  const importSources = join(scratch, "session-import-sources");
  const importDestination = join(scratch, "session-import-project");
  mkdirSync(importSources);
  mkdirSync(importDestination);
  let imported;
  await withApp(importProfile, async (page, window, app) => {
    await runScene("Preview and import Codex and Claude Code chats with individual results", async () => {
      imported = await verifySessionImport(page, window, app, importSources, importDestination);
    });
  });
  await withApp(importProfile, async (page, _window, app) => {
    await runScene("Search the imported text after a restart and reject copied duplicates", () =>
      verifySessionImportRestored(page, app, imported),
    );
  });
}

async function runProjectRelocationScenes() {
  const relocationProfile = join(scratch, "project-relocation-profile");
  const source = join(scratch, "Original project");
  const destination = join(scratch, "已移动的项目");
  const conflict = join(scratch, "Existing project");
  mkdirSync(join(source, ".pilot"), { recursive: true });
  mkdirSync(conflict);
  writeFileSync(join(source, "relocation-reference.txt"), "Tracked reference\n");
  writeFileSync(join(source, ".pilot", "config.json"), JSON.stringify({
    permissions: { allow: [{ tool: "write_file", path: "drafts" }] },
  }));
  execFileSync("git", ["init", "-q", "--template=", "--initial-branch=main"], { cwd: source });
  execFileSync("git", ["-c", "core.autocrlf=false", "add", "--", "relocation-reference.txt", ".pilot/config.json"], { cwd: source });
  execFileSync("git", [
    "-c", "user.name=Pilot Desktop Test", "-c", "user.email=pilot@example.invalid",
    "-c", "commit.gpgSign=false", "commit", "-qm", "Relocation fixture baseline",
  ], { cwd: source });
  const directories = { source, destination, conflict };
  let seeded;
  await withApp(relocationProfile, async (page) => {
    await runScene("Create a project chat, drafts, and a Git worktree before moving the project", async () => {
      seeded = await seedProjectRelocation(page, model, directories);
    });
  }, source);
  renameSync(source, destination);
  execFileSync("git", ["worktree", "repair", seeded.worktree.directory], { cwd: destination });
  await withApp(relocationProfile, async (page, window, app) => {
    await runScene("Cancel a conflicting relocation, then relocate and review the new directory's trust", () =>
      verifyProjectRelocation(page, window, app, model, directories, seeded),
    );
  });
  await withApp(relocationProfile, async (page) => {
    await runScene("Reopen the relocated chat and draft after restarting", () =>
      verifyRestoredProjectRelocation(page, destination, seeded),
    );
  });
}

async function runNotificationHistoryScenes() {
  const notificationProfile = join(scratch, "notification-history-profile");
  const notificationProject = join(scratch, "notification-history-project");
  mkdirSync(notificationProject);
  let ids;
  await withApp(notificationProfile, async (page) => {
    await runScene("Open the original approval from notification history with system notices off", async () => {
      ids = await verifyNotificationHistory(page, model, notificationProject);
    });
  }, notificationProject);
  await withApp(notificationProfile, async (page) => {
    await runScene("Restore resolved and completed notifications, open an archive, and disable deleted chats", () =>
      verifyRestoredNotificationHistory(page, ids),
    );
  });
}

async function runTaskOverviewScenes() {
  const taskProfile = join(scratch, "task-overview-profile");
  const approvalProject = join(scratch, "Task overview approvals");
  const verificationProject = join(scratch, "任务验证 project");
  mkdirSync(approvalProject);
  mkdirSync(verificationProject);
  let fixture;
  await withApp(taskProfile, async (page) => {
    await runScene("Filter tasks across projects and reveal the original approval and verification", async () => {
      fixture = await verifyTaskOverview(page, model, approvalProject, verificationProject);
    });
  }, approvalProject);
  await withApp(taskProfile, async (page) => {
    await runScene("Restore task overview results, reveal an archive, and handle deleted sessions", () =>
      verifyRestoredTaskOverview(page, fixture),
    );
  });
}

async function runVerificationRecoveryScene() {
  const profile = join(scratch, "verification-recovery-profile");
  const project = join(scratch, "verification-recovery-project");
  seedWorktreeRepository(project);
  const runs = seedVerificationRecovery(profile, project, [
    join(scratch, "verification-worktree-a"),
    join(scratch, "verification-worktree-b"),
  ]);
  await withApp(profile, async (page, window) => {
    await runScene("Recover verification evidence independently in two worktrees", () =>
      verifyVerificationRecovery(page, window, runs),
    );
  }, project);
}

async function runBackgroundCommandResultsScene() {
  const profile = join(scratch, "background-results-profile");
  const project = join(scratch, "background-results-project");
  seedWorktreeRepository(project);
  let results;
  await withApp(profile, async (page, window) => {
    await runScene("Save completed background commands from two worktrees", async () => {
      results = await verifyBackgroundCommandResults(page, window, model, project);
    });
  }, project);
  await withApp(profile, async (page, window) => {
    await runScene("Restore background results and continue explicitly in the original worktree", () =>
      verifyRestoredBackgroundCommandResults(page, window, model, results),
    );
  }, project);
}

async function runMcpRecoveryScenes() {
  const profile = join(scratch, "mcp-recovery-profile");
  const project = join(scratch, "mcp-recovery-project");
  seedWorktreeRepository(project);
  const fixture = await startMcpRecoveryFixture();
  try {
    let first;
    await withApp(profile, async (page, window) => {
      await runScene("Record an unknown MCP call outcome after a transport interruption", async () => {
        first = await verifyInterruptedMcpCall(page, window, model, fixture, project);
      });
    }, project);
    await withApp(profile, async (page, window) => {
      await runScene("Reconnect MCP, keep worktree scopes separate and retry once with explicit approval", () =>
        verifyRestoredMcpCall(page, window, model, fixture, project, first),
      );
    });
  } finally {
    await fixture.close();
  }
}

async function runOperationFeedbackScene() {
  mkdirSync(feedbackProject);
  const feedbackProfile = join(scratch, "feedback-profile");
  await withApp(feedbackProfile, async (page, window, app) => {
    await page.evaluate(async ({ baseUrl, modelId }) => {
      await window.pi.settingsSave({
        providers: [{ id: "feedback-fixture", kind: "openai-compatible",
          name: "Operation feedback fixture", baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
        activeProviderId: "feedback-fixture",
      });
      await window.pi.settingsSetNotificationsEnabled(false);
      localStorage.setItem("pilot-locale", "en");
    }, { baseUrl: model.baseUrl, modelId: model.modelId });
    await page.reload();
    await runScene("Export, copy, archive, restore, and remove through the shared operation feedback", () =>
      verifyOperationFeedback(page, window, app, model, feedbackProject),
    );
  }, feedbackProject);
}

async function runBackupMigrationScenes() {
  const fixture = seedBackupMigrationProfile(scratch);
  const { source, destination, project } = fixture;
  await withApp(source, async (page, window, app) => {
    await runScene("Export extended backup data and a selected portable configuration", () =>
      verifyBackupMigrationExport(page, window, app, fixture),
    );
  }, project);
  await withApp(destination, async (page, window, app) => {
    await runScene("Preview and cancel extended backup data, reject corruption, then restore", () =>
      verifyBackupMigrationRestore(page, window, app, fixture),
    );
  }, project);
  await withApp(destination, async (page, window, app) => {
    await runScene("Verify paused schedules, notification ownership and restored tabs before restoring a legacy archive", () =>
      verifyBackupMigrationRestored(page, window, app, fixture),
    );
  }, project);
  await withApp(destination, async (page, window, app) => {
    await runScene("Keep and replace selected settings conflicts after reading the legacy archive", () =>
      verifySelectiveBackupMigration(page, window, app, fixture),
    );
  }, project);
}

async function runRemainingIntegrationScenes() {
  await runOperationFeedbackScene();
  await runProjectRelocationScenes();
  await runNextTurnQueueScenes();
  await runAuxiliaryModelScenes();
  await runInstalledPluginScenes();
  await runMarketplaceScenes();
  let trustedSession;
  await withApp(projectConfigProfile, async (page, window) => {
    await runScene("Review project sources, skip trust, then use a project MCP service and verification", async () => {
      trustedSession = await verifyProjectConfiguration(page, window, model, configurableProject);
    });
  }, configurableProject);
  await withApp(projectConfigProfile, async (page, _window, app) => {
    await runScene("Restore trust, check project settings sources, and revoke trust", () =>
      verifyRestoredProjectConfiguration(page, app, model, trustedSession, secondEntryProject),
    );
  });
  oauthFixture = await startMcpOAuthFixture();
  let oauthServer;
  await withApp(oauthProfile, async (page, window, app) => {
    await runScene("Authorize an MCP server in the browser, cancel safely, and store the grant", async () => {
      oauthServer = await verifyMcpOAuth(page, window, app, oauthFixture, oauthProfile);
    });
  });
  oauthFixture.expire();
  await withApp(oauthProfile, async (page, _window, app) => {
    await runScene("Refresh an MCP grant after restarting, sign in again, and isolate project credentials", () =>
      verifyRestoredMcpOAuth(page, app, model, oauthFixture, oauthProfile, oauthServer, oauthProject),
    );
  });
  seedDiagnosticProfile(diagnosticsProfile);
  await withApp(diagnosticsProfile, async (page, window, app) => {
    await runScene("Read and export redacted diagnostic events across layouts", () =>
      verifyDiagnostics(page, window, app, diagnosticsProfile, scratch),
    );
    await runScene("Read legacy credentials and preserve concurrent saves through key storage delays", () =>
      verifyCredentialMigration(page, app, diagnosticsProfile, model),
    );
  });
  const storage = seedStorageProfiles(legacyStorageProfile, newerStorageProfile);
  await withApp(legacyStorageProfile, async (page) => {
    await runScene("Migrate legacy settings and chats and preserve an unsupported transcript", () =>
      verifyVersionedStorage(page, legacyStorageProfile, storage),
    );
  });
  await withApp(newerStorageProfile, async (page, window, app) => {
    await runScene("Show the upgrade notice and preserve newer settings and the session index", () =>
      verifyStorageUpgradeNotice(page, window, app, newerStorageProfile, storage),
    );
  });
  const backup = seedBackupProfile(backupSource, backupDestination, backupFile);
  await withApp(backupSource, async (page, _window, app) => {
    await runScene("Export an isolated backup with same-machine and foreign credentials", () =>
      verifyBackupExport(page, app, backup),
    );
  });
  await withApp(backupDestination, async (page, window, app) => {
    await runScene("Preview and cancel backup replacement across layouts, then confirm and restart", () =>
      verifyBackupImport(page, window, app, backup),
    );
  });
  await withApp(backupDestination, async (page, _window, app) => {
    await runScene("Restore data and clear unreadable credentials in a fresh profile", () =>
      verifyBackupRestored(page, app, backup, false),
    );
  });
  await withApp(backupSource, async (page, _window, app) => {
    await runScene("Preview the original profile with its existing system key storage", () =>
      verifyBackupSameProfile(page, app, backup),
    );
  });
  await withApp(backupSource, async (page, _window, app) => {
    await runScene("Keep readable legacy and current credentials after restoring the original profile", () =>
      verifyBackupRestored(page, app, backup, true),
    );
  });
  await runBackupMigrationScenes();
  await runComposerSuggestionScene();
  await runPullRequestCheckScene();
  await runProjectExtensionScene();
}

async function runNavigationWorkbenchScenes() {
  model = await startModelFixture();
  mkdirSync(project);
  mkdirSync(hooksProject);
  await withApp(profile, async (page, window) => {
    await page.evaluate(async ({ baseUrl, modelId }) => {
      await window.pi.settingsSave({
        providers: [{ id: "navigation-workbench-model", kind: "openai-compatible",
          name: "Navigation workbench fixture", baseUrl, modelId, models: [{ id: modelId, name: modelId }] }],
        activeProviderId: "navigation-workbench-model",
      });
      await window.pi.settingsSetNotificationsEnabled(false);
      localStorage.setItem("pilot-locale", "zh-CN");
    }, { baseUrl: model.baseUrl, modelId: model.modelId });
    await page.reload();
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    await page.waitForFunction(async (directory) => {
      const { draftWorkingDirectory, sessionId } = await window.pi.getSnapshot();
      return draftWorkingDirectory === directory && !sessionId;
    }, project);
    await runScene("Open the file changes summary and return focus from Review", () =>
      verifyApprovals(page, window, model, project),
    );
    await runScene("Keep search fixed across sidebar states and window sizes", () =>
      verifyLayouts(page, window),
    );
    await runScene("Find, rebind and reset the workbench shortcut", () =>
      verifyEditableShortcuts(page, window),
    );
    await runScene("Organize the sidebar and choose a new chat project", () =>
      verifySidebarOrganization(page, window, project),
    );
  }, project);
  await withApp(hooksProfile, async (page, window) => {
    await runScene("Expand successful after-turn hooks and restore their traces", () =>
      verifyProjectHooks(page, window, model, hooksProject),
    );
  }, hooksProject);
}

async function runPullRequestCheckScene() {
  const directory = join(scratch, "pr-check-profile");
  const project = join(scratch, "pr-check-project");
  mkdirSync(directory);
  mkdirSync(project);
  const fixture = createPullRequestCheckFixture(project, join(scratch, "gh-fixture"));
  await withApp(directory, async (page, _window, app) => {
    await runScene("Read pull request checks, refresh, and change branches", () =>
      verifyPullRequestChecks(page, app, fixture),
    );
  }, project);
}

async function runGitComparisonScene() {
  const profile = join(scratch, "git-comparison-profile");
  const project = join(scratch, "git-comparison-project");
  const alternate = join(scratch, "git-comparison-worktree");
  mkdirSync(profile);
  mkdirSync(project);
  await withApp(profile, async (page, window, app) => {
    await runScene("Compare Git branches and commits without changing either worktree", () =>
      verifyGitComparison(page, window, app, project, alternate),
    );
  });
}

async function runFileLineReferenceScene() {
  const profile = join(scratch, "file-line-reference-profile");
  const project = join(scratch, "file-line-reference-project");
  seedWorktreeRepository(project);
  let records;
  await withApp(profile, async (page, window) => {
    await runScene("Attach and send file and line references from two worktrees", async () => {
      records = await verifyFileLineReferences(page, window, model, project);
    });
  }, project);
  await withApp(profile, async (page) => {
    await runScene("Restore file references and reject stale files and lines", () =>
      verifyRestoredFileLineReferences(page, records),
    );
  });
  const [, second] = records;
  // On Windows the tracked file preview can keep the worktree open until Electron exits.
  renameSync(second.directory, second.directory + " moved");
  await withApp(profile, async (page) => {
    await runScene("Keep a saved reference tied to its missing worktree", () =>
      verifyInvalidatedFileLineReference(page, second),
    );
  });
}

async function runScopedModelScenes() {
  const profile = join(scratch, "scoped-model-profile");
  const projects = [join(scratch, "model-project-a"), join(scratch, "model-project-b")];
  for (const directory of projects) seedWorktreeRepository(directory);
  const chats = seedScopedModelChats(profile, projects, [join(scratch, "model-worktree-a"), join(scratch, "model-worktree-b")]);
  const endpoints = [model, await startModelFixture()];
  try {
    await withApp(profile, async (page, window) => {
      await runScene("Route linked worktree chats through session, project and global models", () =>
        verifyScopedModels(page, window, endpoints, chats),
      );
    });
    await withApp(profile, async (page) => {
      await runScene("Restore model scopes and report expired credentials or removed models", () =>
        verifyRestoredScopedModels(page, endpoints, chats),
      );
    });
  } finally {
    await endpoints[1].close();
  }
}

try {
  if (shard) await runDesktopScenes(shard);
  else if (process.argv.includes("--marketplace")) await runMarketplaceScenes();
  else if (process.argv.includes("--settings-workbench")) await runSettingsWorkbenchScenes();
  else if (process.argv.includes("--project-models")) {
    model = await startModelFixture();
    await runScopedModelScenes();
  }
  else if (process.argv.includes("--session-import")) await runSessionImportScenes();
  else if (process.argv.includes("--notification-history")) {
    model = await startModelFixture();
    await runNotificationHistoryScenes();
  }
  else if (process.argv.includes("--task-overview")) {
    model = await startModelFixture();
    await runTaskOverviewScenes();
  }
  else if (process.argv.includes("--verification-recovery")) await runVerificationRecoveryScene();
  else if (process.argv.includes("--background-command-results")) {
    model = await startModelFixture();
    await runBackgroundCommandResultsScene();
  }
  else if (process.argv.includes("--scheduled-models")) {
    model = await startModelFixture();
    mkdirSync(project);
    await runScheduledTaskScenes();
  }
  else if (process.argv.includes("--project-relocation")) {
    model = await startModelFixture();
    await runProjectRelocationScenes();
  }
  else if (process.argv.includes("--composer-workbench")) await runComposerWorkbenchScenes();
  else if (process.argv.includes("--composer-suggestions")) await runComposerSuggestionScene();
  else if (process.argv.includes("--images")) {
    model = await startModelFixture();
    mkdirSync(profile);
    mkdirSync(commandProject);
    await runImageScenes(async (page) => {
      await page.evaluate(async ({ baseUrl, modelId }) => {
        localStorage.setItem("pilot-locale", "en");
        await window.pi.settingsSave({
          providers: [{ id: "image-fixture", kind: "openai-compatible", name: "Images", baseUrl, modelId }],
          activeProviderId: "image-fixture",
        });
        await window.pi.settingsSetNotificationsEnabled(false);
      }, { baseUrl: model.baseUrl, modelId: model.modelId });
      await page.reload();
      await page.waitForFunction(() => document.documentElement.lang === "en");
    }, commandProject);
  }
  else if (process.argv.includes("--next-turn-queue")) {
    model = await startModelFixture();
    await runNextTurnQueueScenes();
  }
  else if (process.argv.includes("--plan-acceptance")) {
    model = await startModelFixture();
    await runPlanAcceptanceScene();
  }
  else if (process.argv.includes("--goal-acceptance")) {
    model = await startModelFixture();
    await runGoalAcceptanceScene();
  }
  else if (process.argv.includes("--navigation-workbench")) await runNavigationWorkbenchScenes();
  else if (process.argv.includes("--pr-checks")) await runPullRequestCheckScene();
  else if (process.argv.includes("--git-comparison")) await runGitComparisonScene();
  else if (process.argv.includes("--file-line-references")) {
    model = await startModelFixture();
    await runFileLineReferenceScene();
  }
  else if (process.argv.includes("--review-workbench")) await runReviewWorkbenchScenes();
  else if (process.argv.includes("--review-resources")) await runReviewResourceScenes();
  else if (process.argv.includes("--file-tab-context-menu")) await runFileTabContextScene();
  else if (process.argv.includes("--operation-feedback")) {
    model = await startModelFixture();
    await runOperationFeedbackScene();
    mkdirSync(diagnosticsProfile);
    seedDiagnosticProfile(diagnosticsProfile);
    await withApp(diagnosticsProfile, async (page, window, app) => {
      await runScene("Read and export redacted diagnostic events across layouts", () =>
        verifyDiagnostics(page, window, app, diagnosticsProfile, scratch),
      );
    });
    const backup = seedBackupProfile(backupSource, backupDestination, backupFile);
    await withApp(backupSource, async (page, _window, app) => {
      await runScene("Export an isolated backup with same-machine and foreign credentials", () =>
        verifyBackupExport(page, app, backup),
      );
    });
  } else if (process.argv.includes("--worktrees")) {
    model = await startModelFixture();
    await runGitWorktreeScene();
  } else if (process.argv.includes("--backup-migration")) {
    await runBackupMigrationScenes();
  } else if (process.argv.includes("--worker-worktrees")) {
    model = await startModelFixture();
    await runWorkerWorktreeScenes();
  }
  else if (process.argv.includes("--mcp-recovery")) {
    model = await startModelFixture();
    await runMcpRecoveryScenes();
  }
  else if (process.argv.includes("--project-extensions")) await runProjectExtensionScene();
  else if (process.argv.includes("--subtasks")) {
    model = await startModelFixture();
    await runSubtaskScene();
    await runSubtaskControlScene();
  } else if (process.argv.includes("--subtask-controls")) {
    model = await startModelFixture();
    await runSubtaskControlScene();
  } else if (process.argv.includes("--pending-actions")) {
    model = await startModelFixture();
    await runSendScrollRequestScenes();
    await runParallelSessionScene();
  } else await runDesktopScenes();
} catch (error) {
  console.error(`Reproduce with: pnpm verify:windows:ui${args.length ? " " + args.join(" ") : ""}`);
  throw error;
} finally {
  try {
    await Promise.all([model?.close(), oauthFixture?.close()]);
  } finally {
    assert.equal(dirname(scratch), temp);
    assert.equal(realpathSync.native(scratch), scratch);
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    assert.ok(!existsSync(scratch));
    console.log("Removed the desktop UI test profile and project");
    if (process.env.GITHUB_STEP_SUMMARY && timings.length) {
      const ranking = timings.sort((a, b) => b.duration - a.duration).slice(0, 10);
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
        "## Slowest desktop scenes", "", "| Scene | Seconds |", "| --- | ---: |",
        ...ranking.map(({ label, duration }) => `| ${label} | ${(duration / 1_000).toFixed(1)} |`),
        "",
      ].join("\n"));
    }
  }
}
