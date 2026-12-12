# 桌面验证

[验证流水线](../../AGENTS.md#验证流水线代码改动后按序全绿缺一不可才能宣布完成) · [脚本约定](../../scripts/AGENTS.md) · [每周趋势与依赖维护](./maintenance.md) · [发行流程](../FEATURE_WORKFLOW.md#分支与发版)

## 选择入口

Windows 开发服务器先检查本机 4173。该端口已占用或被系统保留时，由系统分配临时端口，实际地址见开发日志。开发版依赖源地址的界面偏好可能随临时端口改变。无需调整系统端口保留策略。Windows 上大量并发 Git 子进程会争用资源，可与 CI 一样先设 `$env:VITEST_MAX_WORKERS='2'`，用相同超时和断言执行八步。

在仓库根目录运行。启动前关闭旧开发实例，Linux 需要可用的图形桌面。桌面检查使用独立配置，先查 `SMOKE_RESULT` 的 `ok`，再查开发版挂载、启动异常和单实例恢复。

| 任务 | 命令 | 范围 |
| --- | --- | --- |
| 文档 | `pnpm verify:docs` | 检查本地 Markdown 文件引用、图片和锚点；外部网址另查。 |
| 快检 | `pnpm verify:quick` | 检查格式、类型、Lint、测试和未用代码，不启动 Electron。 |
| 当前平台桌面 | `pnpm verify:desktop` | 在 Windows 或 Linux 执行前六步，再运行[共享启动检查](../../scripts/verify-desktop.mjs)。 |
| Linux 本机 | `pnpm verify:linux` | 执行前六步，再用[Linux 入口](../../scripts/verify-linux.mjs)复验启动。结果按 Linux 记录。 |
| Windows 交付 | `pnpm verify:windows` | 执行规定的八步，再按影响复核桌面场景。Linux 本机结果不能替代 Windows 验收。 |

## 性能对照

先运行 `pnpm build`。在同一台机器、相同配置和负载下对照基线与候选，记录平台、版本、样本数、中位数和 p95。当前平台的趋势不能直接与旧 Windows 绝对值比较。

```bash
pnpm verify:performance
pnpm verify:performance --endurance --report-only
pnpm verify:performance --conversations
pnpm verify:performance --conversations --messages 5000 --sessions 100 --attachments 8 --report-only
```

默认基准覆盖已有数据冷启动、增量、滚动和连续切换。`--endurance` 测空配置启动、查找开关、并行任务切换和模拟恢复。`--conversations` 使用[长短会话夹具](../../scripts/windows-ui/performance-conversations.mjs)，对照会话打开、图片访问和用量刷新。`--messages` 取偶数，`--sessions`、`--attachments` 仅用于会话模式。只收集趋势时使用 `--report-only`，不把趋势报告当作阈值验收。[周测矩阵与测量口径](./maintenance.md#如何复现周测矩阵) · [参数与阈值](../../scripts/verify-windows-performance.mjs) · [历史基线](../spec/session-performance.md)

## 可跨平台复跑的场景

在 Windows 或 Linux 图形桌面执行 `pnpm build` 后，可单独运行以下场景。每次只传一个参数，运行结束后自动清理临时项目和配置。完整套件和分片仍限 Windows。

```bash
node scripts/verify-windows-ui.mjs --images
node scripts/verify-windows-ui.mjs --plan-acceptance
node scripts/verify-windows-ui.mjs --next-turn-queue
```

分别验证图片草稿与跨回合预览、重启后历史计划定位与分叉，以及跨工作树队列排序和中断恢复。

## Windows 桌面场景

构建后，`pnpm verify:windows:ui` 运行完整桌面场景。需要复现或复核特定场景时，向 `node scripts/verify-windows-ui.mjs` 传入下表的一个参数。桌面场景串行运行，脚本使用独立临时配置并在退出时清理。代码改动仍需完整执行第 1–8 步。[场景入口](../../scripts/verify-windows-ui.mjs)

PR 和 `main` 的自动检查在两台 Windows runner 上并行运行 `pnpm verify:windows:ui --shard core` 和 `pnpm verify:windows:ui --shard integrations`。两组覆盖完整场景，涉及重启和恢复的步骤在同一组执行。日志分别记录各场景和 Electron 启停耗时。[CI 配置](../../.github/workflows/windows.yml)

Actions Summary 列出每组最慢的十个场景。失败时查看 `Pilot-desktop-failure-*` 附件中的错误日志和可用的窗口截图，再按失败日志里的命令重跑。本机可用 `PILOT_DESKTOP_FAILURE_DIR` 指定专项的失败证据目录，验收后清理。[桌面场景](../../scripts/verify-windows-ui.mjs)

| 范围 | 参数 |
| --- | --- |
| 市场与项目扩展 | `--marketplace`、`--project-extensions` |
| 设置、供应商与定时任务 | `--settings-workbench` |
| 聊天反馈、诊断、存储空间与 HTTP 缓存清理、备份导出 | `--operation-feedback` |
| 输入坞、计划模式、项目信任 | `--composer-workbench`、`--composer-suggestions` |
| 审查布局与导航 | `--navigation-workbench` |
| 验证、变更、终端和页面预览 | `--review-workbench`、`--review-resources` |
| PR 检查与 Git 工作树 | `--pr-checks`、`--worktrees` |
| 子智能体与待处理请求 | `--subtasks`、`--subtask-controls`、`--pending-actions` |
