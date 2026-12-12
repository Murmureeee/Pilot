# AGENTS.md — Pilot 工程操作规范

每次开工前通读本文件，再按任务查阅开发文档。新增功能或改变已有行为时，先按功能开发流程明确目标、范围和验收，再更新适用的文档。接手未完成的功能时，从路线图条目继续。涉及界面时查对应的 Pilot 设计章节。[开发文档](./docs/README.md) · [功能开发流程与模板](./docs/FEATURE_WORKFLOW.md) · [路线图](./docs/PLAN.md) · [界面开发入口](./docs/DESIGN.md#开发入口)

按改动范围继续阅读：[主进程](./src/main/AGENTS.md) · [Agent 宿主](./src/main/agent-host/AGENTS.md) · [渲染层](./src/renderer/AGENTS.md) · [测试](./tests/AGENTS.md) · [验收脚本](./scripts/AGENTS.md)。

## 环境与进程（Windows / Git Bash）⚠️ 最高优先级

### 安装依赖与恢复 Electron

执行任何 `pnpm install`、`pnpm ci`、`pnpm add` 或 `pnpm remove` 前，必须在 Git Bash 先停止 Electron。运行中的 dev 实例会锁住 `node_modules`，使 pnpm 重链接死锁。

```bash
taskkill //IM electron.exe //F
```

Electron 二进制下载只走 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`。pnpm 重装依赖会清掉二进制且不重跑 Electron 自己的 postinstall。仓库的 `postinstall` 调用恢复脚本。检查 `node_modules/electron/path.txt`，缺失时运行 `node scripts/restore-electron.mjs`。[项目脚本](./package.json) · [恢复脚本](./scripts/restore-electron.mjs)

### 启动与清理

- dev 实例在后台启动。先停止旧实例再启动新实例，验证结束后关闭本次测试进程。
- 自动化测试使用可自动清理的临时目录。手动验收使用本次独立目录，结束后清理本次生成的临时配置、日志、安装和更新副本，并确认清理结果。失败也要收尾。
- 修改 `resources/icon.svg` 后运行 `node scripts/make-icons.mjs`，重新生成 dev 窗口和任务栏使用的 `icon.png`，以及 electron-builder 嵌入 Windows exe 的 `icon.ico`。[图标脚本](./scripts/make-icons.mjs)

## 验证流水线（代码改动后按序全绿，缺一不可，才能宣布"完成"）

代码改动后从第 1 步开始，逐项确认通过后再进入下一步。**8 步全部实际通过后才能宣布完成。**

| 步骤 | 执行命令 | 通过条件 |
| --- | --- | --- |
| 1. 格式化 | `pnpm format` | 格式化 `src`、`tests` 和 `package.json` |
| 2. 类型检查 | `pnpm typecheck` | 两个 TypeScript 工程均通过 |
| 3. Lint | `pnpm exec oxlint src tests` | 0 警告、0 错误 |
| 4. 单元与集成测试 | `pnpm exec vitest --run` | 全部测试通过 |
| 5. 未用代码 | `pnpm exec knip` | 无问题输出。有输出即修复，删除未用导出。忽略白名单仅用于 vendored 代码 |
| 6. 构建 | `pnpm build` | 主进程、预加载、渲染层均构建成功 |
| 7. Electron 冒烟 | `node scripts/verify-windows.mjs` | 退出码为 0，`SMOKE_RESULT` 的 `ok` 为 `true` |
| 8. dev 挂载 | 同一脚本在冒烟后执行 | `[renderer] [app] mounted` 出现在主进程转发日志中，且无 `Uncaught` |

在 Windows 上，一次脚本调用依次执行第 7–8 步。脚本在独立配置中执行与 `pnpm exec electron . --smoke` 相同的冒烟检查，随后后台启动 dev 验证挂载与单实例恢复，结束时清理测试进程和配置。启动前停止旧 dev 实例。排查渲染层报错时查看主进程带 `[renderer]` 前缀的日志。[Windows 验证脚本](./scripts/verify-windows.mjs)

本机可用 `pnpm verify:quick` 执行格式检查、类型检查、lint、测试和未用代码检查，用 `pnpm verify:windows` 串行执行上述八步。`pnpm ci` 是 pnpm 的干净安装命令，历史项目脚本可显式运行 `pnpm run ci`。

`pnpm verify:desktop` 在 Windows 或 Linux 复验本机桌面；`pnpm verify:linux` 限 Linux。Linux 结果按实际环境记录，不能替代 Windows 验收。文档链接用 `pnpm verify:docs` 检查。[多平台入口与性能对照](./docs/engineering/desktop.md)

### Windows 桌面场景

构建后用 `pnpm verify:windows:ui` 运行完整场景，专项参数、CI 分片和失败证据见[桌面验证](./docs/engineering/desktop.md)。测试失败也必须清理本次进程、配置和日志。

## 模块交付与提交

- 把任务拆成可独立验收的模块。每个代码模块通过上述验证并复核对应场景后，立即提交并主动推送到当前分支的上游。
  新分支按仓库约定建立远程跟踪。独立文档模块核对内容和链接后也提交并推送。
- 交付前同步受影响的规格、设计规则和路线图状态。功能交付及实际验收记入开发记录，待验项保留在路线图。[交付步骤](./docs/FEATURE_WORKFLOW.md#交付) · [开发完成记录](./docs/DEVELOPMENT_HISTORY.md)
- 只暂存该模块的文件和测试，保留其他改动的工作区和暂存状态。使用清楚的 Conventional Commits 标题，让每个提交可以独立审阅和回退。
- 推送后核对远端是否包含该提交，并在交付时报告提交号和目标分支。推送失败时保留本地提交，排查并重试。仍有阻塞时报告提交号和具体原因。用户要求暂缓提交或推送时，以本次要求为准。

## 契约与测试必须同步

- `src/shared/contract.ts` 任何变更（通道名/类型/事件语义）→ 立即同步检查：
  - `tests/contract.test.ts` 的**通道前缀正则**（当前：`^(app|agent|session|settings|skills|tool):`）
  - `tests/agent-events.test.ts` 的事件语义断言
- **usage 事件语义（已定，勿改错）**：主进程累计后发送**总量快照**，渲染层 reducer 只替换、不累加。
- 权限门测试的 `flush()` 与持久化模拟遵循[测试约定](./tests/AGENTS.md)。

## UI 组件复用与适配

改动界面前须读[渲染层规范](./src/renderer/AGENTS.md)，先查本地 shadcn/ui 与 AI Elements，再按项目配置核对官方组件。

## 代码规范

- oxlint + oxfmt（**不用** ESLint/Prettier）；仅 vendored 基础组件 `src/renderer/src/components/ui/` 允许按目录排除 Oxlint 和 Knip，仍须通过 oxfmt。自研组件、`lib/` 和 `hooks/` 纳入检查；误报按具体规则处理。
- 类型进 `types.ts`、常量进 `constants.ts`；显式返回类型；显式 import（禁 auto-import）。
- 工具失败**抛异常**（pi 转为 isError 给模型），不返回错误文本。
- 环境相关文件头部标注 `// @env node` / `// @env browser` / `// @env all`。
- 注释只写"为什么"；临时调试代码不留过夜。

## 开发工具与依赖选型

- 开发时先查仓库脚本、现有依赖，以及当前环境可用的开发工具、插件和技能。用这些工具完成适合的检索、生成和验证任务。开发工具按项目实际需要选择，是否随应用发布由运行时需求决定。
- 实现通用能力前先查已有包是否覆盖，然后按实际能力在 npm、上游项目或可信 registry 查找可复用实现。比较维护和版本兼容性、许可证、依赖体积，以及在 Electron 主进程或渲染进程和目标平台的适用性。已有包可参考用于 Markdown 的 Streamdown、代码高亮的 Shiki、终端的 xterm.js 和校验的 Zod。[项目依赖](./package.json)
- 需要新包时，按仓库的 pnpm 与 Electron 流程更新依赖和锁文件，在交付里说明用它解决的需求。Pilot 特有的布局、事件、权限与工作区行为留在本地组合层。已有方案仍需少量适配时，把适配写在现有调用边界。

### 项目推荐技能

先选覆盖当前任务的技能，按需补充专项技能；未安装时按仓库规范和现有脚本完成。见[技能对照表](./docs/engineering/skills.md)。

## UI 设计规范（牢记，写代码前过一遍）

[按区域读设计规范](./docs/DESIGN.md#开发入口)，在同一提交更新受影响的章节，按[渲染层规范](./src/renderer/AGENTS.md)执行[提交前自检](./docs/DESIGN.md#提交前自检)并记录实际验收。

## 架构铁律

- Agent（pi）只跑在主进程；渲染层永远拿不到 API key 明文（safeStorage 加密）。
- 渲染层禁止导入 pi 类型或模块，Agent 事件通过 `src/shared/contract.ts` 的 `UiAgentEvent` 契约传递。
- 权限门在 `beforeToolCall`：读类（read_file/glob/grep）默认放行，写类/命令按规则与
  approvalMode（standard / read-only / full-access）判定。
- pi 升级只允许动 `adapters/` 与 `agent-host/`，渲染层契约不变。
