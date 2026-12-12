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

构建后，`pnpm verify:windows:ui` 不传参数时运行完整桌面场景。参数拼写错误、重复指定或混用分片与专项时，脚本在创建临时目录和启动应用前报错。需要复现或复核特定场景时，向 `node scripts/verify-windows-ui.mjs` 传入下表的一个参数。桌面场景串行运行，脚本使用独立临时配置并在退出时清理。代码改动仍需完整执行第 1–8 步。[场景入口](../../scripts/verify-windows-ui.mjs)

等待界面变化时使用同步 DOM 谓词或 Locator。等待 IPC 条件时用 [waitForDesktopState](../../scripts/windows-ui/runner.mts) 包住 `page.evaluate`，例如 `await waitForDesktopState(() => page.evaluate(async () => (await window.pi.getSnapshot()).status === "idle"))`。它依次检查已解析的结果，未满足时每隔 50 ms 再读，15 秒内未完成则失败。读取抛错立即向上报告。当前 Playwright 的 `page.waitForFunction` 收到 Promise 就结束轮询，异步结果为 false 时也可能提前放行。切换目标还要核对界面选中项、正文及焦点。[测试](../../tests/desktop-runner.test.ts)覆盖先后返回空值、实际证据、异常和悬挂调用。

PR 和 `main` 的自动检查在两台 Windows runner 上并行运行 `pnpm verify:windows:ui --shard core` 和 `pnpm verify:windows:ui --shard integrations`。两组覆盖完整场景，涉及重启和恢复的步骤在同一组执行。日志分别记录各场景和 Electron 启停耗时。[CI 配置](../../.github/workflows/windows.yml)

Actions Summary 列出每组最慢的十个场景。失败时查看 `Pilot-desktop-failure-*` 附件中的错误日志和可用的窗口截图，再按失败日志里的命令重跑。本机可用 `PILOT_DESKTOP_FAILURE_DIR` 指定专项的失败证据目录，验收后清理。[桌面场景](../../scripts/verify-windows-ui.mjs)

[设置定位场景](../../scripts/windows-ui/scenarios/settings.mjs)在三种语言、亮暗主题、宽窗和 150% 缩放的窄窗下，按可访问角色核对导航、搜索框、思考强度菜单及语言选项的名称。命令面板另检输入框、按钮、结果列表和选项的名称，以及方向键和重新搜索后选中项与 `aria-activedescendant` 的对应关系。静态检查遇到自定义控件、键盘滚动或显式重试时，先核对实际行为。确需保留的例外限定到单行、单条规则并注明原因。[Oxlint 配置](../../.oxlintrc.json)将失效的豁免视为错误。

对照 955dfe4、e017e24 和当前入口，原有参数均保留，当前 32 个专项都已列入下表。无参数运行的顺序为初始集成组、核心组、剩余集成组。两段集成组同属 `integrations`，核心组属 `core`。分片不打断共享配置的重启场景。[参数与退出测试](../../tests/desktop-runner.test.ts)覆盖非法选项、跨平台限制、Windows 进程号复用与仍在运行的进程。检查并发会话的 MCP 进程时，按每次启动写入的标记逐个核对。若进程号仍存在，只有确认属于标记写入后新启动的进程才接受。

| 范围 | 参数 |
| --- | --- |
| 市场与项目扩展 | `--marketplace`、`--project-extensions` |
| 设置、供应商与定时任务 | `--settings-workbench` |
| 聊天反馈、诊断、存储空间与 HTTP 缓存清理、备份导出 | `--operation-feedback` |
| 输入坞、计划模式、项目信任 | `--composer-workbench`、`--composer-suggestions` |
| 审查布局与导航 | `--navigation-workbench` |
| 验证、变更、终端和页面预览 | `--review-workbench`、`--review-resources` |
| PR 检查与 Git 工作树 | `--pr-checks`、`--worktrees` |
| 子智能体与待处理请求 | `--subtasks`、`--subtask-controls`、`--pending-actions`（含[消息回退与重启](../spec/message-rewind.md#验收)） |
| 项目模型与定时任务模型 | `--project-models`、`--scheduled-models` |
| 导入会话、移动项目与备份迁移 | `--session-import`、`--project-relocation`、`--backup-migration` |
| 通知历史与任务总览 | `--notification-history`、`--task-overview` |
| 验证恢复与后台命令结果 | `--verification-recovery`、`--background-command-results` |
| 图片、待发队列、计划与目标验收 | `--images`、`--next-turn-queue`、`--plan-acceptance`、`--goal-acceptance` |
| Git 比较、行引用与文件标签菜单 | `--git-comparison`、`--file-line-references`、`--file-tab-context-menu` |
| 并行工作树与 MCP 恢复 | `--worker-worktrees`、`--mcp-recovery` |

并行会话场景为每个 MCP 子进程单独记录 PID。遇到仍被占用的 Windows PID 时，[进程检查](../../scripts/windows-ui/runner.mts)核对进程创建时间和该子进程写入标记的时间。只有确认 PID 已释放，或现有进程晚于标记启动，才通过退出检查。进程仍在运行或无法核实身份时保留失败。[参数与进程测试](../../tests/desktop-runner.test.ts)
