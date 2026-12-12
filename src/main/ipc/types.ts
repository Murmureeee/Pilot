// @env node
import type { IpcMainInvokeEvent } from "electron";

import type { PiApi } from "../../shared/api";
import type { BackupRestoreResult } from "../../shared/backup";
import type {
  AGENT_EVENT_CHANNEL,
  IPC,
  Locale,
  TERMINAL_EVENT_CHANNEL,
  TerminalEvent,
  UiAgentEvent,
  UPDATE_STATUS_CHANNEL,
  UpdateStatus,
} from "../../shared/contract";
import type { AgentHost } from "../agent-host/host";
import type { McpManager } from "../agent-host/mcp";
import type { ProfileBackup } from "../backup";
import type { DesktopBackground } from "../desktop-background";
import type { DesktopExit } from "../desktop-exit";
import type { DiagnosticLog } from "../diagnostics";
import type { ScheduledTasks } from "../scheduled-tasks";
import type { SessionImportManager } from "../session-import";
import type { Settings } from "../settings/types";
import type { TaskNotifications } from "../task-notifications";
import type { TerminalManager } from "../terminal";
import type { DesktopUpdater } from "../updater";
import type { VerificationManager } from "../verification";
import type { parseIpcArgs } from "./validation";

export type IpcChannel = (typeof IPC)[keyof typeof IPC];

interface ApiAliases {
  appInfo: "getAppInfo";
  agentNextTurnQueue: "getNextTurnQueue";
  sessionImportPreview: "previewSessionImport";
  sessionImportApply: "applySessionImport";
  sessionImportCancel: "cancelSessionImport";
  sessionImportPickProject: "pickSessionImportProject";
  sessionPlanAcceptance: "getPlanAcceptance";
  sessionPlanAcceptanceDiff: "getPlanAcceptanceDiff";
}

type ApiMethod<Key extends string> = Key extends keyof ApiAliases
  ? ApiAliases[Key]
  : Key extends keyof PiApi
    ? Key
    : Key extends `${"app" | "agent" | "session" | "settings" | "tool"}${infer Method}`
      ? Uncapitalize<Method>
      : Key;

type InvokeResults = {
  [Key in keyof typeof IPC as (typeof IPC)[Key]]: Awaited<ReturnType<PiApi[ApiMethod<Key>]>>;
};

export interface RendererContext {
  locale: Locale;
  conversationVisible: boolean;
}

export type InvokeHandler<C extends IpcChannel> = (
  event: IpcMainInvokeEvent,
  ...args: ReturnType<typeof parseIpcArgs<C>>
) => InvokeResults[C] | Promise<InvokeResults[C]>;

export type RendererEvents = {
  [AGENT_EVENT_CHANNEL]: UiAgentEvent;
  [TERMINAL_EVENT_CHANNEL]: TerminalEvent;
  [UPDATE_STATUS_CHANNEL]: UpdateStatus;
};

export interface IpcContext {
  scheduledTasks: ScheduledTasks;
  notifications: Pick<TaskNotifications, "history" | "revealHistory">;
  sessionImports: SessionImportManager;
  settingsDir: string;
  sessionsDir: string;
  skillsDir: string;
  logsDir: string;
  log: DiagnosticLog;
  request: typeof globalThis.fetch;
  getSettings(): Settings;
  saveSettings(settings: Settings): void;
  onConversationVisibilityChanged(): void;
  host: AgentHost;
  mcp: McpManager;
  updater: DesktopUpdater;
  verification: VerificationManager;
  terminal: TerminalManager;
  exit: DesktopExit;
  background: DesktopBackground;
  backup: ProfileBackup;
  backupResult: BackupRestoreResult | null;
  isDev: boolean;
}
