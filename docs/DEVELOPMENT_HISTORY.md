# Pilot 开发完成记录

按日期记录已经交付的范围、实际验收与证据。当前要做和待补验的工作由路线图维护，面向用户的发布说明收录在版本更新记录。[开发路线图](./PLAN.md) · [版本更新记录](../CHANGELOG.md)

新增记录时，将模块放在对应日期下，写清复验环境与结果，并附提交、CI 或测试入口。有未覆盖的验收时，保留当时的限制并链接路线图以跟进。[开发记录条目模板](./FEATURE_WORKFLOW.md#开发记录条目模板)

[近期交付](#近期交付) · [历史验收](#历史验收) · [旧版完成清单](#旧版完成清单)

## 近期交付

### 2026-12-13

- **聊天顶栏。** 右侧操作组从「更多操作」开始，标签页开关固定在最右侧。工作会话、目标和 Git 分支名复用 IconButton 和 Tooltip，提示在下方显示。Linux Electron 在 1100 × 750、720 × 480 和窄窗 150% 缩放下复验简中、英文、亮暗主题及无目标会话。Tab 顺序与按钮位置一致，Esc 关闭菜单和对话框后焦点返回入口，标签页可在宽窗开合、窄窗返回。[顶栏设计](./DESIGN.md#25-主列顶栏) · [桌面场景](../scripts/windows-ui/scenarios.mjs)

<a name="queue-narrow-window"></a>

- **窄窗待发队列。** [2280ae4](https://github.com/Murmureeee/Pilot/commit/2280ae4) 复用 IconButton，队列内容宽度不足 16rem 时「引导」只显示图标，保留提示和可访问名称。Linux Electron 在 480 × 320 视口将队列固定为 147 CSS 像素，修复前内容宽 159，修复后展开和收起均为 147。复验了拖柄排序、菜单、图片预览和 Esc 返回焦点。[Windows 集成场景](https://github.com/Murmureeee/Pilot/actions/runs/48995262478/job/150698830348)通过，覆盖英文暗色、720 × 480、150% 缩放下的图文队列、撤回、跨工作树、暂停和重启恢复。[Windows 八步检查](https://github.com/Murmureeee/Pilot/actions/runs/48995262478/job/150698830116)通过，Vitest 960 项通过、3 项跳过，冒烟返回 `ok: true`，开发版成功挂载。

### 2026-12-12

<a name="changes-reading-and-export"></a>

- **变更页阅读与导出。** [dabe92c](https://github.com/Murmureeee/Pilot/commit/dabe92c) 按 Codex 实机图调整范围和比较对象、紧凑工具栏与单行文件标题，复用 IconButton、DropdownMenu、DiffLines、Shiki 和 Markdown 预览。支持键盘跳转、全部折叠与展开、换行、自动或固定布局、词级高亮、空白和导入筛选、按文件标记与批注，以及复制整组或单文件 `git apply` 命令。[显示与导出规格](./spec/workbench-tabs.md#差异阅读与导出) · [桌面场景](../scripts/windows-ui/scenarios.mjs)
- **本机验收。** Linux 本地前六步通过，91 个 Vitest 文件共 957 项通过、4 项按环境跳过。隔离 Git 仓库用 `git apply --check --reverse` 核对二进制、新增和重命名补丁，复验过期比较与目录隔离。Electron 复验简中、英文和亮暗主题；1120 × 900 的 794 像素正文自动统一，1340 × 900 的 1014 像素正文自动拆分，720 × 480、150% 缩放下操作组换行。验证同路径两版跳转与 Markdown 内容、上下文、批注、提交选择及 Esc 返回。另验收过滤后原行定位、带比较对象的文件批注加入草稿，以及重启后保留分栏、换行和筛选设置。测试配置、工作树和进程均已清理。
- **Windows 验收。** [运行 48991432883](https://github.com/Murmureeee/Pilot/actions/runs/48991432883) 八步检查通过，Vitest 960 项通过、3 项按环境跳过，冒烟 `ok: true`，开发模式成功挂载。分支与提交比较、切换分支和提交预览、差异批注与外部编辑器行定位均通过。完整桌面套件在 75 项通过后停在聊天队列窄窗检查：英文暗色、720 × 480、150% 缩放下队列横向溢出 9 CSS 像素。该场景此前的拖拽和方向键排序断言已通过，溢出问题[随后修复并复验](#queue-narrow-window)。

<a name="queue-and-questions"></a>

- **输入坞队列与问答。** [44cea3b](https://github.com/Murmureeee/Pilot/commit/44cea3b) 取消常驻入队按钮和重复的步骤栏。目标留在输入框上方，计划在原消息中更新。复用 IconButton、DropdownMenu、Button 和 Textarea，实现快捷键入队、拖柄排序、引导及多题问答。[队列规格](./spec/next-turn-queue.md) · [提问规格](./spec/agent-questions.md)
- **本地验收。** Linux Electron 在 1100 × 750 和 720 × 480（含 150% 缩放）复验简中、英文和亮暗主题。第三条拖到首位、首条拖到末尾后重载保序，Esc 取消不改顺序，方向键连续移动跟随原条目，引导非队首消息保留草稿。另验收图片、撤回、工作树切换、停止和重启；问答覆盖数字选择、空白校验、前后翻题和自填提交。目标场景的验证命令换用 Bash，核对计划原位更新、审批、跨回合证据和重启恢复。本地前六步通过，Vitest 939 项通过、4 项跳过。
- **Windows 验收。** [八步检查](https://github.com/Murmureeee/Pilot/actions/runs/48984836072)通过，冒烟返回 `ok: true`，开发模式挂载正常。桌面场景中会话问答、请求恢复、跨工作树文件引用和目标原位计划通过。切换回 PowerShell 时未等到「Saved」反馈，完整桌面套件中止，尚未执行[队列专项](./PLAN.md#11-会话与工作台改进)。

<a name="chat-live-progress"></a>

- **执行进度和审批。** 首版复用 Button、Popover、Trace 和审批卡，固定目标与本轮步骤（[后续取消固定步骤](#queue-and-questions)）。按 Codex 实窗调整工具摘要图标和本轮变更入口。Linux Electron 实测简中亮色 1100 × 750、暗色 720 × 480（150% 缩放），覆盖目标与步骤并存、命令拒绝、文件允许、打开差异、Esc 返回、英文审批与三档显示切换。审批和提问前后保留草稿与阅读位置，重启后回看结果。Vitest 935 项通过、4 项跳过。[第一版 Windows 八步与 105 项桌面场景](https://github.com/Murmureeee/Pilot/actions/runs/48978210818)通过，后续调整本机前六步与 Windows 冒烟、dev 挂载通过。
- **通知审批。** Windows 勿扰模式下通知中心默认折叠，标题增加展开提示。[安装版验收](https://github.com/Murmureeee/Pilot/actions/runs/48979642924)实际点击正文恢复原会话和审批焦点，再分别点击「拒绝」「本次允许」，核对文件没有写入和成功写入。危险、批量等不适用快捷审批的请求只保留「查看审批」。Linux 隔离 D-Bus 服务收到 Electron 的两枚按钮，模拟触发后核对写入与拒绝结果。[桌面外观待验](./PLAN.md#11-会话与工作台改进)。

<a name="linux-package-coverage-delivery"></a>

- **Linux ARM64 与 Fedora 安装包。** Ubuntu 24.04 的原生 x64、ARM64 runner 分别启动 AppImage 和 `.deb`，验证 AppImage 差分失败后全量下载、替换失败时保留原包、升级重启后恢复草稿。验证 `.deb` 下载、APT 安装与升级、终端和原生目录选择。Fedora 44 x86_64 容器用 DNF 安装与升级 RPM，核对桌面项、终端、应用下载新版、草稿恢复、卸载和重装。两份更新清单的版本、文件列表和 SHA-512 已校验，混入另一架构文件或改动摘要时发布脚本会拒绝。Windows 八步验证和两组桌面场景通过。新版公开后复验两种架构的公开更新源。[规格](./spec/linux-packages.md) · [PR #52](https://github.com/Murmureeee/Pilot/pull/52) · [Linux 包验收](https://github.com/Murmureeee/Pilot/actions/runs/48823974688) · [Windows 验收](https://github.com/Murmureeee/Pilot/actions/runs/48823974729)

### 2026-12-11

<a name="pilot-0280-release"></a>

- **Pilot v0.28.0 正式发布。** 标签指向 `df9b76e`，包含 PR #48 至 #51 的四项改进。发布前修正模型路由测试的焦点等待，以及隐藏浮层阻止 `Ctrl+L` 从设置返回输入坞的问题。Windows 八步验证、两组桌面场景和 Windows、Linux 打包通过。Windows 从公开 v0.27.0 安装包升级到候选版，保留会话、设置和已启用技能。已核对六项发布文件的 SHA-256，安装包的 SHA-512 与两份更新清单一致。Windows x64 安装包未签名。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.28.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/48767223668)
- **公开更新复验。** Linux runner 从公开 v0.27.0 AppImage 经 GitHub HTTPS 升级。差分请求收到 HTTP 501 后回退全量下载，校验 SHA-256 和 SHA-512。原地替换并重启后恢复原会话和草稿。Windows runner 用 pi Desktop 0.1.0 兼容安装夹具验证公开 HTTPS 下载、安装、重启和会话、设置及已启用技能的恢复。两组 Windows 桌面场景再次通过。[公开更新工作流](https://github.com/Murmureeee/Pilot/actions/runs/48769176964)

<a name="new-tab-launcher-delivery"></a>

- **新标签页入口。** 四个入口按「文件、变更、子智能体、终端」排列，复用审查面板的 Button、Tabs 和共用页签定义。Windows 1100 × 750 与 720 × 480 验收覆盖简体中文、英文和亮暗主题。另用 720 × 480、150% 缩放复验两列顺序、Enter 打开四个页签及焦点归属。Linux Electron 在隔离显示中核对单排和两列的 Tab 顺序及四个入口。Linux 格式、类型、Lint、Vitest（934 项通过，4 项跳过）、Knip 和构建通过。Windows 验证流水线和完整桌面场景通过。[规格](./spec/workbench-tabs.md#新标签页) · [PR #51](https://github.com/Murmureeee/Pilot/pull/51) · [Windows 验收](https://github.com/Murmureeee/Pilot/actions/runs/48752304884/attempts/2)

<a name="send-scroll-requests-delivery"></a>

- **发送、滚动与待处理请求。** 首条消息被接收后立即显示。项目信任、工具审批、提问和计划审阅在原回合显示等待及结果，处理入口仍在输入坞。复用 MessageScroller、Trace、ToolTrace 和请求卡。Windows 与 Linux Electron 使用同一会话复验 1100 × 750、720 × 480 和窄窗 150% 缩放，覆盖简体中文亮色、英文暗色、键盘上翻与回到底部、待处理定位、回答校验、差异查看与返回、计划确认与放弃，以及重启恢复。Linux 另复验停止审批和提问后的文字草稿、图片及编辑器焦点。Linux 格式、类型、Lint、Vitest（934 项通过，4 项跳过）、Knip、构建、冒烟和 dev 挂载通过。Windows 验证流水线和完整桌面场景通过。[规格](./spec/conversation-display.md#发送滚动与待处理请求) · [PR #50](https://github.com/Murmureeee/Pilot/pull/50) · [Windows 验收](https://github.com/Murmureeee/Pilot/actions/runs/48733409063/attempts/2)

<a name="goal-and-turn-plan-delivery"></a>

- **目标与单轮计划。** 输入坞顶部显示当前目标和核对数，已完成目标可从匹配的原提案回看。单轮计划从首次生成的位置持续更新。复用 Button、Dialog、Trace 和已有目标证据。Windows 1100 × 750 与 720 × 480 验收覆盖简体中文暗色、英文亮色、键盘开合、暂停、跨回合证据、审批、草稿、重启及原入口焦点。Linux Electron 另复验 150% 暗色窄窗的空格打开与 Esc 返回，以及查找命中原计划。Linux 本地格式、类型、Lint、Vitest（934 项通过，4 项跳过）、Knip、构建与冒烟通过。Windows 构建、冒烟、dev 挂载和完整桌面场景通过。[规格](./spec/plan-acceptance.md) · [PR #49](https://github.com/Murmureeee/Pilot/pull/49) · [Windows 验收](https://github.com/Murmureeee/Pilot/actions/runs/48720485625)

<a name="conversation-display-delivery"></a>

- **对话显示。** 从「设置 → 常规 → 对话」全局选择标准、思考或详细。标准的完成回合收起工具组，保留失败和中断提示。验证结果和文件改动在原回复下打开。复用常规设置行、Select、MessageScroller、Trace 和 ToolTrace。窗口切回对话时，保持历史阅读位置或底部跟随。Windows 1100 × 750 和 720 × 480 复验简体中文设置搜索、键盘切档、草稿、手动开合、查找和重启打开旧会话，另在英文窄窗从各轮回复打开各自的验证结果并返回焦点。Linux Electron 复验 150% 窄窗待审批卡、流式完成、命令退出码与中断、验证输出和文件差异，截图使用简体中文亮色。Linux 本地格式、类型、Lint、Vitest（931 项通过，4 项跳过）、Knip、构建、冒烟和 dev 挂载通过。Windows 冒烟、dev 挂载、核心和集成桌面场景通过，Linux 打包冒烟通过。独立测试配置已清理。[对话显示规格](./spec/conversation-display.md) · [PR #48](https://github.com/Murmureeee/Pilot/pull/48) · [Windows 验收](https://github.com/Murmureeee/Pilot/actions/runs/48709632667) · [Linux 打包验收](https://github.com/Murmureeee/Pilot/actions/runs/48709632634)

### 2026-12-09

<a name="pilot-0270-release"></a>

- **Pilot v0.27.0 正式发布。** 发行标签指向 `7e98efc`。Windows、Linux 打包和两组 Windows 桌面场景通过。首轮候选验收中，Windows 一项会话目标集成测试触及 5 秒超时，同提交重跑通过。核对六项资产的大小与 SHA-256，更新清单中的安装包 SHA-512 与发布资产一致。Windows 候选安装用公开 v0.26.0 安装包作为起点，升级后保留会话、设置和启用的技能。Windows 公开安装包未签名。[发版 PR #46](https://github.com/Murmureeee/Pilot/pull/46) · [正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.27.0) · [发版验收](https://github.com/Murmureeee/Pilot/actions/runs/48229652489)
- **公开更新复验。** Ubuntu 24.04 x64 runner 从公开 v0.26.0 AppImage 经 GitHub HTTPS 升级。差分请求收到 HTTP 501 后回退全量下载，核对 SHA-256 与 SHA-512，原地替换并重启后恢复原会话和草稿。Windows runner 核对公开清单、安装包和 blockmap，用 pi Desktop 0.1.0 兼容安装夹具验证 HTTPS 下载、安装、重启及会话、设置和技能恢复，两组 Windows 桌面场景均通过。[公开更新工作流](https://github.com/Murmureeee/Pilot/actions/runs/48232252179)

<a name="linux-native-desktop-delivery"></a>

- **Linux 原生桌面。** AppImage 与 Debian 包使用 `dev.pilot.app.desktop` 标识，供 Wayland 门户识别。Ubuntu 26.04.1 x86_64、KDE Plasma 6.6.7 Wayland 上，Electron 实例通过 StatusNotifier 注册，在关闭窗口后留驻，从 Plasma 托盘重新打开。在系统对话框确认注册后，Plasma 记录 `Ctrl+Shift+Space`。通过 Plasma 的快捷键动作触发门户激活事件，隐藏的窗口恢复并聚焦输入区。本机预览核对跨源与重定向拦截、截图与错误加入草稿，以及两种语言、两种主题、三组窗口尺寸与缩放的 12 个组合。KDE 原生目录选择框显示繁中标题「選擇工具工作目錄」，系统取消返回空结果。Linux 格式、类型、Lint、Vitest（928 项通过、4 项按环境跳过）、Knip、构建、冒烟和开发挂载通过。测试桌面项、快捷键记录和独立配置已清理。[安装与更新](./guide/install-and-update.md#linux-wayland-全局快捷键) · [打包验收](../scripts/verify-linux-package.sh)
- **实体设备休眠。** 同一 Electron 主进程在 10:41:37 进入深度休眠，10:57:49 收到恢复事件，跨过 10:43 的到期点。唤醒时与唤醒后 160 秒读到同一条「错过」记录，计划顺延至次日 10:43，未创建执行会话。前两轮的窗口调试连接和等待超时影响取证，第三轮直接核对主进程事件及落盘记录。模型端点的独立计数未保留。[实机复验步骤](./spec/background-tasks.md#定时任务与系统唤醒)

<a name="windows-production-signing-preparation"></a>

- **Windows 正式签名准备。** 发布准备和公开升级可要求正式签名，核对安装包、已安装的应用和卸载器的发布者及时间戳。Windows runner 用临时证书复验干净安装与 HTTPS 更新，签名验证通过，并拒绝无签名、发布者不符和缺少时间戳的夹具。测试证书已移除。正式签名待证书及审批权限就绪后复验。[签名政策](./CODE_SIGNING.md) · [PR #42](https://github.com/Murmureeee/Pilot/pull/42) · [Windows 验收](https://github.com/Murmureeee/Pilot/actions/runs/48210891123)

<a name="task-recovery-delivery"></a>

- **任务总览故障入口。** 保存故障类别、原会话和实际工作目录。Ubuntu 26.04.1 x86_64 的实际 Electron 复验了用键盘从认证失败进入原供应商设置、从另一个工作树回到原项目服务行，以及重启后回到仍匹配的未知结果确认卡。进入会话、聚焦卡片、按回车和取消均无新增调用，服务端依次收到工作树 A、B 和明确确认的 A 重试。英文桌面覆盖宽窗和 150% 窄窗暗色。格式、类型、Lint、Vitest（928 项通过、4 项按环境跳过）、Knip、构建、Electron 冒烟和开发挂载通过。[任务总览规格](./spec/background-tasks.md#任务总览) · [桌面场景](../scripts/windows-ui/scenarios.mjs)

<a name="linux-public-update-ci-delivery"></a>

- **Linux 公开升级 CI。** Ubuntu 24.04 x64 runner 从公开 v0.25.0 AppImage 经 GitHub HTTPS 升级到 v0.26.0。核对发布清单的 SHA-256，以及下载包和原地替换后文件的 SHA-256 与 SHA-512。重启后会话转录与草稿均恢复。回环源复验 HTTP 501 后全量下载、替换失败时旧包可用和再次更新，以及 Debian 包管理器的安装、升级、卸载和重装。候选包及公开升级工作流均在 `d568b91` 通过，临时进程、安装包与配置已清理。[PR #43](https://github.com/Murmureeee/Pilot/pull/43) · [候选包验收](https://github.com/Murmureeee/Pilot/actions/runs/48214755018/job/147999831135) · [公开升级复验](https://github.com/Murmureeee/Pilot/actions/runs/48215019462/job/148004134328)

<a name="pilot-0260-release"></a>

- **Pilot v0.26.0 正式发布。** 项目模型 `6bf3b14`、MCP 恢复 `29851ce` 及发版准备 `d25d6a9` 已合入。发行标签指向 `bf46192`。Windows 与 Linux 打包和两组 Windows 桌面场景通过。核对公开标签和三个安装包的下载地址与大小，下载两份更新清单及 Windows blockmap 并校验 SHA-256。Windows 公开 HTTPS 更新及两组桌面复验通过。Ubuntu 26.04.1 x86_64 从公开 v0.25.0 AppImage 原地升级，差分请求收到 HTTP 501 后自动下载全量包，校验 SHA-512 和 SHA-256。重启保留旧会话、草稿和暗色主题，复验模型路由和 MCP 重连、断线后的确认重试。首次更新后的夹具等待供应商设置刷新超时，修正等待条件后从 v0.25.0 完整重跑通过。[项目模型 PR #37](https://github.com/Murmureeee/Pilot/pull/37) · [MCP 与发版 PR #38](https://github.com/Murmureeee/Pilot/pull/38) · [正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.26.0) · [发版验收](https://github.com/Murmureeee/Pilot/actions/runs/48179505333) · [Windows 公开复验](https://github.com/Murmureeee/Pilot/actions/runs/48181757890)

<a name="mcp-recovery-delivery"></a>

- **MCP 连接恢复。** 实际 Linux Electron 中让回环服务收到请求后关闭连接，首轮复现 Chromium 重发同一 JSON-RPC 请求。修复后，服务端只收到工作树 A 的原调用、B 的独立调用和用户确认后的 A 重试。拒绝、重连探测和审批卡容器上的回车均无新增调用。核对重启后未知结果的作用域、认证与配置分类、登录和撤销、错误脱敏。本地格式、类型、Lint、Vitest（924 项通过、4 项按环境跳过）、Knip、构建、冒烟和开发挂载通过。HTTP 工具调用使用 Electron 解析的首选代理路由和已安装的系统信任证书，需要配置最终工具端点。[连接恢复规格](./spec/mcp-install-form.md#连接状态与恢复) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="project-models-delivery"></a>

- **项目默认模型与跨供应商选模。** Linux Electron 在两个本地供应商端点和两个 Git 项目的关联工作树上核对真实请求。覆盖旧会话、全局和项目默认、会话显式覆盖、恢复默认、重启、模型删除及认证失败。项目默认值保存在本机项目设置，定时任务继续使用已保存的显式选择或全局默认。本地格式、类型、Lint、Vitest（911 项通过、4 项按环境跳过）、Knip、构建、Electron 冒烟和开发挂载通过。[项目模型规格](./spec/project-models.md) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="pilot-0250-release"></a>

- **Pilot v0.25.0 正式发布。** 分页搜索 `b15158c`、文件与行号引用 `bfa30ed`、发版准备 `9d8364d` 及草稿和工作树场景修复 `3954b60` 已合入。发行标签指向 `986b849`。候选首轮的 Windows Git 根提交与合并提交测试触发 5 秒超时，同提交重跑后 Windows 和 Linux 打包及两组 Windows 桌面场景全部通过。核对公开标签和三项安装包地址及大小，下载两份更新清单和 Windows blockmap 并校验 SHA-256。Windows 公开 HTTPS 更新及两组桌面场景通过。Ubuntu 26.04.1 x86_64 从公开 v0.24.0 AppImage 原地升级，差分请求收到 HTTP 501 后自动下载全量包，核对 SHA-512 与 SHA-256。重启保留草稿、暗色主题和 Git 状态，复验搜索从 40 条续至 57 条，以及中文路径文件第 7 行引用保留原工作目录。[分页 PR #34](https://github.com/Murmureeee/Pilot/pull/34) · [引用与发版 PR #35](https://github.com/Murmureeee/Pilot/pull/35) · [正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.25.0) · [发版验收](https://github.com/Murmureeee/Pilot/actions/runs/48164593975) · [Windows 公开复验](https://github.com/Murmureeee/Pilot/actions/runs/48167963393)

<a name="file-line-references-delivery"></a>

- **文件与行号引用。** Ubuntu 26.04.1 x86_64 实际 Electron 用两个 Git 工作树复验同名文件的不同内容。用键盘从文件树加入文件，从预览对话框校对相对路径和实际目录后加入所选行。取消后焦点回到原控件。发送前恢复草稿，发送后原引用可定位到对应源码行，重启后保留会话历史及另一工作树的草稿。缩短或删除文件、移除工作树均显示失效原因。合入分页后的本地验收通过，Vitest 907 项通过、4 项按环境跳过。[文件与行规格](./spec/workspace-reading.md#从工作台引用文件或行) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="project-search-pagination-delivery"></a>

- **项目搜索分页。** Ubuntu 26.04.1 x86_64 实际 Electron 双工作树夹具每棵有 5,369 个可见文件。每次检查 5,415 项并匹配 87 条。新标签、文件树和输入坞均按 40、80、87 条呈现。核对排序、去重、中文及空格路径、忽略规则、键盘焦点、取消查询和旧工作树批次拒绝。三轮的首批文件搜索中位数为 177.8 → 162.3 毫秒，输入坞为 257.7 → 189.0 毫秒，打开文件为 47.4 → 31.6 毫秒，搜索 IPC 为 104.9 → 107.5 毫秒。新增的两批在新标签为 18.0、9.2 毫秒，在输入坞为 18.3、14.3 毫秒。文件树单轮为 36.4、33.3 毫秒。Linux 格式、类型、Lint、Vitest（906 项通过、4 项按环境跳过）、Knip、构建、Electron 冒烟和开发挂载通过。[项目搜索分页规格](./spec/workspace-reading.md#项目搜索分页) · [桌面场景](../scripts/verify-windows-ui.mjs)

### 2026-12-08

<a name="pilot-0240-release"></a>

- **Pilot v0.24.0 正式发布。** 验证恢复 `8dee614`、后台命令证据 `df69311` 和发版准备 `842db32` 合入 `main`，标签指向 `7c01d12`。Windows 与 Linux 打包和 Windows 两组桌面场景通过。已核对公开标签、三项公开安装包的下载地址和大小，并下载两份更新清单和 Windows blockmap 校验 SHA-256。Windows 公开 HTTPS 更新及两组桌面场景通过。Ubuntu 26.04.1 x86_64 从公开 v0.23.0 AppImage 原地升级，校验 SHA-512 与 SHA-256。验证自动重启、草稿、主题、Git 索引与工作树状态，以及两个工作树各自的历史输出。A 恢复成功状态和退出码 0，B 保留中断状态和已收到的输出。首次完整下载连接中断，应用通过公开更新源重试成功。[验证恢复 PR #31](https://github.com/Murmureeee/Pilot/pull/31) · [后台证据与发版 PR #32](https://github.com/Murmureeee/Pilot/pull/32) · [正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.24.0) · [发版验收](https://github.com/Murmureeee/Pilot/actions/runs/48096438715) · [Windows 公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/48099201904)

<a name="background-evidence-delivery"></a>

- **后台命令证据。** 实际 Linux Electron 使用两个 Git 工作树执行退出码分别为 0 和 7 的后台命令。重启后从原回复读取各自的命令、退出码、执行目录与输出，核对每条结果只出现一次。由 A 的结果开始新回合，模型夹具收到 A 的原目录和保存输出，原草稿保留，后台命令只执行一次。复验归档、工作树移除、永久删除 A 后 B 仍可读取。旧记录缺少命令或回合标识时仍可查看。Linux 格式、类型、Lint、Vitest（902 项通过、4 项跳过）、Knip、构建、Electron 冒烟和开发挂载通过。[后台任务规格](./spec/background-tasks.md#任务总览) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="verification-output-recovery"></a>

- **验证输出恢复。** v0.22.0 的旧日志显示工作树 A 在第一次启动完成了验证。重启后原记录显示中断、耗时为零且没有输出。旧附件未保存文件系统错误。用两个实际工作树在 v0.22.0 Electron 中复现该画面。受控夹具分别在首批输出后强退、阻塞记录发布和破坏主记录。修复后在 Linux Electron 用同一双工作树夹具找回 A 的退出码和完整输出，B 保留自己的中断状态及已收到的输出。Linux 格式、类型、Lint、Vitest（899 项通过、4 项跳过）、Knip、构建、Electron 冒烟和开发挂载通过。[旧版复验附件](https://github.com/Murmureeee/Pilot/actions/runs/47844954118/artifacts/16071622035) · [恢复规格](./spec/background-tasks.md#验证输出恢复)

<a name="pilot-0230-release"></a>

- **Pilot v0.23.0 正式发布。** 分支与提交比较 `1e3170c`、按需展开 `2bd0b83` 和发版准备 `e57dba6` 合入 `main`，标签指向 `2e14ad0`。Windows 与 Linux 打包和 Windows 两组桌面场景通过。已核对三项公开安装包的下载地址和大小，下载两份更新清单与 blockmap 并对照 SHA-256。Windows 公开 HTTPS 更新及两组桌面场景通过。Ubuntu 26.04.1 x86_64 实测从公开 v0.22.0 AppImage 升级，核对更新包 SHA-512 与 SHA-256、自动重启、草稿和主题恢复、Git 比较和上下文。首次完整下载遇到连接中断，重试后由应用完整下载并安装。[分支与提交 PR #28](https://github.com/Murmureeee/Pilot/pull/28) · [上下文与发版 PR #29](https://github.com/Murmureeee/Pilot/pull/29) · [正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.23.0) · [发版验收](https://github.com/Murmureeee/Pilot/actions/runs/48068867052) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/48071687366)

<a name="git-context-delivery"></a>

- **按需展开 Git 上下文。** 实时、分支和提交差异复用同一行组件。Linux Electron 复验从两端逐批展开和收起、原行号跳转、焦点留在区块内，以及同路径暂存与未暂存的版本隔离和原区块选择。Linux 八项对应检查通过，Vitest 896 项通过、4 项跳过。相同 262 行文件清单的三轮交替测量中位数，首屏为 751.0 → 519.1 毫秒，首份差异为 424.6 → 238.7 毫秒，切入暂存为 49.2 → 27.5 毫秒，回到未提交为 143.6 → 138.6 毫秒。候选版切入 5 文件分支、260 文件提交以及打开首份提交差异分别为 121.8、225.2、132.8 毫秒。基线受本机负载波动影响。打开差异只传区块和省略行数，正文按需读取，未调整既有实时清单刷新机制。[上下文规格](./spec/workbench-tabs.md#展开未改动的行) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="git-comparison-delivery"></a>

- **只读分支与提交比较。** 复用变更与文件页的工具栏、文件列表、目录树和差异行。Ubuntu 26.04.1 x86_64、KDE Wayland 上的实际 Electron 场景复验了双工作树归属、远端跟踪分支与本地基准、根提交、第一父提交、无共同祖先、重命名、删除、二进制、同路径暂存与未暂存，以及索引字节与 Git 状态一致。用同一夹具核对简中亮色 1100 × 750 和 790 × 480、英文暗色 720 × 480（150%）的变更和文件页。Linux 格式化、类型、Lint、Vitest（893 项通过、4 项跳过）、Knip、构建、Electron 冒烟、开发挂载与单实例检查通过。Windows 构建和两组桌面场景通过。[Windows 检查](https://github.com/Murmureeee/Pilot/actions/runs/48064286155)[工作台规格](./spec/workbench-tabs.md#分支与提交比较) · [Git 比较桌面场景](../scripts/verify-windows-ui.mjs)

<a name="workbench-integration-2026-12-08"></a>

- **工作台与样式合并复验。** Tailwind 类名整理通过 Windows 构建与两组桌面检查，合并提交为 `b31e08b`。工作台集成保留共享文件工具栏的两个容器查询类名。首轮 CI 复现了读取 Git 增删统计可能刷新索引的问题，修复提交 `9f806a9` 增加时间戳夹具并保留索引字节一致性断言。修复后本机八步与 PR 检查专项通过，891 项 Vitest 通过、3 项按环境跳过。GitHub Windows 构建与两组桌面检查、Linux AppImage 和 Debian 包冒烟均通过，合并提交为 `3244101`。[Tailwind PR #25](https://github.com/Murmureeee/Pilot/pull/25) · [工作台 PR #26 与改版前后截图](https://github.com/Murmureeee/Pilot/pull/26) · [Windows 检查](https://github.com/Murmureeee/Pilot/actions/runs/48045587815) · [Linux 冒烟](https://github.com/Murmureeee/Pilot/actions/runs/48045588004)

- **变更页视觉对齐。** 对照用户提供的 Codex「未提交」页面，重排分支和范围、增删汇总、紧凑操作组与右侧文件树。正文单组从文件行开始，PR 检查移至工具栏对话框。Windows 八步与审查、导航、PR 检查共 14 个桌面场景通过，891 项 Vitest 通过、3 项按环境跳过。用 790 像素宽的 Pilot 面板截取浅色简中、单文件未提交的夹具，核对工具栏、折叠文件行和右侧目录都显示 +1 / −1。复验 PR 刷新、分支切换、登录失效、缺少 CLI 和关闭后的焦点归还。[工作台规格](./spec/workbench-tabs.md#变更页) · [桌面场景](../scripts/verify-windows-ui.mjs)

- **Windows 开发启动端口。** 本机 Windows 的 TCP 保留范围覆盖 5173，IPv4 和 IPv6 均返回 `EACCES`。Windows 开发服务器默认使用 4173，启动验证改走同一配置。八步验证通过，890 项 Vitest 通过、3 项按环境跳过。另用隔离配置执行 `pnpm dev`，确认渲染层从 `localhost:4173` 挂载并清理本次测试进程。[开发配置](../electron.vite.config.ts) · [启动验证](../scripts/verify-windows.mjs)

- **文件与变更页工具栏。** 文件、Git 变更和任务变更共用页头与文件树开关。Git 文件导航按目录展开，沿用 Seti 图标，已加载差异的文件行显示增删数。Windows 八步通过，890 项 Vitest 通过、3 项按环境跳过。审查、导航和文件页签专项共 17 个场景通过，复验亮暗主题、简中和英文，以及宽窗和 150% 缩放的窄窗。键盘打开目录后可筛选并定位原差异。首轮发现窄窗的范围选择文字被裁切，工具栏换行后复验通过。[工作台规格](./spec/workbench-tabs.md#共用外框) · [桌面场景](../scripts/verify-windows-ui.mjs)

### 2026-12-07

<a name="pilot-0220-release"></a>

- **Pilot v0.22.0 正式发布。** 功能 `372a8a1` 和发版准备 `275d4d7` 随 [PR #24](https://github.com/Murmureeee/Pilot/pull/24) 合入，标签指向 `b5b6cc3`。Windows 两组桌面场景、Windows 和 Linux 打包验收通过。三项安装包、blockmap 和两份更新清单的公开地址与大小均已核对，清单版本和 SHA-256 一致。公开 HTTPS 升级首轮通过，集成场景首轮有一条工作树验证在重启后显示为中断且缺少输出。同提交重跑后两组桌面场景均通过，写盘异常待独立复现。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.22.0) · [发版验收](https://github.com/Murmureeee/Pilot/actions/runs/47842047261) · [首次失败附件](https://github.com/Murmureeee/Pilot/actions/runs/47844954118/artifacts/16071622035) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47844954118)

<a name="backup-migration-delivery"></a>

- **备份与换机迁移。** 沿用存储设置、原生文件选择和恢复预览对话框。Windows 本机八步通过，890 项 Vitest 通过、3 项按环境跳过。两个隔离配置复验格式 1 备份、任务暂停、通知归属、失效工作树、文件标签和取消恢复。按类别迁移复验冲突的保留、替换与跳过、凭据排除、损坏包和原聊天保留。单元与集成测试覆盖分阶段写入失败后的回滚。操作反馈、定时任务模型和文件标签专项通过。[备份与迁移规格](./spec/backup-migration.md) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="pilot-0210-release"></a>

- **Pilot v0.21.0 正式发布。** 功能 `a2166ca`、发版准备 `d11bf92` 和桌面场景调整随 [PR #23](https://github.com/Murmureeee/Pilot/pull/23) 合入，最终检查提交为 `80f0320`，标签指向 `cd70e4c`。修复了人工核对备注的选择器竞争和恢复审查面板的焦点等待。Windows 两组桌面场景、Windows 与 Linux 打包验收通过。已核对三项公开安装包、blockmap、两份更新清单的下载与大小，以及清单版本和 SHA-256。Windows 公开 HTTPS 更新及两组桌面场景通过。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.21.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47829000830) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47831607086)

<a name="worker-worktrees-delivery"></a>

- **并行工作树协作。** 复用工作树分支控件、验证页签、文件预览与合并预览。Windows 本机八步通过，878 项 Vitest 通过、3 项按环境跳过。英文桌面场景复验创建和关联、两个同时待审批会话的独立停止、重启后的备注与证据、合并冲突及移除状态。旧工作树、项目重定位和任务总览专项通过。重定位专项等待审查面板过渡结束后用键盘关闭，避免点击落在过渡期间。[工作会话规格](./spec/worker-worktrees.md) · [桌面场景](../scripts/verify-windows-ui.mjs)


<a name="pilot-0200-release"></a>

- **Pilot v0.20.0 正式发布。** 功能 `69477d9` 和发版准备 `2559d46` 随 [PR #21](https://github.com/Murmureeee/Pilot/pull/21) 合入。首次发版准备发现目标已确认完成时关闭对话框的竞争，经 [PR #22](https://github.com/Murmureeee/Pilot/pull/22) 修复，提交 `a508a48`。两组 Windows 桌面场景与 Windows、Linux 发版验收在 `5c82bbc` 通过，版本标签指向该提交。公开的三项安装包、blockmap 和两份更新清单可下载，清单版本、大小和 SHA-256 一致。Windows 公开 HTTPS 更新及两组桌面场景通过。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.20.0) · [首次发版准备](https://github.com/Murmureeee/Pilot/actions/runs/47800973788) · [最终发版验收](https://github.com/Murmureeee/Pilot/actions/runs/47810650561) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47812536047)

<a name="goal-acceptance-delivery"></a>

- **目标与验收。** 计划修订复用原审阅卡。目标详情复用验证页签和只读差异。Windows 本机八步通过，875 项 Vitest 通过、3 项按环境跳过。英文桌面场景复验修订后拒绝旧版本、保存与暂停、两轮的部分通过和失败、重启沿用中断任务、原验证输出、人工核对及明确完成。计划验收和输入坞回归通过，计划卡复核了宽窄窗口、简中与英文、亮暗主题。真实 Git 临时仓库核对提交哈希和文件差异在重启后归属原回合。[目标规格](./spec/plan-acceptance.md#跨回合目标) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="pilot-0190-release"></a>

- **Pilot v0.19.0 正式发布。** 功能提交 `57248d8` 和发版提交 `f4c3b2e` 随 [PR #20](https://github.com/Murmureeee/Pilot/pull/20) 合入 `main`，标签指向 `cc44bc2`。Windows 构建及两组桌面场景、Linux 包冒烟均通过。发布准备首轮在项目重定位场景关闭审查面板时超时，本机复跑通过，同提交重跑失败任务后发布准备通过。已核对公开标签、三项安装包、Windows blockmap 和两份更新清单，清单的版本、大小和 SHA-256 均一致。Windows 公开 HTTPS 更新及两组桌面场景通过。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.19.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47789781987) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47793066880)

<a name="task-overview-delivery"></a>

- **任务总览。** 复用对话框、项目筛选、审批聚焦、验证结果、终端和定时任务行。Windows 本机八步通过，Vitest 使用两个 worker，866 项通过、3 项按环境跳过。桌面专项复验了两个实际项目的状态筛选、英文界面的键盘路径、简中定时任务的暂停与恢复、指定执行历史、通知去重，以及重启后失败验证和后台命令的原目录、退出码和输出。待处理与审查资源回归通过，临时配置和测试项目已清理。[后台任务规格](./spec/background-tasks.md#任务总览) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="pilot-0180-release"></a>

- **Pilot v0.18.0 正式发布。** 工作台恢复 `b7b183a` 和发版准备 `f2afad9` 随 [PR #18](https://github.com/Murmureeee/Pilot/pull/18) 合入 `main`，标签指向 `dafec37`。Windows 两组桌面场景、Linux 包冒烟与发布打包验收均通过。公开复验前两次分别在关闭审查面板、窄窗 Markdown 重排检查时失败。[PR #19](https://github.com/Murmureeee/Pilot/pull/19) 修正测试交互和布局等待。改后的八步及三个桌面专项通过，Vitest 两 worker 共 857 项通过、3 项按环境跳过。从 `7f7ba45` 按 `expected_version=0.18.0` 重跑，Windows HTTPS 更新和两组桌面场景均通过。已核对公开标签、三项安装包、Windows blockmap 和两份更新清单的下载与大小，以及更新清单的 SHA-256。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.18.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47769351346) · [前两次复验](https://github.com/Murmureeee/Pilot/actions/runs/47770817091) · [最终公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47774407044)

<a name="workbench-restore-delivery"></a>

- **0.18.0 工作台重启恢复。** 复用文件标签、只读预览和 Sonner。Windows 本机八步通过，Vitest 857 项通过、3 项按环境跳过。`--file-tab-context-menu` 在重启后复核主目录和关联工作树的标签顺序、选中项、行号、滚动位置、无效记录、归档和永久删除。关闭缺失文件时验证相邻标签及启动页的键盘焦点。`--project-relocation` 复核路径重定位清理，`--review-resources` 复核文件标签、关联工作树、终端、预览和旧子任务证据。专项均清理了临时配置、项目和 Electron 进程。[工作台规格](./spec/workbench-tabs.md#工作台重启恢复) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="pilot-0170-release"></a>

- **Pilot v0.17.0 正式发布。** 历史渲染优化 `d9a9ef7` 和发版准备 `adc6cf6` 随 [PR #17](https://github.com/Murmureeee/Pilot/pull/17) 合入 `main`，标签指向 `97fe2e3`。Windows 构建、两组桌面场景及 Linux 安装包检查通过。公开更新按 `expected_version=0.17.0` 复验通过。已核对公开标签、三项安装包、Windows blockmap 及两份更新清单的大小和摘要。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.17.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47763365614) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47765087014)

<a name="long-session-performance-delivery"></a>

- **0.17.0 长会话性能。** 复用 MessageScroller 和回合导航，早期行靠近视口或命中查找时按需呈现。Windows x64 在同一份 1,200 条消息夹具中首次打开中位数由 1,205.3 降到 264.1 毫秒，切入由 1,180.1 降到 197.5 毫秒，旧图片打开和解码由 1,137.1 降到 270.4 毫秒。短会话首次打开为 121.4 与 122.2 毫秒。Windows 本机八步通过，Vitest 853 项通过、3 项按环境跳过。计划验收专项在重启后从长会话定位旧消息，复核原任务证据、键盘焦点和分叉边界。导航专项覆盖中英文、亮暗、宽窄布局。基准与场景均已清理测试配置和项目。[实测与规格](./spec/session-performance.md) · [桌面入口](../scripts/verify-windows-ui.mjs)

<a name="pilot-0160-release"></a>

- **Pilot v0.16.0 正式发布。** 安装表单 `497ddfa` 和发版准备 `4a15bb9` 随 [PR #16](https://github.com/Murmureeee/Pilot/pull/16) 合入 `main`，标签指向 `4815b34`。Windows 验证和两组桌面场景、Linux 包冒烟均通过。发布准备验证了 Windows 安装与升级，以及 Linux AppImage 和 Debian 包的启动与更新。公开 HTTPS 更新按 `expected_version=0.16.0` 复验通过，公开标签、四项安装相关资产和两份更新清单的大小与摘要均已核对。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.16.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47757730324) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47759376536)

<a name="mcp-install-form-delivery"></a>

- **0.16.0 MCP 市场安装表单。** 复用 Dialog、Input、Select、Textarea 和 Button。Windows 本机八步通过，Vitest 853 项通过、3 项按环境跳过。市场专项覆盖键盘焦点、字段默认值与校验、连接切换、取消、JSON 往返、加密失败后的重试、默认停用和诊断脱敏。应用重启后核对请求头与环境变量的加密配置，以及已安装列表的凭据脱敏。市场布局检查覆盖简中和英文、亮暗主题、1100 × 750、720 × 480 和 150% 缩放。两个桌面场景均已清理测试进程和配置。[安装规格](./spec/mcp-install-form.md) · [市场场景](../scripts/windows-ui/scenarios.mjs)

- **技能市场 Git 集成测试。** `main` 的 Windows CI 跑到技能安装、修复和更新的多次本地 Git 检出时达到 Vitest 默认的 5 秒上限。该用例单独使用 15 秒超时。本机八步通过，技能市场专项 5 项通过。[失败记录](https://github.com/Murmureeee/Pilot/actions/runs/47748085918/job/146394393025) · [集成用例](../tests/skills-marketplace.test.ts)

- **桌面测试与 CI 优化。** 定时任务场景推进隔离实例的时钟，继续用真实调度器和本地模型夹具验证到点执行。本机同一场景从 59.3 秒缩短到 5.2 秒，重启恢复场景也已通过。根据场景耗时重新分配操作反馈、项目迁移和下一轮队列，原有断言随场景保留。Windows 八步通过，851 项 Vitest 通过、3 项按环境跳过。另用故意失败的隔离窗口核对错误日志和截图，用旧版本清单验证 `expected_version` 在下载安装包前拦截误验。开发挂载验证由系统分配本地端口，复验通过。[工程验证](../AGENTS.md#验证流水线代码改动后按序全绿缺一不可才能宣布完成) · [桌面工作流](../.github/workflows/windows.yml)

- **GitHub Actions 命名。** 工作流显示名采用「Pilot · 用途」，任务显示名采用「平台 · 检查内容」。同步中英文徽章和发布文档。核对了 GitHub main 分支规则，并解析新旧 YAML，确认工作流触发条件、作业 ID、执行步骤和发布参数一致。[桌面与发布](../.github/workflows/windows.yml) · [Linux 包冒烟](../.github/workflows/linux-smoke.yml)

<a name="pilot-0150-release"></a>

- **Pilot v0.15.0 正式发布。** 项目搜索 `2465ce3` 与发行准备 `f127366` 随 [PR #12](https://github.com/Murmureeee/Pilot/pull/12) 合入 `main`，标签指向 `f931943`。PR 最终提交通过 Windows 八步、两组桌面场景和 Linux 安装包冒烟。发布准备通过 Windows 安装、更新及卸载，以及 Linux AppImage 和 Debian 安装包启动与升级。公开复验通过 Windows HTTPS 更新与两组桌面场景，并核对公开最新版本、标签、三项安装包、Windows blockmap 和两份更新清单的下载与大小。更新清单的 SHA-256 与发布资产记录一致。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.15.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47739270330) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47740449560)

<a name="project-search-delivery"></a>

- **0.15.0 项目搜索。** 文件树、`@`、Glob 和 Grep 使用同一套主进程忽略规则。Windows 本机八步通过，Vitest 两 worker 共 851 项通过、3 项按环境跳过。Windows 保留默认开发端口 5173，挂载复验用临时端口 45573，通过后恢复项目配置。`--composer-suggestions` 复验根目录与嵌套规则、中文空格路径反选、空目录、键盘候选和显式打开隐藏文件。`--file-tab-context-menu` 在重启后复验关联工作树和主工作目录的同名候选隔离。两个场景均清理了本次 Electron 进程、临时配置和项目。[搜索规格](./spec/workspace-reading.md#项目发现与忽略规则) · [专项测试](../tests/project-discovery.test.ts)

<a name="pilot-0140-release"></a>

- **Pilot v0.14.0 正式发布。** 通知历史、定时任务的模型与思考档位、Windows 安装版原生通知修复分别由 [PR #9](https://github.com/Murmureeee/Pilot/pull/9)、[PR #10](https://github.com/Murmureeee/Pilot/pull/10) 和 [PR #11](https://github.com/Murmureeee/Pilot/pull/11) 合入 `main`。发行标签指向 `844c089`。Windows 本机八步通过，847 项 Vitest 通过、3 项按环境跳过。Windows 两组桌面场景、新装和卸载、从公开 v0.13.0 升级，以及 Linux AppImage 和 Debian 安装包的启动与升级均通过。核对公开最新版本、标签提交、六项资产和两份更新清单。Windows 公开 HTTPS 更新复验通过。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.14.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47677494060) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47678868945)

<a name="windows-native-notification-delivery"></a>

- **0.14.0 Windows 安装版通知跳转。** 在 Windows Server 2025 的隔离桌面从系统通知中心点击带标记的审批通知。修复前系统收到通知，但点击后原会话没有恢复。修复为安装快捷方式绑定激活器，并为通知正文提供本次通知的标识。复验恢复原窗口、会话与原审批焦点，拒绝后未写入测试文件。专项在交互断言完成后显式退出测试实例，常规退出由安装冒烟验收。最初两次尝试在原生点击后的 Playwright 退出阶段超时，该退出路径仍待验证。Windows 本机八步与通知历史桌面场景通过，847 项 Vitest 通过、3 项按环境跳过。[PR #11](https://github.com/Murmureeee/Pilot/pull/11) · [安装版专项验收](https://github.com/Murmureeee/Pilot/actions/runs/47676723789)

### 2026-12-06

<a name="scheduled-model-delivery"></a>

- **0.14.0 定时任务模型与思考档位。** 定时任务可跟随默认值或保存显式选择，手动、到期及重跑共用配置。Windows 本机八步与 `--scheduled-models` 两个桌面场景通过。回环模型的收包记录确认手动和按时运行使用同一模型与高思考档位，重启重跑沿用配置。移除模型后，编辑面板保留原选择并显示失效提示，运行历史保存失败原因。主进程测试覆盖旧任务、跨供应商、恢复和只读工具。Vitest 两 worker 共 844 项通过、3 项按环境跳过。[后台任务规格](./spec/background-tasks.md#定时任务的模型与思考档位) · [桌面场景](../scripts/windows-ui/scheduled-tasks.mjs)

<a name="notification-history-delivery"></a>

- **0.14.0 通知历史。** 命令面板在「待处理」旁提供按时间查看的历史，支持原会话跳转、重启恢复和归档、删除状态。Windows 本机八步及 `--notification-history` 两个桌面场景通过。系统提示关闭时能用键盘打开并聚焦原审批，重启后保留已处理和完成记录。Vitest 两 worker 共 841 项通过、3 项按环境跳过。安装版的 Windows 系统通知点击单列平台待验。[后台任务规格](./spec/background-tasks.md#通知历史) · [平台待验](./PLAN.md#日用版桌面通知)

<a name="pilot-0130-release"></a>

- **Pilot v0.13.0 正式发布。** 会话导入与项目重定位分别由 [PR #6](https://github.com/Murmureeee/Pilot/pull/6) 和 [PR #7](https://github.com/Murmureeee/Pilot/pull/7) 合入。发行标签指向 `3e88f7e`。首次发布准备在真实 Git 工作树测试达到 5 秒时限，随后 [PR #8](https://github.com/Murmureeee/Pilot/pull/8) 对齐同文件测试时限。复验八步和桌面场景通过，835 项 Vitest 通过、3 项按环境跳过。Windows 新装、卸载、公开旧版升级及 Linux AppImage 和 Debian 安装包启动与升级通过。核对六项公开资产、两份更新清单，并通过公开 HTTPS 更新复验。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.13.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47652731225) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47653976015)

<a name="project-relocation-delivery"></a>

- **0.13.0 项目重定位。** 从失效项目菜单预览新旧目录、会话、草稿、工作树和归属冲突。Windows 本机八步与 `--project-relocation` 三个桌面场景通过。实测含中文和空格的路径、Git 工作树登记、取消与重选、重启后保留会话与草稿 ID、新路径相对引用和重新信任。窄窗复验覆盖 720 × 480（150%），确认后焦点返回新项目。写入失败回滚和旧工作目录检查点保护由专项测试覆盖。原 Git 工作树测试首次在两 worker 下超时，单 worker 全量复验共 835 项通过、3 项按环境跳过。[迁移规格](./spec/session-migration.md#项目重定位) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="session-import-delivery"></a>

- **0.13.0 旧会话导入。** 「存储与诊断」预览 Codex 与 Claude Code 本地文本会话，可按批次和单条设置归属。Windows 本机八步及 `--session-import` 两个场景通过，Vitest 两 worker 共 828 项通过、3 项按环境跳过。桌面在 720 × 480（150%）英文暗色覆盖原生选择取消、项目归属、源修改导致的部分失败、跳过项和打开导入会话。应用重启后能搜索已导入文件内容，重复选择原件与复制件均识别为已导入。专项测试覆盖写入失败回滚、重启和重建索引去重。导入与打开历史未开始模型回合。[迁移规格](./spec/session-migration.md#导入旧会话) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="pilot-0120-release"></a>

- **Pilot v0.12.0 正式发布。** 计划验收随 [PR #5](https://github.com/Murmureeee/Pilot/pull/5) 合入 `main`，标签指向 `cd945e5`。Windows 本机八步验证通过，814 项 Vitest 通过、3 项按环境跳过。发布准备通过 Windows 两组桌面场景、新装、卸载和从公开 `v0.11.0` 升级，及 Linux AppImage 和 Debian 包的启动与升级。两份更新清单、六项公开资产和 Windows HTTPS 更新复验均通过。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.12.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47640884997) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47641996868)

<a name="plan-acceptance-delivery"></a>

- **0.12.0 计划验收。** 确认计划时保存编辑后的条件，从执行任务的原消息查看对应验证输出与历史差异。复用 ComposerRequestCard、Trace、验证页签和只读差异组件。Windows 本机八步、`--plan-acceptance` 和 `--composer-workbench` 通过，Vitest 两 worker 共 814 项通过、3 项按环境跳过。专项断言一项通过、一项失败且退出码为 7、后续同类型检查的归属和重载后的历史差异。复核 1100 × 750 英文亮色、720 × 480（150%）暗色、键盘打开和 Escape 返回。主进程测试覆盖中断恢复后的任务 ID 和跨工作目录证据隔离。[计划验收规格](./spec/plan-acceptance.md) · [桌面场景](../scripts/verify-windows-ui.mjs)

<a name="pilot-0110-release"></a>

- **Pilot v0.11.0 正式发布。** 下一轮发送随 [PR #3](https://github.com/Murmureeee/Pilot/pull/3) 合入 `main`，标签指向 `498feba`。Windows 本机八步验证通过，808 项 Vitest 通过、3 项按环境跳过。发布准备通过 Windows 两组桌面场景、新装与卸载、临时签名的 HTTPS 更新和从公开 `v0.10.0` 升级，以及 Linux AppImage 和 Debian 包的启动与升级。核对两份更新清单和六项公开资产。公开复验前两次在差异批注场景打开对话框时超时，随后通过 [PR #4](https://github.com/Murmureeee/Pilot/pull/4) 修正等待条件，并在两台 runner 上并行执行完整桌面场景。复验提交为 `464141b`。公开 HTTPS 更新、安装包校验和桌面两组场景均通过。两个已合并分支均已在本地和远端删除。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.11.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47632797590) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47637547380)

<a name="next-turn-queue-delivery"></a>

- **0.11.0 下一轮发送输入坞。** 复用 IconButton、Collapsible、ImageAttachments 和项目配置对话框，可查看、撤回和继续原聊天的待发消息。Windows 本机八步、`--next-turn-queue` 三个场景和 `--composer-workbench` 通过。桌面专项在 1100 × 750 简中亮色和 720 × 480（150%）英文暗色下验证键盘入队、展开与撤回，另外复验插话与待发回合归属、工作树隔离、重载、草稿与图片、停止和应用重启。Vitest 两 worker 共 808 项通过、3 项按环境跳过，其中主进程新增覆盖模型图像能力、待审阅计划和信任变更。[输入坞设计](./DESIGN.md#28-输入坞) · [桌面场景](../scripts/verify-windows-ui.mjs) · [主进程验收](#next-turn-queue-host)

<a name="next-turn-queue-host"></a>

- **0.11.0 下一轮发送主进程。** 会话分别保存待发内容、图片与提交回执，正常结算后自动启动队首。启动前重验工作目录、引用、模型、待审阅计划和项目信任。主进程专项覆盖插话、顺序、撤回竞态、运行容量、停止、失败、重启和写入失败，备份测试覆盖队列图片恢复和删除清理。Windows 本机八步验证、`--composer-workbench` 和 `--operation-feedback` 通过。Vitest 两 worker 共 805 项通过、3 项按环境跳过。[待发队列规格](./spec/next-turn-queue.md) · [主进程测试](../tests/next-turn-host.test.ts)

<a name="pilot-0100-release"></a>

- **Pilot v0.10.0 正式发布。** 标签页工作台随 [PR #2](https://github.com/Murmureeee/Pilot/pull/2) 合入 `main`，发布标签指向 `9b24a35`。Windows 本机八步验证通过，790 项 Vitest 通过、3 项按环境跳过。发布 CI 通过 Windows 两组桌面场景、新装和卸载、临时签名的 HTTPS 更新、从公开 `v0.9.0` 覆盖升级，以及 Linux AppImage 和 Debian 安装包启动与升级。发布后核对了公开最新版本、标签提交和六项发行资产。Windows 通过公开 HTTPS 更新源验收。工作台开发分支已在本地和远端删除。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.10.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47606775959) · [公开更新复验](https://github.com/Murmureeee/Pilot/actions/runs/47608171051)

- **0.10.0 文件标签的 GitHub 链接兼容。** Windows 上用真实 NTFS 8.3 临时路径复现 PR 检查中的失败。Git 返回工作树的完整路径，生成链接时改用同样规范化的文件路径判断归属。在相同短路径和与 CI 同版的 Git for Windows 下，工作区测试 5 项通过。Windows 八步验证与文件标签菜单专项通过，Vitest 单 worker 共 790 项通过、3 项按环境跳过。[首次 PR 检查](https://github.com/Murmureeee/Pilot/actions/runs/47602457303) · [文件标签桌面场景](../scripts/verify-windows-ui.mjs)

- **0.10.0 文件树筛选与定位。** 筛选使用可折叠的目录层级。筛选框旁的定位按钮复用 IconButton，在筛选结果包含当前文件时保留条件，否则清除筛选。目标行滚入视野并获得焦点，已加载目录缺少对应条目时刷新目录。Windows 八步验证和 `--review-resources` 通过，覆盖 1100 × 750、720 × 480（150% 缩放）、亮暗主题、简中鼠标提示及点击、英文键盘焦点、新建文件定位和工作树隔离。审查资源场景一次在终端可见性检查超时，同一构建重跑通过。Vitest 单 worker 共 790 项通过、3 项按环境跳过。[文件树设计](./DESIGN.md#文件引用) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **0.10.0 文件路径浮层交互修正。** 路径段共用一个 Popover，可直接切换到相邻路径段。文件树标出所点目录或当前文件，条目加载后只滚动一次以将其带入视野。页签关闭图标使用共享 Button 和可访问名称，悬停由按钮样式反馈。Windows 八步验证、`--subtasks` 和 `--navigation-workbench` 通过，复核相邻段连续点击、长文件和目录清单定位、窄窗省略号、Escape 焦点归还，以及关闭页签图标的悬停。Vitest 单 worker 共 790 项通过、3 项按环境跳过。[文件页设计](./DESIGN.md#文件引用) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **0.10.0 文件路径显示修正。** 文件页头用纯文字和 `/` 显示路径，路径栏按可用宽度显示完整的目录段。空间不足时把前部目录收进「…」，保留可点击的目录入口和文件名。Windows 八步验证及 `--subtasks` 通过。在 880 × 580 复核完整路径及分隔符，在 720 × 480（150% 缩放）复核折叠目录、键盘打开、Escape 归还焦点与恢复宽度。Vitest 单 worker 共 790 项通过、3 项按环境跳过。[文件页设计](./DESIGN.md#文件引用) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **0.10.0 文件路径导航。** 文件页的路径段通过 Popover 打开目录浏览，复用右侧文件树的分支与当前文件样式。中间路径可横向滚动，隐藏滚动条以维持页头高度和文件阅读位置。Windows 的 `--subtasks` 和 `--review-resources` 通过。在 1100 × 750 与 720 × 480（150% 缩放）复核根目录、展开目录段、当前文件不可重复选择、新文件打开、已有标签复用、Escape 归还焦点与窄窗浮层位置。八步验证通过，Vitest 单 worker 共 790 项通过、3 项按环境跳过。[文件页设计](./DESIGN.md#文件引用) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **0.10.0 文件标签右键菜单。** 顶部标签复用 ContextMenu，支持鼠标右键、菜单键和 Shift+F10。文件菜单提供固定到侧边栏、编辑器选择、GitHub、另存、复制路径和文本、在文件管理器显示，以及四种关闭范围。Windows 的 `--file-tab-context-menu` 和 `--review-resources` 通过。专项在 1100 × 750 和 720 × 480（150% 缩放）的英文窗口复验鼠标与键盘、未选中标签的操作对象、原生剪贴板、另存取消与成功、菜单收起焦点和批量关闭。外部打开与另存对话框使用主进程夹具。重启后复验固定文件按工作目录恢复，以及文件已删除时仍可取消固定。Windows 八步验证通过，Vitest 单 worker 共 790 项通过、3 项按环境跳过。[工作台规格](./spec/workbench-tabs.md#标签栏和文件) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **0.10.0 文件页工具栏与快捷键设置。** 文件页使用左侧路径胶囊和右侧圆角操作，文件树开关固定在最右端。共享 IconButton 的悬停与焦点提示显示当前按键。快捷键页复用 SettingsGroup、Dialog、Select 和 InputGroup，可搜索应用动作、录入多个快捷键、解除绑定和恢复默认值。Windows 导航场景录入新组合，核对旧键停用、提示和实际按键一起更新、冲突不可保存、Escape 取消及恢复默认。审查资源场景复核文件工具栏顺序、文件树的状态提示、终端快捷键及工作树隔离。设置场景和 Windows 八步验证通过，覆盖亮暗主题、1100 × 750、720 × 480、150% 缩放及三种界面语言的设置导航。Vitest 单 worker 共 784 项通过、3 项按环境跳过。[键盘设计](./DESIGN.md#6-键盘) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **0.10.0 彩色文件图标与文件树选中状态。** 文件标签、目录树、搜索和 `@` 文件候选共用 VS Code 的 Seti 图标及内置语言映射，按完整文件名和扩展名匹配。构建输出包含 37,284 字节的字体和两份许可证声明。展开目录用箭头和文件夹图标表示，选中底色只留在当前文件行。Windows 的 `--subtasks`、`--composer-suggestions` 和 `--navigation-workbench` 均通过。复核 Seti 字体实际加载、亮暗配色、`css.d.ts`、`tsconfig.json`、`.gitignore`、Dockerfile、Rust 和未知类型。打开两个目录后移开指针和焦点，并切换当前文件，核对仅该文件行保留底色。复验覆盖 1100 × 750、720 × 480、150% 缩放、简中及英文。八步验证通过，Vitest 单 worker 共 784 项通过、3 项按环境跳过。[工作台规格](./spec/workbench-tabs.md#标签栏和文件) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **0.10.0 工作台 Markdown 视图。** `.md` 和 `.markdown` 文件复用 DropdownMenu、CodeBlock 和 Streamdown，支持源码、预览及并排显示。Windows Electron 在 1100 × 750 和 720 × 480（150% 缩放）验证左右及上下布局、两区独立滚动、键盘切换和焦点归还。复验暗色英文、亮色简中、标题、表格、代码块、相对文件链接、预览定位到源码行，以及各文件标签和会话分别恢复视图。导航、审查资源和子智能体场景全部通过。子智能体的缺失文件用例在按下证据入口前等待面板归还焦点，复跑通过。八步验证通过，Vitest 以单 worker 运行，72 个文件共 784 项通过、3 项按环境跳过。[标签页工作台规格](./spec/workbench-tabs.md#标签栏和文件) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

### 2026-12-05

- **0.10.0 标签页工作台文件预览修正。** 文件树、搜索结果和文件页签复用输入坞的文件类型图标。只读预览复用 Pilot 的 Shiki 语法与亮暗主题，未知语法和超过高亮阈值的文本使用纯文本。顶部「+」打开新标签页并聚焦文件搜索，`Esc` 清空搜索并归还焦点。Windows 的 `--navigation-workbench`、`--review-resources` 和 `--subtasks` 均通过，复核 1100 × 750、720 × 480、150% 缩放、亮暗主题、简中与英文、文件行定位、会话与工作树隔离和键盘焦点。审查资源场景按面板的打开状态和布局就绪状态等待过渡后复跑通过。八步验证通过，Vitest 默认并行时 Git 与市场测试超时，使用 `VITEST_MAX_WORKERS=1` 复跑后 72 个文件共 784 项通过、3 项按环境跳过。Electron 冒烟、开发版挂载和单实例恢复通过，测试进程与临时目录已清理。[标签页工作台规格](./spec/workbench-tabs.md) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

<a name="workbench-tabs-acceptance"></a>

- **0.10.0 标签页工作台版本验收。** Windows 在同一项目的两个工作树中打开相同相对路径的文件。第二个工作树的子智能体证据和对话引用复用 `result.txt:1` 文件标签，差异批注加入原草稿。第一个工作树保留自己的文件内容和空草稿，返回第二个工作树后恢复已展开差异及草稿。在界面中暂存、预览与确认提交，核对只有第二个工作树的 HEAD 前进，再复验测试工作树的合并和移除。`--worktrees`、`--review-workbench`、`--navigation-workbench` 和 `--subtasks` 均通过。相关场景覆盖 1100 × 750、720 × 480、150% 缩放、亮暗主题、简中与英文和键盘焦点。Windows 八步验证通过，Vitest 以 `VITEST_MAX_WORKERS=1` 运行，72 个测试文件共 784 项通过、3 项按环境跳过。[桌面场景入口](../scripts/verify-windows-ui.mjs)
- **Linux 工作台复验。** 在 Debian 12 x64 容器从 `2fc797a` 安装锁定依赖并构建，使用 Electron 45.3.3、Xvfb 和 Openbox 运行 `verifyLayouts` 与 `verifySubagentHistory`。复核 1100 × 750、720 × 480、150% 缩放、亮暗主题、简中与英文，以及标签键盘操作、旧子任务回看、返回焦点和会话隔离。容器内以非特权用户使用 `--no-sandbox` 启动。原生 Linux 桌面集成留待对应环境复验。Windows 和 Linux 的测试进程及临时配置已清理。[标签页工作台规格](./spec/workbench-tabs.md#验收)

<a name="workbench-tabs-subagents-delivery"></a>

- **0.10.0 标签页工作台第四批。** 子智能体页复用 Button、IconButton、Collapsible 和已有工具轨迹，同一标签内呈现活跃和已结束列表及任务详情。Windows Electron 的 `--subtasks` 复核详情打开时任务从活跃转入已结束、失败和停止状态、模型、耗时、步骤、复制结论及证据打开文件行。用 12 条已结束记录在 720 × 480、150% 缩放的暗色英文窗口复核最近 10 条、展开更多、旧记录缺字段、状态色和返回时的滚动与焦点。另复核切到空会话后回到原会话恢复详情。导航与审查资源专项通过，审查资源首次在工作树模型夹具超时，同一构建复跑通过。测试进程和临时配置已清理。八步验证通过，Electron 冒烟、开发版挂载和单实例恢复通过。Vitest 在默认并行设置下两次出现既有 Git 或市场测试超时，限制为 4 个 worker 后 Git 测试仍超时。Git 相关测试单独运行 3 项通过，整套以 `VITEST_MAX_WORKERS=1` 运行，72 个测试文件共 784 项通过、3 项按环境跳过。[子智能体设计](./DESIGN.md#子智能体) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

<a name="workbench-tabs-changes-delivery"></a>

- **0.10.0 标签页工作台第三批。** 变更页复用 Select、ResourceRow、DiffLines 和现有确认对话框。范围在工具栏左侧，操作在右侧。多个文件差异可原位展开，右侧文件目录按正文顺序定位。Windows Electron 的 `--review-workbench` 复核同路径的暂存和未暂存差异同时展开、范围切换、宽窄目录、差异行打开文件及返回后恢复位置，以及批注、暂存范围、提交预览、外部编辑器、检查点取消、分支和 PR 检查。`--navigation-workbench` 复核普通目录原位差异和撤销取消。`--review-resources` 重跑通过，覆盖独立工作树和文件页签。相关界面及对话框覆盖 1100 × 750 与 720 × 480、100% 与 150% 缩放、简中和英文、亮暗主题。八步验证通过，72 个 Vitest 测试文件共 784 项通过、3 项按环境跳过。Electron 冒烟、开发版挂载和单实例恢复通过。[变更页设计](./DESIGN.md#变更与发布) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

<a name="workbench-tabs-files-delivery"></a>

- **0.10.0 标签页工作台第二批。** 目录树、搜索、聊天引用和子任务证据统一打开独立文件页签。右侧目录树复用 Collapsible、Button 和 InputGroup，文件操作使用 DropdownMenu 和 Dialog。Windows Electron 的 `--review-resources`、`--review-workbench`、`--navigation-workbench` 和 `--subtasks` 场景通过。文件预览验收覆盖 1100 × 750 与 720 × 480、100% 和 150% 缩放、简中与英文、亮暗主题。复核右侧目录树与窄面板切换、筛选、同名文件区分、独立滚动、引用行标记、手动定位行的取消与确认、焦点归还，以及缺失重试、空文件、二进制和超限状态。两个工作树使用相同相对路径和不同内容复核标签恢复，并验证配置的外部编辑器收到对应行号。八步验证通过，72 个 Vitest 测试文件共 783 项通过、3 项按环境跳过。Electron 冒烟、开发版挂载和单实例恢复通过，验证进程和临时配置已清理。[文件页设计](./DESIGN.md#文件引用) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

<a name="workbench-tabs-launcher-delivery"></a>

- **0.10.0 标签页工作台第一批。** 共用标签栏和启动页复用 Radix Tabs、DropdownMenu 和 Pilot 的 Button、IconButton、InputGroup。「打开文件」可搜索当前工作目录中的文件和目录，也可将本机 URL 交给预览。四个入口依次为文件、子智能体、变更和终端。Windows Electron 的 `--navigation-workbench`、`--review-resources` 和 `--review-workbench` 场景通过，覆盖 1100 × 750、720 × 480、150% 缩放、亮暗主题及简中和英文，并核对全宽与收起、标签溢出、方向键循环、`Delete` 相邻关闭、`Esc` 取消与焦点归还、本机 URL、PowerShell 和 Git Bash 终端，以及子智能体证据入口。两个工作树使用同名异内容文件复核了会话和工作目录隔离及标签顺序恢复。八步验证通过，72 个 Vitest 测试文件共 783 项通过、3 项按环境跳过。[工作台设计](./DESIGN.md#210-审查面板) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

<a name="pilot-090-release"></a>

- **Pilot v0.9.0 正式发布。** 发布提交 `1be91d3` 包含侧栏分组、排序、项目菜单和无项目新聊天。Windows 本机八步验证通过，783 项 Vitest 通过、3 项按环境跳过。提示卡位置测试在同一帧读取标题和定位点的尺寸。发布 CI 通过 Windows 两组桌面场景、新装、签名 HTTPS 更新、卸载及从公开 `v0.8.2` 覆盖升级。Linux AppImage 和 Debian 安装包通过启动与升级验收。发布后核对了公开最新版本、标签提交、三个安装包的下载入口与大小，以及两份更新清单和 Windows blockmap 的 SHA-256。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.9.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47508152735)

- **导航栏快捷入口。** 左侧应用导航空白处复用 Radix ContextMenu，通过勾选项显示或隐藏扩展市场。显示开关从外观设置和设置搜索移出，沿用既有本机显示偏好。Windows 市场专项复核了右键隐藏、重启后从设置打开市场、`Shift+F10` 恢复快捷入口与焦点返回。市场布局回归覆盖 1100 × 750、720 × 480、150% 缩放、亮暗主题与中英文。八步验证通过，783 项 Vitest 通过、3 项按环境跳过。[扩展市场设计](./DESIGN.md#2122-扩展发现预览和本机管理)

- **思考强度滑杆。** 沿用 Radix Slider，将填充和刻度对齐到滑块的移动范围。使用 Windows Electron 核对亮色 1100 × 750、暗色 720 × 480 和 150% 缩放下的五个档位，以及 Home 和 Esc 焦点回退。八步验证通过。[模型弹层设计](./DESIGN.md#28-输入坞)

- **侧栏横向溢出与操作显示。** 列表的单列网格跟随侧栏可用宽度，长聊天标题在行内截断，悬停时取消置顶和归档按钮留在可见范围内。分区标题区分鼠标点击后的焦点与键盘焦点，点击后移开鼠标即隐藏操作。复用 Radix Collapsible 和 IconButton。Windows 在亮色英文 1100 × 750 窗口用原长标题复现并复验 262px、220px 侧栏，导航专项在暗色英文同尺寸复核行尾按钮、三个分区的鼠标展开与收起、Tab、Shift+Tab、空格和菜单操作。导航布局回归覆盖 720 × 480、150% 缩放、亮暗主题与中英文。八步验证通过，783 项 Vitest 通过、3 项按环境跳过，测试进程与临时配置已清理。[侧栏设计](./DESIGN.md#24-侧栏) · [验收规格](./spec/sidebar-chat-organization.md#验收)

- **侧栏分区视觉。** 沿用 Radix Collapsible、IconButton 和 Lucide。分区标题保持透明，折叠前后保留 12px 的分区间距，行首图标调整为 14px，箭头随开合旋转。Windows 在亮色简中 1100 × 750 窗口逐一核对三个分区的展开和收起截图，导航专项在暗色英文同尺寸复核了标题背景、间距、图标尺寸、鼠标、Tab、Enter、空格、折叠恢复和减少动态效果。导航布局回归覆盖 720 × 480、150% 缩放、亮暗主题与中英文。八步验证通过，783 项 Vitest 通过、3 项按环境跳过，测试进程与临时配置已清理。[侧栏设计](./DESIGN.md#24-侧栏) · [验收规格](./spec/sidebar-chat-organization.md#验收)

- **会话运行提示。** 共享 Trace 的等待提示、流式思考和工具标题使用次级文字色，侧栏沿用 Lucide 加载图标并使用同一颜色。Windows 在 1100 × 750 的亮色简中窗口截图复核「正在思考…」与侧栏转圈，在暗色英文窗口验证两处的动画及减少动态效果设置。导航和待处理桌面场景通过，导航场景首次在既有快捷键提示处超时，重跑通过。八步验证通过，783 项 Vitest 通过、3 项按环境跳过，测试进程和临时配置已清理。[状态模型](./DESIGN.md#3-状态模型) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

<a name="sidebar-project-actions-delivery"></a>

- **项目菜单与侧栏拖拽。** 项目右键和「更多」复用 Radix 菜单及 Pilot 对话框。置顶的项目和聊天补上类型图标，整理和排序菜单补齐操作图标。沿用 Chromium 原生拖拽，最近更新模式有拖动反馈，手动模式支持同列表改序。Windows 导航专项在 1100 × 750、暗色英文下复核两种拖动、右键及更多菜单、Esc 取消、改名重载、批量归档与恢复，以及移除后从最近继续原聊天和重新打开项目。导航回归覆盖简中、英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放。操作反馈专项通过，八步验证通过，783 项 Vitest 通过、3 项按环境跳过，测试进程和临时配置已清理。[侧栏规格](./spec/sidebar-chat-organization.md) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **侧栏分区折叠。** 置顶、项目和最近复用 Collapsible、Button、IconButton 与 DropdownMenu。Windows 导航专项在 1100 × 750 暗色英文核对悬停与焦点显示、标题行点击、收起箭头常驻、Tab、空格、Enter、重载保留折叠状态，以及空分区隐藏后的无项目新聊天入口。导航回归覆盖亮暗主题、简中和英文、1100 × 750 与 720 × 480，以及窄窗 150% 缩放下的焦点返回。八步验证通过，780 项 Vitest 通过、3 项按环境跳过，测试进程及临时配置已清理。[分区设计](./DESIGN.md#24-侧栏) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

<a name="sidebar-chat-organization-delivery"></a>

- **侧栏整理与新聊天。** 复用 Pilot 的 Button、IconButton、DropdownMenu、项目行和聊天行。Windows 导航专项在 1100 × 750 暗色英文下核对项目与聊天置顶、项目聊天从最近打开、分组与合并、菜单上移或下移、拖拽、重载后的顺序、归档设置跳转，以及项目和无项目新聊天的键盘焦点。导航回归覆盖 1100 × 750 和 720 × 480、亮暗主题、简中和英文，以及窄窗 150% 缩放下的返回与聚焦。主进程测试验证无项目聊天首发和重启、默认运行目录以及已有项目草稿保留。八步验证通过，780 项 Vitest 通过、3 项按环境跳过。桌面测试进程和临时配置已清理。[功能规格](./spec/sidebar-chat-organization.md) · [桌面场景入口](../scripts/verify-windows-ui.mjs)

- **侧栏归档入口。** 聊天归档后移出侧栏，归档会话在「设置 → 已归档的聊天」中管理。Windows Electron 验证了窄窗下用键盘归档、焦点回到侧栏开关、在设置中搜索并恢复，以及恢复后重新出现在项目列表。八步验证通过，768 项 Vitest 通过，3 项按环境跳过。[侧栏设计](./DESIGN.md#24-侧栏) · [验收入口](./spec/operation-feedback.md#实现与记录)

- **操作反馈悬浮布局。** 共用 Sonner 的短时操作提示改为顶部居中的紧凑卡片。位置按主列、覆盖式面板和对话框选择，提示出现时聊天视口位置保持稳定。Windows Electron 复核了亮暗主题、1100 × 750 与 720 × 480、窄窗侧栏与审查面板切换、工作树对话框内的键盘关闭及设置导出。八步验证通过，768 项 Vitest 通过，3 项按环境跳过。[位置规则](./DESIGN.md#57-短时操作反馈) · [场景入口](./spec/operation-feedback.md#实现与记录)

<a name="pilot-082-release"></a>

- **Pilot v0.8.2 正式发布。** 发布提交 `1c513c9` 包含 Sonner 操作反馈、设置项定位和中文使用指南。Windows 两组桌面场景、新装、HTTPS 更新、卸载及从公开 `v0.8.1` 覆盖升级均通过，Linux AppImage 和 Debian 安装包通过启动与升级验收。发布后核对了最新版本和标签提交、三个安装包的公开下载入口与大小，以及两份更新清单和 Windows blockmap 的 SHA-256。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.8.2) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47487376694)

- **短时操作反馈。** 聊天、设置、扩展与工作树共用 Sonner 提示条，沿用 Pilot 的主题色、Lucide 图标和对话框布局。Windows Electron 从原入口验收了聊天 Markdown 导出、代码复制、全文复制、归档、恢复、最近项目移除、诊断与备份导出，并复核 1100 × 750 与 720 × 480、亮暗主题、单条提示与重复合并、错误详情、取消导出、4 秒消失、键盘关闭及焦点归还。设置、审查和集成场景覆盖模型角色保存、技能安装、MCP 配置、终端复制、Git 切换与推送、工作树操作及对话框内关闭提示。八步验证通过，768 项 Vitest 通过，3 项按环境跳过。整套桌面测试复跑在计划模式的模型选择焦点断言超时，同一场景单独运行通过。[设计规范](./DESIGN.md#57-短时操作反馈) · [盘点与验收](./spec/operation-feedback.md)

<a name="settings-location-delivery"></a>

- **设置项定位。** 设置侧栏和命令面板复用统一索引及现有 Input、Button 和 Select 控件。选择设置项后滚动、聚焦，折叠区按需展开。分区命中和控件不可用时回到页头。Windows 与 Linux Electron 验证了简中、繁中、英文共 12 组界面组合，覆盖亮暗主题、1100 × 750、720 × 480 下 150% 缩放、键盘选择与返回、空结果、折叠区和页头回退。Linux 有 765 项 Vitest 通过、4 项按环境跳过。Windows 八步验证通过，两组桌面场景通过。Windows 单测在一次并行运行中出现超时与时序断言失败，独立复跑通过。[设置设计](./DESIGN.md#212-设置视图) · [Windows 八步验证](https://github.com/Murmureeee/Pilot/actions/runs/47389774828/job/145239701282) · [核心桌面场景](https://github.com/Murmureeee/Pilot/actions/runs/47388839320/job/145236398254) · [集成桌面场景](https://github.com/Murmureeee/Pilot/actions/runs/47388839320/job/145236398162)

- **中文用户手册。** 从手册目录可进入审批与审查、技能与 MCP 两篇专题。在 Linux Electron 简体中文界面使用隔离的 Git 项目、本地模型夹具和 stdio 服务，实测键盘允许与拒绝写入、从原回复查看差异、暂存并提交选中文件、运行验证并回看退出码，以及导入、启用和引用技能、连接 MCP 并在审批后收到工具结果。核对了两篇指南的导航、控件名称和相对链接，测试进程及临时目录已清理。[审批与审查](./guide/approval-and-review.md) · [技能与 MCP](./guide/skills-and-mcp.md) · [审批验收场景](../scripts/windows-ui/scenarios.mjs#L270)

### 2026-12-04

- **Pilot v0.8.1 正式发布。** 发布提交 `91c34ce` 包含主题颜色统一和聊天文件链接。Windows 两组桌面场景及从公开 `v0.8.0` 覆盖升级均通过，Linux AppImage 和 Debian 安装包通过启动与升级验收。发布后核对了 GitHub 最新版本及标签提交，并从公开更新源下载两份更新清单和 Windows blockmap 校验 SHA-256。三个公开安装包的下载入口均可访问。安装版的原生通知跳转未在本轮发布验收覆盖。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.8.1) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47356717039) · [发布提交](https://github.com/Murmureeee/Pilot/commit/91c34ce90dce1f840fdd1e854c547655781ad23a)

- **工作台状态颜色与对话文件链接。** 统一侧栏、聊天、输入坞、审查、终端和设置的运行、成功、待处理及失败颜色，并对齐窗口启动底色、窗控和主题。用户消息与助手回复中的文件路径沿用现有工作区引用组件和文件预览，可按行号打开。Windows Electron 实测 1100 × 750 亮色简中和 720 × 480 暗色英文（150% 缩放），核对侧栏与聊天运行色、鼠标和键盘打开文件行，以及代码块的显示。审批、审查与设置场景通过。八步验证通过，768 项 Vitest 通过，3 项按环境跳过。[状态色提交](https://github.com/Murmureeee/Pilot/commit/099ed985d50c11a3bc9357ab558f189229d4bbed) · [对话文件链接提交](https://github.com/Murmureeee/Pilot/commit/c5a3cae1ec7f1e0d4065aa25d882c8c9de605b6d)

- **Pilot v0.8.1 发布草稿验收。** 草稿阶段基于 `c3ce64e` 核对三个安装包、Windows blockmap 和两份更新清单。Windows 通过两个桌面测试分片、干净安装、从 `0.1.0` 的签名 HTTPS 更新，以及从公开 `0.8.0` 到 `0.8.1` 的覆盖升级。升级后核对原会话、设置和启用技能，并在原会话继续了一轮。Linux 两种安装包通过启动和更新验收。[候选提交](https://github.com/Murmureeee/Pilot/commit/c3ce64e2261acea0a63678e3967210e6bc549832) · [草稿验收](https://github.com/Murmureeee/Pilot/actions/runs/47346070616)

- **真实项目验收与中文入门。** 在 Windows 上用 Pilot 的隔离 Git 副本和本地 Qwen3 4B 复现命令预览回归，核对只读计划、单文件写入审批和测试命令的会话前缀授权。模型修复后，验证从退出码 1 变为 0，只提交了修复文件，原有 README 改动仍在。切换项目与重启后恢复原会话、草稿、上下文压缩记录和验证历史。本地代理注入一次模型流断开，点击「重试」后原会话收到完整回复。另用可控模型夹具通过 Electron 验收单区块撤销、运行时重复启动，以及关闭确认后停止任务。区块撤销保留了另一处任务改动、Git 索引与用户改动。本轮开发版 Windows 原生通知点击启动了缺少 Pilot 入口参数的 Electron。 [中文入门指南](./guide/first-project.md) · [指南提交](https://github.com/Murmureeee/Pilot/commit/e972dab3862ee0b819ac634f69c3de2ca048fb5f) · [日用版验收项](./PLAN.md#首个日用版验收) · [安装版通知待验](./PLAN.md#日用版桌面通知)

<a name="optimization-delivery"></a>

- **运行、会话搜索与验证历史。** 定时任务按自身工作区和并发名额判定。损坏会话与有效用量隔离。重复搜索 49 个会话只重读 1 份转录，已过期的检索会让位给新请求。300 条合成验证日志的摘要查询留存从 37.7 MiB 降至约 0.1 MiB。 [定时与统计](https://github.com/Murmureeee/Pilot/commit/b04d778) · [搜索](https://github.com/Murmureeee/Pilot/commit/447d5ee) · [验证历史](https://github.com/Murmureeee/Pilot/commit/0da2bff)

- **长会话渲染。** 在 500 条历史消息与 120 个增量的 Windows 对照中，流式 P95 从 5,656.8 ms 降至 1,988.1 ms。设置按需加载使首次打开从 187.5 ms 增至 793.5 ms，冷启动未测得稳定收益，恢复原载入方式后首次打开为 190.3 ms。复用 MessageScroller 与现有回复组件。桌面检查覆盖 1100 × 750 和 720 × 480、150% 缩放、亮暗主题、简中及英文，复核键盘进入设置、返回输入框、搜索定位和验证历史重开。八步验证通过，764 项 Vitest 通过，3 项跳过。 [回合复用](https://github.com/Murmureeee/Pilot/commit/8591b0a) · [设置首开](https://github.com/Murmureeee/Pilot/commit/ec7b73b)

- **候选包验收。** 独立 Windows 流程验证候选包离线启动，并从公开的 0.7.0 覆盖升级到本次 0.8.0 候选包。核对升级后的会话、设置、语言、主题和启用技能，又在原会话发送了一轮消息。Linux 的 AppImage 与 Debian 包均在 Xvfb 下通过冒烟。 [发布验收实现](https://github.com/Murmureeee/Pilot/commit/2600b62) · [Windows 结果](https://github.com/Murmureeee/Pilot/actions/runs/47325594318) · [Linux 结果](https://github.com/Murmureeee/Pilot/actions/runs/47322373089)

- **自动思考档位。** 只提供模型 ID 的 Responses 目录使用「常规 → 对话」中的全局档位。能力对话框的自动选项与对话滑杆采用相同的档位约束。Linux Electron 使用本地 Responses 夹具验证了自动继承、目录限制、显式停用和实际请求参数。八步验证通过，746 项测试通过，4 项按环境跳过。[模型弹层](./DESIGN.md#28-输入坞)

- **侧栏分组与长标题。** 置顶聊天移到顶部「置顶」，取消置顶回到原项目或「最近」。操作按钮在悬停或键盘聚焦时显示。溢出标题悬停时滚动到末尾，移开复位。Linux Electron 验证了分组移动、空项目、焦点回还、标题滚动和减少动态效果。复核 1100 × 750 亮色简中与 720 × 480 暗色英文（150% 缩放）。八步验证通过，742 项测试通过，4 项按环境跳过。Windows 场景已更新并通过语法检查。[侧栏设计](./DESIGN.md#24-侧栏)

- **会话置顶与图标提示。** 单个图钉按钮同时表示置顶状态并切换置顶。侧栏、对话、标签页和设置中的常用纯图标按钮复用共享 Button 与 Tooltip。Linux Electron 验证了鼠标和键盘切换、待审批状态、归档恢复及悬停后立即聚焦。复核 1100 × 750 亮色简中和 720 × 480 暗色英文（150% 缩放）。八步验证通过，742 项测试通过，4 项按环境跳过。[界面规范](./DESIGN.md#4-视觉规范)

- **模型与思考强度弹层。** 输入坞使用两行模型按钮和渐变滑杆，目录仅含模型 ID 时提供供应商设置入口。兼容目录识别 `supported_reasoning_levels`。Linux Electron 用本地夹具验证旧配置手动开启思考、目录发现、键盘和鼠标调整以及实际请求参数。复核 1100 × 750 亮色简中与 720 × 480 暗色英文（150% 缩放）。八步验证通过，742 项测试通过，4 项按环境跳过。[输入坞设计](./DESIGN.md#28-输入坞)

- **标签页入口与面板动效。** 右上角复用共享 Button 和 Tooltip，按状态显示「显示标签页」或「隐藏标签页」及快捷键。侧栏和标签页区在并排布局平滑调整宽度，在覆盖布局沿边缘滑入和滑出。Linux Electron 在 1100 × 750、1000 × 680、720 × 480（150% 缩放）验证双向过渡、减少动态效果、快速反向切换及键盘焦点。八步验证通过，740 项测试通过，4 项按环境跳过。[动效规范](./DESIGN.md#44-动效)

- **右侧标签页。** 审查按钮和 `Ctrl+Shift+B` 可打开和收起标签页区。新标签页提供文件、变更、终端和子智能体，更多菜单提供验证和预览。页签复用 Radix Tabs 和共享 Button。文件树按需展开并复用文件预览和引用，子智能体列表复用已有步骤和证据详情。Linux Electron 使用隔离 Git 项目和本地模型夹具验收了文件预览、变更、终端入口、子智能体运行至完成、方向键换页、关闭及焦点归还。暗色英文和亮色简中均在 1100 × 750 与 720 × 480（150% 缩放）下复核。八步验证通过，740 项测试通过，4 项按环境跳过。Windows 场景已更新并通过脚本语法检查。[标签页设计](./DESIGN.md#210-审查面板)

- **回合验证证据。** 回合后验证从原回复打开审查面板中的对应记录，保留原始状态、退出码与日志。Linux Electron 在独立 Git 项目使用本地模型夹具，跑通第一次验证失败、审批修复、第二次验证通过及重启后打开原失败日志。检查亮色英文 1100 × 750、暗色简中 720 × 480 且缩放 150%、键盘进入与焦点返回。八步验证通过，740 项 Vitest 测试通过，4 项按环境跳过。冒烟返回 `ok:true`，开发版正常挂载。[验证设计](./DESIGN.md#验证)

<a name="agent-questions-delivery"></a>

- **Agent 提问卡。** 执行和规划回合可在输入坞等待单选、自定义答案或跳过。回答随原回合保存，再继续执行。侧栏和「待处理」显示所属会话，切回保留未提交的回答。Linux Electron 用隔离 Pilot 仓库和本地模型夹具复核了大文件读取、切换会话、界面重载、写入审批、停止和主进程重启后继续。键盘操作覆盖亮色英文 1100 × 750、暗色英文 720 × 480 且缩放 150%，以及亮色简中 720 × 480。八步验证通过，740 项 Vitest 测试通过，4 项按环境跳过。冒烟返回 `ok:true`，开发版正常挂载。[提问规格](./spec/agent-questions.md) · [输入坞设计](./DESIGN.md#28-输入坞)

- **大文件分段读取。** `read_file` 支持对超过 2 MiB 的 UTF-8 文本按行读取，返回实际引用行号和续读位置。长单行标明截断，停止运行可取消扫描。专项覆盖跨块 UTF-8、换行、空文件、越界、续读和取消。八步验证通过，729 项 Vitest 测试通过，4 项按环境跳过。Electron 冒烟返回 `ok:true`，开发版正常挂载。[读取规格](./spec/workspace-reading.md#大文件分段读取)

### 2026-12-03

- **Pilot v0.8.0 发布。** 交付统一扩展市场、跨项目待处理搜索、子代理模型配置与单项控制、PR 检查和六批界面重构。发布 Windows x64 安装包、Linux x64 AppImage 和 Debian `.deb`。本地八步验证通过，714 项 Vitest 通过，3 项真实 WSL 用例另在隔离 Ubuntu 发行版补验通过。GitHub Actions 通过 59 个 Windows 桌面场景，并验证了新装、公开 HTTPS 更新、卸载和重装后的数据保留。公开下载的两种 Linux 包通过 SHA-512 校验，安装和升级在 Ubuntu runner 验收。用两个公开 Windows 安装包内的应用依次打开同一隔离数据目录，验证 `v0.7.0` 到 `v0.8.0` 的会话续跑、草稿、模型偏好、已启用技能和 MCP 授权保留。打包版使用 SmolVLM-500M 验证图像输入与重启回看。Windows 打包版冷启动中位数为 681.4 毫秒，流式文字渲染延迟 P95 为 35.4 毫秒。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.8.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/47061992173) · [公开更新验收](https://github.com/Murmureeee/Pilot/actions/runs/47064532540) · [发布提交 e6bf0ec](https://github.com/Murmureeee/Pilot/commit/e6bf0ec)

### 2026-11-28

- **对话流分组与运行状态。** 助手回合里模型写的文字全部按正文、按时间顺序显示。两段正文之间的思考和工具步骤归为一组，两个以上的工具步骤折成一行数量标题，例如「读取 3 个文件 · 搜索 1 次」，有失败时标题后用红色写出失败步数。末尾的组在运行期间保持展开，正文接上后收起。编辑和写入步骤在行内显示增删行数，点击在审查面板打开差异。主列的绿色转圈和输入坞上方的 token、费用读数已移除。等待模型时对话流末尾显示灰色的「正在思考…」和已用时间，输入坞状态行只在审批、重试、压缩、停止和插话排队时出现。流式光标改用正文色，绿色留给侧栏运行标记和成功结果。Trace 组件引用的 `shimmer` 扫光样式此前没有定义，运行中的标题一直是静止的，这次补上并在减少动态效果时保持静止。八步验证通过，67 个 Vitest 文件共 683 项，Electron 冒烟返回 `ok: true`，开发版出现 `[renderer] [app] mounted` 且无未捕获异常，56 个 Windows 桌面场景通过。另用隔离配置和本地模型夹具截图复核了等待、分组运行、审批、流式输出和完成五个状态，完成状态另核对了暗色主题、英文和 720 × 480。测试进程和临时目录已清理。[对话流设计](./DESIGN.md#27-对话流) · [状态模型](./DESIGN.md#3-状态模型) · [提交 a73950d](https://github.com/Murmureeee/Pilot/commit/a73950d)

- **Markdown 回复样式。** Streamdown 的排版样式是包内的 Tailwind 工具类，此前没有登记为扫描来源，回复里的列表没有项目符号和编号，引用没有竖线，代码块没有行号。登记后这些样式生效。标题没有采用 Streamdown 文档式的 30px 一级标题，改为 20、18、16、14px，与应用的字号层级一致。八步验证和 56 个 Windows 桌面场景重新通过，截图复核了标题、列表、引用、表格和代码块。[字号与字重](./DESIGN.md#42-字号与字重) · [提交 27bd735](https://github.com/Murmureeee/Pilot/commit/27bd735)

### 2026-11-27

- **Pilot v0.7.0 发布。** 延续现有发行渠道，GitHub Releases 提供 Windows x64 安装包、blockmap 与更新清单，以及 Linux x64 AppImage、Debian `.deb` 与更新清单。Windows 通过完整桌面套件、新装、HTTPS 更新及卸载验证。Linux 两种安装包通过启动和升级验收。发布后核对两个公开更新清单均指向 `v0.7.0`。Windows 通过公开 HTTPS 从 pi Desktop `0.1.0` 更新到 `0.7.0`，校验安装包 SHA-512，并核对会话、设置、语言、主题与启用的技能保留。卸载重装也保留升级后的数据。构建版性能复测的冷启动中位数为 792.4 毫秒，文字增量渲染 P95 为 33.5 毫秒。隔离配置、测试进程和下载副本已清理。Windows 正式签名和 macOS 公证仍待完成。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.7.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/46024454143) · [公开更新验收](https://github.com/Murmureeee/Pilot/actions/runs/46027641545) · [发布提交 b7e8530](https://github.com/Murmureeee/Pilot/commit/b7e8530)

- **里程碑 9 验收。** 按工程规范顺序通过格式化、两套类型检查、oxlint、66 个 Vitest 文件共 682 项、knip、三段构建、Electron 冒烟和开发版挂载。冒烟返回 `ok:true`，开发版出现 `[renderer] [app] mounted`，无未捕获异常。Windows 全桌面 57 个场景与专项 3 个场景均通过。复跑时修复了调度通道注册、WSL 测试的系统程序引用和桌面脚本的异步等待，Git worktree 集成用例时限调整为 20 秒。核对了设置页和审查页签位置、状态颜色、本地化标签、错误恢复、键盘操作和焦点回还。独立配置、测试进程、项目夹具、临时工作树、翻译工具和 WSL 镜像已清理。[Windows 验收](../scripts/verify-windows-ui.mjs) · [专项验收](../scripts/verify-windows-milestone-9-desktop.mjs) · [提交 c58bd98](https://github.com/Murmureeee/Pilot/commit/c58bd98)

- **本地调度与恢复。** Windows 隔离桌面创建并编辑一次性任务，实测立即运行、准确到期、独立只读会话、任务重复提交拦截及历史定位。重启复核错过和中断记录，随后从历史重跑并删除任务。用 Vitest 复核每日与每周频率、唤醒、时钟回拨去重、长时间补记和夏令时。调度对话框通过简中、英语、繁中、亮暗主题、1100 × 750、720 × 480 及窄窗 150% 缩放检查。[提交 daa2209](https://github.com/Murmureeee/Pilot/commit/daa2209) · [提交 1bbda6b](https://github.com/Murmureeee/Pilot/commit/1bbda6b)

- **项目钩子与用量统计。** PowerShell 实测工具调用前后和回合结束的命令，回看实际输出和耗时，重载后轨迹保留。钩子配置覆盖中英文、亮暗主题及宽窄窗口，最低文字对比度 5.67:1。用量统计核对按本地日期、项目与模型汇总、分叉去重和键盘切换分组。[提交 17f91ab](https://github.com/Murmureeee/Pilot/commit/17f91ab) · [提交 4044de4](https://github.com/Murmureeee/Pilot/commit/4044de4)

- **托盘、全局快捷键与页面预览。** 在 Windows 复核关闭窗口后留驻、显式退出和重启恢复。系统将 `Ctrl+Shift+Space` 从测试窗口投递给已隐藏的 Pilot，主窗口恢复并聚焦输入区。预览页签实测本机页面、跨源请求和重定向拦截、独立浏览环境、截图与控制台错误随草稿发送，并复核宽窄、亮暗和中英文布局。[提交 73a1f25](https://github.com/Murmureeee/Pilot/commit/73a1f25) · [提交 1a3dcc8](https://github.com/Murmureeee/Pilot/commit/1a3dcc8)

- **WSL、繁体中文与网页资料。** 临时 Ubuntu Base 24.04.4 在 WSL 2 上验证带中文和空格的项目路径、目录绑定与重载、发行版范围审批、Bash 的输出和退出码、验证命令、交互 PTY 和子进程清理。桌面场景使用原生目录选择器的受控返回值。繁中切换、重启及 Windows 原生选择器的标题通过检查。网页资料验证了实际章节锚点、点击定位和导出，引用文字最低对比度 5.67:1。[提交 cc62f60](https://github.com/Murmureeee/Pilot/commit/cc62f60) · [提交 bb9623b](https://github.com/Murmureeee/Pilot/commit/bb9623b) · [提交 6a55b01](https://github.com/Murmureeee/Pilot/commit/6a55b01)

- **平台待验。** 本轮使用 Windows 桌面和真实 WSL 2。原生 Linux 和 macOS 桌面上的托盘、快捷键、预览及繁中原生对话框需要对应平台。调度的唤醒和夏令时用受控时钟复核，真实硬件睡眠恢复待补验。[平台待验](./PLAN.md#平台待验)

- **MIT 许可证与签名申请准备。** Pilot 的原创代码采用 MIT。中英文首页公开许可证、Windows 签名政策和隐私说明，后续发行草稿自动带上签名政策链接。八步验证通过，61 个 Vitest 文件共 652 项。Electron 冒烟返回 `ok: true`，开发版正常挂载且无未捕获异常。已从 Windows 打包产物核对 MIT 正文与包元数据，并验证发行说明可保留原文且追加签名政策链接。[MIT 许可证](../LICENSE) · [Code signing policy](./CODE_SIGNING.md) · [Privacy policy](./PRIVACY.md)

- **跨平台原生目录选择。** 在 Ubuntu 24.04 的 Xvfb 桌面操作已安装 Debian 包的 GTK 目录选择框，点击「打开」并核对含空格的路径。Apple Silicon 的 macOS 15 runner 从 DMG 安装，使用原生键盘事件导航到含中文和空格的目录，再确认返回路径。两边都核对了取消结果。Linux 同时复验 AppImage 原位升级和 Debian 安装、升级、卸载、重装。macOS 同时复验 DMG 安装、钥匙串凭据回读和新版 ZIP 下载。脚本结束后核对隔离配置、程序副本和更新缓存的清理。[Linux 验收](https://github.com/Murmureeee/Pilot/actions/runs/45990165712/job/140475665370) · [macOS 验收](https://github.com/Murmureeee/Pilot/actions/runs/45990165712/job/140475664985) · [提交 88fb429](https://github.com/Murmureeee/Pilot/commit/88fb42931108f2d5dafa6d9c721b12079e08a7ee)

- **备份导出路径回归。** 导出前按真实目录比较配置根和目标位置。Windows 短路径和目录联接指向本机数据目录时，也会拒绝保存备份。回归用例核对数据目录外的目的地返回规范路径。本机八步验证与远端 Windows CI 通过，61 个 Vitest 文件共 652 项、52 个桌面场景通过，冒烟返回 `ok: true`，开发版正常挂载。性能复测的冷启动中位数为 770.9 ms，120 个文字增量的渲染 P95 为 33.6 ms，500 条消息的滚动帧间隔 P95 为 16.7 ms。切换会话 60 次后，回收后的渲染进程 JS 堆从 26.4 MiB 增至 27.3 MiB。测试进程和临时配置已清理。[Windows CI](https://github.com/Murmureeee/Pilot/actions/runs/45988356142/job/140469595591) · [提交 781c314](https://github.com/Murmureeee/Pilot/commit/781c31468124c64c884fa02206c80802e834179b) · [提交 a609bb9](https://github.com/Murmureeee/Pilot/commit/a609bb99cfd741bd13e76efab64d3f46d8336ccd)

- **数据备份与恢复。** 在「存储与诊断」导出和选择备份包。预览并排显示本机与备份包的数据及需重新配置的凭据数量。确认后重启恢复，替换中断时回滚。自动化场景模拟原生文件选择结果，并在验证重启请求和应用正常退出后启动测试实例。实测了导出取消、损坏备份、取消恢复、预览过期、原配置恢复和全新配置导入。原配置保留可解密的新旧密文，全新配置提示重新填写失效密钥或登录，并停用缺少凭据的 MCP 服务。预览通过中英文、亮暗主题、1100 × 750 和 720 × 480 的组合验收，核对了键盘操作和取消后焦点回到入口。[备份设计](./DESIGN.md#212-设置视图) · [提交 846fb15](https://github.com/Murmureeee/Pilot/commit/846fb15d5e61ad161441a23d2ab27f0e143fc7dd)

- **性能与回归。** Windows x64 的 Electron Vite 构建产物用固定夹具复测。3 次冷启动到输入就绪的中位数为 772.3 ms，最大 801.8 ms。120 个文字增量到渲染的 P95 为 33.8 ms，最大 34.9 ms。500 条消息滚动的 180 个帧间隔 P95 为 16.8 ms。两条会话切换 60 次后，垃圾回收后的渲染进程 JS 堆从 26.4 MiB 增至 27.1 MiB，渲染进程工作集从 194.6 MiB 增至 211.5 MiB，主进程工作集从 156.7 MiB 增至 169.2 MiB。两个模块分别提交后按顺序通过八步验证，61 个 Vitest 文件共 651 项、52 个 Windows 桌面场景通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。核对时没有残留的测试进程或临时目录。[性能脚本](../scripts/verify-windows-performance.mjs) · [提交 db1969b](https://github.com/Murmureeee/Pilot/commit/db1969bfaea1f41e52b33c11e324ab3268f0b40a)

- **持久化格式版本。** 设置、会话索引、JSONL 转录、会话草稿和草稿附件使用 `formatVersion`。无版本号的文件按版本 0 读取，正常保存时写入版本 1。老转录首次追加任务进度时以原子替换加入格式头，后续继续追加写。Windows 隔离实例实测读旧设置和会话、保存草稿、续写转录，字节比对确认较新版本的设置、索引和转录均保留。打开、分叉或删除较新版转录受阻时提示升级，其他兼容的聊天可继续使用。升级提示通过中英文、亮暗主题、1100 × 750 与 720 × 480 布局验收，复核了键盘开启会话和激活版本链接，最低文字对比度 4.77:1。八步验证、635 项 Vitest 测试和 47 个 Windows 桌面场景通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时数据已清理。[升级提示设计](./DESIGN.md#212-设置视图) · [提交 956a7f6](https://github.com/Murmureeee/Pilot/commit/956a7f603d990fcf7bf251dcd1075a56f11f8440)

- **诊断与迁移。** 「存储与诊断」可查看最近 200 条事件。导出 JSON 只包含运行环境版本、平台、架构和保留事件的白名单字段。重新读取旧滚动日志时过滤路径、凭据、命令和原始异常文本。Windows 实测原生保存和取消、强制结束主进程后重新启动，以及正常退出清理。移植到异步 safeStorage 的 Windows 路径涵盖凭据保存、模型目录和连接测试，使用真实 DPAPI 密文验证新旧读取，并通过模拟密钥服务暂不可用和延迟加密检查恢复与并发保存。Electron 45.3.3 内带 Node 24.22.3，满足 pi 1.5.2 所需的 Node ≥22.19.0。诊断对话框复核中英文、亮暗主题与 1100 × 750、720 × 480 布局，检查了 Tab、滚动和 Escape 后焦点返回，最低文字对比度 4.77:1。八步验证与 629 项 Vitest 测试通过，Windows 桌面 45 个场景通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程、配置和导出文件已清理。[诊断设置](./DESIGN.md#212-设置视图) · [提交 2d8296f](https://github.com/Murmureeee/Pilot/commit/2d8296fb16bda9679996f0259b44054071709b6d)

- **Linux 与 macOS 桌面包。** Ubuntu 24.04 Xvfb 实测 AppImage 从 `0.0.1` 原路径升级到 `0.6.0`，并验证替换失败后的恢复。Debian 包通过 apt 安装、下载升级、卸载和重装，回读相同草稿。Linux 打包实例通过 Bash 与含空格、中文的项目路径检查，GTK 目录选择框可打开和取消。Apple Silicon 临时签名 DMG 已通过挂载安装、重装和钥匙串凭据回读，检查了 1100 × 750 与 720 × 480 窗口的原生窗控、应用菜单键盘开合、焦点返回及 Bash。旧版发现新版后手动下载更新 ZIP，SHA-512 与发布清单一致。原生文件选择确认留待交互式桌面复核。正式签名、公证与更新后重启安装等待 Apple 凭据。八步验证与 Windows 626 项 Vitest 测试通过，Electron 冒烟返回 `ok: true`，开发版成功挂载且无未捕获异常，43 个 Windows 桌面场景通过。Windows、Linux 和 macOS 的打包工作流均通过，测试进程、配置、程序副本和缓存已清理。[Linux 桌面验收](https://github.com/Murmureeee/Pilot/actions/runs/45960369098/job/140376515335) · [macOS 桌面验收](https://github.com/Murmureeee/Pilot/actions/runs/45960369098/job/140376515703) · [实现 adbaec7](https://github.com/Murmureeee/Pilot/commit/adbaec7d05c40b5a93beb9febde64e8b3dda48ac)

- **更新策略。** 配置了更新源的安装版启动后检查更新，运行期间每四小时再检查。「设置 → 关于」默认开启自动下载，修改立即生效并在重启后保留。关闭后发现新版可从更新面板手动下载。Windows x64 打包实例用环回更新源复核启动检查、关闭后只请求更新清单、重启恢复、手动下载、失败后重新检查和重试，以及重新开启后的自动下载。设置保存失败时显示行内提示，开关保持已保存的值。模拟时钟验证了周期检查和退出清理。中英文、亮暗主题、1100 × 750 和 720 × 480 共八种组合通过，另以 150% 缩放核对键盘访问和焦点返回，最低文字对比度为 5.67:1。八步验证、624 项 Vitest 测试和 43 个 Windows 桌面场景均通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。已清理测试进程、程序副本、配置和下载缓存。[更新设计](./DESIGN.md#23-标题栏与应用菜单) · [策略回归](../tests/updater.test.ts) · [提交 bbcf7ac](https://github.com/Murmureeee/Pilot/commit/bbcf7ac0b951e27b1efdeb7d2d0db77808d36bdd)

- **Windows 安装与更新验收。** Windows runner 核对了公开 `v0.6.0` 安装包的 SHA-512，通过 GitHub Releases 的 HTTPS 源将 pi Desktop `0.1.0` 升级到 Pilot `0.6.0`。签名候选包通过新装、向导、下载后退出、确认更新并重启、卸载重装和自定义安装目录检查。重装后读回相同的会话转录、审批设置、个性化说明、语言、主题和已启用技能。签名验收核对了安装包、`pilot.exe` 与卸载器的 Authenticode 签名，确认应用记录了证书发布者且更新清单哈希匹配，并复核了无签名和发布者不符的拒绝路径。验收使用 runner 临时证书，已清理证书和测试目录。生产签名等待受信任的代码签名证书。八步验证、616 项 Vitest 测试和 43 个 Windows 桌面场景均通过。Electron 冒烟返回 `ok: true`，开发版挂载无未捕获异常。Windows CI 用两个测试 worker 完成了此前触发 5 秒时限的 Git 集成测试。 [公开 HTTPS 验收](https://github.com/Murmureeee/Pilot/actions/runs/45942454476) · [签名安装验收](https://github.com/Murmureeee/Pilot/actions/runs/45946604068) · [实现 7928e6a](https://github.com/Murmureeee/Pilot/commit/7928e6ac73cfc630331e0c9f9d3d34e519f95043) · [证书导入 bc53fb1](https://github.com/Murmureeee/Pilot/commit/bc53fb150107b7011fd42a2a9d84a41b2602c489) · [CI 复验 63e1a08](https://github.com/Murmureeee/Pilot/commit/63e1a0894c60007b80149864cd03e8cb93a1ae7a)

- **真实模型验收。** Windows Electron 构建用隔离配置实测云端 OpenAI Responses `gpt-6.1-terra`、Ollama `0.40.18` 的 `qwen3:4b-instruct-2507-q4_K_M`，以及 LM Studio llmster `0.1.2-1`、llama.cpp CUDA `2.83.0` 的 `qwen3-4b-instruct-2507`。云端服务版本未公开。三个端点均通过目录发现、连接测试、多段流式回复、`read_file` 读取夹具与中途停止。复核了键盘打开模型目录和关闭后的焦点返回。停止到空闲的单次采样分别为 127、130 和 128 毫秒。Ollama 首次测试达到旧的 20 秒超时，修复后环回端点最多等待 60 秒。重新启动 Ollama 服务后复测连接用时 6.24 秒。真实错误覆盖云端无效凭据 HTTP 401、Ollama 未知模型 HTTP 404、LM Studio 文本模型拒绝图片 HTTP 400，以及本机端口拒绝连接。额度不足用受控 HTTP 429 复核。LM Studio 的图片拒绝现在使用模型能力错误卡，可展开详情并打开模型设置。八步验证、616 项 Vitest 测试和 43 个 Windows 桌面场景均通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。已清理验收进程、配置、日志、运行包和模型权重。[连通性设计](./DESIGN.md#212-设置视图) · [提交 72552b0](https://github.com/Murmureeee/Pilot/commit/72552b0067dfd19380443d95479056f16497b7e6)

- **子任务。** 有工作目录的会话可用当前模型委派只读调研，计划模式也可用。同一运行最多并发两项，每项最多六次模型请求和 24 个工具步骤。主 Agent 接收结论，轨迹可展开查看子任务的步骤、结果和用量。停止时一并取消子任务，检查点保留已记录的进度。Windows 隔离桌面用本地 OpenAI 兼容接口夹具实测了委派读文件、只回传结论、会话累计用量和主请求上下文占用、运行中重载、计划模式取消及停止后回看。轨迹覆盖中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放，复核键盘展开与焦点，最低文字对比度为 5.67:1。Vitest 复核了并行隔离、工作目录边界、拒绝写入与递归委派、请求上限、中断恢复和模型错误脱敏。八步验证、613 项 Vitest 测试和 43 个 Windows 桌面场景均通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常，测试进程和临时目录已清理。[对话流设计](./DESIGN.md#27-对话流) · [Windows 验收脚本](../scripts/verify-windows-ui.mjs) · [提交 a4c3c66](https://github.com/Murmureeee/Pilot/commit/a4c3c662d75814c20e153ccb337083e65642fbf6)

- **并行工作树。** 从「审查 → 变更 → 工作树…」选择基准分支和提交，为新聊天创建独立的 Git worktree 和分支。会话按原项目归组，工具和审批使用各自的实际目录。审查对话框显示已提交差异、待合并提交、剩余文件和忽略项。确认时复核 Git 状态，合并目标为原项目检出的干净基准分支。归档前显示剩余改动。移除时可丢弃目录内的本地文件，保留任务分支和聊天记录。Windows 隔离桌面用本地模型夹具实测了同一仓库双工作树并行写入同名文件、分别审批、合并、归档、移除以及重载界面后重新打开聊天。Git 集成测试复核了草稿和工作树记录恢复、原项目暂存内容保留、基准分支移动、合并冲突、活动进程拦截和移除前的改动校验。创建对话框覆盖中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放，最低文字对比度为 5.67:1。复核了键盘操作和焦点返回。八步验证、608 项 Vitest 测试和 42 个 Windows 桌面场景通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常，测试进程和临时目录已清理。[工作树设计](./DESIGN.md#210-审查面板) · [Windows 验收脚本](../scripts/verify-windows-ui.mjs) · [提交 aac9a95](https://github.com/Murmureeee/Pilot/commit/aac9a95f621f9f44abddc21470444173ecdc5db7)

- **多会话并行。** 不同工作区可以各运行一项任务，全局上限为两项。同一 Git 工作树或互相包含的文件夹共用一个名额。侧栏独立显示进度，输入坞提供前往占用工作区的任务会话的入口。发送受阻时保留草稿。Windows 隔离桌面以本地模型和 stdio MCP 夹具复核了双项目审批、独立停止、界面重载后的审批归属、各自的 Git 检查点，以及释放名额后用原草稿发送。第三个项目的阻塞提示覆盖中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放，最低文字对比度为 13.32:1。键盘进入任务会话后焦点到达审批卡。Vitest 复核了跨运行事件和通知归属，以及退出时保存多个检查点。八步验证、601 项 Vitest 测试和 41 个 Windows 桌面场景通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。一次 Electron 进程工作集采样在空闲、双任务待审批和场景结束时分别约为 417、472 和 646 MiB。已核对 MCP 进程退出并清理测试进程及临时目录。[输入坞设计](./DESIGN.md#28-输入坞) · [Windows 验收脚本](../scripts/verify-windows-ui.mjs) · [提交 70aa343](https://github.com/Murmureeee/Pilot/commit/70aa343b473eaec808c97073335d1ae3203977c9)

- **Pilot v0.6.0 发布。** 交付里程碑 6「上下文与开发效率」。GitHub Releases 提供 Windows x64 安装包、blockmap 和更新清单，以及 Linux x64 AppImage、Debian `.deb` 和更新清单。发布前 CI 验证了 Windows 新装、旧版 HTTPS 升级和卸载，以及 Linux 两种安装包的启动和更新。公开 Windows 和 Linux 更新清单均指向 `v0.6.0`，内容与发布资产的 SHA-256 一致。公开 Windows 升级从 0.1.0 验证了下载、安装和重启，安装包 SHA-512 与更新清单一致，测试下载文件已清理。Windows 发布测试曾遇到两项 Git 集成测试超时，时限调为 20 秒后整轮通过。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.6.0) · [发布验收](https://github.com/Murmureeee/Pilot/actions/runs/45866015749) · [公开更新验收](https://github.com/Murmureeee/Pilot/actions/runs/45868557473) · [发布提交 ea8bcab](https://github.com/Murmureeee/Pilot/commit/ea8bcabe79be6e62dab65c7501ba4be91b93714f)

- **MCP 登录。** 「设置 → MCP 服务」可为已保存和受信任项目的远程 Streamable HTTP 服务打开系统浏览器。支持自动发现和动态客户端注册，本机服务也可填写公共客户端 ID。主进程加密保存令牌，按服务隔离，过期或收到授权错误时尝试刷新。用户可取消、重新登录或退出。Windows 隔离场景用本地 OAuth 和 MCP 服务实测了浏览器交接、PKCE、无效回调拒绝、取消和焦点恢复、加密落盘、重启后令牌轮换、刷新授权撤销、重新登录，以及项目工具调用和撤销信任。对话框通过中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放检查，最低文字对比度为 5.67:1。八步验证、599 项 Vitest 测试和 40 个 Windows 桌面场景通过，Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。里程碑 6 的 18 项已交付，并更新「开发顺序」总表。[MCP 登录设计](./DESIGN.md#212-设置视图) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 8172be7](https://github.com/Murmureeee/Pilot/commit/8172be72ebad271e002068d3918b36d048a7c2e1)

- **项目级配置。** 项目可通过 `.pilot/config.json` 声明 MCP 服务、授权规则和验证命令，并读取 Claude Code 的 `.mcp.json`。输入坞在首次执行或配置改变时展示范围，按 `Esc` 可跳过本次加载。配置详情和相关设置列出文件来源，可在详情中撤销信任。已保存的本机回合后验证命令或停用设置优先。Windows 隔离场景用本地模型和 stdio 服务实测了跳过、审批后的 MCP 调用、任务结束时关闭服务、手动和回合后验证，以及重启恢复、跨项目隔离和撤销。回归测试覆盖确认期间文件变化、过期回复、停止和授权路径边界。项目配置详情通过中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放检查，最低文字对比度为 5.03:1。复核了信任卡按钮可见性和键盘焦点。八步验证、38 个 Windows 桌面场景和 594 项 Vitest 测试通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。[项目配置设计](./DESIGN.md#25-主列顶栏) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 11c440e](https://github.com/Murmureeee/Pilot/commit/11c440e735de22d9506e7d8e04b0d4e024c0e5cc)

### 2026-11-26

- **发现页。** 「技能 → 发现插件」可浏览 Claude Code 官方市场、添加 Git 市场、筛选条目并预览安装。「MCP 服务 → 发现 MCP 服务」可按名称搜索官方 MCP Registry 的最新版本并分页查看。从条目核对来源、发布者、版本、HTTP 地址或启动命令，预填配置并补齐必填项后保存。预填支持 Streamable HTTP 与使用固定版本 npm、PyPI 包的 stdio 配置，保存后默认停用。Windows 隔离桌面复核了来源恢复与移除、仓库子目录安装、Registry 搜索和分页、占位符校验、MCP 配置保存与重启。应用实读 Claude Code 官方市场 317 个条目和 MCP Registry 的 `filesystem` 搜索结果。中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放的键盘与焦点检查通过，配置对话框最低文字对比度为 5.67:1。八步验证、36 个 Windows 桌面场景和 575 项 Vitest 测试通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常，测试进程和临时目录已清理。[发现页设计](./DESIGN.md#212-设置视图) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 478e578](https://github.com/Murmureeee/Pilot/commit/478e5788e9b593da3dd68381e126748efa4999a3)

- **技能与插件安装。** 在「设置 → 插件」从 Git、本地文件夹或 ZIP 预览技能、提示词模板、脚本路径和 MCP 启动命令。确认时复核来源，安装和更新后默认停用。支持独立技能及 Claude Code、Codex 和 Pi Packages 的可移植组件，钩子、原生扩展和 npm 依赖等在预览中标为暂不支持。Windows 隔离桌面验证了三种来源的预览、Git 安装、启用后用 `/` 展开模板、技能进入模型请求、MCP 工具经审批运行、过期预览恢复、版本差异、重启与卸载。单元测试覆盖了 ZIP 和本地目录安装、重复确认以及保存失败后的回滚。界面覆盖中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放，核对了键盘焦点，预览最低文字对比度为 5.67:1。八步验证、34 个 Windows 桌面场景和 568 项 Vitest 测试通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。已核对测试进程和临时目录清理结果。[插件设置](./DESIGN.md#212-设置视图) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 782d6d4](https://github.com/Murmureeee/Pilot/commit/782d6d4efacbb062ecad86cdbba5abcbc2636d8e)

- **辅助模型。** 在「设置 → 模型与提供方」选择已配置的模型，默认跟随当前会话模型。首轮成功回复后在后台生成会话标题，手动名称优先保留。压缩仍按当前会话模型的容量触发，辅助模型生成摘要失败时由当前模型接手。Windows 隔离桌面用本地 OpenAI 兼容接口夹具核对了对话、标题和摘要的模型选择、延迟返回时的手动标题保护，以及重启后恢复设置和标题。单元测试覆盖辅助摘要失败后的回退。菜单在 1100 × 750、720 × 480 和窄窗 150% 缩放下复核了中英文、亮暗主题、选中状态和键盘焦点返回。八步验证、32 个 Windows 桌面场景和 562 项 Vitest 测试通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。[辅助模型设置](./DESIGN.md#212-设置视图) · [标题生成](../src/main/agent-host/session-title.ts) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 0ad8c3f](https://github.com/Murmureeee/Pilot/commit/0ad8c3f2f8d03d51dbe94eec17d7ec832afcf55b)

- **外部编辑器。** 在「设置 → 常规」选择 VS Code、Cursor、JetBrains 或自定义命令，文件预览的「在编辑器中打开」和 Git 差异行号共用已保存的设置。JetBrains 配置启动程序，自定义模式可逐行填写带 `{file}` 和 `{line}` 的参数。Windows 隔离桌面用可执行测试夹具核对了两个入口传出的绝对路径和行号、找不到启动程序时的提示、缺少文件参数的校验，以及重启后恢复设置。预设启动参数由单元测试核对。设置与文件预览通过中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放检查，并复验了键盘选择、焦点返回和常规页横向溢出。八步验证、30 个 Windows 桌面场景和 558 项 Vitest 测试通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。[编辑器设置](./DESIGN.md#212-设置视图) · [审查面板](./DESIGN.md#210-审查面板) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 9f0dcfb](https://github.com/Murmureeee/Pilot/commit/9f0dcfb56ac4e7787a45ce301eca579cc32631e0)

- **从系统进入。** Windows 安装版可从资源管理器的文件夹或文件夹背景菜单选择「用 Pilot 打开」，新终端可运行 `pilot <目录>`，也可以把文件夹拖到工作卡片。同一数据目录的后续启动由原窗口接手，切换项目时恢复对应草稿。Windows x64 隔离安装包实测了命令行 PATH、资源管理器入口和单窗口接管，原位重装后 PATH 只保留一条 Pilot 项，卸载后菜单清除且 PATH 恢复原值。桌面回归核对了输入坞附件与 `@` 引用、无效目录反馈、焦点和草稿恢复，拖放提示覆盖 1100 × 750、720 × 480、窄窗 150% 缩放及各自的中英文和亮暗主题。八步验证、28 个 Windows 桌面场景及 546 项 Vitest 测试通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程与临时目录已清理。[项目入口](./DESIGN.md#26-首页空会话) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 b4d50c4](https://github.com/Murmureeee/Pilot/commit/b4d50c4225c007e5b53ac0a066534006c87058b4)

- **差异批注。** 在「变更」页签的文本差异中批注单行或同一区块内的连续行，支持鼠标和键盘选区。汇总时可编辑或移除批注，加入草稿后保留原有内容，随正常发送把批注、工作目录相对路径、旧版和新版位置及差异节选交给 Agent。删除行保留旧版引用，与工作树对应的新版引用可定位文件。Windows 隔离场景实测了子目录中的修改和删除、批注编辑与移除、原草稿保留、重载恢复以及首次发送前的会话状态。本地模型夹具确认只收到一条用户消息，并核对了行号、节选和文件定位。中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放下复核了布局与焦点，批注对话框最低文字对比度为 5.67:1。八步验证、27 个桌面场景及 540 项 Vitest 测试通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。[差异批注](./DESIGN.md#210-审查面板) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 b1fcae3](https://github.com/Murmureeee/Pilot/commit/b1fcae3447aee27f7a73f181426d9de45465f9c2)

- **分支与推送。** 从「变更」页签新建或切换本地分支。推送确认显示有效远端、目标分支和提交，执行前复核本地与远端状态。通过已登录的 `gh` 为已发布到 GitHub.com 的分支创建 PR，可修改基准分支以及根据任务与提交预填的标题和说明。Windows 裸仓库实测了新建与切换、取消推送、确认推送和首次推送后的上游跟踪。PR 用隔离的 `gh` 可执行夹具验证任务预填、编辑后的多行说明、结果链接和临时文件清理。推送和 PR 对话框覆盖中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放，并核对键盘操作与焦点恢复。推送预览最低文字对比度为 5.67:1。八步验证和 26 个桌面场景通过，Vitest 52 个文件共 536 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。[变更页签](./DESIGN.md#210-审查面板) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 db2283d](https://github.com/Murmureeee/Pilot/commit/db2283d19646a351304b891686e48b7508a58ee8)

- **回合后验证。** 从「验证」页签为项目保存一条命令及其 Shell，Agent 成功完成执行回合后自动运行。结果随任务保存在原会话。已有验证在运行时按会话排队，启动前复核配置。失败结果可一键把命令、退出码和日志交给原会话的 Agent，输入框保留草稿。Windows 隔离场景用本地模型接口夹具验证了工具调用期间等待、切换项目后的结果归属、失败回传、审批修复文件、自动通过、重启恢复和停用。配置对话框通过中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放检查，最低文字对比度为 5.67:1。八步验证和 25 个桌面场景通过，Vitest 51 个文件共 525 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。[验证页签](./DESIGN.md#210-审查面板) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 70d89ef](https://github.com/Murmureeee/Pilot/commit/70d89ef0cd129eb038e9e2e39d6c5c9923f31e4b)

- **记忆。** 用户可从输入框用 `#` 快速记录约定，也可在回复下方审阅 Agent 的记忆建议。审阅框支持编辑内容、选择项目指令或全局个性化、预览差异、确认保存和撤销。项目范围追加到生效的根目录指令，两种文件均缺少时建立 `AGENTS.md`。保存与撤销核对目标内容，发现后续改动时显示处理方式。Windows 隔离场景验证了草稿取消和保留、直接保存与撤销、新建文件撤销、Agent 建议、带 `#` 原文发送，以及重启后两种范围的记忆进入模型请求。界面通过中英文、亮暗主题、1100 × 750、720 × 480 和窄窗 150% 缩放检查，最低文字对比度为 5.67:1。八步验证与 23 个桌面场景通过，Vitest 51 个文件共 522 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。[输入坞](./DESIGN.md#28-输入坞) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 fc1567f](https://github.com/Murmureeee/Pilot/commit/fc1567ffa0549407c8c8dc30cdbfbd91644f77e9)

### 2026-11-25

- **指令兼容。** 项目根目录和适用的子目录优先读取 `AGENTS.md`，缺少时读取 `CLAUDE.md`。`@` 引用和内置文件、搜索工具的目标路径会加载对应子目录的规则。首次写入或编辑发现新指令时，Agent 会先收到对应规则，再重试并按原会话权限处理。「指令来源」显示每份文件的适用目录、路径、读取状态和优先级。Windows 本地模型接口夹具实测了草稿中的 `@` 引用、模型收到规则的顺序、写入前提示、重试审批和重启后来源恢复。对话框覆盖中英文、亮暗主题、1100 × 750 和 720 × 480，窄窗 150% 缩放下验证了键盘滚动及关闭后的焦点恢复。最低文字对比度为 5.67:1。八步验证和 20 个桌面场景通过，Vitest 50 个文件共 515 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程已退出，独立测试目录已从临时路径清理。[指令来源](./DESIGN.md#25-主列顶栏) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 9ffd218](https://github.com/Murmureeee/Pilot/commit/9ffd2189f0ed7d74863ef392893715ebea87484d)

- **联网工具。** Agent 可读取公开网页和通过 DuckDuckGo 搜索。输入坞显示目标域名、网址或搜索词。会话与已保存授权按工具和完整域名匹配，权限设置可撤销，跨域跳转需对新网址发起请求。读取公开 HTML 和纯文本，正文最多 12,000 个字符，搜索结果最多五条。来源随会话保存并可在系统浏览器打开。Windows 桌面夹具验证了审批前无联网、同域授权复用、跨域拒绝、正文裁剪、重载后来源和撤销。实网验证了搜索返回 Electron 官方文档及读取 example.com。审批与来源覆盖中英文、亮暗主题、1100 × 750 和 720 × 480，窄窗复验 150% 缩放和键盘操作。八步验证与 18 个桌面场景通过，Vitest 50 个文件共 513 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时目录已清理。[审批卡](./DESIGN.md#29-审批卡) · [工具轨迹](./DESIGN.md#27-对话流) · [提交 1ec44a1](https://github.com/Murmureeee/Pilot/commit/1ec44a14580bd29733b5aaed4ae5a5bd146fddd0)

- **交互式终端。** 审查面板可从任务工作目录打开设置中选定的 Shell，支持输入、停止和复制选区或输出。打开终端保留原草稿，首条消息发送后沿用同一终端。Agent 通过命令审批启动后台命令，可读取和停止本次任务的进程。运行中的后台进程随任务结束清理，手动 Shell 在应用退出时清理。Windows 实测 PowerShell、Git Bash、`Ctrl+C` 中断、系统剪贴板、后台命令审批和子进程清理，以及取消退出后继续使用终端。设计验收覆盖两种语言、亮暗主题、1100 × 750 和 720 × 480，并在窄窗检查 150% 缩放和键盘焦点。八步验证和 17 个桌面场景通过，Vitest 49 个文件共 502 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。Windows x64 打包目录实测终端输入与停止。测试进程和临时目录已清理。[审查面板](./DESIGN.md#210-审查面板) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 d46a223](https://github.com/Murmureeee/Pilot/commit/d46a22323e0faf75b61928ebab6b66402ee7eca6)

- **附件与拖放。** 输入坞支持选择、粘贴和拖放图片，可查看大图或逐张移除。图片随草稿和消息恢复，工作目录内的其他文件或文件夹拖入后生成 `@` 引用。模型选择器显示图像能力。切到文本模型时保留草稿图片并提示换模型或移除图片，历史图片仍可预览。Windows 隔离验收用本地 OpenAI 兼容接口夹具核对图文请求、纯图片请求，以及移除草稿图片后继续原会话的文本请求。实测草稿重启恢复、原消息预览、项目范围内外文件拖放和键盘焦点恢复。输入坞在 1100 × 750 和 720 × 480 下通过中英文与亮暗主题八种组合，图片预览通过窄窗 150% 缩放检查。八步验证和 14 个桌面场景通过，Vitest 48 个文件共 492 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常，测试进程和临时数据已清理。[输入坞](./DESIGN.md#28-输入坞) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 acba84e](https://github.com/Murmureeee/Pilot/commit/acba84e4654cfa8e04725c5834f82647d417b69b)

- **命令面板与斜杠命令。** `Ctrl+K` 搜索操作、项目、会话和设置分区，可直接切换主题、语言与会话权限，打开模型、审查页签，或运行项目默认验证。`/` 菜单共用这些动作定义，提供 `/compact`、`/clear`、`/init`、`/review` 和 `/diff`。全局提示词模板在「设置 → 个性化」管理，用 `{{参数名}}` 定义参数，从 `/prompt-名称` 或面板填入草稿。Windows 隔离验收用本地模型接口夹具实际生成并审批写入 `AGENTS.md`，核对审查请求、压缩保留重点、测试输出和退出码、空白聊天及模板取消、恢复、编辑和删除。命令面板和斜杠菜单通过 1100 × 750、720 × 480 的中英文与亮暗主题八种组合，并在窄窗复验 150% 缩放。八步验证和 12 个桌面场景通过，Vitest 47 个文件共 487 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常，测试进程与临时数据已清理。[命令面板](./DESIGN.md#211-命令面板) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 008e40a](https://github.com/Murmureeee/Pilot/commit/008e40a6955aaba414120e899050684f887b2352)

- **搜索与导出。** 用 `Ctrl+K` 按项目搜索消息、文件名和命令，选择片段后打开原会话并定位到命中处。`Ctrl+F` 在会话内查找，从 `⋯` 菜单可导出 Markdown。Windows 隔离验收的十个场景通过，实测项目范围切换、跨会话跳转、展开折叠步骤、键盘前后跳转和焦点恢复。保存场景替换了系统对话框的返回值，核对取消后无文件、确认后写入的 Markdown 包含消息、文件和命令。搜索控件在 1100 × 750 和 720 × 480 下通过中英文与亮暗主题八种组合，并在窄窗复验 150% 缩放。八步验证通过，Vitest 46 个文件共 480 项通过，Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时数据已清理。[命令面板](./DESIGN.md#211-命令面板) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 d1c2676](https://github.com/Murmureeee/Pilot/commit/d1c2676d83f4ab6e39ccf6311fbe3aafa9153faa)

- **首条消息发送时创建会话。** 空白新聊天独立保存内容、项目、模型、权限和计划模式。发送前的草稿可在重启或重新打开项目时恢复，首条消息被接受后才加入会话列表。Windows 隔离验收覆盖输入、切换权限、切换 `/plan`、重启恢复草稿和首条消息创建会话。八步验证和九个桌面场景通过，Vitest 474 项通过。测试进程和临时数据已清理。[首页与草稿](./DESIGN.md#26-首页空会话) · [提交 851fca9](https://github.com/Murmureeee/Pilot/commit/851fca9eab5ce6f215a5c250807947f21ff664c9)

- **计划模式入口调整。** 在输入框的 `/` 菜单用 `/plan` 启用或退出规划。输入框单独显示规划状态，`Shift+Tab` 循环切换确认模式、只读和完全访问。明确更改会话权限后，审阅卡显示计划将使用的权限。Windows 隔离验收覆盖键盘与鼠标选择、草稿保留、规划期间切换权限、重启恢复计划，以及确认后的文件审批与写入。八步验证和八个桌面场景通过，Vitest 474 项通过。测试进程和临时数据已清理。[输入坞](./DESIGN.md#28-输入坞) · [提交 1a6a768](https://github.com/Murmureeee/Pilot/commit/1a6a768c4d9ba64632d9e3f03cd3ec67d1d9ad16)

- **计划模式。** 在会话权限菜单、命令面板或用 `Shift+Tab` 进入。Agent 在规划期间可读取和搜索，并提交 Markdown 计划。输入坞支持编辑、保存、放弃和确认执行，待确认计划随会话恢复。确认后用进入计划模式时的权限执行已审阅的版本。Windows 隔离桌面使用本地 OpenAI 兼容接口夹具，实测读取、编辑、重启恢复和确认后的文件审批及写入。审阅卡在 1100 × 750、720 × 480 下通过中英文、亮暗主题八种组合，状态标题最低对比度为 5.03:1。窄窗 150% 缩放时复验编辑、取消及焦点返回。八步验证和八个桌面场景通过，Vitest 46 个文件共 473 项通过。Electron 冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时数据已清理。[输入坞](./DESIGN.md#28-输入坞) · [场景脚本](../scripts/verify-windows-ui.mjs) · [提交 7c62fdd](https://github.com/Murmureeee/Pilot/commit/7c62fdd4320ff505ec146452d2e2c2fea552392f)

- **Linux 更新入口。** 从应用菜单或设置「关于」检查更新。AppImage 与 Debian 安装包用 Linux 更新清单选择并校验各自的下载文件。AppImage 确认后保留原路径替换并重启，Debian 包提供下载位置，由系统包管理器安装。Linux 隔离验收从 `0.0.1` 测试包更新到 `0.5.0` 候选包，确认 AppImage 替换失败时保留原文件，重试后保留原数据目录和草稿。Debian 包通过版本检查和下载校验，文件管理器收到安装包所在目录，候选包也在隔离容器中通过 apt 安装、启动和卸载。软件更新对话框在 1100 × 750 和 720 × 480 下通过中英文、亮暗主题八种组合，并核对了键盘打开、操作和焦点返回。Windows 八步验证与六个桌面场景通过，Vitest 465 项通过。[提交 124915d](https://github.com/Murmureeee/Pilot/commit/124915da55ecb85480f58ab753469b16cff82414) · [提交 022d04a](https://github.com/Murmureeee/Pilot/commit/022d04a45cb28ca9ff99e626de646189755f7791) · [Windows 安装回归](https://github.com/Murmureeee/Pilot/actions/runs/45576659838) · [Linux 更新回归](https://github.com/Murmureeee/Pilot/actions/runs/45577825926)

- **Pilot v0.5.0 发布。** 交付里程碑 5「工作台结构与反馈」。GitHub Releases 提供 Windows x64 安装包、更新清单和 blockmap，以及 Linux x64 AppImage 和 Debian `.deb`。本地八步验证、465 项 Vitest 测试和六个桌面场景均通过。CI 验证了 Windows 新装、卸载、旧版 HTTPS 升级、数据保留和自定义安装目录，并在隔离环境启动了两种 Linux 包。公开更新验收从 `0.1.0` 升级到 `0.5.0`，安装包 SHA-512 与 `latest.yml` 一致。另用 `v0.4.0` 直接从公开更新源下载 `v0.5.0`，校验下载包与正式资产一致。用两个正式安装包内的应用依次打开同一隔离数据目录，确认会话转录逐字节一致，原会话可继续对话，草稿、设置、语言、主题和已启用的技能均保留。Windows 发行包冷启动到输入框可用用时约 0.52 秒，120 个流式增量最大渲染延迟 19 毫秒，500 条消息滚动帧间隔 P95 为 16.7 毫秒。切换会话 20 次，强制垃圾回收后的渲染进程工作集约从 189 MiB 升至 190 MiB。本地测试进程和临时数据已清理。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.5.0) · [打包与安装验收](https://github.com/Murmureeee/Pilot/actions/runs/45562057076) · [公开更新验收](https://github.com/Murmureeee/Pilot/actions/runs/45564355087) · [发版提交 ad599ca](https://github.com/Murmureeee/Pilot/commit/ad599ca12d575bfd9a9b738cf5842819edf1911f)

- **界面场景脚本。** 新增 `pnpm verify:windows:ui`，Windows 本地和 CI 的六个场景均通过。测试使用隔离数据目录和本地模型接口夹具，打开项目时替换一次原生目录选择器的返回结果。场景覆盖首次配置、流式回复、键盘允许和拒绝写入并恢复草稿、设置导航与保存，以及重启恢复设置和会话。审查面板在 1100 × 750、720 × 480 下通过中英文和亮暗主题的八种组合，窄窗缩放至 150% 时复核了审查面板、侧栏和焦点恢复。修复了 Windows 8.3 短路径下的普通文件夹消息回退，并用同一短路径场景确认预览、重启恢复和实际回退。按序通过八步验证，Vitest 465 项通过，Electron 冒烟返回 `ok: true`，开发版已挂载且无未捕获异常。退出后确认测试进程和临时目录已清理。[场景脚本](../scripts/verify-windows-ui.mjs) · [提交 e00b2be](https://github.com/Murmureeee/Pilot/commit/e00b2be4b7beb623d3fd1cef424805b918573d5c) · [提交 96a128b](https://github.com/Murmureeee/Pilot/commit/96a128b2cc0a4355b5a5d296e4636a273838dcf7) · [Windows CI](https://github.com/Murmureeee/Pilot/actions/runs/45560391685)

- **键盘与主题。** 新增 `Ctrl+L` 聚焦输入框、`Shift+Tab` 切换会话权限、`↑` 取回带引用的上一条消息，以及在提示后 2 秒内再按 `Esc` 停止任务。应用菜单、命令面板和设置均显示快捷键。Windows 隔离实例用本地模型和系统目录选择器测试替身走通打开项目、文件与技能引用、审批、查看差异、撤销、验证输出滚动和暂存提交，核对了焦点恢复及浮层优先处理 `Esc`。中英文、亮暗主题在 1100 × 750 和 720 × 480 下通过八种组合检查。窄窗 150% 缩放下复验审查面板和命令面板，另验证键盘切换主题及模拟系统配色变化。「完全访问」标记在八种组合里测得最低对比度 5.25:1。八步验证通过，Vitest 465 项通过，冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程与临时数据已清理。[键盘规范](./DESIGN.md#6-键盘) · [提交 51a59e5](https://github.com/Murmureeee/Pilot/commit/51a59e536e87a4724cd4e500e88540d997a6a0b6)

- **消息操作。** 用户可复制消息、从所选消息分叉，或在新聊天编辑原文和文件、技能引用后重发。助手回合支持复制、以原始提问在新聊天重试，以及预览后续消息和任务改动后回退。Git 回退核对工作树与暂存区，普通文件夹使用内置文件工具快照。Windows 隔离开发版用本地模型接口和剪贴板测试替身核对了六个操作，实测取消、文件及暂存内容变化后重新预览、保留用户改动、重启和旧版纯文本聊天回退。中英文、亮暗主题在 1100 × 750 与 720 × 480 下通过八种组合检查，150% 缩放下验证了键盘操作和焦点恢复。八步验证通过，Vitest 462 项通过，冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程与临时数据已清理。[对话流](./DESIGN.md#27-对话流) · [提交 04dee38](https://github.com/Murmureeee/Pilot/commit/04dee3818d3552901659b7fa9524f5b1f409801d)

- **审批细节。** 审批卡显示实际工作目录、目标文件、命令环境与授权范围。新建、覆盖和编辑支持逐行差异，MCP 请求显示服务名、工具名和格式化 JSON。需要确认的同批调用依次编号，审批决定及保存的范围随工具步骤留存。Windows 隔离开发版用本地模型与 MCP 接口复核四项连续审批、自动放行的读操作、一次允许、拒绝、会话授权和 PowerShell 持久授权。确认预览后更改的文件保留原有改动，重启后可回看已保存决定。中英文和亮暗主题在 1100 × 750、720 × 480 下通过八种组合检查。150% 缩放下复测差异区滚动、审批按钮可见和键盘焦点返回。八步验证通过，Vitest 458 项通过，冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程及临时数据已清理。[审批卡](./DESIGN.md#29-审批卡) · [提交 a1e271a](https://github.com/Murmureeee/Pilot/commit/a1e271aa1ce9d621ab61033def0ce0c9dd252541)

- **对话流收敛。** 活动摘要显示从本次回合开始处理到最终回复的耗时、步数和失败步数。起止时间随 JSONL 转录保存，旧回合继续显示步数。上下文用量弹层持续显示本会话累计 token 与费用，模型上限未知时仍可查看。Windows 隔离开发版用本地 OpenAI 兼容接口夹具复核工具执行与审批等待计入耗时、失败详情展开、计划回到轨迹、重试单独计时和重启恢复。弹层打开时累计值从 1,200 token、$0.0028 更新到 4,200 token、$0.0098，切换会话及重启后核对了各自用量。中英文和亮暗主题在 1100 × 750 与 720 × 480 下通过八种组合检查，另以 150% 缩放复核键盘开合与焦点。八步验证通过，Vitest 457 项通过，冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程和临时数据已清理。[对话流](./DESIGN.md#27-对话流) · [输入坞](./DESIGN.md#28-输入坞) · [提交 558c0e0](https://github.com/Murmureeee/Pilot/commit/558c0e054ea2e6e51fc5def1ae8e99666992adcf)

- **通知与提醒。** 窗口失焦或对应会话不可见时，待审批、完成和失败发送桌面通知，Windows 同时请求任务栏闪烁。「常规 → 通知」的开关即时生效，重启后保留，后台完成仍标为未读。归档、恢复、复制聊天全文和移除最近项目显示可关闭的提示条。Windows 隔离开发版用本地模型接口夹具核对三种通知的原生显示事件与任务栏调用，捕获待审批通知的原生点击，窗口恢复后焦点落到审批卡。完成与失败的跳转用 Electron 点击事件夹具核对。实测了前台抑制、后台未读及返回清除、关闭提醒后重启、提示条自动消失、键盘关闭和复制失败反馈。通知设置在 1100 × 750 和 720 × 480 下覆盖中英文及亮暗主题，另以 150% 缩放验证键盘切换。八步验证通过，Vitest 457 项通过，冒烟返回 `ok: true`，开发版挂载且无未捕获异常。测试进程与临时数据已清理。[状态模型](./DESIGN.md#3-状态模型) · [提交 8353c95](https://github.com/Murmureeee/Pilot/commit/8353c954aed083dc2e4593ebe431a80b3de0f7f7)

- **侧栏状态。** 主进程按会话保存最近的运行结果，后台失败时对应会话显示红点，重启后恢复，重试成功后清除。项目菜单可在文件管理器中打开目录或将其移出最近项目，关联聊天保留在「其他项目」。Windows 隔离实例用本地 OpenAI 兼容接口夹具核对后台失败、未读优先级、重启与重试，用 Electron Shell 调用夹具核对传入的项目路径，并实测目录失效时的反馈、移除后焦点返回及重新打开项目。中英文与亮暗主题在 1100 × 750 和 720 × 480 下共通过八种组合检查，另外复测 150% 缩放。八步验证通过，Vitest 450 项通过，测试进程和临时数据已清理。[侧栏设计](./DESIGN.md#24-侧栏) · [提交 68a19e2](https://github.com/Murmureeee/Pilot/commit/68a19e2a75831dcdcea071332ed4ca45e5429006)

- **统一审查面板。** 变更、文件预览与验证共用右侧面板。顶栏显示去重后的变更文件数和验证状态，并排时可拖拽或用方向键调宽。Windows 隔离实例实测三档布局、页签和文件选择、滚动与焦点恢复，重启后恢复面板宽度和四条会话验证记录。Git 场景覆盖暂存、选择性提交和检查点撤销，普通文件夹覆盖工具差异与确认撤销。验证场景覆盖实时输出、退出码、失败重跑、成功折叠和停止。中英文、亮暗主题在 1100 × 750 与 720 × 480 下共复核八种组合，并在 150% 缩放下验证键盘切换。八步流水线通过，Vitest 通过 443 项，Electron 冒烟返回 `ok: true`，开发版成功挂载且无未捕获异常。测试进程与临时数据已清理。[设计规范](./DESIGN.md#210-审查面板) · [提交 3081c53](https://github.com/Murmureeee/Pilot/commit/3081c53b2769de8abc1ab7ae086b4700ce81db77)
- **Pilot v0.4.0 发布。** 交付里程碑 4「安全与可靠性」。GitHub Releases 提供 Windows x64 安装包、更新清单和 blockmap，以及 Linux x64 AppImage 和 Debian `.deb`。本地八步验证和 440 项测试通过。CI 验证了 Windows 新装、卸载、HTTPS 更新和自定义安装目录保留，并在隔离环境启动了两种 Linux 包。Windows 从公开 HTTPS 更新源由 `0.1.0` 升级到 `0.4.0`，安装包 SHA-512 与 `latest.yml` 一致，重启后保留了会话、设置、语言、主题和已启用的技能。另在 Windows 使用同一路径分别启动 `v0.3.1` 和 `v0.4.0` 正式安装包内的应用，确认原会话、设置、语言和主题得到保留，旧的无范围命令规则显示为停用且下次运行会重新询问。测试进程已退出，隔离目录已移入回收站。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.4.0) · [打包与安装验收](https://github.com/Murmureeee/Pilot/actions/runs/45429790005) · [公开更新验收](https://github.com/Murmureeee/Pilot/actions/runs/45433991131) · [发版提交 599934d](https://github.com/Murmureeee/Pilot/commit/599934ddff3ad2593b700d4c94c3a71c6078cb12)

### 2026-11-24

- **代理验证。** 模型流式请求和压缩摘要、模型目录、连通性测试、Streamable HTTP MCP 和 Windows 更新使用 Electron 的代理配置，支持系统代理及 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY`。Windows 隔离打包对照中，原版在 Chromium 代理夹具下通过 1/5 项，仅设置 `HTTPS_PROXY` 时通过 0/5 项。修复后两种模式均通过 5/5 项，覆盖模型流式回复、模型目录、连通性测试、MCP 工具发现及更新清单与下载。更新下载的 SHA-512 均匹配，环回和 `NO_PROXY` 直连也通过。另用本机 Windows 系统代理访问公开仓库，响应为 HTTP 200。八步验证和 440 项测试通过，测试进程已退出，隔离目录已移入回收站。[开发路线图](./PLAN.md#4-安全与可靠性) · [提交 4aaf304](https://github.com/Murmureeee/Pilot/commit/4aaf3049f3380082571ac10088de29fd2ce2ba60)
- **会话追加写。** 运行期间把新增消息、已完成的工具结果和检查点写入同一条 JSONL 追加记录，结算与压缩时原子整理为完整转录。Windows 对照测量以 720 条消息、180 段长工具输出和约 18.07 MB 的转录为起点。36 次在途保存的 P95 从 22.58 ms 降到 0.23 ms，累计写入从约 676.54 MB 降到 1.21 MB。隔离实例用本地模型桩复测旧转录、强制退出、损坏行和缺少换行的尾记录，核对工具原文、插话、草稿和检查点恢复。在中断状态压缩后续跑，确认已完成写入被拦截、用户后续修改得到保留，结算重启后转录完整。八步验证和 436 项测试通过，夹具、进程和临时数据已清理。[开发路线图](./PLAN.md#4-安全与可靠性) · [提交 ec8632b](https://github.com/Murmureeee/Pilot/commit/ec8632b2f3a78388b3ecc8b97978262a77b7252e)
- **技能按需加载。** 请求仅带技能清单，模型用到时通过 `read_skill` 读取技能目录里的正文和附带文件。Windows 隔离实例通过本地 OpenAI 兼容端点桩验收了十个已启用本机技能、两种项目来源、切换项目、按任务选择停用技能、跨目录及 junction 读取拦截，以及 PowerShell 脚本经审批后运行。实测设置页导入、启用、预览和确认删除，重启后核对项目发现及本机启用和删除状态。列表、详情与删除对话框覆盖中英文、亮暗主题、1100 × 750 和 720 × 480，150% 缩放下复核键盘滚动、Esc 取消及焦点恢复。八步验证和 432 项测试通过，测试进程和临时数据已清理。[开发路线图](./PLAN.md#4-安全与可靠性) · [设计规范](./DESIGN.md#212-设置视图) · [提交 19fa968](https://github.com/Murmureeee/Pilot/commit/19fa96833a284b75b4058a4d04aa96537eebe722)
- **上下文压缩。** 按模型生效上限的 80% 触发自动压缩，优先缩短较早的工具输出，需要时用当前模型生成摘要。用量弹层和 `/compact [保留重点]` 支持手动压缩，对话标记可展开查看摘要。Windows 隔离实例使用本地 OpenAI 兼容端点桩，实测降低模型上限后自动压缩、计划和文件引用保留、手动保留重点、取消摘要请求，以及超限后沿用工具结果继续且夹具文件只写入一次。重启后核对压缩标记、会话累计用量和原始转录。用量弹层、压缩标记和超限错误卡覆盖中英文、亮暗主题、1100 × 750 和 720 × 480，150% 缩放下验证 Tab、Enter、Esc、焦点返回和草稿保留。八步验证和 428 项测试通过，测试进程与临时数据已清理。[开发路线图](./PLAN.md#4-安全与可靠性) · [设计规范](./DESIGN.md#27-对话流) · [提交 e6d3aec](https://github.com/Murmureeee/Pilot/commit/e6d3aec8c82932069581eeed73ed16879a5d3300)
- **模型能力配置。** 读取和刷新模型目录时解析上下文、输出、图像输入、思考支持和已知费率，逐模型覆盖与目录数据分别保存。Windows 隔离实例通过本地协议桩从旧模型记录导入能力，实测刷新保留覆盖、上下文占用即时更新、请求采用输出上限与思考设置、目录费率计费。重启后复核覆盖，清除后恢复新目录值。模型能力对话框通过中英文、亮暗主题、1100 × 750 和 720 × 480 的组合检查，150% 缩放下复核 Tab、Esc 和焦点返回。八步验证和 421 项测试通过，测试进程和临时数据已清理。[开发路线图](./PLAN.md#4-安全与可靠性) · [设计规范](./DESIGN.md#212-设置视图) · [提交 569fe95](https://github.com/Murmureeee/Pilot/commit/569fe95d8d61d0840ac003d8834caa547bfde2aa)
- **失败重试。** 单次模型请求支持三次可取消的自动退避，输入坞显示序号和倒计时。错误卡区分连接中断、限流、服务端错误、凭据、额度和模型能力问题，提供可展开的脱敏详情及对应操作。Windows 隔离实例用本地模型协议桩实测了流式断连、429、`Retry-After`、502 恢复、键盘取消、重试用尽和重启后沿原任务继续。核对了工具结果与运行标识，夹具文件只写入一次，草稿保留且焦点回到输入框。凭据、额度与模型能力错误各发送一次请求，设置按钮进入模型提供方页。错误卡通过中英文、亮暗主题、1100 × 750、720 × 480 和 150% 缩放复核。八步验证和 417 项测试通过，测试进程和临时数据已清理。[开发路线图](./PLAN.md#4-安全与可靠性) · [设计规范](./DESIGN.md#27-对话流) · [提交 a875669](https://github.com/Murmureeee/Pilot/commit/a8756697a6ee1989b7be5ba61584fc0db0ccd300)
- **命令执行。** 停止和超时与验证命令共用进程树终止逻辑。成功和失败的输出共用 100,000 字符上限，保留首尾并报告省略长度。模型可指定 1–300 秒的超时，默认 60 秒，超时结果包含已运行时长。Windows 隔离实例经 PowerShell 和 Git Bash 实测点击停止与 2 秒超时均结束夹具父子进程，核对了模型收到的成功、失败和超时结果，并复验了 1 秒下限。工具轨迹通过中英文、亮暗主题、1100 × 750 和 720 × 480 的组合复核，Tab 可达，Enter 可开合并保留焦点。八步验证和 408 项测试通过，测试进程与临时目录已清理。[开发路线图](./PLAN.md#4-安全与可靠性) · [设计规范](./DESIGN.md#27-对话流) · [提交 0b64d87](https://github.com/Murmureeee/Pilot/commit/0b64d87d16a5d84946a5b1c1c5a50efc9ddd525a)
- **运行对象拆分。** `AgentRun` 管理一次运行的状态、工具审批、插话队列、检查点、中止和 Git 任务快照，按运行安装并清理 Pi SDK 钩子。`AgentHost` 负责会话选择、Agent 缓存和工作区审查。八步验证和 403 项测试通过，新增回归覆盖启动通知期间请求退出和续跑时阻止重复执行已记录操作。Windows 隔离实例验证了切换会话时审批与队列归属、清空队列、停止期间处理旧运行请求、结算后的 Git 审查，以及进程中断后恢复检查点和草稿、用新运行 ID 续跑。测试进程和临时数据已清理。[开发路线图](./PLAN.md#4-安全与可靠性) · [运行对象](../src/main/agent-host/run.ts) · [提交 db9c3f6](https://github.com/Murmureeee/Pilot/commit/db9c3f662476fdee05ba0bbf810f35cff168276d)
- **格式化与静态检查配置。** 新增 Oxfmt 配置，启用导入、Tailwind CSS 类名和 `package.json` 排序。本地 `pnpm format`、`pnpm format:check` 和 Windows CI 使用相同的文件范围。Oxlint 补齐基础插件，警告会使检查失败。对原地排序和反转、局部辅助函数、负索引 `Array.with()` 配置了 Unicorn 例外。首轮整理 195 个源码和测试文件，复核了副作用导入、类名合并结果和 CSS 编译输出。本地八步验证和 401 项测试通过，Oxlint 零诊断。Windows CI 通过。[Oxfmt 配置](../.oxfmtrc.json) · [Oxlint 配置](../.oxlintrc.json) · [排序文档](https://oxc.rs/docs/guide/usage/formatter/sorting.html) · [提交 5a0f39a](https://github.com/Murmureeee/Pilot/commit/5a0f39aa35104c2c355926c6aac4d2eaa518bd59) · [Windows CI](https://github.com/Murmureeee/Pilot/actions/runs/45375470237)
- **危险命令。** 主进程先判定危险规则，再考虑会话授权、已保存授权和完全访问模式。命中规则时用红色审批卡说明风险，只能本次允许或拒绝。命令识别覆盖破坏性 Git 操作、下载后直接执行的管道、磁盘与分区工具和项目外递归删除。八步验证和 401 项测试通过。Windows 隔离实例在 PowerShell 和 Git Bash 验证了组合命令触发审批、完全访问下仍询问、拒绝长期授权应答、`git clean -n` 单次放行及下次再次询问。审批卡与权限设置覆盖中英文、亮暗主题和两种验收尺寸。实测键盘操作、草稿与焦点恢复，以及应用缩放至 158% 后的审批。测试进程和临时数据已清理。[开发路线图](./PLAN.md#4-安全与可靠性) · [设计规范](./DESIGN.md#29-审批卡) · [提交 c7807ff](https://github.com/Murmureeee/Pilot/commit/c7807fff607602f9295622cee136d95b38d14619)
- **命令授权范围。** PowerShell 和 Git Bash 的命令按 Shell 与参数前缀授权。审批卡显示完整命令、实际工作目录和长期授权范围，权限设置显示规则并提供撤销。旧的无范围命令授权已停用。八步验证和 330 项测试通过。Windows 隔离实例使用本地模型桩和临时 Git 项目，验证了 `pnpm test`、`git status` 的参数边界、组合命令逐段核对、重定向重新询问，以及两种 Shell 的保存、重启和撤销。审批与设置覆盖中英文、亮暗主题和 1100 × 750、720 × 480 两种尺寸。实测 Tab 导航、Enter 本次允许、Esc 关闭菜单或拒绝，以及草稿与焦点恢复。应用缩放至 158% 时仍可用键盘滚动长命令。验收后已退出测试进程并删除临时数据。[开发路线图](./PLAN.md#4-安全与可靠性) · [设计规范](./DESIGN.md#29-审批卡) · [提交 068a2c3](https://github.com/Murmureeee/Pilot/commit/068a2c394d4ef5bde51bf5b69b92d939deaf283f)
- **Pilot v0.3.1 发布。** 交付里程碑 3「基础稳健性」六项，以及设置导航与对话界面改进。GitHub Releases 提供 Windows x64 安装包、更新清单和 blockmap，以及 Linux x64 AppImage 和 Debian `.deb`。本地八步验证和 258 项测试通过。CI 验证了 Windows 新装、配置向导、升级保留自定义安装目录及卸载，并在隔离环境启动了两种 Linux 包。Windows 从公开 HTTPS 更新源将 `0.1.0` 升级到 `0.3.1`，安装包 SHA-512 与 `latest.yml` 一致，升级后保留了会话转录、设置、语言、主题和已启用的技能。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.3.1) · [发版提交 7ea9d4d](https://github.com/Murmureeee/Pilot/commit/7ea9d4d87091d54bb459aac3fac67b8976de3079) · [打包与安装验收](https://github.com/Murmureeee/Pilot/actions/runs/45345620520) · [公开更新验收](https://github.com/Murmureeee/Pilot/actions/runs/45346813398)
- **运行期间不休眠。** Agent 任务和验证命令共用一个系统睡眠阻止，屏幕仍可按系统设置熄灭。等待审批和停止收尾期间继续持有，最后一项工作结束后释放。八步验证和 258 项测试通过。Windows 隔离实例核对了 Electron 原生阻止状态，覆盖最小化、任务和验证重叠运行、验证命令失败或停止、模型端点返回失败和从检查点续跑。退出确认采用受控应答，验证了取消后继续持有、确认后停止工作并释放。[开发路线图](./PLAN.md#3-基础稳健性) · [提交 4910551](https://github.com/Murmureeee/Pilot/commit/4910551dfdee8b6533345794bbe8ca80632f434c)
- **窗口与布局记忆。** 按数据目录恢复窗口位置、大小和最大化状态，以及侧栏宽度和收起状态。窄窗打开审查面板时临时收起侧栏，保留用户选择。八步验证和 255 项测试通过。Windows 隔离实例验证了最大化后最小化退出再重启、还原原窗口尺寸和位置、拖拽调整侧栏与快捷键展开、窄窗自动收起、屏外窗口回到主屏以及损坏记录回退。侧栏控件覆盖中英文、亮暗主题和 1100 × 750、720 × 480 两种窗口尺寸。运行中移除副屏由单元测试模拟。[开发路线图](./PLAN.md#3-基础稳健性) · [设计规范](./DESIGN.md#24-侧栏) · [提交 e3c79ed](https://github.com/Murmureeee/Pilot/commit/e3c79eda1648396c7e10c954f2778d11053acc5e)
- **退出确认。** 关窗、`Ctrl+Q` 和更新重启共用主进程的确认流程。取消后任务与验证命令继续运行。确认后保存 Agent 的可续跑检查点，结束验证进程树并保存已中断记录，再退出或启动安装。八步验证和 247 项测试通过。Windows 隔离实例验证了取消 `Ctrl+Q`、确认关窗、恢复草稿及续跑原任务。更新入口用隔离安装桩验证了取消后保留下载状态，以及确认后先清理和保存再交给安装器。更新按钮覆盖中英文、亮暗主题和 1100 × 750、720 × 480 两种窗口尺寸。[开发路线图](./PLAN.md#3-基础稳健性) · [设计规范](./DESIGN.md#23-标题栏与应用菜单) · [提交 2e317df](https://github.com/Murmureeee/Pilot/commit/2e317df)
- **界面崩溃恢复。** React 组件异常时显示原因和「重新加载」「查看日志」。渲染进程退出或失去响应时，由主进程显示原生恢复提示。终止无响应进程后等待它退出，再重载同一个窗口。八步验证和 242 项测试通过。Windows 隔离实例验收了真实进程崩溃、界面卡死后重载、原会话和草稿恢复、原审批继续处理，以及组件报错时的键盘重载和日志入口。恢复页覆盖中文、英文、亮色、暗色和 1100 × 750、720 × 480 两种窗口尺寸。[开发路线图](./PLAN.md#3-基础稳健性) · [设计规范](./DESIGN.md) · [提交 4e9440b](https://github.com/Murmureeee/Pilot/commit/4e9440b)
- **设置损坏保护。** 设置文件损坏时保存原样备份，再恢复默认设置。备份或写入受阻时保留原文件，界面提示恢复访问后重试。会话索引损坏时保留还能读取的条目，从转录和草稿文件找回其他会话。八步验证和 236 项测试通过。Windows 隔离实例验证了受阻时拒绝写入、键盘重试、备份内容、确认提示后重启、从侧栏打开找回的聊天及读取草稿。恢复提示覆盖中文、英文、亮色、暗色和 1100 × 750、720 × 480 两种窗口尺寸。[开发路线图](./PLAN.md#3-基础稳健性) · [设计规范](./DESIGN.md#212-设置视图) · [提交 027a103](https://github.com/Murmureeee/Pilot/commit/027a103)
- **单实例。** 按实际数据目录加锁。重复启动会唤醒已有主窗口，最小化时先还原，后启动的进程在加载设置和会话前退出。八步验证和 230 项测试通过。Windows 实测同一目录与目录联接都能还原并聚焦原窗口，两个独立目录的实例可以并行运行。Windows 验证脚本加入目录联接回归检查。[开发路线图](./PLAN.md#3-基础稳健性) · [Windows 验证](../scripts/verify-windows.mjs) · [提交 841d3f4](https://github.com/Murmureeee/Pilot/commit/841d3f4)
- **界面按设计规范对齐。** 新增强调色 `brand`，只用于未读圆点、链接与引用、焦点环、开关和复选框，侧栏焦点环与它同值。标题栏的菜单合并为一个应用菜单，主列顶栏改为 40 px 单行，放会话标题、项目、分支、审查开关和一个更多菜单。首页在未选择项目时提示并列出最近项目，选定项目后给出三个起步任务。侧栏项目行改为单行可折叠，同名项目带上一级目录，会话行用一个状态位表示待审批、运行中、停止中、已中断和未读，时间在悬停或键盘聚焦时换成操作按钮。回合给出回答后活动轨迹折成一行摘要，运行期间计划固定在输入坞上方，全部完成的计划在轨迹里收起。验收中修掉两个问题：发送后焦点还在输入框时审批卡拿不到焦点，`Enter` 和 `Esc` 无效；新一轮开始的间隙里上一回合会重新展开。八步验证通过，228 项测试通过。Windows 隔离实例里用调试端口走过首页、发送、审批（鼠标与键盘）、拒绝、计划、顶栏菜单与重命名、审查开关、侧栏悬停与右键菜单、未读、折叠后重载、`Tab` 焦点环和 12 个设置分区，覆盖中文亮色 1100 × 750、英文暗色 1100 × 750 与 720 × 480。没有验到的：需要先配置模型的首页状态和已中断状态位没有在运行中的应用里触发，中文暗色与英文亮色没有单独截图。侧栏失败状态、项目行更多菜单、摘要里的回合耗时留在路线图。[设计规范](./DESIGN.md) · [提交 e94771f](https://github.com/Murmureeee/Pilot/commit/e94771f)

### 2026-11-23

- **路线图补充实用功能。** 里程碑 4 加入技能按需加载：只注入技能的名称、说明和目录，模型用到时再读正文和附带文件。里程碑 6 加入记忆、分支与推送、差异批注、从系统进入、外部编辑器、辅助模型、技能与插件安装、发现页、项目级配置和 MCP 登录，其中引入第三方内容的三项排在命令授权范围和技能按需加载之后。里程碑 9 用用量统计、托盘与全局快捷键、页面预览、远程与容器项目替换原来的扩展包与模板。本次只改文档，已核对里程碑表与正文条目一致、本地链接有效。[开发路线图](./PLAN.md) · [提交 741fda0](https://github.com/Murmureeee/Pilot/commit/741fda0)
- **路线图补充基础稳健性。** 对照主进程、渲染层、打包和测试代码，整理出路线图没有覆盖的桌面应用基础项。新增里程碑 3「基础稳健性」，包含单实例、设置损坏保护、界面崩溃恢复、退出确认、窗口与布局记忆和运行期间不休眠，原里程碑 3 至 8 顺延为 4 至 9。安全与可靠性并入运行对象拆分、模型能力配置、会话追加写和代理验证，工作台结构与反馈并入界面场景脚本，发行里程碑并入更新策略、持久化格式版本和数据备份与恢复。本次只改文档，已核对里程碑编号、文内锚点和本地链接。[开发路线图](./PLAN.md) · [提交 75d3516](https://github.com/Murmureeee/Pilot/commit/75d3516)
- **设置页按实际行为重组。** 设置导航分为应用、集成、数据和 Pilot 四组，新增外观、权限、快捷键、技能、已归档的聊天和关于分区，导航顶部可搜索设置项。设置行改为平铺，只用细线分隔。技能和 MCP 服务的导入入口放到各自分区，失败原因就地显示。提供方保存后留在当前分区并显示「已保存」。发送方式可改为 `Ctrl+Enter`。窗口级快捷键由渲染层识别后走菜单动作白名单。设计规范同步更新设置视图和键盘表。八步验证通过，222 项测试通过。Windows 隔离实例的 16 项场景检查通过 15 项，未通过的一项是验收脚本对初始提供方的断言有误，落盘的设置正确。技能分区打开目录失败的提示没有在运行中的应用里复现，只经过类型检查和构建。[设计规范](./DESIGN.md) · [提交 0727f15](https://github.com/Murmureeee/Pilot/commit/0727f15)

### 2026-11-22

- **设计规范与路线图调整。** 新增设计规范，定义窗口骨架、各区域职责、统一审查面板、状态模型、视觉与键盘规则，并列出从 `v0.3.0` 界面到目标结构的迁移清单。路线图把命令授权范围、危险命令、命令执行、失败重试和上下文压缩提前为里程碑 3，原桌面交互里程碑改写为按迁移清单拆分的工作台结构与反馈，新增并行任务里程碑。工程规范中的骨架描述改为与现有实现一致的窗框加工作卡片结构。本次只改文档，已核对内容与本地链接。[设计规范](./DESIGN.md) · [提交 5e141fb](https://github.com/Murmureeee/Pilot/commit/5e141fb)

### 2026-11-21

- **Pilot v0.3.0 发布。** 交付里程碑 2 的 Git 审查、撤销、验证、暂存与提交，以及 Windows 应用内更新入口。GitHub Releases 提供 Windows x64 安装包、更新清单、blockmap 和 Linux x64 AppImage、Debian `.deb`。Windows 从公开 HTTPS 更新源将 `0.1.0` 升级到 `0.3.0`，安装包 SHA-512 与 `latest.yml` 一致，升级后核对了会话转录、设置、语言、主题和启用的技能。八步验证通过，219 项测试通过。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.3.0) · [发版提交 573244e](https://github.com/Murmureeee/Pilot/commit/573244e18c03adf895557161a47249f1e10ac7db) · [打包验收](https://github.com/Murmureeee/Pilot/actions/runs/44891669880) · [公开更新验收](https://github.com/Murmureeee/Pilot/actions/runs/44892640787)
- **Windows 短路径兼容。** Git 审查用同一目录的长路径判断项目范围，并将工具改动归入对应的 Git 文件。用 NTFS 短路径复现 GitHub Windows CI 的 7 项失败，修复后差异、撤销、暂存、提交与验证重跑的 19 项测试通过。使用默认路径复跑八步验证，219 项测试通过。[提交 57060a6](https://github.com/Murmureeee/Pilot/commit/57060a61e7efb40ea55d3abf359c5869f52dffb6)
- **应用内更新入口。** 「帮助 → 检查更新…」显示检查结果，侧栏设置上方显示下载进度，下载完成后点击「更新并重启」即可安装。Agent 执行期间可查看状态，任务结束后可安装。Windows 用本地更新源和两个隔离 NSIS 测试包，从 0.2.1 更新到 0.2.2 并自动打开新版。复核了检查失败后的重试、中英文、浅色与 720 px 深色折叠侧栏。会话转录逐字节一致，语言和主题保留。八步验证通过，219 项测试通过。[提交 e8250c4](https://github.com/Murmureeee/Pilot/commit/e8250c49af1cf2930daa9bed4c0d22dd3e6c0f84)
- **暂存与提交。** Git 变更面板支持按文件或文本区块暂存。用户在暂存区选择提交范围、查看完整差异并填写提交信息，提交后可查看提交号、分支和更新后的清单。Windows 隔离 Electron 验收在同一文件中混合用户已暂存、未暂存和任务改动，只提交了选中的任务区块。`git show` 与预览逐字一致，索引和 CRLF 工作树文件在提交前后逐字节一致。复核了整文件暂存、720 px 窄窗、暂存区变化后拒绝旧预览，以及从面板打开任务记录和检查点。八步验证通过，219 项测试通过。[提交 2817f80](https://github.com/Murmureeee/Pilot/commit/2817f80bd7ec1ced8e1f4e1901f86ae0afd7181c)
- **验证入口。** 在会话的项目目录运行测试、类型检查和构建，支持填写项目脚本以外的命令。每次执行保存工作目录、命令、输出、状态、退出码与耗时，并关联到会话与任务。Windows 隔离验收通过项目脚本确认了实时输出、测试退出码 `0`、类型检查退出码 `7`、切换会话时构建继续执行，以及手动停止结束子进程。重启后从原会话找回三种结果，重跑沿用原目录、命令和任务。720 px 窄窗与八步验证通过，212 项测试通过。[提交 7c2ecf5](https://github.com/Murmureeee/Pilot/commit/7c2ecf55f02c95e627458163774ca9b743ef5ef5)
- **差异与撤销。** Git 面板支持逐行差异和 VS Code 行号跳转。任务检查点显示选中的反向差异，并在确认时复核当前文件和暂存条目。Windows 隔离验收在同一个文件中保留了暂存和未暂存的用户改动，先撤销所选区块，再按文件撤销其余任务改动。Git 索引逐字节一致，CRLF 原样保留。归属冲突和预览后的编辑会保留文件。复核了带空格和 `#` 的文件名跳转、720 px 窄窗和重启后恢复检查点。八步验证通过，207 项测试通过。[提交 0749a83](https://github.com/Murmureeee/Pilot/commit/0749a83c86b5c10614e37468603412e9e44391a0)
- **Git 变更。** 任务启动前记录暂存区、工作树和未跟踪文件的基线，并在会话标题旁显示变更清单。Windows 隔离实例通过本地模型接口桩运行了内置编辑、写入和 PowerShell 命令，核对了新增、修改、删除、暂存与未暂存的重命名，以及已有和新增内容重叠时的混合标记。验收逐字节核对 Git 索引，原有暂存和用户内容均得到保留。复核了 720 px 窄窗和重启后恢复本轮清单。八步验证通过，204 项测试通过。[提交 0566317](https://github.com/Murmureeee/Pilot/commit/0566317825091f51526c941f525dbffe2159b19b)
- **Pilot v0.2.1 发布。** 发布 Windows x64 安装包、更新清单与 blockmap，以及 Linux x64 AppImage 和 `.deb`。Windows 新装默认启动 `%LOCALAPPDATA%\Programs\pilot\pilot.exe`。公开 HTTPS 更新验收从 `0.1.0` 升到 `0.2.1`，校验了安装包摘要，并在重启后核对了原会话、设置、语言、主题和技能。发版验收脚本会等 NSIS 卸载进程退出后再继续安装。八步验证和 200 项测试通过。[正式发布](https://github.com/Murmureeee/Pilot/releases/tag/v0.2.1) · [发版提交 4f920e8](https://github.com/Murmureeee/Pilot/commit/4f920e8) · [打包验收](https://github.com/Murmureeee/Pilot/actions/runs/44856566335) · [公开更新验收](https://github.com/Murmureeee/Pilot/actions/runs/44857460780)
- **内部包名迁移。** Windows 新装默认使用 `%LOCALAPPDATA%\Programs\pilot\pilot.exe`，应用配置迁移到 `Pilot` 目录，Linux `.deb` 包名为 `pilot`。Windows 隔离验收通过了新装、卸载、旧版 HTTPS 升级和自定义目录内的静默覆盖安装。原会话转录、设置、语言、主题和已启用的技能都能恢复。Linux AppImage 和 `.deb` 均通过启动与 Agent 冒烟，且 `.deb` 声明替换旧包。八步验证通过，200 项测试通过。[提交 14b4710](https://github.com/Murmureeee/Pilot/commit/14b4710) · [安装与打包验收](https://github.com/Murmureeee/Pilot/actions/runs/44853929278)
- **项目指令。** 会话标题旁的「指令」显示项目根目录实际加载的 `AGENTS.md` 路径和指令优先级。Windows 隔离 Electron 验收使用两个指令不同的项目，通过本地模型接口桩核对请求内容和顺序。A 使用会话指令，B 使用全局个性化，两者都在项目指令之后加载技能。运行时切换会话仍显示各自的来源，修改 A 的文件后下一次请求发送新内容。八步验证通过，197 项测试通过。[提交 0455dd5](https://github.com/Murmureeee/Pilot/commit/0455dd5)
- **在途保存与恢复。** Windows 隔离 Electron 实例通过强制结束进程，分别验证了首段回复、两个工具步骤完成后及命令执行中退出。重启可从原工作目录打开「已中断」任务。模型接口桩在续跑请求中收到已保存的消息和工具结果，并尝试重复调用。文件修改时间和命令追加日志确认原写入和命令各执行一次，结果未落盘的步骤也保留了未知结果提示。完成后再次重启仍显示完整转录。八步验证通过，196 项测试通过。[提交 ca2cc71](https://github.com/Murmureeee/Pilot/commit/ca2cc71)
- **运行归属。** 同一时间只运行一项任务。切换会话时，原任务继续使用发起时的目录、模型和权限。其他会话保留自己的草稿，发送受阻时显示任务所在会话，并可直接返回。Windows 隔离 Electron 实例通过本地模型接口桩和真实 PowerShell 工具验证了流式回复、工具执行和待审批时切换 A、B 会话，回到 A 允许或停止任务，以及后台结束时消息与工具结果写回 A。重启后复查 A 历史和 B 草稿，并从 B 用自己的模型成功发送。八步验证通过，193 项测试通过。[提交 ce94a7b](https://github.com/Murmureeee/Pilot/commit/ce94a7b)
- **会话设置。** 输入区按会话保存模型、权限模式和未发送草稿。Windows 隔离 Electron 验收覆盖同一项目内两个会话的来回切换与重启、多行草稿及文件引用恢复，以及旧会话和手动清除覆盖后的全局默认值。通过本地模型接口桩核对两个会话的请求模型，复核只读模式拦截写入和完全访问模式允许写入。八步验证通过，190 项测试通过。[提交 64b0424](https://github.com/Murmureeee/Pilot/commit/64b0424)

### 2026-11-20

- **最近项目与会话分组。** 侧栏保留最近打开的目录，按项目组织会话，Git 项目在标题旁显示分支。Windows 隔离 Electron 实例验证了重启后从侧栏打开无会话目录和 Git 项目、窗口聚焦时刷新分支，以及从「未关联项目」打开旧会话并关联到最近项目。再次重启后会话归组恢复，原转录逐字节一致。首次打开新目录使用选择结果夹具。八步验证通过，185 项测试通过。[提交 dcf8a6f](https://github.com/Murmureeee/Pilot/commit/dcf8a6f)
- **项目入口与会话目录绑定。** 可从侧栏或文件菜单打开本地文件夹，新聊天沿用项目目录并在标题下显示。Windows 隔离 Electron 实例验证了两个项目的文件搜索、同名文件预览、切换后工具写入和重启恢复。旧会话关联前沿用默认工作目录，手动关联后按项目查找文件，原转录逐字节一致。原生文件夹选择结果由测试夹具提供。八步验证通过，181 项测试通过。[提交 ee63460](https://github.com/Murmureeee/Pilot/commit/ee63460)
- **输入区审批卡。** 等待审批时在输入区显示操作与详情，允许用键盘处理，多个请求按顺序展示。处理后恢复草稿。Windows 隔离实例验证了命令展开、键盘允许与拒绝、草稿和焦点恢复、浅色与 720 px 深色布局。八步验证通过，175 项测试通过。[提交 d6720fa](https://github.com/Murmureeee/Pilot/commit/d6720fa)
- **文件变更审查。** 将文本文件的逐行差异按目录组织，提供变更面板与独立的文件导航。可从聊天定位差异，并在校验当前文件后逐文件撤销内置编辑或写入产生的变更。[目录分组](https://github.com/Murmureeee/Pilot/commit/11dfea2) · [差异与导航](https://github.com/Murmureeee/Pilot/commit/08573f5)
- **对话与工具轨迹。** 加入结构化文件引用和工具轨迹，支持回到最新消息、手动折叠思考块，以及从输入区查看最近一次请求的上下文占用。[引用与轨迹](https://github.com/Murmureeee/Pilot/commit/1941e68) · [对话跳转](https://github.com/Murmureeee/Pilot/commit/5b17c4a) · [上下文用量](https://github.com/Murmureeee/Pilot/commit/895a188)
- **模型目录、界面语言与本地诊断。** 设置可浏览模型目录并测试连接，渲染层接入 i18next 和 react-i18next，主进程与渲染层等诊断信息写入本地滚动日志。[设置与诊断](https://github.com/Murmureeee/Pilot/commit/3290754) · [语言接入](https://github.com/Murmureeee/Pilot/commit/10a949f)
- **开发路线图。** 整理首个日用版的六个里程碑和验收条件，明确独立模块通过验证后提交并推送。已核对文档内容和本地链接。[提交 b6829ab](https://github.com/Murmureeee/Pilot/commit/b6829ab)

## 历史验收

| 范围 | 已验证的场景 | 证据 |
| --- | --- | --- |
| Windows 开发版（2026-11-19） | 流式渲染、停止与重启恢复。隔离配置复核侧栏折叠、窄窗、双语切换、首次配置、计划恢复及审批写入。八步验证通过，84 项测试通过。 | [旧版计划的阶段验收](https://github.com/Murmureeee/Pilot/blob/d6720faa619b970ead1874fc2276047536ed2d96/PLAN.md#4-开发路线图) |
| Windows 安装版（2026-11-19） | 首次引导、拒绝与允许写入、技能启停持久化和重启恢复。八步验证通过，104 项自动化测试通过。冷启动到可交互约 1.27 秒，500 条消息滚动的帧间隔 P95 为 18.2 毫秒。120 个文字增量到渲染帧的延迟 P95 为 31.8 毫秒，最大 32.3 毫秒。 | [旧版计划的阶段验收](https://github.com/Murmureeee/Pilot/blob/d6720faa619b970ead1874fc2276047536ed2d96/PLAN.md#4-开发路线图) |
| Windows x64 新装与升级 | 用 0.1.0 兼容安装包覆盖到 0.1.1，复核首次运行、卸载、会话和偏好保留。公开 HTTPS 更新验收核对更新清单、安装包和 blockmap，用户确认安装并重启后保留原会话、设置、语言和技能。 | [新装及升级](https://github.com/Murmureeee/Pilot/actions/runs/44536855149) · [公开更新](https://github.com/Murmureeee/Pilot/actions/runs/44561428215) · [v0.1.1](https://github.com/Murmureeee/Pilot/releases/tag/v0.1.1) |
| Windows 默认 CI | 旧版清单记录云端 115 项自动化测试通过，覆盖适配层、权限、会话、工具、技能、设置、模型目录、IPC 和外部导入。 | [默认检查记录](https://github.com/Murmureeee/Pilot/actions/runs/44671592973) |
| Linux x64 | 在 Ubuntu 24.04 runner 构建 AppImage 和 .deb。两种产物通过启动和 Agent 冒烟，.deb 从解包后的程序启动。桌面安装和升级验收见路线图。 | [Linux 打包验证](https://github.com/Murmureeee/Pilot/actions/runs/44669912414) |
| 模型与集成 | 本地协议桩覆盖了 Ollama 和 LM Studio 的模型目录、连通性、端点切换和流式对话。Windows 安装版验证了 stdio 和 Streamable HTTP MCP 工具发现、独立启停、审批、凭据存储和工具卡片恢复。 | [旧版计划的阶段验收](https://github.com/Murmureeee/Pilot/blob/d6720faa619b970ead1874fc2276047536ed2d96/PLAN.md#4-开发路线图) |
| 本地滚动日志 | 主进程、渲染层和更新状态写入诊断日志，最多保留 3 个 1 MiB 文件。隔离环境验收了轮转、错误内容过滤、日志级别重启恢复和写入失败时继续运行。 | [诊断功能提交](https://github.com/Murmureeee/Pilot/commit/3290754) · [旧版验收记录](https://github.com/Murmureeee/Pilot/blob/d6720faa619b970ead1874fc2276047536ed2d96/PLAN.md#第一步-windows-预发布) |

## 旧版完成清单

以下保留重整路线图前的 99 条已勾选原文。条目记录了各阶段当时的交付状态，后续界面与验收变化见上方记录。[旧版计划原文](https://github.com/Murmureeee/Pilot/blob/d6720faa619b970ead1874fc2276047536ed2d96/PLAN.md)

<details>
<summary>阶段交付记录</summary>

#### Phase 0 · 工程地基（约 0.5–1 周）

- [x] electron-vite 脚手架（React + TS），Electron 45 初始化
- [x] Tailwind v4 + shadcn/ui 基础积木安装 —— 实际落在 **base-rhea 世代（Base UI 原语 `@base-ui/react`）**，AI Elements 模式文档全部基于此世代；AI Elements 上层组件（chat/tool/confirmation 等）为按 Phase 取用的复制式模式，非一次性安装
- [x] oxlint + oxfmt + vitest + knip 接入，`ci` 脚本就位
- [x] `shared/contract.ts` 建立，preload 空通道 ping-pong 打通
- [x] **验证 pi 在 Electron 主进程 Node 上可运行**：Electron 45 内置 **Node 24.22.3** ≥ 22.19，faux provider 完整跑通一轮（agent_start → … → agent_end，流式文本正确）→ **sidecar 方案取消**
- [x] 渲染进程 CSP、contextIsolation、sandbox 配置到位

#### Phase 1 · 核心链路 MVP（约 1 周）

- [x] agent-host：`createModels()` + 单 provider（Anthropic + 任一 OpenAI 兼容端）+ API key 从 safeStorage 读 —— 实现走「直连 API 实现模块」路线（pi-ai `api/anthropic-messages` / `api/openai-completions`），绕过 provider 凭据体系；faux 作为开箱默认 provider（60 tok/s 限速流式 + 回显）
- [x] IPC：prompt / abort / 事件推送（`AGENT_EVENT_CHANNEL` 单向推送 + invoke 请求通道）
- [x] 渲染层：ChatView + `Response`（Streamdown 流式 Markdown）+ 发送/停止状态切换 + MessageScroller 吸底
- [x] adapters：`message_update(text_delta)` → zustand store 增量渲染（纯函数 reducer，有单测）+ 光标
- [x] `agent_end` 时 JSONL 落盘；启动时可载入最近会话（原子写 tmp+rename；agent_end 时以转录为准全量校准 UI）

#### Phase 2 · 工具系统与权限（约 1 周）

- [x] 6 个内置工具：read_file / write_file / edit_file / bash / glob / grep（pi-schema 定义，含 Windows 路径与 shell 适配）—— bash 走 PowerShell（UTF-8 输出）+ 超时/中止 + 流式 stdout；grep/glob 自实现递归扫描（跳过 node_modules/.git）；工具 cwd = 用户主目录（Phase 3 设置项化）
- [x] `beforeToolCall` 权限门：弹窗 [本次允许 / 本会话总是 / 总是允许 / 拒绝]，规则持久化 —— 读类（read_file/glob/grep）默认放行；规则 = {toolName, pathPrefix?}（会话内存 + settings.toolRules 全局持久化）
- [x] 工具卡片 UI：Trace 线状态机（排队/运行/完成/失败）+ 可折叠参数/输出详情 + 失败默认展开
- [x] steer（插话）：运行中输入自动转 `agent.steer()` + 队列计数展示；abort 时权限 pending 全部按拒绝结算（防卡死）
- [x] 状态栏：token（input+output+cache）/ 费用（usage.cost.total 累计）/ 等待审批状态

#### Phase 3 · 完整产品 UI（约 1–2 周）

- [x] 会话侧栏：列表 / 重命名 / 删除 / 新建；自动标题（首条用户消息）—— 重命名走行内输入（titleCustom 保护，自动标题不再覆盖）；删除当前会话回草稿态；搜索由 FR-4.13 命令面板承担
- [x] 设置页支持多个提供方、API Key、各自的模型列表和可见思考档位。聊天输入框可切换当前提供方的模型和启用的档位。
- [x] `Reasoning` 思考块流式折叠 —— thinking_start/delta 事件 + 独立 part；流式自动展开、结束自动折叠，转录恢复同样保留思考块
- [x] 首次启动引导支持选择提供方、输入连接信息和确认模型。内置演示模型无需密钥即可完成。
- [x] Skills 管理（本地导入 + 启停注入）与个性化（人设 / 自定义指令 / 每会话覆盖）—— ✅ 设置页「个性化」「技能」两分区 + 右键「会话指令」覆盖；注入顺序 = 应用提示词 → 人设（会话覆盖优先）→ 技能 sections
- [x] 设置「常规」中的外观与语言支持中文和 English 即时切换并在重启后恢复。
- [x] 模型可用 `update_plan` 维护任务步骤。同一轮更新当前计划，会话重开后恢复。内置演示模型可发送「计划演示」体验。
- [x] 设置「常规」中的工作环境支持选择工作目录并切换 Windows 的 PowerShell / Git Bash。设置在下一次运行时生效。
- [x] Markdown 链接拦截 → 默认浏览器打开 —— Phase 0 已实现（setWindowOpenHandler 拒绝新窗 + http(s) 走 shell.openExternal）
- [x] 空状态、错误态、断网重试提示 —— 空态居中大标题 + 引导卡；错误条回显（含模型请求失败），重发即重试

#### Phase 4 · 产品化

- [x] Windows x64 NSIS 已通过临时目录安装和卸载。
- [x] Windows NSIS 自动更新。更新检查和下载状态显示在「帮助 → 关于 Pilot」，用户确认后退出并安装。已用本地更新源完成 0.1.0 → 0.1.1 实际升级。
- [x] 本地模型接入。Ollama 和 LM Studio 预设支持免密钥配置。已用本地协议桩验证模型目录、连通性测试、端点切换和流式对话，实际模型推理待验收。
- [x] MCP 接入（`pi-mcp` → AgentTool 桥）和服务配置。Windows 安装版已验证 stdio / Streamable HTTP 工具发现、独立启停、审批拒绝与允许、环境变量加密以及工具卡片恢复。
- [x] 设置「导入」集中提供技能、MCP 服务和插件组件的导入弹窗。先预览 Codex 和 Claude Code 的用户与项目配置，勾选并确认后导入所选项目。插件预览列出可导入的技能和 MCP 配置。
- [x] 输入框支持 / 快捷操作和 @ 文件引用。左侧 + 可点选同一工作目录的文件和文件夹。Windows 窄窗口验收覆盖键盘选择、中文搜索、移除引用和会话恢复（FR-4.16–FR-4.18）。
- [x] 渲染层接入 i18next 和 react-i18next。词条随应用加载，缺失时回退到中文原文。语言列表与 IPC 复用同一份定义，继续读取旧的 `zh` / `en` 偏好。

</details>

<details>
<summary>功能需求与质量记录（FR、NFR）</summary>

#### FR-1 · Agent 运行时（主进程）

- [x] FR-1.1 (P0/Ph1) 创建/销毁 Agent 实例；切换会话 = 按持久化 messages 重建
- [x] FR-1.2 (P0/Ph1) 文本消息从输入框经 IPC 接入 `Agent.prompt`。
- [x] FR-1.3 (P0/Ph1) `abort()` 立即中断当前流，UI 同步回发送态（stopReason 区分 aborted）
- [x] FR-1.4 (P1/Ph2) `steer()` 工具运行中插话；`followUp()` 停止前排队；队列可清空（`clearAllQueues`）—— ✅ 收尾补全：composer「清空排队」按钮（agent:clear-queue）整表撤回 steer+followUp
- [x] FR-1.5 (P1/Ph2) `steeringMode / followUpMode` = one-at-a-time（默认）
- [x] FR-1.6 (P1/Ph2) 运行时切换 `state.model` 与 `thinkingLevel`，下一轮生效 —— ✅ thinkingLevel 运行时同步；provider/模型变更 → ensureAgent 检测变更重建 Agent（转录从落盘恢复，下一轮请求生效）
- [x] FR-1.7 (P1/Ph2) 系统提示词可配置（应用人设 + 个性化指令）；技能说明经 systemPrompt sections 注入 —— ✅ buildSystemPrompt 组装 + systemPrompt 指纹变更即重建 Agent（下一轮生效）
- [x] FR-1.9 (P0/Ph1) 全事件订阅桥接 IPC；`waitForIdle` 支撑批量落盘时机

#### FR-2 · 工具系统（主进程）

- [x] FR-2.1 (P0/Ph2) 6 个内置工具，pi-schema 类型化参数；工具失败**抛异常**（转 isError 给模型）
- [x] FR-2.2 (P0/Ph2) `beforeToolCall` 权限门：拒绝时 `block: true` + reason
- [x] FR-2.3 (P1/Ph2) 权限规则持久化（per 工具 per 路径前缀），会话级与全局级
- [x] FR-2.4 (P1/Ph2) 工具级 `executionMode`：bash = sequential，其余 parallel
- [x] FR-2.9 (P1/Ph2) 权限模式三档（composer 徽章切换）：standard（读放行写确认）/ read-only（写类直接拒绝）/ full-access（全放行）；存储于 settings.approvalMode
- [x] FR-2.5 (P1/Ph2→Ph3) bash 工具支持超时和流式输出。Windows 默认 PowerShell，可在设置切换 Git Bash。命令从工作目录启动，选择自定义目录后文件和搜索工具限定在该目录。
- [x] FR-2.7 (P1/Ph4) MCP 服务工具经 AgentTool 桥进入现有权限门。每个服务可独立启停，并选择继承全局权限或要求确认。
- [x] FR-2.8 (P1/Ph4→Ph3 提前) 技能加载器：发现/解析技能（SKILL.md frontmatter + 正文），按启用状态注入 systemPrompt sections

#### FR-3 · IPC 契约（shared/）

- [x] FR-3.1 (P0/Ph0) `shared/contract.ts` 定义全部通道与类型，主/预加载/渲染三处共用
- [x] FR-3.2 (P0/Ph0) preload contextBridge 暴露 `window.pi.*` 类型化 API；渲染层禁止其他 IPC 访问
- [x] FR-3.3 (P0/Ph1) 事件推送通道：pi 事件归并为 `UiAgentEvent` 联合类型推送（渲染层不 import pi 类型）
- [x] FR-3.4 (P0/Ph2) 所有主进程 invoke 通道通过同一入口做 Zod 校验，覆盖参数个数、枚举、标识符和嵌套设置。回归测试覆盖合法调用和无效入参。

#### FR-4 · 主界面 UI（渲染层）

- [x] FR-4.1 (P0/Ph1) ChatView：消息流 + `Response` 流式 Markdown + 流式光标
- [x] FR-4.2 (P0/Ph1) 输入区：多行、发送/停止状态互斥、Enter 发送 Shift+Enter 换行
- [x] FR-4.3 (P0/Ph2) 工具事件按顺序显示为 `Trace`，可展开查看参数、流式输出和错误。JavaScript 栈帧可打开工作区源码并定位行号。
- [x] FR-4.4 (P1/Ph2) 权限弹窗显示申请的操作。点击关闭或按 Esc 会拒绝本次请求。危险命令使用红色提示。
- [x] FR-4.5 (P1/Ph2) 思考块使用 `Trace` 展示流式内容与实测耗时。默认在生成时展开、结束后收起，用户可手动展开或收起。重开会话仍可查看。
- [x] FR-4.6 (P1/Ph2) `Queue` 展示 steer/followUp 队列；运行中输入自动转为 steer
- [x] FR-4.7 (P1/Ph2) 运行状态栏显示 token、费用和进度。模型上下文上限随用量快照同步到界面，输入框可查看最近一次请求的占用和百分比，超过 80% 用橙色提示。
- [x] FR-4.8 (P1/Ph3) 在设置选择当前提供方。Composer 用同一个按钮显示模型和强度，弹窗先显示强度，点模型名进入当前提供方的模型列表，选完返回强度。强度控制显示已启用的档位。
- [x] FR-4.9 (P1/Ph3) 会话侧栏：列表 / 新建 / 重命名 / 置顶 / 归档 / 标记未读 / 分叉 / 复制全文 / 永久删除（带确认）—— ✅ 右键上下文菜单对齐 ChatGPT 语义 + 悬停浮现「置顶/归档」双按钮 + 侧栏三分区（置顶 / 最近 / 已归档）+ 未读圆点加粗（打开即清）+ 分叉复制转录 + 删除当前会话回草稿态；搜索由 FR-4.13 命令面板承担。取舍不变：项目（分组系统）不做；在新窗口打开（多窗口状态模型）暂缓
- [x] FR-4.13 (P1/Ph3) 全局命令面板：Ctrl+K 唤起（侧栏搜索按钮入口），搜快捷操作（新聊天/设置/权限模式切换）+ 会话（标题过滤 + 相对时间），底部「全部/操作/聊天」过滤标签，键盘上下选择 + Enter 执行；Ctrl+N 新聊天
- [x] FR-4.14 (P1/Ph3) 顶部 38px 留给窗口操作，左侧集中放置历史导航、侧栏展开/收起、文件/编辑/视图/帮助菜单，右侧是拖拽区域和原生窗控。主区的会话标题位于工具栏下方。窗口动作通过 IPC 白名单调用原生功能。
- [x] FR-4.15 (P2/Ph3) 用户发送至少五条消息后，对话列左侧在留白内显示轮次刻度。滚动正文会高亮可见轮次，悬停可预览，点击可跳转。阅读较早的内容时可一键回到最新消息。
- [x] FR-4.10 (P2/Ph3) `Plan`/`Task` 通过结构化工具调用展示待处理、进行中和已完成的步骤，用转录恢复计划。
- [x] FR-4.16 (P1/Ph4) 输入 `/` 在光标旁打开紧凑单行菜单，可模糊搜索快捷命令和已安装技能。选择快捷命令立即执行。选择技能插入芯片，发送后为当次运行加载技能指令。菜单支持方向键、Enter、Esc 和失焦关闭。
- [x] FR-4.17 (P1/Ph4) 输入 `@` 按名称或相对路径查找工作目录中的文件、文件夹与已启用技能。选中后在光标处插入可整体删除的行内芯片。发送时主进程校验结构化提及，Agent 通过现有文件工具和技能配置使用资源。
- [x] FR-4.18 (P1/Ph4) 输入框左侧 `+` 打开文件和文件夹选择器，选中后在草稿中插入同一种提及芯片。图片附件随 FR-1.10 接入。

#### FR-5 · 设置（渲染层 + 主进程）

- [x] FR-5.1 (P0/Ph3) Provider + API Key 管理：增删改、掩码显示、连通性测试（最小流式探测，emerald 成功/红 失败行内回显）、自定义 OpenAI 兼容端点（base URL，覆盖 Ollama / LM Studio / 中转站）
- [x] FR-5.2 (P0/Ph3) 每个提供方可保存多个模型，旧配置的单个模型 ID 自动成为列表首项。Anthropic 使用 Pi 模型目录，OpenAI Responses 和兼容接口通过 GET /models 获取列表。可多选添加、手动添加或移除模型。
- [x] FR-5.3 (P1/Ph3) thinkingLevel 全局默认 + 会话内临时切换 —— ✅ 已落地：composer 模型菜单内置思考强度滑块（7 档渐变轨道，Codex 截图同款交互），持久化 settings.thinkingLevel + 运行时同步当前 Agent（下一轮请求生效）
- [x] FR-5.4 (P1/Ph3) 已授权规则管理（撤销入口）—— ✅ 收尾补全：设置页列出 settings.toolRules（工具名 + 路径前缀上下结构）+ 单条撤销（整表提交，下一轮权限门生效）；per-工具总开关随 MCP 一并做
- [x] FR-5.5 (P1/Ph3) 外观设置支持亮色、暗色和跟随系统，同步原生标题栏配色。中英界面可即时切换并本地保存。
- [x] FR-5.6 (P2/Ph3) 数据目录展示 + 打开（shell.openPath 白名单目标）—— 自定义目录与导出诊断随 Phase 4
- [x] FR-5.7 (P0/Ph3) 无可用 Provider 时可从对话空态打开三步配置向导。演示模型可以直接启用，真实提供方可在选择模型后测试连接。
- [x] FR-5.8 (P1/Ph3) Skills 管理支持从本地选择含 `SKILL.md` 的目录并复制导入，可识别链接目录，重名自动加后缀。启停会保存并在下一轮请求时生效。
- [x] FR-5.9 (P1/Ph3) 个性化：全局人设与自定义指令（设置页文本域）+ 每会话覆盖（右键「会话指令」，空白清除回落全局）；顺序 = 应用提示词 → 自定义指令 → 技能 sections
- [x] FR-5.10 (P1/Ph4) 设置「MCP 服务」支持 stdio / Streamable HTTP、command / args / env 编辑、启停、重连、工具清单和连接状态。stdio 环境变量使用系统密钥服务加密。

#### FR-6 · 会话持久化（主进程）

- [x] FR-6.1 (P0/Ph1) JSONL：每会话一文件（userData/sessions/），`agent_end` 与 abort 时增量落盘
- [x] FR-6.2 (P0/Ph1) 启动恢复：读 JSONL → `initialState.messages`
- [x] FR-6.3 (P1/Ph3) 会话索引（列表/updatedAt 排序/搜索走命令面板）、重命名、删除（含转录文件）
- [x] FR-6.4 (P1/Ph3) 自动标题：取首条用户消息（titleCustom 手动命名保护）；P2 小模型生成随 Phase 4

#### FR-7 · 安全（主进程 + preload）

- [x] FR-7.1 (P0/Ph0) `contextIsolation: true`、`nodeIntegration: false`、sandbox、渲染层 CSP（生产注入）
- [x] FR-7.2 (P0/Ph1) API Key 仅存主进程 safeStorage 加密文件；渲染层只见 hasKey 标志
- [x] FR-7.3 (P0/Ph3) Markdown 内链接拦截 → `shell.openExternal`（setWindowOpenHandler 拒新窗 + http/https 白名单）
- [x] FR-7.4 (P0/Ph2) 工具作用域约束：权限门 pathPrefix 规则 + cwd=用户主目录；bash 超时（≤300s）杀进程
- [x] FR-7.5 (P1/Ph2) 权限门对 bash 命令做危险模式提示（rm -rf 等，硬编码列表 + 展示原文）

#### FR-8 · 打包与分发（Phase 4）

- [x] FR-8.1 (P0/Ph0) **Node 兼容验证**：✅ Electron 45 内置 Node 24.22.3 ≥ 22.19，pi 冒烟通过，sidecar 方案取消
- [x] FR-8.3 (P1/Ph4) Windows 安装版支持自动检查、下载和退出安装。设置 `PILOT_UPDATE_URL` 后运行 `pnpm package:win` 会在 `dist/release` 生成安装包、blockmap 和 `latest.yml`。
- [x] FR-8.5 (P1/Ph4) 云端 Windows 验证流水线与手动生成的 Windows 和 Linux 测试安装包。
- [x] FR-8.6 (P1/Ph4) GitHub Releases 公开更新源已上线，Windows 0.1.0 → 0.1.1 升级通过验收。

#### FR-9 · 可观测性

- [x] FR-9.1 (P1/Ph1) 主进程、渲染层和更新状态的本地滚动日志，级别可配置。

#### NFR · 非功能需求

- [x] NFR-1 (P0) Windows 安装版长回复测试中，120 个文字增量到 `requestAnimationFrame` 回调的最大延迟为 32.3 毫秒，低于 100 毫秒目标。采样的 111 个帧间隔 P95 为 16.8 毫秒。
- [x] NFR-2 (P1) Windows 安装版首次启动到可交互约 1.27 秒，低于 3 秒目标。
- [x] NFR-3 (P1) Windows 安装版的 500 条消息滚动通过，帧间隔 p95 为 18.2 毫秒。
- [x] NFR-4 (P1) 会话落盘为原子写（临时文件 + rename），崩溃不丢已确认消息
- [x] NFR-5 (P0) 8 步门禁全绿才可宣布完成：oxfmt / typecheck / oxlint / vitest / knip / build / smoke / dev 挂载
- [x] NFR-6 (P1) Windows 云端通过 115 项自动化测试，覆盖适配层、权限门、会话存储、工具、技能、设置、模型目录、IPC 校验和外部导入。

</details>
