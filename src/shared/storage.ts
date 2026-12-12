// @env all
export interface StorageUsage {
  transcriptBytes: number;
  imageBytes: number;
  logBytes: number;
  cacheBytes: number | null;
  skippedFiles: number;
  token?: string;
}
