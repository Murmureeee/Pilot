# Pilot 开发路线图

从这里接手待开发、发行待办和平台待验事项。规格、设计和架构决定各有维护入口。[开发文档入口](./README.md) · [功能开发流程](./FEATURE_WORKFLOW.md) · [技术栈与架构](./TECHNOLOGY.md)

## 当前进度

最近一次公开发行是 `v0.29.0`，Windows x64、Linux x64 和 Linux ARM64 的公开更新渠道均已复验。[最新发行](https://github.com/Murmureeee/Pilot/releases/tag/v0.29.0) · [发布验收记录](./history/2026-12.md#pilot-0290-release)

[工程优化](#工程优化) · [发行待办](#发行待办) · [平台待验](#平台待验) · [待评估方向](#待评估方向) · [搁置事项](#搁置事项) · [历史入口](#历史入口)

## 后续版本

每个小版本围绕一个用户能完成的流程，模块按各自的验收条件分批提交，能独立合并的改动各开 PR。发布前用同一项目跑通该版本的完整流程，公开更新复验通过后进入下一版。参考 PI Desktop 稳定版 `v0.24.0`，在线指南中标为未发布的能力用于评估方向。[开发与分支流程](./FEATURE_WORKFLOW.md#分支与发版) · [PI Desktop 稳定版](https://github.com/vastsa/PI-Desktop/releases/tag/v0.24.0) · [PI Desktop 用户文档](https://docs.aiuo.net/guide/)

- [x] **Pilot 应用图标。** 窗口、托盘和安装包使用透明底的蓝灰色 P 字标。聊天侧栏用同一轮廓，线条随主题切换。已随 v0.29.0 发布。[视觉规范](./design/foundations.md#应用图标) · [验收记录](./history/2026-12.md#pilot-letter-icon)
- [x] **目标交接摘要。** 在「目标与验收」预览、修改并复制 Markdown，区分待核对项、人工核对及最近验证。[交接规格](./spec/plan-acceptance.md#目标交接摘要) · [交付记录](./history/2026-12.md#goal-handoff)

## 工程优化

- [x] **「回到此处」中断恢复。** 正文替换前后均已验证列表与正文一致，同时复核旧转录、文件撤销、草稿和另一会话的隔离。[回退规格](./spec/message-rewind.md) · [中断对照与验收](./history/2026-12.md#rewind-recovery)

本轮验收和原路线图条目已移入[开发记录](./history/2026-12.md#engineering-final)。[逐项跟踪表](./engineering/optimization-tracker.md)对应六个专项和十个补充方向，保留[换机原始停点](./engineering/optimization-handoff.md)。

- **持续观察。** 每周按[同机基准](./engineering/maintenance.md#如何复现周测矩阵)跟踪主进程内存、首次用量刷新、转录 I/O 尾部和长时间阅读。真机休眠及跨小时网络重连需要单独记录，不能从模拟唤醒推断。
- **下一次发行准备。** 核对趋势工作流在默认分支的调度、许可和安装体积，按[升级矩阵](./adr/0006-desktop-updates.md)区分候选与公开版本的覆盖。

## 发行待办

### 8. 模型验收与跨平台发行

**P1，等待 Windows 生产签名证书。** 现有签名校验已用临时证书验收。凭据、设备和原生环境的复验随条件就绪推进。公开版本已复现的问题按影响评估补丁。[首轮跨平台验收](./history/2026-11.md#2026-11-27)

- [ ] **Windows 正式签名。** 当前缺少获批的签名服务或受信任的证书。条件就绪后接入发布流程，核对正式安装包、应用和卸载器的签名及发布者，再从公开旧版验证升级。[签名政策](./CODE_SIGNING.md) · [签名验收脚本](../scripts/verify-windows-signing.mjs) · [构建与发布工作流](../.github/workflows/windows.yml)
- [x] **Linux ARM64 和 Fedora RPM。** v0.29.0 提供 ARM64 AppImage、ARM64 `.deb` 和 Fedora x86_64 `.rpm`。已核对两种架构的公开清单，复验 x64 AppImage 升级和 ARM64 首版启动。下一版复验 ARM64 从公开旧包升级。[发行规格](./spec/linux-packages.md) · [发布验收](./history/2026-12.md#pilot-0290-release)

Apple Silicon 测试包可按需用 `build_test_packages` 生成，或在 Mac 上运行 `pnpm package:mac`。测试包验收失败时可先停用工作流的 `macos` 任务，继续发行 Windows 和 Linux。[打包入口](../scripts/package-mac.mjs) · [验收脚本](../scripts/verify-macos-package.mjs)

## 平台待验

### 日用版桌面通知

- [ ] **Linux 通知外观。** 在 KDE、GNOME 的真实通知面板分别核对审批按钮和折叠方式。隔离 D-Bus 测试已覆盖按钮发送和动作回传。[通知规格](./spec/background-tasks.md)
- [ ] **Windows 原生通知后的正常退出。** 在普通 Windows 安装版或无 Playwright 调试连接的隔离环境复验，处理审批后从应用菜单退出。安装版专项中的正常退出曾超时。[安装版专项验收](./history/2026-12.md#windows-native-notification-delivery)

## 待评估方向

[换机、复审与等待结果](./engineering/product-opportunities.md)列出六项候选。建议先试验验证结果与代码版本的关联，再把同一任务的回复、验证与迟到结果集中展示。后续可评估增量复审、定时检查变化提醒、选段分享和跨系统目录映射。尚未安排版本。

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
