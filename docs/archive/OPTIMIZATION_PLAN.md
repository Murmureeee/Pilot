# Pilot 优化计划

历史计划。以 `efae364` 为基线的五项优化已在 2026-12-04 完成实施及专项验证。后续长会话仍需测量打开会话、加载附件、切换会话和刷新用量统计。[优化交付记录](../history/2026-12.md#optimization-delivery) · [后续性能事项](./roadmap-through-0.28.md#11-会话与工作台改进) · [当时的计划](https://github.com/Murmureeee/Pilot/blob/0358e667c8916d0f332c668d2e8721722613ac4b/docs/OPTIMIZATION_PLAN.md)

| 顺序 | 已实施的交付范围 |
| --- | --- |
| 1 | 调整后台定时任务的运行资格，并隔离损坏会话的用量统计。 |
| 2 | 跨会话搜索复用转录索引，过期查询让位给新请求。 |
| 3 | 验证历史先加载摘要，在打开结果时读取日志。 |
| 4 | 流式渲染复用历史回合，设置恢复原载入方式。 |
| 5 | 补充 Windows 候选包的隔离启动和升级，以及 Linux 两种安装包的启动冒烟。 |

## 2026-12-04 实施记录

调度、搜索、验证历史、长会话渲染和候选包的测量及验收统一记录在开发完成记录。[优化交付记录](../history/2026-12.md#optimization-delivery) · [Windows 性能脚本](../../scripts/verify-windows-performance.mjs) · [发布工作流](../../.github/workflows/windows.yml)
