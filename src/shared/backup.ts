// @env all
export interface BackupContents {
  settings: boolean;
  chats: number;
  drafts: number;
  skills: number;
  rules: number;
  plugins: number;
  scheduledTasks: number;
  notifications: number;
  fileTabs: number;
}

interface BackupWorkbenchTab {
  path: string;
  line?: number;
  scrollTop?: number;
  markdown?: { view: "source" | "preview" | "split"; scrollTop: number };
}

export interface BackupWorkbenchScope {
  sessionId: string;
  workingDirectory: string;
  files: BackupWorkbenchTab[];
  selectedPath?: string;
}

export interface BackupOwnership {
  scheduledTasks: { id: string; title: string; workingDirectory: string; paused: boolean }[];
  notifications: { sessionId: string; title: string; workingDirectory?: string; count: number }[];
  fileTabs: { sessionId: string; title: string; workingDirectory: string; count: number }[];
}

export interface BackupCredentials {
  providers: number;
  services: number;
}

export interface BackupPreview {
  token: string;
  name: string;
  current: BackupContents;
  incoming: BackupContents;
  currentOwnership: BackupOwnership;
  incomingOwnership: BackupOwnership;
  credentials: BackupCredentials;
}

export interface BackupRestoreResult {
  status: "applied" | "rolled-back";
  credentials: BackupCredentials;
  restoreId?: string;
  workbench?: BackupWorkbenchScope[];
}
