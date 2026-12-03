# AGENTS.md — Pilot 工程操作规范

面向 AI 编码代理的强制约束。目的：**不重复犯已犯过的错**。每次开工前通读一遍。

## 环境与进程（Windows / Git Bash）⚠️ 最高优先级

1. **任何 `pnpm install / ci / add / remove` 之前，必须先杀 electron**：
   ```bash
   taskkill //IM electron.exe //F
   ```
   运行中的 dev 应用锁住 node_modules 文件，pnpm 重链接会与之死锁（已发生过 3 次）。
2. pnpm 重装依赖会**清掉 electron 二进制**且不重跑其 postinstall。恢复钩子已挂在
   `package.json` 的 `postinstall`（`scripts/restore-electron.mjs`，默认走 npmmirror 镜像）。
   手动恢复：`node scripts/restore-electron.mjs`。判断标志：`node_modules/electron/path.txt` 是否存在。
3. dev 实例统一后台启动；**先杀旧实例再起新的**，不要叠加。验证完若不再需要，杀掉收尾。
   自动化测试使用可自动清理的临时目录。手动验收使用本次独立目录，结束时关闭测试进程，
   清理本次生成的临时配置、日志、安装和更新副本，并确认清理结果。测试失败也要收尾。
4. electron 二进制下载只走 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`（GitHub 直连不可用）。
5. **应用图标**：源文件 `resources/icon.svg`；改动后必须跑 `node scripts/make-icons.mjs` 重新生成
   `icon.png`（dev 窗口/任务栏）与 `icon.ico`（Phase 4 打包嵌入 exe，electron-builder 直接引用）。

## 验证流水线（代码改动后按序全绿，缺一不可，才能宣布"完成"）

```bash
pnpm format                         # 1. 格式化（src、tests 和 package.json，必须先跑）
pnpm typecheck                      # 2. TS 双工程
pnpm exec oxlint src tests          # 3. lint（0 警告 0 错误）
pnpm exec vitest --run              # 4. 全部测试
pnpm exec knip                      # 5. 死代码/未用导出（有输出即修）
pnpm build                          # 6. 三段构建
pnpm exec electron . --smoke        # 7. 冒烟（期望 SMOKE_RESULT ok:true）
# 8. dev 挂载验证：启动后日志必须出现 `[renderer] [app] mounted` 且无 Uncaught
```

**宣布完成前必须真的跑完 1–8**，不许跳步、不许"应该没问题"。

## 模块交付与提交

- 把任务拆成可独立验收的模块。每个代码模块通过上述验证并复核对应场景后，立即提交并主动推送到当前分支的上游。
  新分支按仓库约定建立远程跟踪。独立文档模块核对内容和链接后也提交并推送。
- 只暂存该模块的文件和测试，保留其他改动的工作区和暂存状态。使用清楚的 Conventional Commits 标题，让每个提交可以独立审阅和回退。
- 推送后核对远端是否包含该提交，并在交付时报告提交号和目标分支。推送失败时保留本地提交，排查并重试。仍有阻塞时报告提交号和具体原因。用户要求暂缓提交或推送时，以本次要求为准。

## 契约与测试必须同步

- `src/shared/contract.ts` 任何变更（通道名/类型/事件语义）→ 立即同步检查：
  - `tests/contract.test.ts` 的**通道前缀正则**（当前：`^(app|agent|session|settings|skills|tool):`）
  - `tests/agent-events.test.ts` 的事件语义断言
- **usage 事件语义（已定，勿改错）**：主进程累计后发送**总量快照**，渲染层 reducer 只替换、不累加。
- 权限门（PermissionManager）测试：`await Promise.resolve()` 只推进一个微任务，**统一用
  `await flush()`（`new Promise(r => setTimeout(r, 0))`）**，避免 promise 链未结算导致超时。
- 权限门测试的 **mock 必须模拟持久化回路**：`addGlobalRule` 要把规则写进 `getGlobalRules`
  的来源数组，否则第二次 gate 看不到新规则、再次弹窗、无人应答 → 假超时（真实主进程里是
  settings 落盘回路）。测试失败先怀疑自己的 mock，不是产品代码。
- knip 报告的未用导出**一律删除**（不是加 ignore），ignore 白名单只给 vendored 代码。

## UI 组件复用与适配

- **Pilot 基于 shadcn/ui 和 AI Elements。** 先查 `src/renderer/src/components/ui/` 和现有页面组合，优先复用
  `MessageScroller`、`Trace`、`CodeBlock` 等本地组件。现有实现覆盖不了时，手写前先查官方组件和 registry。
  对话、输入框、模型选择、工具步骤、确认、子代理、终端及引用优先查 AI Elements。
  [Pilot 组件规则](./docs/DESIGN.md#5-组件规则) · [shadcn/ui 组件](https://ui.shadcn.com/docs/components) · [AI Elements](https://ui.shadcn.com/docs/ai-elements)
- **按项目配置取用源码。** 查 `components.json` 的 `base-rhea`、Tailwind CSS 和 `@renderer/` 别名，
  选 Base UI 版本。用官方 CLI 的 `docs`、`search` 或 `view` 查看当前需要的组件。添加或更新前先通过
  `add --dry-run` 和适用的 `--diff` 核对文件、依赖及主题变量，按需合入所需源码并保留 Pilot 的客制化。
  引入后检查别名、键盘焦点、亮暗主题与窄窗表现。[组件配置](./components.json) · [shadcn CLI](https://ui.shadcn.com/docs/cli)
- **没有 `asChild`**：自定义触发器用 `render={<button .../>}`，children 写在组件内。
- `DropdownMenuLabel`（Menu.GroupLabel）**必须包在 `DropdownMenuGroup` 内**，否则运行时抛
  `MenuGroupContext is missing`。
- 渲染层**禁止 import pi 类型/模块**——一切走 `src/shared/contract.ts` 的 `UiAgentEvent` 契约。
- 渲染层报错看主进程日志 `[renderer]` 前缀转发（console-message 已接入）；
  dev 挂载成功的正面证据是 `[app] mounted`。

## 代码规范

- oxlint + oxfmt（**不用** ESLint/Prettier）；vendored 目录（`components/`、`lib/`）不跑 oxlint 但必须过 oxfmt。
- 类型进 `types.ts`、常量进 `constants.ts`；显式返回类型；显式 import（禁 auto-import）。
- 工具失败**抛异常**（pi 转为 isError 给模型），不返回错误文本。
- 环境相关文件头部标注 `// @env node` / `// @env browser` / `// @env all`。
- 注释只写"为什么"；临时调试代码不留过夜。

