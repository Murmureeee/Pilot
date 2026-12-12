// @env node
import type { NotificationAction } from "electron";

import type { Locale } from "../../shared/contract";
import type { NoticeKind, NotificationPermissionDecision } from "./types";

export const APPROVAL_SUMMARY_LIMIT = 100;
export const HISTORY_FORMAT_VERSION = 1;
export const NOTIFICATION_HISTORY_FILE = "task-notifications.json";
export const NOTIFICATION_TITLE_LIMIT = 100;
export const WINDOWS_TOAST_ACTIVATOR_ID = "{089DF803-402E-47D7-944D-889462D7E15A}";
export const APPROVAL_DECISIONS: readonly NotificationPermissionDecision[] = ["once", "deny"];
export const WINDOWS_APPROVAL_TITLES = {
  zh: "等待审批 · 展开通知可操作",
  "zh-TW": "等待核准 · 展開通知可操作",
  en: "Approval: expand for actions",
} satisfies Record<Locale, string>;
export const REVIEW_APPROVAL_LABELS = {
  zh: "查看审批",
  "zh-TW": "查看核准請求",
  en: "Review request",
} satisfies Record<Locale, string>;
export const APPROVAL_ACTIONS = {
  zh: [
    { type: "button", text: "本次允许" },
    { type: "button", text: "拒绝" },
  ],
  "zh-TW": [
    { type: "button", text: "本次允許" },
    { type: "button", text: "拒絕" },
  ],
  en: [
    { type: "button", text: "Allow once" },
    { type: "button", text: "Deny" },
  ],
} satisfies Record<Locale, NotificationAction[]>;

export const TASK_NOTICE_TITLES = {
  zh: {
    approval: "等待审批",
    plan: "等待确认计划",
    success: "任务已完成",
    failed: "任务失败",
    "background-command-success": "后台命令已完成",
    "background-command-failed": "后台命令失败",
  },
  "zh-TW": {
    approval: "等待核准",
    plan: "等待確認計畫",
    success: "工作已完成",
    failed: "工作失敗",
    "background-command-success": "背景命令已完成",
    "background-command-failed": "背景命令失敗",
  },
  en: {
    approval: "Waiting for approval",
    plan: "Plan awaiting confirmation",
    success: "Task completed",
    failed: "Task failed",
    "background-command-success": "Background command completed",
    "background-command-failed": "Background command failed",
  },
} satisfies Record<Locale, Record<NoticeKind, string>>;
