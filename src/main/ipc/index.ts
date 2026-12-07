// @env node
import { registerAgentRoutes } from "./agent";
import { registerAppRoutes } from "./app";
import { registerBackupRoutes } from "./backup";
import { registerIntegrationRoutes } from "./integrations";
import { registerScheduledTaskRoutes } from "./scheduled-tasks";
import { registerSessionImportRoutes } from "./session-import";
import { registerSettingsRoutes } from "./settings";
import { registerSettingsMigrationRoutes } from "./settings-migration";
import { registerTerminalRoutes } from "./terminal";
import type { IpcContext } from "./types";

export function registerIpc(ctx: IpcContext): void {
  registerAppRoutes(ctx);
  registerBackupRoutes(ctx);
  registerAgentRoutes(ctx);
  registerSettingsRoutes(ctx);
  registerSettingsMigrationRoutes(ctx);
  registerScheduledTaskRoutes(ctx.scheduledTasks);
  registerSessionImportRoutes(ctx);
  registerIntegrationRoutes(ctx);
  registerTerminalRoutes(ctx);
}
