# 架构决策记录

修改跨模块约定、数据兼容或权限边界前，按下表查相关决定，状态见记录正文。新增或替换决定时按项目模板填写，并更新此处的适用范围或入口。[功能开发流程](../FEATURE_WORKFLOW.md) · [ADR 模板](../templates/adr.md)

| 适用改动 | 决策 |
| --- | --- |
| 扩展市场、Skill 与 MCP 的导入或管理、项目技能声明与安装、旧插件组件及备份兼容 | [ADR 0001 · 独立 Skill 与 MCP 优先，暂缓插件管理](./0001-independent-skills-and-mcp.md) |
| Agent 进程边界、会话切换、增量状态与用量 | [ADR 0002 · 主进程持有运行，界面按序消费事件](./0002-agent-events.md) |
| 本地转录、索引、附件、检查点和恢复 | [ADR 0003 · 以本地转录保留会话历史](./0003-local-transcripts.md) |
| 项目信任、审批与工作树并行 | [ADR 0004 · 实际工作目录决定执行边界](./0004-workspace-authority.md) |
| 长会话与设置加载策略 | [ADR 0005 · 同时衡量启动和首次使用](./0005-desktop-performance.md) |

当前用户行为、界面规则及验收场景见功能规格与设计规范。[功能规格](../spec/README.md) · [设计规范](../DESIGN.md)
