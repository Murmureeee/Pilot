# ADR 0001 · 独立 Skill 与 MCP 优先，暂缓插件管理

**状态**　已采纳

**首次记录**　2026-12-04。[原始决策记录](https://github.com/Murmureeee/Pilot/blob/f8aacc6a9c81bf169cb1e6ce6025f32a397913db/docs/adr/0001-independent-skills-and-mcp.md)

## 背景

Skill、MCP 服务和提示词模板各有自己的启停、连接和数据管理流程。把这些组件作为插件整包交付时，还需要定义安装更新、组件权限、部分启用状态和卸载影响。Pilot 当前可以独立交付技能使用和 MCP 接入，用户也已有需要继续读取的插件数据。

## 决定

- 暂停面向用户的通用插件发现、整包安装和管理入口。扩展市场分别发现 Skill 和 MCP。导入和管理经对应设置页进行，项目配置页展示独立技能的声明和安装入口。市场与项目声明的独立技能复用现有安装能力。[扩展设置设计](../design/settings.md#2122-扩展发现预览和本机管理)
- 继续读取已有插件配置、组件和备份。已安装组件延续原有启用状态，技能和 MCP 服务可从各自的设置页管理，已启用的提示词模板仍可使用。

## 影响

改动安装或存储时，复核旧组件的启用状态、备份恢复及技能和 MCP 的单项移除。恢复备份时，沿用 MCP 凭据兼容规则。无法解密服务配置时停用对应服务，无法读取的 OAuth 状态需重新登录。[备份凭据处理](../../src/main/backup/profile.ts)

如果后续出现需要多个组件共同安装、升级或回滚的项目需求，可以据实际场景复评插件整包管理。届时记录组件权限、版本兼容和卸载范围的取舍。

## 实现与验证

- 扩展入口与独立技能安装。[市场视图](../../src/renderer/src/views/settings/MarketplaceView.tsx) · [项目扩展配置](../../src/main/project-config/extensions.ts) · [实现提交 fe89e08](https://github.com/Murmureeee/Pilot/commit/fe89e08a7e9bae88e74845b66e5e89635c392b66)
- 当前自动化覆盖市场技能的选择与更新、项目声明的版本识别、旧插件组件的启用与清理，以及备份凭据处理。[市场技能测试](../../tests/skills-marketplace.test.ts) · [项目配置测试](../../tests/project-config.test.ts) · [插件组件测试](../../tests/external-import.test.ts) · [备份测试](../../tests/backup.test.ts)
- Windows 桌面复验使用 `--marketplace` 和 `--project-extensions` 检查用户入口。旧插件组件和备份恢复有独立的桌面场景。[桌面验收入口](../../scripts/verify-windows-ui.mjs)
