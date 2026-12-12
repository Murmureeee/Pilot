# 测试约定

遵循[根规范](../AGENTS.md)，同步检查[事件与契约](../AGENTS.md#契约与测试必须同步)。所有测试使用可自动清理的临时目录。

- 权限门（PermissionManager）测试：`await Promise.resolve()` 只推进一个微任务，**统一用
  `await flush()`（`new Promise(r => setTimeout(r, 0))`）**，避免 promise 链未结算导致超时。
- 权限门测试的 **mock 必须模拟持久化回路**：`addGlobalRule` 要把规则写进 `getGlobalRules`
  的来源数组，否则第二次 gate 看不到新规则、再次弹窗、无人应答 → 假超时（真实主进程里是
  settings 落盘回路）。测试失败先怀疑自己的 mock，不是产品代码。
