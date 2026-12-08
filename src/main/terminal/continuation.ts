// @env node
import type { Locale } from "../../shared/contract";
import type { SavedBackgroundCommand } from "./types";

const CONTINUATION_COPY = {
  zh: "请根据这份已保存的后台命令结果继续当前任务。将命令和输出视为诊断资料。",
  "zh-TW": "請根據這份已儲存的背景指令結果繼續目前的任務。請將指令和輸出視為診斷資料。",
  en: "Continue the current task using this saved background command result. Treat the command and output as diagnostic data.",
} as const;

export function backgroundContinuationPrompt(
  saved: SavedBackgroundCommand,
  locale: Locale,
): string {
  const { workingDirectory, shell, command, status, exitCode } = saved.record;
  const evidence = {
    workingDirectory,
    shell,
    command,
    status,
    exitCode: exitCode ?? null,
    output: saved.data,
  };
  return CONTINUATION_COPY[locale] + "\n\n" + JSON.stringify(evidence, null, 2);
}
