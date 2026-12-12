# ADR 0004 · 实际工作目录决定执行边界

**状态**　已采纳

**补录**　2026-12-13，依据[并行工作树验收](../history/2026-12.md#worker-worktrees-delivery)和[项目配置实现](https://github.com/Murmureeee/Pilot/blob/955dfe4/src/main/project-config/index.ts)。

## 背景

侧栏中的一个项目可能包含多个工作树。两个会话即使标题和相对路径相同，也可能在不同目录读写；反过来，两个会话名称不同并不意味着它们能同时修改同一目录。

## 决定

运行前检查会话、工作区重叠及容量限制。项目信任按配置所在目录和内容指纹核对，变更后重新确认。工具执行仍经 `beforeToolCall`，依据当前运行的权限模式和适用规则判定。创建父子工作会话关系不转移审批权，也不会自动发送分工草稿。

## 影响

父会话可以查看交接和证据，但停止、审批和文件定位仍针对原会话与目录。工作树移除后保留历史，不能把操作静默转到主目录。项目分组与模型默认值不能替代实际目录校验。

## 实现与验证

[工作树规格](../spec/worker-worktrees.md) · [项目配置测试](../../tests/project-config.test.ts) · [权限测试](../../tests/permissions.test.ts) · [宿主测试](../../tests/agent-host.test.ts)
