# Pilot 开发路线图

从这里接手待开发、发行待办和平台待验事项。规格、设计和架构决定各有维护入口。[开发文档入口](./README.md) · [功能开发流程](./FEATURE_WORKFLOW.md)

## 当前进度

最近一次公开发行是 `v0.9.0`。[发布记录](./DEVELOPMENT_HISTORY.md#pilot-090-release)

[待开发](#开发顺序) · [发行待办](#发行待办) · [平台待验](#平台待验) · [待评估方向](#待评估方向) · [搁置事项](#搁置事项) · [首个日用版验收](#首个日用版验收) · [已完成里程碑](#已完成里程碑)

## 开发顺序

列表沿用原里程碑和优先级，开工顺序以实际任务安排为准。P1 用于日常效率和发行完善，P2 用于扩展能力。接手时核对现有实现和测试，分批交付时在原条目记录下一批可验收结果。[路线图条目模板](./FEATURE_WORKFLOW.md#路线图条目模板)

### 10. 上手、澄清与迁移

**P1，剩余交付。** Agent 提问卡首版已交付。[提问卡验收](./DEVELOPMENT_HISTORY.md#agent-questions-delivery)

- [x] **用户手册。** 中文手册已补齐审批与审查、技能与 MCP 的专题指南，主流程已在简体中文桌面验收。[Pilot 中文手册](./guide/README.md) · [交付记录](./DEVELOPMENT_HISTORY.md#2026-12-05)
- [ ] **旧会话导入。** 来自 Codex 和 Claude Code 的本地文本会话可在 Pilot 导入并在重启后回看。[导入规格](./spec/session-migration.md#导入旧会话)
- [ ] **项目重定位。** 项目目录移动后，用户可预览影响并将受影响的聊天和草稿恢复到无归属冲突的目录。[重定位规格](./spec/session-migration.md#项目重定位)

### 11. 会话与工作台改进
**P1，剩余交付。** 大文件分段读取、项目文件树和回合验证证据已交付。[开发完成记录](./DEVELOPMENT_HISTORY.md#2026-12-04)

- [ ] **0.10.0 主目标 · 标签页工作台。** 共用标签栏、启动页、文件、变更和子智能体页的四批功能均已通过各自的 Windows 验收。下一步执行版本验收，用同一项目和两个工作树复验跨页引用、草稿、批注和提交，并补测可用的 Windows 与 Linux 环境。[布局、开发顺序与验收](./spec/workbench-tabs.md) · [第一批交付](./DEVELOPMENT_HISTORY.md#workbench-tabs-launcher-delivery) · [第二批交付](./DEVELOPMENT_HISTORY.md#workbench-tabs-files-delivery) · [第三批交付](./DEVELOPMENT_HISTORY.md#workbench-tabs-changes-delivery) · [第四批交付](./DEVELOPMENT_HISTORY.md#workbench-tabs-subagents-delivery)
- [x] **侧栏整理与新聊天。** 支持侧栏置顶项目、分组与排序，并从项目行或「最近」建立归属清楚的新聊天。[开发计划与规格](./spec/sidebar-chat-organization.md) · [交付记录](./DEVELOPMENT_HISTORY.md#sidebar-chat-organization-delivery)
- [ ] **项目搜索忽略规则。** 文件树、`@` 候选、Glob 和 Grep 对同一项目得出一致的忽略结果。[工作区读取规格](./spec/workspace-reading.md#项目发现与忽略规则)
- [ ] **下一轮发送。** 用户可在当前回合为同一会话安排按序发送的后续消息。[下一轮消息队列规格](./spec/next-turn-queue.md)
- [x] **设置项定位。** 设置侧栏和命令面板可滚动并聚焦命中的控件，支持折叠区展开与分区页头回退。[设置设计](./DESIGN.md#212-设置视图) · [交付记录](./DEVELOPMENT_HISTORY.md#settings-location-delivery)
- [ ] **计划验收。** 保留用户确认的目标、边界和验收条件。从原任务回看每条条件的状态、验证记录或代码差异，验收部分通过、验证失败、任务中断和重载。[计划审阅设计](./DESIGN.md#28-输入坞) · [PI Desktop Plan 与 Goal](https://docs.aiuo.net/spec/03-runtime/10-session-state-machine)
- [ ] **长会话性能。** 补齐打开长会话、加载附件、切换会话耗时和刷新用量统计的可复现基线。根据结果试验最新消息优先、按页读取历史或推迟加载附件。改动后复核搜索定位、分叉、回退和旧转录读取。[已交付的流式渲染优化](./DEVELOPMENT_HISTORY.md#optimization-delivery) · [现有 Windows 性能脚本](../scripts/verify-windows-performance.mjs) · [PI Desktop 存储规格](https://docs.aiuo.net/spec/03-runtime/04-data-storage)

### 12. 任务反馈与集成体验

**P1，待开发。**

- [x] **Pilot 短时操作反馈。** 聊天、审查、设置和扩展入口共用 Sonner 顶部悬浮提示。按主列、覆盖式面板和对话框定位，提示出现时内容位置保持稳定。Windows 专项验收覆盖提示位置、单条反馈、错误原因和取消导出。[操作反馈规格](./spec/operation-feedback.md) · [设计规范](./DESIGN.md#57-短时操作反馈)
- [ ] **MCP 安装表单。** 用户可按 Registry 的连接声明查看字段说明和默认值，填写并校验安装参数。验收切换连接方式、必填缺失、敏感值遮掩与诊断脱敏、取消及失败重试，复核高级 JSON 编辑和加密保存。[MCP 设置实现](../src/renderer/src/components/ai/mcp-settings.tsx) · [PI Desktop MCP 安装](https://docs.aiuo.net/guide/mcp-market#inspect-the-endpoint-and-install)
- [ ] **任务通知历史。** 从命令面板的待处理入口附近回看完成、失败、请求确认和已处理结果，并跳转到对应会话。验收重启、重复事件、会话归档或删除，复核系统通知和未读标记。[Pilot 通知实现](../src/main/task-notifications/index.ts) · [PI Desktop 通知历史](https://docs.aiuo.net/guide/screenshots#notifications-and-toasts)
- [ ] **定时任务的模型与思考强度。** 用户可为定时任务选择模型和思考档位，供手动与计划执行使用。验收旧任务跟随默认模型、提供方变更、模型删除后的说明、重启和只读执行范围。[定时任务设计](./DESIGN.md#2124-常规用量与定时任务) · [PI Desktop 定时任务](https://docs.aiuo.net/guide/automations)

## 发行待办

### 8. 模型验收与跨平台发行

**P1，等待 Windows 生产签名证书。** 现有签名校验已用临时证书验收。[首轮跨平台验收](./DEVELOPMENT_HISTORY.md#2026-11-27)

- [ ] **Windows 正式签名。** SignPath Foundation 申请获批并取得证书后接入发布流程。核对正式安装包、应用和卸载器的签名及发布者，再从公开旧版验证升级。[签名政策](./CODE_SIGNING.md) · [签名验收脚本](../scripts/verify-windows-signing.mjs) · [构建与发布工作流](../.github/workflows/windows.yml)

Apple Silicon 测试包可按需用 `build_test_packages` 生成，或在 Mac 上运行 `pnpm package:mac`。测试包验收失败时可先停用工作流的 `macos` 任务，继续发行 Windows 和 Linux。[打包入口](../scripts/package-mac.mjs) · [验收脚本](../scripts/verify-macos-package.mjs)

## 平台待验

### 9. 定时任务与生态扩展

**P2，Windows 与 WSL 首版已验收。** 平台复验按以下环境执行。[首版验收](./DEVELOPMENT_HISTORY.md#2026-11-27)

- [ ] **原生 Linux 桌面复验。** 在原生 Linux 桌面核对托盘留驻、全局快捷键、本机预览和繁中原生对话框。macOS 对应场景随正式发行恢复。[既有验证记录](./DEVELOPMENT_HISTORY.md#2026-11-27) · [macOS 搁置事项](#搁置事项)
- [ ] **系统休眠恢复实机复验。** 让 Pilot 在实体设备上保持运行，跨过一次任务到期时间后唤醒，核对补记错过、下一次调度和去重。既有覆盖使用受控时钟。[调度实现](../src/main/scheduled-tasks/index.ts) · [既有验证记录](./DEVELOPMENT_HISTORY.md#2026-11-27)

### 日用版桌面通知

- [ ] **Windows 安装版原生通知跳转。** 在 Windows 安装版让任务在后台等待审批，点击系统通知并核对原窗口恢复、原会话定位和审批仍可处理。开发版遇到的原生通知启动问题见真实项目记录。[真实项目验收](./DEVELOPMENT_HISTORY.md#2026-12-04) · [日用版验收路径](#首个日用版验收)

## 待评估方向

退出应用后的系统调度、SSH 和容器项目、日语和韩语以及检索增强生成仍待明确范围和可验收结果。

## 搁置事项

- **macOS 正式发行。** 取得 Apple Developer ID Application 证书与 App Store Connect 公证凭据，且有 Mac 设备或贡献者可以复现用户问题后恢复排期。恢复后验收正式签名、Gatekeeper、公证和更新后重启安装，再在原生桌面复验托盘、全局快捷键、本机预览与繁中原生对话框。[构建与发布工作流](../.github/workflows/windows.yml)

## 首个日用版验收

用以下路径复验真实项目的计划、审批、修复、验证、提交和恢复。安装版通知跳转单列为平台待验。[真实项目验收](./DEVELOPMENT_HISTORY.md#2026-12-04) · [中文入门](./guide/first-project.md) · [通知平台待验](#日用版桌面通知)

1. 打开一个已有用户改动的真实 Git 项目，使用真实模型修复导致测试失败的 bug。任务足够长，至少触发一次上下文压缩。
2. 在任务中审批操作，对测试命令授权一次前缀规则。切换到另一个项目再切回来，检查原任务状态、草稿、工具步骤与工作目录。[通知复验](#日用版桌面通知)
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

工程约束、验证和提交以根目录 `AGENTS.md` 为准。分批交付时，这里保留下一批工作与待验条件，实际结果和提交写入开发完成记录。[工程操作规范](../AGENTS.md) · [功能交付流程](./FEATURE_WORKFLOW.md#交付) · [开发完成记录](./DEVELOPMENT_HISTORY.md)
