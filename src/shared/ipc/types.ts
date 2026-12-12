// @env all
import type { PiApi } from "../api";
import type { IPC } from "./constants";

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

type Methods = {
  [Key in keyof typeof IPC as (typeof IPC)[Key]]: PiApi[ApiMethod<Key>];
};

export type IpcChannel = keyof Methods;

// The scheduler uses an explicit null on the wire for an omitted ID.
export type InvokeArgs = {
  [C in IpcChannel]: C extends typeof IPC.scheduledTasksSave | typeof IPC.scheduledTasksRun
    ? [Parameters<Methods[C]>[0], NonNullable<Parameters<Methods[C]>[1]> | null]
    : Parameters<Methods[C]>;
};

export type InvokeResults = {
  [C in IpcChannel]: Awaited<ReturnType<Methods[C]>>;
};
