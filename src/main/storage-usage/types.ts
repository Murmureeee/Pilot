// @env node
import type { Session } from "electron";

import type { StorageUsage } from "../../shared/storage";

export type ProfileUsage = Pick<
  StorageUsage,
  "transcriptBytes" | "imageBytes" | "logBytes" | "skippedFiles"
>;
export interface StorageWindow {
  session: Pick<Session, "getCacheSize" | "clearCache">;
}

export interface CachePreview {
  token: string;
  bytes: number;
  expires: number;
}
