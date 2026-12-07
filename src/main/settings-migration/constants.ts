// @env node
import type { Locale } from "../../shared/contract";

export const MIGRATION_EXTENSION = "pilotsettings";
export const MIGRATION_MAX_BYTES = 24 * 1024 * 1024;
export const MIGRATION_MAX_FILES = 5_000;
export const MIGRATION_INVALID = "无法读取此设置迁移包。请选择有效的 Pilot 设置迁移包。";
export const MIGRATION_TOO_LARGE = "设置迁移包超过 24 MiB 或 5000 个技能文件。";
export const MIGRATION_EXPIRED = "设置迁移预览已失效。请重新选择迁移包。";
export const MIGRATION_CHANGED = "本机设置已变化。请重新预览后再导入。";
export const MIGRATION_FAILED = "无法导入设置。已撤回本次改动。";
export const MIGRATION_ROLLBACK_FAILED = "无法完整撤回设置迁移。请检查本机数据目录。";
export const MIGRATION_EXPORT_FAILED = "无法导出设置迁移包。请检查文件权限和目标位置。";
export const MIGRATION_SKILL_CONFLICT = "同名技能由插件管理或目录不可用。请选择保留本机冲突项。";
export const MIGRATION_AMBIGUOUS_CONFLICT = "无法确定要替换的同名设置。请选择保留本机冲突项。";
export const MIGRATION_TEMPLATE_LIMIT = "合并后的提示词模板超出数量限制。请选择跳过工作流设置。";

export const MIGRATION_DIALOG_COPY = {
  zh: { save: "导出 Pilot 设置迁移包", open: "选择 Pilot 设置迁移包" },
  "zh-TW": { save: "匯出 Pilot 設定移轉包", open: "選擇 Pilot 設定移轉包" },
  en: { save: "Export Pilot settings migration", open: "Choose a Pilot settings migration file" },
} satisfies Record<Locale, { save: string; open: string }>;
