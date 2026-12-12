# 功能规格

按改动范围查阅规格。每篇先说明哪些行为已生效、哪些属于提案，再列行为、验收和实现入口。排期与进度见路线图，界面布局、文案与焦点规则见设计规范，长期架构取舍见 ADR。[开发路线图](../PLAN.md) · [设计规范](../DESIGN.md) · [架构决策](../adr/README.md)

| 改动主题 | 规格 |
| --- | --- |
| Agent 等待用户回答、回合归属、检查点恢复 | [Agent 提问卡](./agent-questions.md) |
| 跨页面的短时操作结果、提示替换与取消 | [短时操作反馈](./operation-feedback.md) |
| 插话与下一轮消息、排队顺序、附件和恢复 | [下一轮发送](./next-turn-queue.md) |
| 撤销回复之后的消息和文件、重启后核对任务 | [回到此处](./message-rewind.md) |
| 已确认的验收条件、执行任务和验证证据 | [计划验收](./plan-acceptance.md) |
| 对话显示设置、步骤细节与回合结果 | [对话显示](./conversation-display.md) |
| 通知历史与后台任务 | [后台任务管理](./background-tasks.md) |
| Linux 架构、系统安装包和更新清单 | [Linux 安装包与更新](./linux-packages.md) |
| MCP Registry 字段、安装预览和凭据边界 | [MCP 市场安装表单](./mcp-install-form.md) |
| 侧栏分组、置顶、最近范围和新聊天归属 | [侧栏整理与新聊天](./sidebar-chat-organization.md) |
| 外部对话导入、预览与去重 | [导入旧会话](./session-migration.md#导入旧会话) |
| 项目路径修复、工作树和信任 | [项目重定位](./session-migration.md#项目重定位) |
| 父会话、工作树会话和交接 | [并行工作树协作](./worker-worktrees.md) |
| 本机数据恢复和选择性设置迁移 | [备份与换机迁移](./backup-migration.md) |
| 查看聊天、图片、日志与缓存占用，确认清理 HTTP 缓存 | [存储空间与 HTTP 缓存清理](./storage-usage.md) |
| 大文件分段读取、行号引用、取消与权限 | [大文件分段读取](./workspace-reading.md#大文件分段读取) |
| 文件树、`@` 候选、Glob 和 Grep 的扫描范围 | [项目发现与忽略规则](./workspace-reading.md#项目发现与忽略规则) |
| 长会话打开、切换、附件与用量测量 | [长会话性能](./session-performance.md) |
| 0.10.0 共用标签栏、独立文件标签、变更差异与子智能体列表和详情 | [标签页工作台](./workbench-tabs.md) |

维护方式和新规格的格式见开发流程及模板。[功能开发流程](../FEATURE_WORKFLOW.md) · [功能规格模板](../templates/feature-spec.md)
