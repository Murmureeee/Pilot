# Agent 宿主

沿用[主进程规范](../AGENTS.md)。pi 升级只调整适配和宿主，保持渲染层契约稳定。工具的调用权限由 `beforeToolCall` 判定，执行失败抛出异常，由 pi 转为 `isError`。主进程累计用量，发送总量快照。涉及权限门的测试须模拟持久化回路并使用 `await flush()`，见[测试约定](../../../tests/AGENTS.md)。
