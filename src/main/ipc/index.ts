// @env node
import { registerAgentRoutes } from "./agent";
import { registerAppRoutes } from "./app";
import { registerBackupRoutes } from "./backup";
import { registerGitRoutes } from "./git";
import { registerIntegrationRoutes } from "./integrations";
import { registerProjectRoutes } from "./projects";
import { registerScheduledTaskRoutes } from "./scheduled-tasks";
import { registerSessionImportRoutes } from "./session-import";
import { registerSessionRoutes } from "./sessions";
import { registerSettingsRoutes } from "./settings";
import { registerSettingsMigrationRoutes } from "./settings-migration";
import { registerTerminalRoutes } from "./terminal";
import type { IpcContext } from "./types";
import { registerVerificationRoutes } from "./verification";
import { registerWorkspaceFileRoutes } from "./workspace-files";

export function registerIpc(ctx: IpcContext): void {
  registerAppRoutes(ctx);
  registerBackupRoutes(ctx);
  registerAgentRoutes(ctx);
  registerSessionRoutes(ctx);
  registerProjectRoutes(ctx);
  registerGitRoutes(ctx);
  registerWorkspaceFileRoutes(ctx);
  registerVerificationRoutes(ctx);
  registerSettingsRoutes(ctx);
  registerSettingsMigrationRoutes(ctx);
  registerScheduledTaskRoutes(ctx.scheduledTasks);
  registerSessionImportRoutes(ctx);
  registerIntegrationRoutes(ctx);
  registerTerminalRoutes(ctx);
}
