// @env all
export const SETTINGS_MIGRATION_CATEGORIES = ["providers", "skills", "mcp", "workflow"] as const;
export const SETTINGS_MIGRATION_POLICIES = ["merge", "replace", "skip"] as const;

export type SettingsMigrationCategory = (typeof SETTINGS_MIGRATION_CATEGORIES)[number];
export type SettingsMigrationPolicy = (typeof SETTINGS_MIGRATION_POLICIES)[number];
export type SettingsMigrationPolicies = Partial<
  Record<SettingsMigrationCategory, SettingsMigrationPolicy>
>;

export interface SettingsMigrationPreview {
  token: string;
  categories: {
    category: SettingsMigrationCategory;
    added: string[];
    conflicts: string[];
    needsConfiguration: string[];
  }[];
}
