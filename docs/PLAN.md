# Pilot 开发路线图

从这里接手待开发、发行待办和平台待验事项。规格、设计和架构决定各有维护入口。[开发文档入口](./README.md) · [功能开发流程](./FEATURE_WORKFLOW.md) · [技术栈与架构](./TECHNOLOGY.md)

## 当前进度

最近一次公开发行是 `v0.28.0`，Windows 与 Linux 公开更新复验通过。[最新发行](https://github.com/Murmureeee/Pilot/releases/tag/v0.28.0) · [发布验收记录](./history/2026-12.md#pilot-0280-release)

[工程优化](#工程优化) · [发行待办](#发行待办) · [平台待验](#平台待验) · [待评估方向](#待评估方向) · [搁置事项](#搁置事项) · [历史入口](#历史入口)

## 后续版本

每个小版本围绕一个用户能完成的流程，模块按各自的验收条件分批提交，能独立合并的改动各开 PR。发布前用同一项目跑通该版本的完整流程，公开更新复验通过后进入下一版。参考 PI Desktop 稳定版 `v0.24.0`，在线指南中标为未发布的能力用于评估方向。[开发与分支流程](./FEATURE_WORKFLOW.md#分支与发版) · [PI Desktop 稳定版](https://github.com/vastsa/PI-Desktop/releases/tag/v0.24.0) · [PI Desktop 用户文档](https://docs.aiuo.net/guide/)

## 工程优化

从[逐项跟踪表](./engineering/optimization-tracker.md)接续，保留[换机清单](./engineering/optimization-handoff.md)和[原始实测](./history/2026-12.md#engineering-checkpoint)。长会话、连续增量、图片预览与焦点复验通过，继续核对强化异步等待后的桌面场景。每批独立验收，只有通过[工程验证](../AGENTS.md#验证流水线代码改动后按序全绿缺一不可才能宣布完成)及对应场景才勾选。

- [x] **P0 · 会话数据可靠性。** [故障注入与 Windows 专项](./history/2026-12.md#engineering-recovery)。 注入索引写入失败、部分文件操作失败和意外退出，重启后索引、正文、草稿、图片及待发队列一致。复核分叉、批量归档、工作树关联、备份恢复的多文件失败路径。[会话测试](../tests/session-store.test.ts) · [备份规格](./spec/backup-migration.md)
- [x] **P1 · 会话加载。** [Windows 实测](./history/2026-12.md#engineering-render)。 未缓存的历史转录首次打开只解析一次，普通切换只传一次完整快照。验证切换与流式增量的顺序、旧图片打开、搜索、分叉和回退；用相同消息和附件比较耗时、快照大小与内存。[性能规格](./spec/session-performance.md)
- [ ] **P1 · 静态检查与桌面测试。** 待复核 43 处异步等待。 [Windows 全量及专项验收](./history/2026-12.md#engineering-desktop)。 自研组件、工具函数、Hooks 纳入 Oxlint 与 Knip，约束渲染层依赖方向。桌面场景按功能拆分，保持重启组、分片、参数和失败证据可用。明确 Linux 本机与 Windows 验收入口。[桌面验证](./engineering/desktop.md)
- [x] **P1 · 文档与协作。** [分区治理与更新矩阵验收](./history/2026-12.md#engineering-docs)。 从路线图定位下一步，从设计索引直达页面规范；旧书签可查，月度记录、历史专项与现行规则分开。按目录查工程规则，验证本地链接与锚点。[开发文档](./README.md) · [架构决策](./adr/README.md)
- [x] **P1 · 模块与契约。** [宿主及存储已验](./history/2026-12.md#engineering-host)。 [IPC 契约与回执已验](./history/2026-12.md#engineering-ipc)。按会话、队列、Git、工作树、目标拆分宿主与存储职责，分离运行阶段；按领域组织 IPC，约束请求和返回类型，检查注册及桥接完整性。保留参数校验、权限门和用量快照语义。[系统边界](./architecture/README.md)
- [x] **P1 · 渲染与长期使用。** [统计并发已验](./history/2026-12.md#engineering-usage)，[查找增量与原图关闭已验](./history/2026-12.md#engineering-stream)。 业务组件、类型和常量就近维护。测量历史行复用、按帧合并、订阅范围、图片按需取用与缓存上限，复核连续切换、搜索和休眠恢复。评估索引查询、用量增量计算、转录整理和同步 I/O，验证旧数据、分叉去重及损坏隔离。[性能取舍](./adr/0005-desktop-performance.md)
- [x] **P1 · 性能回归。** [工具与基准](./history/2026-12.md#engineering-trends)及[远端矩阵](./history/2026-12.md#engineering-matrix)已验。 对冷启动、消息增量、长短会话、文件搜索、图片、用量与内存保留可对照的基线；记录脱敏的耗时、传输体积与事件循环延迟。区分 PR 快检、定期和发行前基准，先记录趋势再定阻断阈值。[性能脚本](../scripts/verify-windows-performance.mjs)
- [x] **P1 · 存储管理。** [统计、确认与保护范围已验](./history/2026-12.md#engineering-storage)。 查看附件、日志与缓存分类占用，预览并确认清理可再生成的数据，保护历史、草稿与恢复文件。
- [x] **P2 · 日常维护。** [语言与存储](./history/2026-12.md#engineering-storage)、[可访问性](./history/2026-12.md#engineering-desktop)和[工具与维护](./history/2026-12.md#engineering-trends)已验。 核对三种语言的键与占位符、键盘与无障碍，明确开发工具版本。按发行跟踪依赖维护状态、许可证、安装包体积与升级兼容性。

## 发行待办

### 8. 模型验收与跨平台发行

**P1，等待 Windows 生产签名证书。** 现有签名校验已用临时证书验收。凭据、设备和原生环境的复验随条件就绪推进。公开版本已复现的问题按影响评估补丁。[首轮跨平台验收](./history/2026-11.md#2026-11-27)

- [ ] **Windows 正式签名。** 当前缺少获批的签名服务或受信任的证书。条件就绪后接入发布流程，核对正式安装包、应用和卸载器的签名及发布者，再从公开旧版验证升级。[签名政策](./CODE_SIGNING.md) · [签名验收脚本](../scripts/verify-windows-signing.mjs) · [构建与发布工作流](../.github/workflows/windows.yml)
- [ ] **Linux ARM64 和 Fedora RPM。** ARM64 AppImage 与 `.deb` 及 Fedora x86_64 `.rpm` 已通过候选验收。下一正式版发布后复验两种架构的公开清单与 AppImage。[发行规格](./spec/linux-packages.md) · [候选验收](./history/2026-12.md#linux-package-coverage-delivery)

Apple Silicon 测试包可按需用 `build_test_packages` 生成，或在 Mac 上运行 `pnpm package:mac`。测试包验收失败时可先停用工作流的 `macos` 任务，继续发行 Windows 和 Linux。[打包入口](../scripts/package-mac.mjs) · [验收脚本](../scripts/verify-macos-package.mjs)

## 平台待验

### 日用版桌面通知

- [ ] **Linux 通知外观。** 在 KDE、GNOME 的真实通知面板分别核对审批按钮和折叠方式。隔离 D-Bus 测试已覆盖按钮发送和动作回传。[通知规格](./spec/background-tasks.md)
- [ ] **Windows 原生通知后的正常退出。** 在普通 Windows 安装版或无 Playwright 调试连接的隔离环境复验，处理审批后从应用菜单退出。安装版专项中的正常退出曾超时。[安装版专项验收](./history/2026-12.md#windows-native-notification-delivery)

## 待评估方向

待评估候选包括退出应用后的系统调度、SSH 与容器项目、局域网访问、跨设备配置同步、日语与韩语以及检索增强生成。局域网访问先明确设备配对、撤销和项目访问边界。配置同步先定义端侧凭据、冲突与删除语义。[PI Desktop 局域网访问范围](https://github.com/vastsa/PI-Desktop/blob/v0.24.0/docs/spec/01-product/03-lan-webui-mvp.md)

## 搁置事项

- **macOS 正式发行。** 取得 Apple Developer ID Application 证书与 App Store Connect 公证凭据，且有 Mac 设备或贡献者可以复现用户问题后恢复排期。恢复后验收正式签名、Gatekeeper、公证和更新后重启安装，再在原生桌面复验托盘、全局快捷键、本机预览与繁中原生对话框。[构建与发布工作流](../.github/workflows/windows.yml)

## 工程与交付约定

工程约束、验证和提交以根目录 `AGENTS.md` 为准。分批交付时，这里保留下一批工作与待验条件，实际结果和提交写入开发完成记录。[工程操作规范](../AGENTS.md) · [功能交付流程](./FEATURE_WORKFLOW.md#交付) · [开发完成记录](./DEVELOPMENT_HISTORY.md)

## 历史入口

[历次交付与实测](./DEVELOPMENT_HISTORY.md) · [版本说明](../CHANGELOG.md) · [专项计划](./archive/README.md)

- <a name="最近发布"></a>[最近发布](./archive/roadmap-through-0.28.md#最近发布)：<a name="0280-会话与工作台改进"></a>[0.28.0](./archive/roadmap-through-0.28.md#0280-会话与工作台改进) · <a name="0270-桌面日用与发行验收"></a>[0.27.0](./archive/roadmap-through-0.28.md#0270-桌面日用与发行验收) · <a name="0260-项目模型与工具配置"></a>[0.26.0](./archive/roadmap-through-0.28.md#0260-项目模型与工具配置) · <a name="0250-大项目定位"></a>[0.25.0](./archive/roadmap-through-0.28.md#0250-大项目定位) · <a name="0240-任务恢复与证据"></a>[0.24.0](./archive/roadmap-through-0.28.md#0240-任务恢复与证据) · <a name="0230-git-审查"></a>[0.23.0](./archive/roadmap-through-0.28.md#0230-git-审查) · <a name="0220-备份与换机迁移"></a>[0.22.0](./archive/roadmap-through-0.28.md#0220-备份与换机迁移) · <a name="0210-并行工作树协作"></a>[0.21.0](./archive/roadmap-through-0.28.md#0210-并行工作树协作) · <a name="0200-目标与验收"></a>[0.20.0](./archive/roadmap-through-0.28.md#0200-目标与验收) · <a name="0190-任务总览"></a>[0.19.0](./archive/roadmap-through-0.28.md#0190-任务总览) · <a name="0180-工作台重启恢复"></a>[0.18.0](./archive/roadmap-through-0.28.md#0180-工作台重启恢复) · <a name="0170-长会话性能"></a>[0.17.0](./archive/roadmap-through-0.28.md#0170-长会话性能) · <a name="0160-mcp-安装表单"></a>[0.16.0](./archive/roadmap-through-0.28.md#0160-mcp-安装表单) · <a name="0150-项目搜索"></a>[0.15.0](./archive/roadmap-through-0.28.md#0150-项目搜索)
- <a name="开发顺序"></a>[开发顺序](./archive/roadmap-through-0.28.md#开发顺序)：<a name="10-上手澄清与迁移"></a>[10](./archive/roadmap-through-0.28.md#10-上手澄清与迁移) · <a name="11-会话与工作台改进"></a>[11](./archive/roadmap-through-0.28.md#11-会话与工作台改进) · <a name="12-任务反馈与集成体验"></a>[12](./archive/roadmap-through-0.28.md#12-任务反馈与集成体验) · <a name="9-定时任务与生态扩展"></a>[9](./archive/roadmap-through-0.28.md#9-定时任务与生态扩展)
- <a name="首个日用版验收"></a>[首个日用版验收](./archive/roadmap-through-0.28.md#首个日用版验收)
- <a name="已完成里程碑"></a>[已完成里程碑](./archive/roadmap-through-0.28.md#已完成里程碑)：<a name="1-项目与会话恢复"></a>[1](./archive/roadmap-through-0.28.md#1-项目与会话恢复) · <a name="2-git-审查与验证"></a>[2](./archive/roadmap-through-0.28.md#2-git-审查与验证) · <a name="3-基础稳健性"></a>[3](./archive/roadmap-through-0.28.md#3-基础稳健性) · <a name="4-安全与可靠性"></a>[4](./archive/roadmap-through-0.28.md#4-安全与可靠性) · <a name="5-工作台结构与反馈"></a>[5](./archive/roadmap-through-0.28.md#5-工作台结构与反馈) · <a name="6-上下文与开发效率"></a>[6](./archive/roadmap-through-0.28.md#6-上下文与开发效率) · <a name="7-并行任务"></a>[7](./archive/roadmap-through-0.28.md#7-并行任务)
