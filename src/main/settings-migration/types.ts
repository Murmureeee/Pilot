// @env node
import type { z } from "zod";

import type { ScheduledTasks } from "../scheduled-tasks";
import type { Settings } from "../settings/types";
import type { migrationBundle } from "./schema";

export type MigrationBundle = z.output<typeof migrationBundle>;
export type MigrationSkill = NonNullable<MigrationBundle["skills"]>[number];

export interface MigrationDependencies {
  directory: string;
  skillsDirectory: string;
  readSettings(): Settings;
  saveSettings(settings: Settings): void;
  scheduledTasks: Pick<ScheduledTasks, "list" | "applyMigration">;
}
