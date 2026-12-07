# Pilot 开发路线图

从这里接手待开发、发行待办和平台待验事项。规格、设计和架构决定各有维护入口。[开发文档入口](./README.md) · [功能开发流程](./FEATURE_WORKFLOW.md)

## 当前进度

最近一次公开发行是 `v0.14.0`。v0.11.0 至 v0.14.0 均已发布并通过公开更新复验。[最新发行](https://github.com/Murmureeee/Pilot/releases/tag/v0.14.0) · [发布验收记录](./DEVELOPMENT_HISTORY.md#pilot-0140-release)

[后续版本](#后续版本) · [待开发](#开发顺序) · [发行待办](#发行待办) · [平台待验](#平台待验) · [待评估方向](#待评估方向) · [搁置事项](#搁置事项) · [首个日用版验收](#首个日用版验收) · [已完成里程碑](#已完成里程碑)

## 后续版本

按以下顺序安排四个小版本。先统一项目搜索，再完善 MCP 安装，然后改善长会话打开和切换的体验，最后恢复重启前的文件工作台。[开发与分支流程](./FEATURE_WORKFLOW.md#分支与发版) · [参考项目 PI Desktop v0.24.0](https://github.com/vastsa/PI-Desktop/releases/tag/v0.24.0) · [PI Desktop 用户文档](https://docs.aiuo.net/guide/)

### 0.15.0 项目搜索

- 文件树和 `@` 已共用基础过滤，Glob 和 Grep 各自遍历。首批在主进程实现统一的项目发现规则和测试夹具，随后接通四个入口。沿用 Pilot 规格的默认排除和项目内 `.gitignore` 语义。[工作区读取规格](./spec/workspace-reading.md#项目发现与忽略规则) · [文件候选搜索](../src/main/workspace/search.ts) · [Agent 搜索工具](../src/main/agent-host/tools/search-tools.ts) · [PI Desktop 忽略规则](https://docs.aiuo.net/spec/03-runtime/15-workspace-ignore-rules)
- 用同一个目录夹具核对四处的忽略判定。覆盖根规则、嵌套规则、顺序和反选、中文及空格路径、普通目录和工作树切换。核对原有结果上限，以及显式读取或打开已知路径时的权限和工作区边界。[工作区测试](../tests/workspace.test.ts) · [工具测试](../tests/tools.test.ts)

### 0.16.0 MCP 安装表单

- 市场预览已能选择连接并以停用状态保存。首批补齐 Registry 字段契约，保留说明、默认值、必填与敏感标记，以及声明提供的格式和选项。再为本地命令和远程 HTTP 提供安装表单，复用现有高级编辑和主进程加密保存。[Registry 实现](../src/main/discovery/registry.ts) · [扩展管理设计](./DESIGN.md#2122-扩展发现预览和本机管理) · [PI Desktop 安装流程](https://docs.aiuo.net/guide/mcp-market#inspect-the-endpoint-and-install)
- 用本地命令的环境变量和远程 HTTP 的请求头验收默认值、必填校验、切换连接、取消、失败重试、高级 JSON 往返及停用保存。核对敏感值遮掩、加密和诊断脱敏。首批规格须明确 URL 与命令参数里敏感字段的支持边界，现有加密路径覆盖环境变量与请求头。[MCP 配置存储](../src/main/settings/mcp.ts) · [市场桌面场景](../scripts/verify-windows-ui.mjs) · [独立 Skill 与 MCP 决策](./adr/0001-independent-skills-and-mcp.md)

### 0.17.0 长会话性能

- 打开或切换长会话会读取并解析转录，用量刷新会遍历保存的转录。首批在现有 Windows 脚本补齐首次打开、会话切换、历史附件和用量刷新的基线，记录夹具大小、耗时、内存和主进程阻塞。按基线确定首要瓶颈和改善目标，再评估最新消息先显示、按需加载更早消息及延迟加载旧附件。[会话存储](../src/main/agent-host/session-store.ts) · [用量统计](../src/main/agent-host/usage-report.ts) · [性能脚本](../scripts/verify-windows-performance.mjs) · [PI Desktop 历史分页设计](https://docs.aiuo.net/adr/0120-bounded-session-history-windows)
- 用同一夹具对比改动前后的中位与第 95 百分位耗时，验收首要指标的改善及短会话的表现。复验旧转录、旧消息搜索定位、向前加载时的滚动锚点、分叉与回退，以及原任务的验证证据。[计划验收规格](./spec/plan-acceptance.md) · [PI Desktop 会话内容搜索](https://docs.aiuo.net/adr/session-content-search)

### 0.18.0 工作台重启恢复

- 文件标签与阅读位置现按会话和实际工作目录保存在运行时。首批定义本机保存的文件引用、标签顺序、选中项和阅读位置。重新打开原会话时校验会话、实际工作目录和目标，沿现有流程加载选中文件。[工作台状态](../src/renderer/src/stores/review.ts) · [工作台规格](./spec/workbench-tabs.md#可行性与工程范围)
- 用同一项目的两个工作树复验正常重启、标签顺序、文件行号和工作目录归属。覆盖归档或删除会话、项目重定位、文件移动或删除、无效恢复数据。遇到失效项时提示原因，键盘焦点落在可用的相邻标签或面板入口。[Windows 审查桌面场景](../scripts/verify-windows-ui.mjs)

生产签名和平台复验按各自的凭据、设备和环境推进。已公开版本的问题复现后按影响安排补丁。[发行待办](#发行待办) · [平台待验](#平台待验)

## 开发顺序

列表沿用原里程碑和优先级，开工顺序以实际任务安排为准。P1 用于日常效率和发行完善，P2 用于扩展能力。接手时核对现有实现和测试，分批交付时在原条目记录下一批可验收结果。[路线图条目模板](./FEATURE_WORKFLOW.md#路线图条目模板)

### 10. 上手、澄清与迁移

**P1，已交付。** Agent 提问卡首版已交付。[提问卡验收](./DEVELOPMENT_HISTORY.md#agent-questions-delivery)

- [x] **用户手册。** 中文手册已补齐审批与审查、技能与 MCP 的专题指南，主流程已在简体中文桌面验收。[Pilot 中文手册](./guide/README.md) · [交付记录](./DEVELOPMENT_HISTORY.md#2026-12-05)
- [x] **旧会话导入。** 可从「存储与诊断」导入 Codex 和 Claude Code 的本地文本会话。已复验双来源、项目归属、来源变化、部分失败和重启去重。[导入规格](./spec/session-migration.md#导入旧会话) · [实际验收](./DEVELOPMENT_HISTORY.md#session-import-delivery)
- [x] **项目重定位。** 可为失效项目预览并更新会话、草稿和已核对工作树。已复验目标冲突、信任重验、原目录历史和写入回滚。[重定位规格](./spec/session-migration.md#项目重定位) · [实际验收](./DEVELOPMENT_HISTORY.md#project-relocation-delivery)

### 11. 会话与工作台改进
**P1，剩余交付。** 大文件分段读取、项目文件树和回合验证证据已交付。[开发完成记录](./DEVELOPMENT_HISTORY.md#2026-12-04)

- [x] **0.10.0 主目标 · 标签页工作台。** Windows 用同一项目的两个工作树复验跨页引用、草稿、批注与提交的归属。Debian 12 x64 在 Xvfb 和 Openbox 下复验亮暗主题、宽窄布局、键盘交互和子智能体历史。[布局与验收](./spec/workbench-tabs.md) · [版本验收记录](./DEVELOPMENT_HISTORY.md#workbench-tabs-acceptance)
- [x] **侧栏整理与新聊天。** 支持侧栏置顶项目、分组与排序，并从项目行或「最近」建立归属清楚的新聊天。[开发计划与规格](./spec/sidebar-chat-organization.md) · [交付记录](./DEVELOPMENT_HISTORY.md#sidebar-chat-organization-delivery)
- [ ] **项目搜索忽略规则。** 从主进程统一项目发现规则和共用夹具开始。[0.15.0 排期](#0150-项目搜索) · [工作区读取规格](./spec/workspace-reading.md#项目发现与忽略规则)
- [x] **下一轮发送。** 输入坞支持安排、查看、撤回和继续发送待发消息。Windows 桌面已复验回合与工作树归属、草稿和图片、停止与重启。[下一轮消息队列规格](./spec/next-turn-queue.md) · [桌面验收](./DEVELOPMENT_HISTORY.md#next-turn-queue-delivery)
- [x] **设置项定位。** 设置侧栏和命令面板可滚动并聚焦命中的控件，支持折叠区展开与分区页头回退。[设置设计](./DESIGN.md#212-设置视图) · [交付记录](./DEVELOPMENT_HISTORY.md#settings-location-delivery)
- [x] **计划验收。** 保留用户确认的目标、边界和验收条件。从执行任务的原消息查看条件及对应验证和历史差异，已复验部分通过、失败、中断和重载。[计划验收规格](./spec/plan-acceptance.md) · [实际验收](./DEVELOPMENT_HISTORY.md#plan-acceptance-delivery)
- [ ] **长会话性能。** 从打开、切换、历史附件和用量刷新基线开始。[0.17.0 排期](#0170-长会话性能) · [已交付的流式渲染优化](./DEVELOPMENT_HISTORY.md#optimization-delivery)
- [ ] **标签页工作台重启恢复。** 从文件标签状态的本机存储和归属校验开始。[0.18.0 排期](#0180-工作台重启恢复) · [工作台规格](./spec/workbench-tabs.md#可行性与工程范围)

### 12. 任务反馈与集成体验

**P1，待开发。**

- [x] **Pilot 短时操作反馈。** 聊天、审查、设置和扩展入口共用 Sonner 顶部悬浮提示。按主列、覆盖式面板和对话框定位，提示出现时内容位置保持稳定。Windows 专项验收覆盖提示位置、单条反馈、错误原因和取消导出。[操作反馈规格](./spec/operation-feedback.md) · [设计规范](./DESIGN.md#57-短时操作反馈)
- [ ] **MCP 安装表单。** 从保留 Registry 连接参数的字段声明开始。[0.16.0 排期](#0160-mcp-安装表单) · [MCP 设置实现](../src/renderer/src/components/ai/mcp-settings.tsx)
- [x] **任务通知历史。** 从「待处理」旁回看通知并打开原会话。已复验去重、处理状态、重启、会话归档和删除。[通知历史规格](./spec/background-tasks.md#通知历史) · [实际验收](./DEVELOPMENT_HISTORY.md#notification-history-delivery)
- [x] **定时任务的模型与思考强度。** 手动运行、按时触发和重跑共用已保存配置。已复验旧任务默认值、模型失效、重启与只读执行。[后台任务规格](./spec/background-tasks.md#定时任务的模型与思考档位) · [实际验收](./DEVELOPMENT_HISTORY.md#scheduled-model-delivery)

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

- [x] **Windows 安装版原生通知跳转。** 在 Windows Server 2025 的隔离桌面安装 v0.14.0，开启勿扰模式并从系统通知中心点击等待审批的通知。原窗口、原会话和审批焦点均恢复，拒绝审批后未写入测试文件。[安装版专项验收](./DEVELOPMENT_HISTORY.md#windows-native-notification-delivery) · [日用版验收路径](#首个日用版验收)
- [ ] **Windows 原生通知后的正常退出。** 在普通 Windows 安装版或无 Playwright 调试连接的隔离环境复验，处理审批后从应用菜单退出。安装版专项中的正常退出曾超时。[安装版专项验收](./DEVELOPMENT_HISTORY.md#windows-native-notification-delivery)

## 待评估方向

退出应用后的系统调度、SSH 和容器项目、日语和韩语以及检索增强生成仍待明确范围和可验收结果。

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
