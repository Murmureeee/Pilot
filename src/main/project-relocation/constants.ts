// @env node
export const RELOCATION_SOURCE_AVAILABLE = "旧项目目录已经可用，或该项目已不存在。";
export const RELOCATION_STALE = "项目或目录状态已变更，请重新预览。";
export const RELOCATION_BLOCKED = {
  "target-conflict": "目标目录已有 Pilot 会话、草稿或工作树，请重新选择。",
  running: "请先结束相关项目和工作树中的运行，再重新预览。",
  repository: "目标目录的 Git 仓库与旧项目记录不匹配。",
} as const;
