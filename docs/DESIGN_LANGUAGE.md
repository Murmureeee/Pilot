# Pilot 界面审计与设计研究

本文保留界面迁移前的审计与研究。下表的代码证据固定在审计时的版本。迁移已随 v0.8.0 交付，当前页面行为和验收见设计规范。[Pilot 设计规范](./DESIGN.md) · [v0.8.0 交付记录](./DEVELOPMENT_HISTORY.md#2026-12-03)

## 1. 审计问题

本轮逐区核对代码。用独立 Windows 测试配置查看首页、模型设置和扩展市场，并在 1100 × 750 与 720 × 480 下查看市场。下表中其余界面的现状来自代码审查，需在对应迁移阶段复测实际窗口表现。P1 是优先收敛的主要流程，P2 随共用组件迁移。

| 优先级 | 位置 | 现状与改法 |
| --- | --- | --- |
| P1 | 扩展市场首屏 | 720 × 480 下，导航栏显示开关、来源 URL 和添加来源表单占据浏览区，结果落在首屏之后。类别、查询和结果优先，来源选择按市场需要显示，来源增删进入「管理来源」，导航显示开关归外观设置。左栏和设置入口都可到市场。 [市场入口](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/SettingsView.tsx#L124) · [插件来源](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/settings/PluginMarketplace.tsx#L118) |
| P1 | 插件、技能、MCP 的结果 | 插件平铺作者、版本和仓库，技能使用紧凑行，MCP 为每种连接展示原始命令或 URL 及操作。同一个市场内要学三套读法。共用结果行，版本、来源、传输方式和完整配置进入安装预览。统一页签样式和市场的可访问名称。 [插件](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/settings/PluginMarketplace.tsx#L217) · [技能](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/settings/SkillsMarketplace.tsx#L98) · [MCP](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/settings/McpRegistryDiscovery.tsx#L295) · [页签](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/settings/MarketplaceView.tsx#L54) |
| P1 | 审查 → 变更 | 阶段、历史、检查点、分支、工作树、发布和 PR 检查挤在变更文件之前。页头显示当前分支和状态，次要 Git 操作收进分支菜单，正文优先给文件，底部承接提交。检查失败时就地显示。 [变更面板](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/git-changes-panel.tsx#L213) · [分支操作](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/git-branch-actions.tsx#L151) |
| P1 | 审查 → 验证 | 手动预设、命令表单、Shell、自动验证设置、历史一起常驻，当前结果出现得靠后。首层显示运行入口、命令摘要和最新结果，修改命令、自动验证设置和历史分别打开。 [验证面板](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/verification-panel.tsx#L371) |
| P1 | 项目配置与输入坞 | 审批、信任、计划审阅共用外框，内部的标题、影响范围和操作位置各自实现。信任卡还展开项目工具、环境和命令，诊断在长内容之后。统一待处理结构，先展示范围、主要影响和阻塞原因，详细配置按类展开。 [项目配置](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/project-config-details.tsx#L78) · [信任卡](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/project-trust-card.tsx#L57) · [审批卡](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/permission-card.tsx#L139) |
| P1 | 模型与提供方 | 在 1100 × 750 下，提供方列表和完整连接编辑器占据首屏，模型偏好位于下方。把模型偏好和提供方管理分成清晰入口。提供方列表进入该对象的编辑视图，连接、模型和高级参数各自成组，保存跟随正在编辑的对象。 [模型设置](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/settings/ProviderSettings.tsx#L150) |
| P2 | 已安装插件与定时任务 | 同一行并列维护、升级、运行、编辑和删除等动作，各页面自己决定优先级。统一对象行，保留最常用入口和最新状态，低频动作进菜单。MCP 管理已有开关和「更多」的组合可复用。 [插件管理](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/external-import-settings.tsx#L174) · [定时任务](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/settings/ScheduledTaskSettings.tsx#L103) · [MCP 管理](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/mcp-settings.tsx#L395) |
| P2 | 工作树与复杂弹窗 | 工作树把创建表单、列表和操作放在同层，打开详情时默认展开长差异。验证设置、提交预览和工作树各自处理滚动和底栏。按列表、详情、确认组织流程，统一滚动和焦点复位。 [工作树](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/git-worktree-dialog.tsx#L225) · [验证设置](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/verification-settings-dialog.tsx#L84) · [提交预览](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/git-commit-dialog.tsx#L110) |
| P2 | 资源行与面板页头 | Git 变更、普通文件夹变更和「文件」目录使用三种密度与选中样式。终端、文件与预览页头的操作布局也不同。共享资源行与紧凑页头，分别表达当前查看、展开和批量勾选。 [Git 文件行](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/git-changes-panel.tsx#L67) · [普通文件变更](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/file-changes-panel.tsx#L45) · [文件目录](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/workspace-reference-panel.tsx#L164) · [终端工具栏](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/terminal-panel.tsx#L199) |
| P2 | 对话回合与模型选择 | 钩子、计划、来源、变更和记忆建议各有容器，可同时堆在回合尾部。模型触发器在支持推理时命名为「思考强度」，切换模型藏在弹层下一层。统一回合产出行与展开样式，将模型和强度作为可直接找到的两项。 [回合内容](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/assistant-reply.tsx#L169) · [模型控件](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/components/ai/composer-model-controls.tsx#L142) |
| P2 | 导航与搜索 | 搜索随侧栏开合在两处迁移，「首页」会恢复上次聊天视图。给搜索稳定位置，按实际行为明确入口名称。 [应用导航](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/sidebar/AppRail.tsx#L77) · [侧栏](https://github.com/Murmureeee/Pilot/blob/a15d8afe564951c07fffd68c65327ff0bb65ee61/src/renderer/src/views/Sidebar.tsx#L93) |

## 2. 迁移顺序

1. **共享样式与市场。** 先用扩展市场定型页头、页签、列表行、更多操作和确认预览。三类结果用相同的动作位置，窄窗开页即能找到浏览或查询入口，安装预览可用键盘走完。
2. **审查面板。** 复用页头和资源行，先做变更与验证，再处理工作树、文件、终端与预览。进入变更能先看到文件，进入验证能运行并查看最新结果。操作前后保留当前对象和焦点。
3. **设置与输入坞。** 迁移提供方、已安装项和定时任务，再统一审批、信任和计划审阅。验证脏表单反馈、取消路径、确认范围、错误恢复，以及窄窗下主要操作的可达性。
4. **对话与导航。** 统一回合产出的摘要行与模型选择入口。核对回复、输入候选、停止、审查和全局搜索之间的焦点转移。

每阶段用同一份示例数据对比亮暗主题、简中和英文，在 1100 × 750、720 × 480 及窄窗 150% 缩放下检查。用长名称、长路径、空列表、加载、失败和运行中覆盖截断、状态反馈与布局。用键盘走完选中、展开、确认、取消和返回，检查可见焦点与文字对比度，覆盖系统减少动态效果设置。复核页面源码中的尺寸和状态是否复用已落地的共享组件。[现行自检清单](./DESIGN.md#提交前自检) · [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines)

## 3. 研究来源

已逐页核对 Ant Design 中文「设计规范」侧栏的 42 个页面。重点细读对齐、亲密性、对比、重复、简化交互、足不出户、按钮、列表、表单和状态反馈，用这些模式定义 Pilot 的层级与操作位置。视觉尺寸依据 Pilot 的现有密度和窗口适配目标确定。探索栏目用于比较工作台、设置、导航及状态的处理方式。[Ant Design 设计模式](https://ant.design/docs/spec/overview-cn) · [按钮](https://ant.design/docs/spec/buttons-cn/) · [数据列表](https://ant.design/docs/spec/data-list-cn/) · [设计模式探索](https://ant.design/docs/spec/research-overview-cn/)

| 产品 | 核对的交互 | Pilot 的取舍 |
| --- | --- | --- |
| VS Code | 活动栏切换视图，命令面板查找操作。扩展结果负责浏览，详情呈现 README 和能力，安装后呈现管理入口。 | 应用导航、命令面板和输入候选各有固定用途。市场将来源、版本、权限与配置放进预览，沿用 Pilot 的安装确认。[工作区界面](https://code.visualstudio.com/docs/getstarted/userinterface#command-palette) · [扩展市场](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace) |
| GitHub Desktop | 点击文件查看差异，单独勾选纳入提交。分支旁先呈现检查状态，工作树先列目录和分支，再提供对象操作。 | 文件占据变更页的首屏，区分查看和暂存。PR 检查摘要跟随分支，失败可就地查看。工作树删除前核对目录和本地改动。[提交和审查](https://docs.github.com/en/desktop/making-changes-in-a-branch/committing-and-reviewing-changes-to-your-project-in-github-desktop) · [PR 检查](https://docs.github.com/en/desktop/working-with-your-remote-repository-on-github-or-github-enterprise/viewing-and-re-running-checks-in-github-desktop) · [工作树](https://docs.github.com/en/desktop/making-changes-in-a-branch/managing-worktrees-in-github-desktop) |
| Cursor | Agent 界面集中审查一次任务的多文件变更，输入框用文件与目录芯片保留上下文。 | 把长差异集中在 Pilot 审查面板，对话保留变更摘要，继续沿用输入框的引用芯片和同宽候选。[Cursor 2.0](https://cursor.com/changelog/2-0) · [Cursor 3](https://cursor.com/blog/cursor-3) |
| Linear | 选中的条目可用快捷键、命令菜单和上下文菜单操作，批量工具栏在多选时出现。 | 常态只露出高频和当前状态所需的操作，勾选文件后再显示批量动作，菜单与快捷键作用于同一对象。[Linear 条目操作](https://linear.app/docs/creating-issues#select-issues) |

产品对照以官方文档和发布说明为依据。实现时用 Pilot 的窄窗、键盘和实际流程验证这些取舍。
