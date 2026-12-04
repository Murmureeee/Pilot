# Pilot 开发路线图

Pilot 是基于 pi SDK 的本地 AI 编程桌面客户端。路线图记录开发顺序、剩余交付和平台待验事项。查具体行为、设计或架构取舍时，从相应文档入口进入。[开发文档入口](./README.md)

## 当前进度

Windows x64 安装包、Linux x64 AppImage 和 Debian 包已发布至 `v0.8.1`。发版范围和验收结果见开发完成记录。[发布记录](./DEVELOPMENT_HISTORY.md#2026-12-04)

[后续与待验事项](#开发顺序) · [搁置事项](#搁置事项) · [首个日用版验收](#首个日用版验收) · [已完成里程碑](#已完成里程碑)

## 开发顺序

按下列里程碑安排独立交付。P1 为日常效率和发行完善，P2 为扩展能力。开始任务时核对该项的现有实现和测试，完成后更新对应条目的状态并链接交付证据。[功能规格](./spec/README.md) · [开发完成记录](./DEVELOPMENT_HISTORY.md)

### 8. 模型验收与跨平台发行

**P1，待正式签名。** 已交付真实模型验收、Windows 和 Linux 安装与升级、macOS Apple Silicon 测试包、原生目录选择、诊断、持久化版本、备份与恢复和 Windows 性能回归。图像输入和重启回看已在 Windows 打包版用 SmolVLM-500M 验收。各平台、模型和版本的详细结果见开发完成记录。[首轮跨平台验收](./DEVELOPMENT_HISTORY.md#2026-11-27) · [图像输入验收](./DEVELOPMENT_HISTORY.md#2026-12-03)

- [ ] **Windows 正式签名。** 继续推进 SignPath Foundation 申请，取得证书后接入发布流程。使用正式签名包核对发布者、安装包、应用和卸载器的签名，再从公开旧版验证升级。现有签名和发布者检查已用临时证书验收。[签名政策](./CODE_SIGNING.md) · [签名验收脚本](../scripts/verify-windows-signing.mjs) · [构建与发布工作流](../.github/workflows/windows.yml)

### 9. 定时任务与生态扩展

**P2，Windows 与 WSL 首版已验收。** 首版包含本地调度、项目钩子、用量统计、托盘与全局快捷键、本机页面预览、WSL 项目、繁体中文和网页来源引用。[Windows 与 WSL 验收](./DEVELOPMENT_HISTORY.md#2026-11-27)

- [ ] **原生 Linux 桌面复验。** 在对应桌面核对托盘留驻、全局快捷键、本机预览和繁中原生对话框。macOS 对应场景随正式发行恢复。[搁置事项](#搁置事项)
- [ ] **系统休眠恢复实机复验。** 实机休眠后核对定时任务的唤醒、补记与去重。时区、夏令时和休眠恢复已用受控时钟覆盖。[调度实现](../src/main/scheduled-tasks/index.ts) · [首版验收](./DEVELOPMENT_HISTORY.md#2026-11-27)

退出应用后的系统调度、SSH 和容器项目、日语和韩语以及检索增强生成留待评估。

### 10. 上手、澄清与迁移

**P1。** Agent 提问卡首版已交付。[提问卡规格](./spec/agent-questions.md) · [提问卡验收](./DEVELOPMENT_HISTORY.md#agent-questions-delivery)

- [ ] **用户手册。** 中文手册已有安装与更新、模型配置、真实项目入门和常见排障，排障页包含备份与恢复。下一批补齐审批与审查、技能与 MCP 的专题指南，并按实际页面核对导航、术语与链接。[Pilot 中文手册](./guide/README.md) · [PI Desktop 指南](https://docs.aiuo.net/guide/)
- [ ] **旧会话导入。** 首批支持从 Codex 和 Claude Code 导入本地文本会话。[会话迁移规格](./spec/session-migration.md#导入旧会话)
- [ ] **项目重定位。** 项目目录移动后，预览受影响的对象并按项目恢复路径。[项目重定位规格](./spec/session-migration.md#项目重定位)

### 11. 会话与工作台改进

**P1。** 大文件分段读取、项目文件树和回合验证证据已交付。[开发完成记录](./DEVELOPMENT_HISTORY.md#2026-12-04)

- [ ] **项目搜索忽略规则。** 统一文件树、`@` 候选、Glob 和 Grep 的项目忽略规则。[工作区读取规格](./spec/workspace-reading.md#项目发现与忽略规则)
- [ ] **下一轮发送。** 让用户在当前回合运行时安排后续消息。[下一轮消息队列规格](./spec/next-turn-queue.md)
- [ ] **设置项定位。** 搜索命中具体控件时打开所属分区、滚动到该控件并聚焦。仅匹配分区时聚焦页头。验收简中、繁中、英文、键盘选择、窄窗及折叠区域中的控件。[设置设计](./DESIGN.md#212-设置视图) · [PI Desktop 全局搜索](https://docs.aiuo.net/guide/screenshots#global-search)
- [ ] **计划验收。** 保存用户确认的目标、边界和验收条件。任务结束时为每条条件关联验证记录或代码差异，并显示已验证、未通过或待验证。重载后可回看。验收部分通过、验证失败和任务中断。[计划审阅设计](./DESIGN.md#28-输入坞) · [PI Desktop Plan 与 Goal](https://docs.aiuo.net/spec/03-runtime/10-session-state-machine)
- [ ] **长会话性能。** 继续测量打开长会话、加载附件、切换会话和刷新用量统计。根据结果试验最新消息优先、按页读取历史或推迟加载附件。复核搜索定位、分叉、回退和旧转录读取。已交付的历史回合复用与流式渲染对照见专项验收。[优化记录](./DEVELOPMENT_HISTORY.md#optimization-delivery) · [Pilot 性能脚本](../scripts/verify-windows-performance.mjs) · [PI Desktop 存储规格](https://docs.aiuo.net/spec/03-runtime/04-data-storage)

### 12. 任务反馈与集成体验

**P1。**

- [ ] **MCP 安装表单。** 在 Registry 安装预览根据连接声明生成字段说明、默认值和必填校验，对标记为敏感的值使用遮掩输入。保留高级 JSON 编辑和主进程加密保存。验收切换连接方式、缺少凭据、保存失败重试、取消及诊断脱敏。[MCP 设置实现](../src/renderer/src/components/ai/mcp-settings.tsx) · [PI Desktop MCP 安装](https://docs.aiuo.net/guide/mcp-market#inspect-the-endpoint-and-install)
- [ ] **任务通知历史。** 在命令面板的待处理入口附近提供近期任务提醒。用户可回看完成、失败和请求确认的记录，按会话跳转。已处理的请求显示结果。验收重启、重复事件、会话归档或删除，并核对系统通知和未读标记。[Pilot 通知实现](../src/main/task-notifications/index.ts) · [PI Desktop 通知历史](https://docs.aiuo.net/guide/screenshots#notifications-and-toasts)
- [ ] **定时任务的模型与思考强度。** 复用聊天中的选择规则，在任务定义中保存模型和档位，供手动与计划执行使用。旧任务继续跟随默认模型，指定模型不可用时在执行记录里说明恢复方式。验收提供方变更、模型删除、重启与只读执行范围。[定时任务设计](./DESIGN.md#2124-常规用量与定时任务) · [PI Desktop 定时任务](https://docs.aiuo.net/guide/automations)

## 搁置事项

- **macOS 正式发行。** 取得 Apple Developer ID Application 证书与 App Store Connect 公证凭据，且有 Mac 设备或贡献者可以复现用户问题后恢复排期。恢复后验收正式签名、Gatekeeper、公证和更新后重启安装，再在原生桌面复验托盘、全局快捷键、本机预览与繁中原生对话框。[构建与发布工作流](../.github/workflows/windows.yml)
- **macOS 测试包。** 平台分支、打包和验收脚本保留。可手动使用 `build_test_packages` 生成临时签名的 Apple Silicon 测试包，或在 Mac 上运行 `pnpm package:mac`。测试包验收失败时可先停用工作流的 `macos` 任务，继续发行 Windows 和 Linux。[打包入口](../scripts/package-mac.mjs) · [验收脚本](../scripts/verify-macos-package.mjs)

## 首个日用版验收

真实项目的计划、审批、修复、验证、提交和恢复已在 Windows 实测。继续用以下流程复验。安装版的 Windows 原生通知点击跳转仍待实测。[真实项目验收](./DEVELOPMENT_HISTORY.md#2026-12-04) · [中文入门](./guide/first-project.md)

1. 打开一个已有用户改动的真实 Git 项目，使用真实模型修复导致测试失败的 bug。任务足够长，至少触发一次上下文压缩。
2. 在任务中审批操作，对测试命令授权一次前缀规则。切到其他窗口，等通知把你带回待审批的会话。切换到另一个项目再切回来，检查原任务状态、草稿、工具步骤与工作目录。
3. 中途断开网络再恢复，确认任务自动重试或可以手动重试并继续。
4. 在审查面板查看本轮和原有的变更，按区块撤销一处任务改动，在验证页签重跑测试并查看退出码与日志。
5. 暂存并提交选中的改动。重启应用后打开同一项目，确认会话、验证结果和 Git 状态仍对应原任务。
6. 任务运行时再次启动 Pilot，应回到已打开的窗口。此时关闭窗口，应先询问是否停止任务。

## 已完成里程碑

里程碑 1 至 5 交付首个日用版的基础能力（P0），里程碑 6 至 7 交付日常效率能力（P1）。交付日期、提交与验收结果见开发完成记录。逐项计划与原验收范围可查当时的路线图。[开发完成记录](./DEVELOPMENT_HISTORY.md) · [路线图历史版本](https://github.com/Murmureeee/Pilot/blob/0358e667c8916d0f332c668d2e8721722613ac4b/docs/PLAN.md#开发顺序)

### 1. 项目与会话恢复

项目入口、会话分组与设置、运行归属、在途保存与恢复、项目指令。[首页设计](./DESIGN.md#26-首页空会话) · [会话持久化](../src/main/agent-host/session-store.ts)

### 2. Git 审查与验证

Git 变更、差异与撤销、验证结果、暂存及提交。[变更与发布](./DESIGN.md#变更与发布) · [验证](./DESIGN.md#验证)

### 3. 基础稳健性

单实例、损坏保护、界面崩溃恢复、退出确认、窗口与布局记忆、运行期间系统休眠保护。[窗口设计](./DESIGN.md#23-标题栏与应用菜单) · [基础稳健性验收](./DEVELOPMENT_HISTORY.md#2026-11-24)

### 4. 安全与可靠性

命令授权范围、危险命令确认、运行对象拆分、命令执行、失败重试、模型能力配置、上下文压缩、技能按需加载、会话追加写与代理支持。[审批设计](./DESIGN.md#29-审批卡) · [对应交付与验收](./DEVELOPMENT_HISTORY.md#2026-11-24)

### 5. 工作台结构与反馈

外壳、导航、首页、侧栏、通知、审查面板、对话流、审批、消息操作、键盘与主题及桌面回归场景。[设计规范](./DESIGN.md#开发入口) · [界面重构历史](./UI_REFACTOR_PLAN.md)

### 6. 上下文与开发效率

计划模式、搜索与导出、命令面板、附件、终端、联网工具、项目指令及记忆、回合后验证、Git 发布与差异批注、系统与编辑器入口、辅助模型、技能、扩展市场、项目配置和 MCP 登录。[功能交付记录](./DEVELOPMENT_HISTORY.md#2026-11-26) · [扩展架构决策](./adr/0001-independent-skills-and-mcp.md)

### 7. 并行任务

多会话并行、并行工作树和项目内只读子任务。子任务支持单独配置模型、停止单项、回看用量和打开文件证据。[工作树设计](./DESIGN.md#工作树) · [子代理开发历史](./SUBAGENTS_PLAN.md)

## 工程与交付约定

工程约束、验证和提交以根目录 `AGENTS.md` 为准。交付后用开发完成记录保存提交和验收证据，在路线图更新对应事项的状态。[工程操作规范](../AGENTS.md) · [开发文档入口](./README.md)