## 开发工具与依赖选型

- 开发时先查仓库脚本、现有依赖，以及当前环境可用的开发工具、插件和技能。用这些工具完成适合的检索、生成和验证任务。开发工具按项目实际需要选择，是否随应用发布由运行时需求决定。
- 实现通用能力前先查已有包是否覆盖，然后按实际能力在 npm、上游项目或可信 registry 查找可复用实现。比较维护和版本兼容性、许可证、依赖体积，以及在 Electron 主进程或渲染进程和目标平台的适用性。已有包可参考用于 Markdown 的 Streamdown、代码高亮的 Shiki、终端的 xterm.js 和校验的 Zod。[项目依赖](./package.json)
- 需要新包时，按仓库的 pnpm 与 Electron 流程更新依赖和锁文件，在交付里说明用它解决的需求。Pilot 特有的布局、事件、权限与工作区行为留在本地组合层。已有方案仍需少量适配时，把适配写在现有调用边界。

### 项目推荐技能

先选覆盖当前任务的技能，遇到独立的设计、实现或验证需求时再补用对应技能。技能未安装时，按仓库规范和现有脚本完成任务。界面决策遵循项目设计规范。[设计基调](./docs/DESIGN.md#设计基调)

| 任务 | 推荐技能 | 职责 |
| --- | --- | --- |
| 组件选型、引入和适配 | `shadcn` | 查本地组件和官方 registry，按 `components.json` 选择底座，复核源码和调用点 |
| 新页面或大改版的视觉方向 | `frontend-design` | 在 Pilot 的设计基调内比较布局、密度和视觉层级 |
| 具体的交互或可访问性问题 | `ui-ux-pro-max` | 按问题查焦点、键盘、窄窗等指引，形成可验证的检查项 |
| 专项界面审查 | `web-design-guidelines` | 审查可访问性与界面实现，按 Pilot 的自检项复核结果 |
| 排查故障或性能回退 | `diagnosing-bugs` | 复现问题，定位原因并复核修复 |
| 编写或调整自动化测试 | `vitest`、`e2e-testing-patterns` | 分别处理 Vitest 单元与集成测试、Electron 端到端场景 |
| 维护依赖和锁文件 | `pnpm` | 按仓库的 Electron 流程处理依赖和锁文件 |

以 Radix 为默认底座的 `ui-styling` 留给采用该底座的项目。Vue、品牌和演示稿技能按对应项目或交付物启用。

## UI 设计规范（牢记，写代码前过一遍）

[`docs/DESIGN.md`](./docs/DESIGN.md) 是 Pilot 界面开发与验收的唯一规范。从[开发入口](./docs/DESIGN.md#开发入口)
查对应页面、共享组件和验收项。研究与审计记录供追溯，开发约束以 Pilot 规范为准。

1. **写界面前**定下所属区域、默认展示和展开内容、主要动作、键盘焦点及窄窗行为。定位可复用的本地组件。
2. **实现时**按对应章节组合共享组件。尺寸、颜色、控件形状和状态样式由主题或组件变体提供。规则或交互结构有变化时，
   在同一提交更新 DESIGN.md。迁移「目标」规则时同步标记已落地的部分。
3. **提交前**执行[界面自检](./docs/DESIGN.md#提交前自检)，核验受影响的正常、空、失败、返回和取消场景。
   在交付说明记录复用组件和实际验证过的窗口、主题、语言及键盘路径。代码改动继续走本文件的验证流水线。

以下约束适用于所有页面。

- **新界面先定位置**：持续查看、与对话并行的内容进右侧审查面板的页签；需要确认范围或不可撤销的操作用对话框；
  阻塞任务的请求进输入坞。**禁止**在主列顶栏新增并列按钮，**禁止**新增与现有面板互斥的右侧面板。
- **状态表达只有一套**：待审批=橙、运行中=emerald、失败=红、已中断=灰、未读=强调色（`brand`）；侧栏状态位、主列和通知
  用同一组颜色与文案（DESIGN.md §3）。
- **强调色 `brand` 只用在五处**：未读圆点、链接与引用、焦点环、开关开启态、复选框选中态。主按钮仍是 `primary`，
  选中标记 ✓ 仍是文字色（DESIGN.md §4.1）。
- **默认收敛**：成功的工具步骤与命令输出折叠，失败与待处理自动展开；失败处必须带原因和下一步动作。
- **一般菜单/列表条目的次级信息用上下结构**：主标题一行（正常字号/颜色），说明文字独立成行，
  `text-xs text-muted-foreground`（更小字号 + 灰阶）体现主次。**禁止**把说明塞进主标题同一行
  用「·」或小字挤在一起。
- **选中态**：条目右侧打 `CheckIcon` ✓（如当前权限模式），不要用加粗/变色标题表示选中。
- 菜单需要说明行时，条目用 `items-start`（图标与首行对齐，`mt-0.5` 微调），内容块
  `flex-col gap-0.5`。
- **下拉弹层宽度随内容自适应**（`min-w-40`），禁止 `w-(--anchor-width)` 之类的锚宽锁定——
  会把中文菜单压成一字一行竖排。
- **输入框的 `@` 与 `/` 候选列表**在输入框正上方与其同宽，条目单行排列图标、名称和灰阶说明或文件路径（DESIGN.md §2.8）。
- **浮层类 UI 放排版留白（gutter）内**：minimap/刻度轨等覆盖物用 ResizeObserver 测量主区宽度，
  计算内容列左侧留白并钉在留白里；留白不足（窄窗口）时**整体隐藏**——禁止硬悬浮遮挡内容。
- **窗框 + 工作卡片骨架（勿回退）**：外层 `bg-window-frame` 承载 38px 标题栏（应用菜单、←→、侧栏开关、
  拖拽区）与 52px 导航栏，两者同色相连；内层一张圆角卡片承载侧栏、主列和审查面板。标题栏只放窗口级控件，
  会话标题与项目操作在主列顶栏。**卡片内**每列的背景从顶连续到底，禁止在卡片内引入横跨多列的横条。
- 语义色四级分级（牢记）：
  - 红 `destructive` = 破坏性动作与真实危险（拒绝/删除/错误/rm -rf 级命令）；
  - 橙 `text-amber-600 dark:text-amber-400` = **风险提示**（用户需警觉但非破坏，如「完全访问」模式）——不要用红吓退用户；
  - emerald = 运行态/成功/光标；
  - 灰阶 = 次级文字与常态。
- **带语义色的图标，其标题文字跟随同色**（图标+标题是一个整体），说明行保持灰阶；
  标题不要用加粗/变色表示选中（选中用右侧 ✓）。

## 架构铁律

- Agent（pi）只跑在主进程；渲染层永远拿不到 API key 明文（safeStorage 加密）。
- 权限门在 `beforeToolCall`：读类（read_file/glob/grep）默认放行，写类/命令按规则与
  approvalMode（standard / read-only / full-access）判定。
- pi 升级只允许动 `adapters/` 与 `agent-host/`，渲染层契约不变。
