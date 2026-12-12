// @env node
import { IPC, VERIFICATION_KINDS } from "../../shared/contract";
import { projectConfigInfo } from "../project-config";
import { verificationRepairPrompt } from "../verification/commands";
import { getCommandShell } from "../workspace/shell";
import { handle } from "./transport";
import type { IpcContext } from "./types";

export function registerVerificationRoutes({
  host,
  exit,
  verification,
  getSettings,
  saveSettings,
}: Pick<IpcContext, "host" | "exit" | "verification" | "getSettings" | "saveSettings">): void {
  handle(IPC.sessionRecentVerifications, () => verification.recent());
  handle(IPC.sessionVerification, async (_event, composerId) => {
    const { sessionId, workingDirectory } = host.verificationScope(composerId);
    const state = await verification.state(sessionId, workingDirectory);
    host.checkComposerId(composerId);
    const directory = host.getProjectDirectory();
    if (!directory) return state;
    const settings = getSettings();
    const config = projectConfigInfo(settings, directory);
    const saved = settings.afterTurnVerification?.[directory];
    const declared = config.trust === "trusted" ? config.afterTurn : undefined;
    const commands =
      workingDirectory === directory && config.trust === "trusted" ? config.verification : {};
    const commandSources = VERIFICATION_KINDS.filter((kind) => commands[kind] !== undefined);
    return {
      ...state,
      commands: { ...state.commands, ...commands },
      project: {
        directory,
        shell: getCommandShell(settings.commandShell, directory),
        afterTurn: saved === undefined ? declared : (saved ?? undefined),
        afterTurnSource: saved === undefined && declared ? "project" : undefined,
        afterTurnOverride: saved !== undefined && Boolean(config.afterTurn),
        commandSources,
        configRevision: commandSources.length ? config.revision : undefined,
      },
    };
  });
  handle(IPC.sessionSetAfterTurnVerification, (_event, composerId, directory, config) => {
    exit.checkWorkAllowed();
    host.checkComposerId(composerId);
    if (host.getProjectDirectory() !== directory)
      throw new Error("项目已切换。请重新打开验证设置。");
    const settings = getSettings();
    const projects = { ...settings.afterTurnVerification };
    if (config === "project" || (!config && !projectConfigInfo(settings, directory).afterTurn))
      delete projects[directory];
    else projects[directory] = config;
    saveSettings({ ...settings, afterTurnVerification: projects });
    host.publishSnapshot();
  });
  const verificationRef = (
    composerId: string,
    runId: string,
  ): { sessionId: string; runId: string } => {
    const { sessionId } = host.verificationScope(composerId);
    return { sessionId, runId };
  };
  handle(IPC.sessionVerificationRun, (_event, composerId, runId) =>
    verification.result(verificationRef(composerId, runId)),
  );
  handle(IPC.sessionStartVerification, (_event, composerId, request) => {
    exit.checkWorkAllowed();
    const { sessionId, task } = host.verificationScope(composerId, request.workingDirectory);
    const { projectRevision, ...command } = request;
    const settings = getSettings();
    if (projectRevision !== undefined) {
      const config = projectConfigInfo(settings, command.workingDirectory);
      if (
        host.getProjectDirectory() !== command.workingDirectory ||
        config.trust !== "trusted" ||
        config.revision !== projectRevision ||
        config.verification[command.kind] !== command.command
      )
        throw new Error("项目配置已更改。请刷新并重新核对。");
    }
    return verification.start({
      ...command,
      sessionId,
      task,
      shell: getCommandShell(settings.commandShell, command.workingDirectory),
    });
  });
  handle(IPC.sessionStopVerification, (_event, composerId, runId) =>
    verification.stop(verificationRef(composerId, runId)),
  );
  handle(IPC.sessionRerunVerification, async (_event, composerId, runId) => {
    exit.checkWorkAllowed();
    const previous = await verification.result(verificationRef(composerId, runId));
    exit.checkWorkAllowed();
    host.checkComposerId(composerId);
    host.checkRelocatedHistory(composerId, previous.workingDirectory);
    host.checkWorkspaceAvailable(previous.workingDirectory);
    return verification.rerun(previous);
  });
  handle(IPC.sessionRepairVerification, async (_event, composerId, runId, locale) => {
    exit.checkWorkAllowed();
    const ref = verificationRef(composerId, runId);
    const result = await verification.result(ref);
    exit.checkWorkAllowed();
    if (host.selectedSessionId() !== ref.sessionId)
      throw new Error("请先发送一条消息，再把验证结果交给 Agent。");
    if (result.status !== "failed") throw new Error("请选择失败的验证结果。");
    host.requireRunSlot();
    void host.prompt(
      verificationRepairPrompt(result, locale),
      undefined,
      result.workingDirectory,
      true,
    );
  });
}
