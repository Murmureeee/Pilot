// @env node
export const SKILLS_MARKETPLACE_URL = "https://skills.sh/api/search";
export const SKILLS_MARKETPLACE_LIMIT = 24;
export const SKILLS_MARKETPLACE_TIMEOUT = 12_000;
export const SKILLS_MARKETPLACE_MAX_BYTES = 256 * 1024;
export const SKILLS_MARKETPLACE_UNAVAILABLE = "无法搜索 skills.sh。请检查连接后重试。";
export const SKILLS_MARKETPLACE_INVALID = "skills.sh 返回了无法读取的目录。请重试。";
export const SKILL_SOURCE_UNAVAILABLE = "无法读取技能来源。请检查连接和 Git 后重试。";
export const SKILL_SOURCE_MISSING = "技能来源中找不到同名的 SKILL.md。";
export const SKILL_SOURCE_AMBIGUOUS = "技能来源中存在多个同名的 SKILL.md。请从 Git 地址指定目录。";
export const SKILL_GIT_PATHS = ["SKILL.md", ":(glob)**/SKILL.md"];
