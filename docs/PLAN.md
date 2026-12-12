# Pilot 开发路线图

从这里接手待开发、发行待办和平台待验事项。规格、设计和架构决定各有维护入口。[开发文档入口](./README.md) · [功能开发流程](./FEATURE_WORKFLOW.md) · [技术栈与架构](./TECHNOLOGY.md)

## 当前进度

最近一次公开发行是 `v0.28.0`，Windows 与 Linux 公开更新复验通过。[最新发行](https://github.com/Murmureeee/Pilot/releases/tag/v0.28.0) · [发布验收记录](./DEVELOPMENT_HISTORY.md#pilot-0280-release)

[后续版本](#后续版本) · [最近发布](#最近发布) · [既有里程碑](#开发顺序) · [发行待办](#发行待办) · [平台待验](#平台待验) · [待评估方向](#待评估方向) · [搁置事项](#搁置事项) · [首个日用版验收](#首个日用版验收) · [已完成里程碑](#已完成里程碑)

## 后续版本

每个小版本围绕一个用户能完成的流程，模块按各自的验收条件分批提交，能独立合并的改动各开 PR。发布前用同一项目跑通该版本的完整流程，公开更新复验通过后进入下一版。参考 PI Desktop 稳定版 `v0.24.0`，在线指南中标为未发布的能力用于评估方向。[开发与分支流程](./FEATURE_WORKFLOW.md#分支与发版) · [PI Desktop 稳定版](https://github.com/vastsa/PI-Desktop/releases/tag/v0.24.0) · [PI Desktop 用户文档](https://docs.aiuo.net/guide/)

## 最近发布

### 0.28.0 会话与工作台改进

对话显示、目标与单轮计划、发送与请求处理、新标签页入口已发布。Windows 安装包未签名，签名进度见发行待办。[功能验收](#11-会话与工作台改进) · [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0280-release) · [发行待办](#发行待办)

### 0.27.0 桌面日用与发行验收

**已发布并通过公开更新复验。** Windows 安装包未签名，正式签名留在发行待办。[发布记录](./DEVELOPMENT_HISTORY.md#pilot-0270-release)

- [x] **Linux 公开升级 CI。** 已在 GitHub Actions 验证 v0.25.0 经 HTTPS 升级至 v0.26.0，原地替换和重启后保留会话及草稿。候选包通过 HTTP 501 回退全量下载及 Debian 包管理器验收。[发行流程](./FEATURE_WORKFLOW.md#分支与发版) · [验收记录](./DEVELOPMENT_HISTORY.md#linux-public-update-ci-delivery)
- [x] **Linux 原生桌面。** KDE Wayland 已验证托盘留驻、系统快捷键注册与唤起、本机预览和繁中原生目录选择框。实体设备休眠跨到期点后，核对了错过记录、下次调度及去重。[实际验收](./DEVELOPMENT_HISTORY.md#linux-native-desktop-delivery)
- [x] **任务总览故障入口。** 显示原会话、实际工作目录和故障类别。从模型或 MCP 故障打开对应设置，从结果未知的调用回到原确认卡。Linux 桌面已复验供应商跳转、两个工作树的配置归属、重启和明确重试。[任务总览规格](./spec/background-tasks.md#任务总览) · [验收记录](./DEVELOPMENT_HISTORY.md#task-recovery-delivery)
- [x] **Windows 签名验证准备。** 发布流程已接入发布者、签名与时间戳校验，临时证书的安装与 HTTPS 更新复验通过。[验收记录](./DEVELOPMENT_HISTORY.md#windows-production-signing-preparation) · [正式签名待办](#发行待办)

### 0.26.0 项目模型与工具配置

**已发布并通过公开更新复验。** [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0260-release)

- **项目默认模型与跨供应商选模。** 会话、项目、全局依次解析，提供逐级恢复默认的入口。复验两个项目、两个供应商、关联工作树、旧会话、模型失效与定时任务。[模型选择规格](./spec/project-models.md) · [桌面验收](./DEVELOPMENT_HISTORY.md#project-models-delivery)
- **MCP 断线处理。** 区分传输、认证和配置故障，提供连接状态、登录和重连。调用结果未知时按原会话和工作目录保留确认要求。通过重启、两工作树和服务端调用计数复验。[MCP 恢复规格](./spec/mcp-install-form.md#连接状态与恢复) · [桌面验收](./DEVELOPMENT_HISTORY.md#mcp-recovery-delivery)

### 0.25.0 大项目定位

**已发布并通过公开更新复验。** [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0250-release)

- **分批搜索。** 文件页和输入坞按批呈现搜索结果，分别显示扫描范围与结果数量。用每棵工作树 5,369 个可见文件、87 条匹配的夹具复验排序、去重、忽略规则、工作树切换和取消，并对照记录首批、后续批次及打开文件耗时。[项目搜索分页规格](./spec/workspace-reading.md#项目搜索分页) · [桌面验收与耗时](./DEVELOPMENT_HISTORY.md#project-search-pagination-delivery)
- **文件与行号引用。** 从文件树和代码预览加入文件或选定行，从消息打开原文件并定位行号。双工作树复验草稿、重启、键盘焦点和失效引用。[文件引用设计](./DESIGN.md#文件引用) · [桌面验收](./DEVELOPMENT_HISTORY.md#file-line-references-delivery)

### 0.24.0 任务恢复与证据

**已发布并通过公开更新复验。** [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0240-release)

- **验证输出恢复。** 复现 v0.22.0 首轮公开更新中的重启后输出缺失，区分进程中断、记录保存失败和读取失败。Linux 从公开 v0.23.0 升级后恢复两个工作树各自的历史输出。[恢复规格](./spec/background-tasks.md#验证输出恢复) · [实际复现和验收](./DEVELOPMENT_HISTORY.md#verification-output-recovery)
- **后台结果与继续入口。** 保存执行目录、退出码和输出，用户可以从原会话明确发起下一轮。两个工作树复验归属、去重、重启、归档、删除和失效工作树。[后台任务规格](./spec/background-tasks.md#任务总览) · [桌面验收](./DEVELOPMENT_HISTORY.md#background-evidence-delivery)

### 0.23.0 Git 审查

**已发布并通过公开更新复验。** [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0230-release)

- **分支与提交比较。** 在「变更」中按共同祖先或指定提交查看只读差异，复验两个工作树、同路径暂存与未暂存、重命名、删除、二进制和索引字节一致性。[比较规格](./spec/workbench-tabs.md#分支与提交比较) · [专项验收](./DEVELOPMENT_HISTORY.md#git-comparison-delivery)
- **上下文和布局。** 逐批展开未改动的行。复验共用工具栏、单行文件和目录树、原区块暂存与批注、PR 检查、长路径和焦点。覆盖亮暗主题、窄窗和 150% 缩放，并记录 262 行夹具耗时。[上下文规格](./spec/workbench-tabs.md#展开未改动的行) · [实测记录](./DEVELOPMENT_HISTORY.md#git-context-delivery)

### 0.22.0 备份与换机迁移

**已发布并通过公开更新复验。** [功能验收](./DEVELOPMENT_HISTORY.md#backup-migration-delivery) · [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0220-release)

- **补齐本机备份。** 纳入定时任务、通知历史与可按会话校验的文件标签描述，恢复预览显示每类数据的数量及归属。兼容旧版本备份。恢复的定时任务暂停，确认项目路径与模型后再启用。[备份规格](./spec/backup-migration.md#本机数据备份) · [文件标签保存格式](../src/renderer/src/lib/workbench-preferences.ts)
- **按类别迁移设置。** 可选供应商与模型配置、独立技能、MCP 定义及工作流设置，导入前预览新增、同名冲突和需要重新配置的项目。凭据由目标设备重新配置，项目路径和信任在目标设备核对，新导入的 MCP 及定时任务从停用状态开始。[备份设置](../src/renderer/src/views/settings/BackupSettings.tsx) · [PI Desktop 配置同步边界](https://github.com/vastsa/PI-Desktop/blob/v0.24.0/docs/spec/03-runtime/22-config-sync.md)
- **整版验收。** 在两个隔离配置中恢复旧备份、迁移选中类别并处理冲突。复验包损坏、取消和写入失败回滚，核对原有聊天、失效工作树及任务启停状态。

### 0.21.0 并行工作树协作

**已发布并通过公开更新复验。** [功能验收](./DEVELOPMENT_HISTORY.md#worker-worktrees-delivery) · [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0210-release)

- **关联工作会话。** 从父任务创建或关联独立工作会话，记录分工和实际工作树。创建前展示基准分支、目录和已有会话冲突。每个会话有自己的转录、权限和停止入口。[并行工作树协作规格](./spec/worker-worktrees.md) · [PI Desktop Worker Sessions](https://github.com/vastsa/PI-Desktop/blob/v0.24.0/README.md#when-one-agent-is-not-enough)
- **进度与结果交接。** 在父任务和任务总览查看工作会话的状态，从结果打开原工作树的文件证据、验证结果与提交。复用现有差异和合并预览，由用户选择要合并的工作树。[工作树实现](../src/main/workspace/git-worktrees.ts) · [上游会话关联决策](https://github.com/vastsa/PI-Desktop/blob/v0.24.0/docs/adr/plugin-registered-worker-hierarchy.md)
- **整版验收。** 用同一项目的两个工作树处理独立改动，验证审批、日志和证据互不串线。中途单独停止一个会话，重启后继续查看结果。核对工作树已移除、分支变化、脏目录和合并冲突的提示与回退。

### 0.20.0 目标与验收

**已发布并通过公开更新复验。** [功能验收](./DEVELOPMENT_HISTORY.md#goal-acceptance-delivery) · [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0200-release)

- **目标记录。** 从已有计划流程建立可跨回合继续的目标，保存用户确认的范围和验收条件。从原会话和任务总览查看进行中、暂停与已确认完成的目标。每轮继续执行由用户明确发起。[计划验收规格](./spec/plan-acceptance.md) · [PI Desktop Goal](https://github.com/vastsa/PI-Desktop/blob/v0.24.0/README.md#goal)
- **计划修订。** 用户可在待审阅的计划中提交修改意见，由 Agent 重新拟定。新版本展示变更过的条件并再次等待确认，执行只接受当前版本。[计划审阅设计](./DESIGN.md#28-输入坞)
- **跨回合证据。** 在同一目标下汇集各轮的通过、失败、中断和人工核对记录。可打开对应验证输出和保存的文件差异，明确归属的本地提交可复制哈希。缺少证据的条件保持待核对。[目标证据](../src/main/agent-host/goals.ts)
- **整版验收。** 用两个回合处理同一目标。先要求修订并复验旧计划失效，再制造部分通过、失败和中断。重启后继续原目标，逐条核对证据属于正确的回合与工作树，完成状态由用户确认。

### 0.19.0 任务总览

**已发布并通过公开更新复验。** [功能验收](./DEVELOPMENT_HISTORY.md#task-overview-delivery) · [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0190-release)

- **统一任务视图。** 用会话、运行和实际工作目录把待处理请求、运行中的回合、中断及近期结果放进同一入口。支持全部项目和当前项目，以及按状态筛选。从条目跳回原会话、审批卡、验证结果或定时运行历史。[后台任务规格](./spec/background-tasks.md#任务总览) · [任务总览](../src/renderer/src/views/tasks/TaskOverview.tsx)
- **定时任务入口。** 从项目范围查看启停、下次运行、最近结果。沿现有设置执行暂停、启用、立即运行或从历史重跑，共用原有模型、思考档位和只读策略。对同一任务显示正在运行的实例。[现有定时任务界面](../src/renderer/src/views/settings/ScheduledTaskSettings.tsx) · [PI Desktop 定时任务指南](https://docs.aiuo.net/guide/automations)
- **后台命令结果。** 把 Agent 后台命令的完成或失败连接回原会话和输出，保留退出码及工作目录。使用现有终端归属和通知去重。[后台命令工具](../src/main/agent-host/tools/bash.ts) · [通知历史实现](../src/main/task-notifications/history.ts)
- **整版验收。** 同时运行两个项目的任务，其中一项等待审批、一项后台命令失败、一项定时运行。切换项目后逐条跳转并核对归属。在暂停、立即运行与到期竞争、应用重启、归档或删除后复核状态和去重。

### 0.18.0 工作台重启恢复

- 文件标签顺序、选中项、行号和阅读位置已按会话与实际工作目录保存。Windows 完成主目录和关联工作树独立恢复、无效标签提示及键盘焦点回退验收。[工作台恢复规格](./spec/workbench-tabs.md#工作台重启恢复) · [本机验收](./DEVELOPMENT_HISTORY.md#workbench-restore-delivery)
- 已复验归档、永久删除、项目重定位和无效恢复数据。已公开发布并通过更新复验。[发布记录](./DEVELOPMENT_HISTORY.md#pilot-0180-release)

### 0.17.0 长会话性能

- 已完成长短会话基线和对照，首要开销在长会话历史渲染。打开后优先呈现最近消息，早期内容随滚动和搜索呈现。长会话首次打开和切入的中位耗时分别下降约 78% 和 83%。[实测与规格](./spec/session-performance.md) · [性能脚本](../scripts/verify-windows-performance.mjs)
- Windows 已复验旧搜索命中、图片、分叉和原任务证据，公开发布与更新复验通过。[发布记录](./DEVELOPMENT_HISTORY.md#pilot-0170-release)

### 0.16.0 MCP 安装表单

- 市场预览已为本地命令和远程 HTTP 提供逐字段表单，保留说明、公开默认值、必填与敏感标记、支持的格式和选项。已公开发布并通过更新复验。[安装规格](./spec/mcp-install-form.md) · [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0160-release) · [PI Desktop 安装流程](https://docs.aiuo.net/guide/mcp-market#inspect-the-endpoint-and-install)
- 用本地命令的环境变量和远程 HTTP 的请求头验收默认值、必填校验、切换连接、取消、失败重试、高级 JSON 往返及停用保存。敏感值通过环境变量与请求头加密保存，声明在 URL 或命令参数中使用敏感值的连接显示不可安装的原因。[安装规格](./spec/mcp-install-form.md) · [市场桌面场景](../scripts/verify-windows-ui.mjs) · [独立 Skill 与 MCP 决策](./adr/0001-independent-skills-and-mcp.md)

### 0.15.0 项目搜索

- 文件树、`@`、Glob 和 Grep 已接入主进程的项目忽略规则。共用夹具覆盖根规则、嵌套规则、顺序和反选、中文与空格路径、普通目录、工作树切换、结果上限及显式读取边界。[工作区读取规格](./spec/workspace-reading.md#项目发现与忽略规则) · [项目搜索测试](../tests/project-discovery.test.ts) · [本机验收](./DEVELOPMENT_HISTORY.md#project-search-delivery)
- 已公开发布。Windows 公开 HTTPS 更新复验通过，已核对安装包和更新清单。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.15.0) · [发布记录](./DEVELOPMENT_HISTORY.md#pilot-0150-release)

## 开发顺序

下列里程碑保留原有交付记录。接下来的实施顺序见[后续版本](#后续版本)。P1 用于日常效率和发行完善，P2 用于扩展能力。接手时核对现有实现和测试，分批交付时在原条目记录下一批可验收结果。[路线图条目模板](./FEATURE_WORKFLOW.md#路线图条目模板)

### 10. 上手、澄清与迁移

**P1，已交付。** Agent 提问卡首版已交付。[提问卡验收](./DEVELOPMENT_HISTORY.md#agent-questions-delivery)

- [x] **用户手册。** 中文手册已补齐审批与审查、技能与 MCP 的专题指南，主流程已在简体中文桌面验收。[Pilot 中文手册](./guide/README.md) · [交付记录](./DEVELOPMENT_HISTORY.md#2026-12-05)
- [x] **旧会话导入。** 可从「存储与诊断」导入 Codex 和 Claude Code 的本地文本会话。已复验双来源、项目归属、来源变化、部分失败和重启去重。[导入规格](./spec/session-migration.md#导入旧会话) · [实际验收](./DEVELOPMENT_HISTORY.md#session-import-delivery)
- [x] **项目重定位。** 可为失效项目预览并更新会话、草稿和已核对工作树。已复验目标冲突、信任重验、原目录历史和写入回滚。[重定位规格](./spec/session-migration.md#项目重定位) · [实际验收](./DEVELOPMENT_HISTORY.md#project-relocation-delivery)

### 11. 会话与工作台改进

**P1，继续迭代。** 首批四项随 `v0.28.0` 发布。大文件分段读取、项目文件树和回合验证证据的验收见开发记录。[本版发行](#0280-会话与工作台改进) · [既有验收](./DEVELOPMENT_HISTORY.md#2026-12-04)

- [x] **执行进度和审批。** 输入区保留目标和变更入口，本轮步骤在会话中原位更新。思考摘要和工具行按发生顺序展示。Windows 安装版已实测通知正文跳转和两项直接审批操作。[设计](./DESIGN.md#28-输入坞) · [验收记录](./DEVELOPMENT_HISTORY.md#chat-live-progress)
- [x] **输入坞队列与问答。** 支持快捷键入队、拖柄和键盘排序、引导及多题作答。目标和单轮步骤不重复。[队列](./spec/next-turn-queue.md) · [问答](./spec/agent-questions.md) · [验收记录](./DEVELOPMENT_HISTORY.md#queue-and-questions)
- [x] **变更页阅读与导出。** 比较工具栏、文件跳转、三种布局、显示选项、文件批注与补丁复制已接入。Linux 和 Windows Electron 复验同路径的不同 Git 区域、分支比较和只读导出。[验收规格](./spec/workbench-tabs.md#差异阅读与导出) · [验收记录](./DEVELOPMENT_HISTORY.md#changes-reading-and-export)
- [ ] **Windows 队列窄窗。** 上次中断的终端场景已通过。英文暗色、720 × 480、150% 缩放时，三条待发消息含一张图片，队列 `scrollWidth` 为 156、`clientWidth` 为 147。修复横向溢出后重跑 `--next-turn-queue`，复验撤回、跨工作树、暂停和重启恢复。[运行日志](https://github.com/Murmureeee/Pilot/actions/runs/48991432883)
- [ ] **Linux 通知外观。** 在 KDE、GNOME 的真实通知面板分别核对审批按钮和折叠方式。隔离 D-Bus 测试已覆盖按钮发送和动作回传。[通知规格](./spec/background-tasks.md)

- [x] **对话显示。** 从常规设置全局选择标准、思考或详细。已复验当前和历史回合的正文、工具细节及验证与文件证据，以及重启恢复和返回会话的草稿、阅读位置与焦点。[对话显示规格](./spec/conversation-display.md) · [实际验收](./DEVELOPMENT_HISTORY.md#conversation-display-delivery)
- [x] **目标与单轮计划。** 输入坞顶部显示当前目标，完成后从可匹配的原回合、页头或任务总览回看。已复验计划原位更新、目标暂停、重启恢复和跨回合证据。[规格](./spec/plan-acceptance.md#跨回合目标) · [实际验收](./DEVELOPMENT_HISTORY.md#goal-and-turn-plan-delivery)
- [x] **发送、滚动与待处理请求。** 首条消息被接收后立即显示在对话中。已用同一会话复验流式跟随、上翻保位、请求原位摘要、输入坞草稿和焦点，以及窄窗的证据入口与重启恢复。[发送与请求规格](./spec/conversation-display.md#发送滚动与待处理请求) · [实际验收](./DEVELOPMENT_HISTORY.md#send-scroll-requests-delivery)
- [x] **新标签页入口。** 启动页依次显示「文件、变更、子智能体、终端」。已复验单排和两列的视觉顺序、Tab 顺序及打开页签后的焦点。[标签页工作台](./spec/workbench-tabs.md#新标签页) · [实际验收](./DEVELOPMENT_HISTORY.md#new-tab-launcher-delivery)

- [x] **0.10.0 主目标 · 标签页工作台。** Windows 用同一项目的两个工作树复验跨页引用、草稿、批注与提交的归属。Debian 12 x64 在 Xvfb 和 Openbox 下复验亮暗主题、宽窄布局、键盘交互和子智能体历史。[布局与验收](./spec/workbench-tabs.md) · [版本验收记录](./DEVELOPMENT_HISTORY.md#workbench-tabs-acceptance)
- [x] **侧栏整理与新聊天。** 支持侧栏置顶项目、分组与排序，并从项目行或「最近」建立归属清楚的新聊天。[开发计划与规格](./spec/sidebar-chat-organization.md) · [交付记录](./DEVELOPMENT_HISTORY.md#sidebar-chat-organization-delivery)
- [x] **项目搜索忽略规则。** 文件树、`@`、Glob 和 Grep 统一应用工作目录的 `.gitignore`。Windows 已复验嵌套反选、显式打开和工作树隔离。[0.15.0 排期](#0150-项目搜索) · [本机验收](./DEVELOPMENT_HISTORY.md#project-search-delivery)
- [x] **下一轮发送。** 输入坞支持安排、查看、撤回和继续发送待发消息。Windows 桌面已复验回合与工作树归属、草稿和图片、停止与重启。[下一轮消息队列规格](./spec/next-turn-queue.md) · [桌面验收](./DEVELOPMENT_HISTORY.md#next-turn-queue-delivery)
- [x] **设置项定位。** 设置侧栏和命令面板可滚动并聚焦命中的控件，支持折叠区展开与分区页头回退。[设置设计](./DESIGN.md#212-设置视图) · [交付记录](./DEVELOPMENT_HISTORY.md#settings-location-delivery)
- [x] **计划验收。** 保留用户确认的目标、边界和验收条件。从执行任务的原消息查看条件及对应验证和历史差异，已复验部分通过、失败、中断和重载。[计划验收规格](./spec/plan-acceptance.md) · [实际验收](./DEVELOPMENT_HISTORY.md#plan-acceptance-delivery)
- [x] **长会话性能。** 最近消息优先呈现，实测长会话打开和切换达到优化目标。[0.17.0 排期](#0170-长会话性能) · [实测与规格](./spec/session-performance.md)
- [x] **标签页工作台重启恢复。** 已通过双工作目录、缺失文件、会话生命周期和项目重定位本机验收。[0.18.0 排期](#0180-工作台重启恢复) · [工作台规格](./spec/workbench-tabs.md#工作台重启恢复)

### 12. 任务反馈与集成体验

**P1，以下事项已交付。** [0.19.0 发布条目](#0190-任务总览) · [任务恢复与证据排期](#0240-任务恢复与证据)

- [x] **Pilot 短时操作反馈。** 聊天、审查、设置和扩展入口共用 Sonner 顶部悬浮提示。按主列、覆盖式面板和对话框定位，提示出现时内容位置保持稳定。Windows 专项验收覆盖提示位置、单条反馈、错误原因和取消导出。[操作反馈规格](./spec/operation-feedback.md) · [设计规范](./DESIGN.md#57-短时操作反馈)
- [x] **MCP 安装表单。** 市场预览已接入逐字段表单、JSON 编辑和加密保存，完成本机验收。[0.16.0 排期](#0160-mcp-安装表单) · [实际验收](./DEVELOPMENT_HISTORY.md#mcp-install-form-delivery)
- [x] **任务通知历史。** 从「待处理」旁回看通知并打开原会话。已复验去重、处理状态、重启、会话归档和删除。[通知历史规格](./spec/background-tasks.md#通知历史) · [实际验收](./DEVELOPMENT_HISTORY.md#notification-history-delivery)
- [x] **定时任务的模型与思考强度。** 手动运行、按时触发和重跑共用已保存配置。已复验旧任务默认值、模型失效、重启与只读执行。[后台任务规格](./spec/background-tasks.md#定时任务的模型与思考档位) · [实际验收](./DEVELOPMENT_HISTORY.md#scheduled-model-delivery)

## 发行待办

### 8. 模型验收与跨平台发行

**P1，等待 Windows 生产签名证书。** 现有签名校验已用临时证书验收。凭据、设备和原生环境的复验随条件就绪推进。公开版本已复现的问题按影响评估补丁。[首轮跨平台验收](./DEVELOPMENT_HISTORY.md#2026-11-27)

- [ ] **Windows 正式签名。** 当前缺少获批的签名服务或受信任的证书。条件就绪后接入发布流程，核对正式安装包、应用和卸载器的签名及发布者，再从公开旧版验证升级。[签名政策](./CODE_SIGNING.md) · [签名验收脚本](../scripts/verify-windows-signing.mjs) · [构建与发布工作流](../.github/workflows/windows.yml)
- [ ] **Linux ARM64 和 Fedora RPM。** ARM64 AppImage 与 `.deb` 及 Fedora x86_64 `.rpm` 已通过候选验收。下一正式版发布后复验两种架构的公开清单与 AppImage。[发行规格](./spec/linux-packages.md) · [候选验收](./DEVELOPMENT_HISTORY.md#linux-package-coverage-delivery)

Apple Silicon 测试包可按需用 `build_test_packages` 生成，或在 Mac 上运行 `pnpm package:mac`。测试包验收失败时可先停用工作流的 `macos` 任务，继续发行 Windows 和 Linux。[打包入口](../scripts/package-mac.mjs) · [验收脚本](../scripts/verify-macos-package.mjs)

## 平台待验

### 9. 定时任务与生态扩展

**P2，Windows 与 WSL 首版已验收。** 平台复验按以下环境执行。[首版验收](./DEVELOPMENT_HISTORY.md#2026-11-27)

- [x] **原生 Linux 桌面复验。** KDE Wayland 上已核对托盘留驻、本机预览和繁中原生目录选择框，并通过 Plasma 动作验证全局快捷键唤起窗口和聚焦输入区。[实际验收](./DEVELOPMENT_HISTORY.md#linux-native-desktop-delivery) · [macOS 搁置事项](#搁置事项)
- [x] **系统休眠恢复实机复验。** 实体设备休眠跨过任务到期点后，核对唯一的错过记录和次日调度。[复验步骤](./spec/background-tasks.md#定时任务与系统唤醒) · [实际验收](./DEVELOPMENT_HISTORY.md#linux-native-desktop-delivery)

### 日用版桌面通知

- [x] **Windows 安装版原生通知跳转。** 在 Windows Server 2025 的隔离桌面安装 v0.14.0，开启勿扰模式并从系统通知中心点击等待审批的通知。原窗口、原会话和审批焦点均恢复，拒绝审批后未写入测试文件。[安装版专项验收](./DEVELOPMENT_HISTORY.md#windows-native-notification-delivery) · [日用版验收路径](#首个日用版验收)
- [ ] **Windows 原生通知后的正常退出。** 在普通 Windows 安装版或无 Playwright 调试连接的隔离环境复验，处理审批后从应用菜单退出。安装版专项中的正常退出曾超时。[安装版专项验收](./DEVELOPMENT_HISTORY.md#windows-native-notification-delivery)

## 待评估方向

待评估候选包括退出应用后的系统调度、SSH 与容器项目、局域网访问、跨设备配置同步、日语与韩语以及检索增强生成。局域网访问先明确设备配对、撤销和项目访问边界。配置同步先定义端侧凭据、冲突与删除语义。[PI Desktop 局域网访问范围](https://github.com/vastsa/PI-Desktop/blob/v0.24.0/docs/spec/01-product/03-lan-webui-mvp.md)

## 搁置事项

- **macOS 正式发行。** 取得 Apple Developer ID Application 证书与 App Store Connect 公证凭据，且有 Mac 设备或贡献者可以复现用户问题后恢复排期。恢复后验收正式签名、Gatekeeper、公证和更新后重启安装，再在原生桌面复验托盘、全局快捷键、本机预览与繁中原生对话框。[构建与发布工作流](../.github/workflows/windows.yml)

## 首个日用版验收

用以下路径复验真实项目的计划、审批、修复、验证、提交和恢复。安装版系统通知的验收记录见桌面通知章节。[真实项目验收](./DEVELOPMENT_HISTORY.md#2026-12-04) · [中文入门](./guide/first-project.md) · [桌面通知验收](#日用版桌面通知)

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
