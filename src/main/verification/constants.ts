// @env node
import type { VerificationKind } from "@shared/contract";

export const VERIFICATION_OUTPUT_LIMIT = 128 * 1024;
export const VERIFICATION_REPAIR_OUTPUT_LIMIT = 12_000;
export const VERIFICATION_UPDATE_INTERVAL_MS = 100;
export const VERIFICATION_SAVE_ERROR = "无法保存此验证结果。";
export const VERIFICATION_READ_ERROR = "无法读取此验证结果。";
export const VERIFICATION_RECORD_ID = /^[a-f0-9-]{36}$/i;
export const VERIFICATION_SNAPSHOT_NAMES = [
  ".json",
  ".json.recovery",
  ".json.tmp",
  ".json.recovery.tmp",
];
export const VERIFICATION_RECORD_NAME = /^([a-f0-9-]{36})\.json(?:\.recovery)?(?:\.tmp)?$/i;
export const RECENT_VERIFICATION_LIMIT = 60;
export const VERIFICATION_SCRIPTS: Record<VerificationKind, string[]> = {
  test: ["test"],
  typecheck: ["typecheck", "type-check", "check:types"],
  build: ["build"],
};
export const PACKAGE_MANAGER_LOCKS = [
  ["pnpm", ["pnpm-lock.yaml"]],
  ["yarn", ["yarn.lock"]],
  ["bun", ["bun.lock", "bun.lockb"]],
  ["npm", ["package-lock.json", "npm-shrinkwrap.json"]],
] as const;
