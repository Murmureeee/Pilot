# Pilot 开发文档

开工先读仓库工程规范。接手已有任务时，从路线图定位当前状态和对应材料。需求已经给定时，可按下表直达相关文档。[工程规范](../AGENTS.md) · [开发路线图](./PLAN.md)

| 要解决的问题 | 从这里开始 |
| --- | --- |
| 怎么给 Agent 下达开发、修复、审查或验收任务？ | [可复制的开发提示词](./DEVELOPMENT_PROMPTS.md) |
| 新功能怎么定义范围、安排交付和写验收？ | [功能开发流程与模板](./FEATURE_WORKFLOW.md) |
| 项目用什么技术，进程、数据和发行边界在哪里？ | [技术栈](./TECHNOLOGY.md) · [运行与数据流](./architecture/README.md) |
| 哪些功能待做、待验或搁置？ | [开发路线图](./PLAN.md) |
| 如何继续工程优化，哪些已经改过、哪些还要验证？ | [逐项跟踪表](./engineering/optimization-tracker.md) · [原始交接](./engineering/optimization-handoff.md) |
| 会话、工具和工作区行为应该怎样，有哪些恢复或兼容边界？ | [功能规格](./spec/README.md) |
| 界面放在哪里，复用什么组件，怎样验收交互？ | [界面开发入口](./DESIGN.md#开发入口) |
| 哪些架构决定约束这次改动？ | [架构决策](./adr/README.md) |
| 如何选择桌面场景，排查 CI 失败？ | [桌面验证](./engineering/desktop.md) · [检查脚本约定](../scripts/AGENTS.md) |
| 已经交付了什么，在哪个环境验过？ | [开发完成记录](./DEVELOPMENT_HISTORY.md) · [历史计划](./archive/README.md) · [版本更新记录](../CHANGELOG.md) |

## 从具体任务进入

- **维护任务总览。** 先核对待处理、活跃运行、通知历史、后台命令和定时记录的归属与跳转，再从统一任务视图复验。[后台任务规格](./spec/background-tasks.md#任务总览) · [任务总览实现](../src/renderer/src/views/tasks/TaskOverview.tsx)
- **维护项目搜索。** 按工作区规格定位文件树、`@`、Glob 和 Grep，用同一项目夹具验证四个入口的忽略判定。[工作区规格](./spec/workspace-reading.md#项目发现与忽略规则)
- **维护 Agent 提问卡。** 从现有规格找到运行与恢复要求，再沿验收链接定位测试和交付证据。卡片布局和焦点按输入坞设计处理。[Agent 提问卡规格](./spec/agent-questions.md) · [输入坞设计](./design/composer.md#28-输入坞)
- **改扩展市场、导入或项目配置。** 核对独立 Skill 与 MCP 的现行决策，再看扩展界面的设计与兼容边界。[扩展架构决策](./adr/0001-independent-skills-and-mcp.md) · [扩展界面规范](./design/settings.md#2122-扩展发现预览和本机管理)
