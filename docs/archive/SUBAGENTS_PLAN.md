# Pilot 子代理开发计划

历史计划。模型配置和用量、单项控制与执行限制、文件证据三个阶段均已随 `v0.8.0` 交付。现行交互和执行边界从设计规范及实现入口查阅。[发布验收](../history/2026-12.md#2026-12-03) · [子任务设计](../design/chat.md#27-对话流) · [当时的计划](https://github.com/Murmureeee/Pilot/blob/0358e667c8916d0f332c668d2e8721722613ac4b/docs/SUBAGENTS_PLAN.md)

## 交付顺序

| 阶段 | 交付范围 |
| --- | --- |
| 1 | [模型配置和用量](#阶段-1--模型配置和用量) |
| 2 | [单项操作和执行限制](#阶段-2--单项操作和执行限制) |
| 3 | [文件证据](#阶段-3--文件证据) |

## 阶段 1 · 模型配置和用量

子代理支持单独选择模型。轨迹和按模型统计记录子代理实际使用的模型，旧记录沿用原归属。[模型用途设计](../design/settings.md#2123-权限与模型) · [按模型统计](../../src/main/agent-host/usage-report.ts) · [交付提交](https://github.com/Murmureeee/Pilot/commit/d14c2d0)

## 阶段 2 · 单项操作和执行限制

支持单独停止子任务、超时与委派上限，保留已有步骤和用量。可把失败、超时或中断的调研问题带回草稿。[子任务实现](../../src/main/agent-host/tools/subtask.ts) · [回归测试](../../tests/subtasks.test.ts) · [交付提交](https://github.com/Murmureeee/Pilot/commit/90aae7d)

## 阶段 3 · 文件证据

从实际的项目读取和搜索结果收集相对路径与行号，主 Agent 接收简短位置索引，用户可在文件页签打开证据。[文件引用设计](../design/review.md#文件引用) · [证据实现](../../src/main/agent-host/subtask-evidence.ts) · [回归测试](../../tests/subtask-evidence.test.ts) · [交付提交](https://github.com/Murmureeee/Pilot/commit/9f421c4)

## 验证与交付

`node scripts/verify-windows-ui.mjs --subtasks` 覆盖只读委派、恢复轨迹、打开文件证据和子任务控制。单独复核模型与控制可使用 `--subtask-controls`。[桌面场景入口](../../scripts/verify-windows-ui.mjs) · [发布验收](../history/2026-12.md#2026-12-03)
