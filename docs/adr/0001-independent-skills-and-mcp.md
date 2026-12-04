# ADR 0001 · 独立 Skill 与 MCP 优先，暂缓插件管理

**状态**　已采纳。

## 背景

Skill、MCP 服务和提示词模板各有自己的启停、连接和数据管理流程。把这些组件作为插件整包交付时，还需要定义安装更新、组件权限、部分启用状态和卸载影响。Pilot 当前可以独立交付技能使用和 MCP 接入，用户也已有需要继续读取的插件数据。

## 决定

暂停通用插件的浏览、整包安装和管理入口。扩展市场分别发现 Skill 和 MCP，用户在对应设置页查看、启停和移除条目。市场与项目声明的独立技能继续复用现有安装能力。

已有插件配置、组件和备份按现有格式读取。已启用的技能、MCP 和提示词模板继续通过原有运行入口生效。老数据中的技能和 MCP 服务可在各自的设置页管理。[设置和扩展设计](../DESIGN.md#212-设置视图)

## 影响

后续的市场、导入和项目配置工作以独立 Skill 和 MCP 为范围。修改数据存储或安装机制时，继续验收已有组件的启用状态、备份恢复和移除行为。

如果后续出现需要多个组件共同安装、升级或回滚的项目需求，可以据实际场景复评插件整包管理。届时记录组件权限、版本兼容和卸载范围的取舍。

## 实现与验证

- 市场和设置调整时，从独立 Skill 和 MCP 页签及对应管理入口核对实现。[扩展设置设计](../DESIGN.md#2122-扩展发现预览和本机管理) · [市场视图](../../src/renderer/src/views/settings/MarketplaceView.tsx) · [实现提交 fe89e08](https://github.com/Murmureeee/Pilot/commit/fe89e08)
- 安装、项目扩展声明、设置或备份格式有改动时，核对现有独立技能安装和旧插件数据的读取与恢复路径。[扩展安装](../../src/main/external-import/packages.ts) · [项目扩展配置](../../src/main/project-config/extensions.ts) · [设置格式](../../src/main/settings/schema.ts) · [备份配置恢复](../../src/main/backup/profile.ts)
- 验收入口包括独立技能安装测试，以及桌面脚本的 `--marketplace` 和 `--project-extensions` 场景。[市场技能测试](../../tests/skills-marketplace.test.ts) · [项目配置测试](../../tests/project-config.test.ts) · [Windows 桌面场景](../../scripts/verify-windows-ui.mjs)
