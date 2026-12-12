# Pilot 技术栈与架构

依赖的精确版本以锁文件为准，开发环境以 CI 配置为准。需要修改现有行为时，从功能规格定位数据和验收，再按开发流程交付。[依赖清单](../package.json) · [锁文件](../pnpm-lock.yaml) · [构建与发布](../.github/workflows/windows.yml) · [开发流程](./FEATURE_WORKFLOW.md)

## 技术栈

| 层级 | 当前技术 | 代码入口 |
| --- | --- | --- |
| 桌面运行时 | Electron 45。主进程管理窗口、托盘、系统通知、更新和本机资源。开发机及 CI 使用 Node.js 26 与 pnpm 11。 | [桌面入口](../src/main/index.ts) · [CI 环境](../.github/workflows/windows.yml) |
| 构建与类型 | TypeScript 7、electron-vite 6、Vite 8 与 Rolldown。主进程、预加载和渲染层分别构建，Node 工程和 Web 工程分别类型检查。 | [构建配置](../electron.vite.config.ts) · [Node 工程](../tsconfig.node.json) · [Web 工程](../tsconfig.web.json) |
| Agent 与模型 | `@earendil-works/pi-agent-core`、`pi-ai`、`pi-schema`、`pi-mcp`，当前锁定为 1.5.2。主进程承载模型请求、工具调用、权限和 MCP 客户端。 | [Agent 宿主](../src/main/agent-host/host.ts) · [模型适配](../src/main/agent-host/models.ts) · [MCP 客户端](../src/main/agent-host/mcp/index.ts) |
| 界面与状态 | React 19、Zustand 5、Tailwind CSS 4。本地组件基于 shadcn/ui 的 `radix-rhea` 和 AI Elements，使用 Lucide 图标。i18next 与 react-i18next 处理简中、繁中及英文。 | [渲染入口](../src/renderer/src/main.tsx) · [组件配置](../components.json) · [界面规范](./design/components.md#5-组件规则) · [本地化](../src/renderer/src/lib/i18n.ts) |
| 内容与本机工具 | Streamdown 渲染流式 Markdown，Shiki 提供代码高亮，xterm.js 显示终端，`@lydell/node-pty` 在主进程接入本机 Shell。工作区通过 Git CLI 读取和变更 Git 状态，GitHub PR 功能通过 `gh` 连接 GitHub。 | [消息正文](../src/renderer/src/components/ai/response.tsx) · [高亮](../src/renderer/src/lib/highlighter.tsx) · [终端进程](../src/main/terminal/process.ts) · [Git](../src/main/workspace/git.ts) · [GitHub CLI](../src/main/workspace/gh.ts) |
| 验证与发行 | oxfmt、oxlint、Vitest、knip 和 Playwright Core。electron-builder 打包，electron-updater 读取发行更新源。 | [项目脚本](../package.json) · [桌面场景](../scripts/verify-windows-ui.mjs) · [打包配置](../electron-builder.yml) · [更新实现](../src/main/updater.ts) |

## 进程边界

```mermaid
flowchart LR
  A[React 界面与 Zustand] <-->|window.pi| B[预加载桥接]
  B <-->|有类型的 IPC| C[Electron 主进程]
  C --> D[Agent 与模型]
  C --> E[工作区与本地存储]
  C --> F[桌面系统与更新]
```

- `src/main` 管理运行、权限和持久化。Agent 工具在调用前经过 `beforeToolCall`，审批由当前会话权限、项目配置和工作目录决定。只读工具与写入和命令采用各自的规则。[运行入口](../src/main/agent-host/run.ts) · [权限管理](../src/main/agent-host/permissions.ts) · [工程规范](../AGENTS.md#架构铁律)
- `src/preload` 通过 `contextBridge` 暴露 `window.pi`。主进程 IPC 只接受已登记的主框架请求，并用 Zod 校验参数。应用窗口启用上下文隔离与沙盒，关闭 Node 集成。[桥接](../src/preload/index.ts) · [IPC 传输](../src/main/ipc/transport.ts) · [参数校验](../src/main/ipc/validation.ts) · [窗口配置](../src/main/index.ts)
- `src/shared` 定义 API、`UiAgentEvent` 和两侧共用的数据。渲染层订阅共享事件，并通过状态适配器更新 UI。增加通道或改变事件语义时，同步更新契约和相关测试。用量事件传总量快照，渲染层按快照替换。[共享契约](../src/shared/contract.ts) · [API 接口](../src/shared/api.ts) · [事件适配](../src/renderer/src/adapters/agent-events.ts) · [契约测试](../tests/contract.test.ts) · [Agent 事件测试](../tests/agent-events.test.ts)

## 数据与扩展

- 会话以本地 JSONL 转录和 JSON 元数据索引保存。配置与部分状态文件由主进程读取校验并采用原子写入。工作台的文件标签、选中项和阅读位置按会话及实际工作目录保存。涉及存储格式的修改需要覆盖旧数据、恢复与备份迁移。[会话存储](../src/main/agent-host/session-store.ts) · [存储格式](../src/main/storage-format.ts) · [工作台偏好](../src/renderer/src/lib/workbench-preferences.ts) · [备份与迁移规格](./spec/backup-migration.md)
- 保存的模型凭据和受支持的服务令牌由主进程使用 Electron `safeStorage` 处理。系统密钥后端依平台而异，迁移凭据按备份规格处理。[凭据实现](../src/main/settings/secrets.ts) · [隐私政策](./PRIVACY.md) · [备份与迁移规格](./spec/backup-migration.md)
- Skill 与 MCP 各有独立的定义、安装和有效范围。项目内读取与预览沿用主进程的工作区校验，页面预览在隔离的 WebContents 内运行。[扩展架构决策](./adr/0001-independent-skills-and-mcp.md) · [工作区读取规格](./spec/workspace-reading.md) · [页面预览](../src/main/page-preview/index.ts)

## 验证与平台

- Windows 与 Linux 用 `pnpm verify:desktop` 复验当前平台，Linux 也可用 `pnpm verify:linux` 明确指定平台。构建后用 `pnpm verify:performance` 对照性能。按实际运行平台记录结果，Linux 验证不能代替 Windows 交付步骤。[各入口与性能对照](./engineering/desktop.md)
- Windows 开发使用 `pnpm verify:windows` 依序执行格式化、类型、lint、测试、未用代码检查、构建、Electron 冒烟和开发挂载。用 `pnpm verify:windows:ui` 复验界面操作，按工作台、设置、Git 和其他相关场景选择范围。PR 检查在两个 Windows 桌面场景分组运行。[工程规范](../AGENTS.md#验证流水线代码改动后按序全绿缺一不可才能宣布完成) · [Windows 启动验证](../scripts/verify-windows.mjs) · [桌面场景](../scripts/verify-windows-ui.mjs)
- Windows x64 使用 NSIS。Linux 打包覆盖 x64 与 ARM64 的 AppImage 和 Debian 包，以及 Fedora x86_64 的 RPM。Apple Silicon 有独立的 DMG 与 ZIP 打包和候选验收，正式发行按路线图的签名、公证和实机验收条件推进。[安装与更新](./guide/install-and-update.md) · [Linux 发行规格](./spec/linux-packages.md) · [发行与待验](./PLAN.md#发行待办) · [签名政策](./CODE_SIGNING.md)
