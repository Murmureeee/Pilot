# Pilot 全局设计语言与界面审计

Pilot 是长时间使用的桌面开发工作区。对话区让用户读懂任务经过，输入坞承接当前决定，右侧审查面板呈现可核实的文件、变更和运行结果。沿用冷蓝灰的窗框和侧栏、明暗分层的工作区，以及蓝色焦点和引用。设计目标是让用户一眼看出自己在哪、当前发生了什么、下一步该做什么。

本文记录拟采用的设计与迁移顺序。各页面的落地规则随对应模块更新现有规范。[现行 Pilot 设计规范](./DESIGN.md)

## 1. 设计原则

| 原则 | 应用到 Pilot |
| --- | --- |
| 位置稳定 | 标题栏负责窗口，导航栏切换应用视图，侧栏切换项目和聊天。对话内的持续核对统一进入审查面板。窗口变窄时改变呈现方式，入口名称和所处上下文保持可识别。 |
| 当前任务优先 | 每个视图首屏显示对象、状态和眼下最可能的动作。空间有限时先收起低频配置、完整路径和长输出，为结果与处理入口留空间。 |
| 同一种操作有同一种结构 | 浏览列表、切换选项、编辑对象、确认变更分别使用固定结构。不同领域复用同一结构和反馈方式，内容由具体任务决定。 |
| 影响范围可见 | 审批、安装和删除前说明作用对象、来源、权限和结果。原因与下一步就地出现，原始日志和完整参数可以展开。 |
| 轻重随状态变化 | 成功结果显示摘要，运行中的步骤保留可见反馈，阻塞与失败优先给原因和动作。用户手动展开的内容在本次查看期间保留。 |

采用 Ant Design 的确定性和模块化，将重复决策收敛到组件与页面模式。参考 Fluent 2 的专注和平台适配，沿用 Windows 原生窗控、系统字体和键盘访问方式，把视觉强调集中在当前任务。[Ant Design 设计价值观](https://ant.design/docs/spec/values-cn/) · [Fluent 2 设计原则](https://fluent2.microsoft.design/design-principles) · [参考依据](#6-参考依据)

## 2. 视觉基础

| 项目 | 目标规格 |
| --- | --- |
| 色彩与表面 | 主题变量区分窗框、侧栏、正文和浮层。列之间用分隔线，列内优先用留白或弱分隔。边框用于输入边界与需要辨识的容器，阴影用于输入坞和有层级关系的浮层。沿用正文色主按钮与蓝色引用、焦点、未读和控件开启态。 |
| 状态 | 待确认与风险用橙色，失败与破坏性操作用红色，成功与侧栏运行标记用绿，停止与中断用灰。对话运行态延续灰阶和进度提示。状态标记同时包含图标或文字。把已有亮暗主题的语义映射归到共享样式。 |
| 字体 | 沿用 Windows 系统字体栈。首页标题 28 px，区域标题 20 px，小节标题和正文 14 px，工具栏与列表 13 px，说明 12 px。对话正文保持 24 px 行高。文件路径、命令和差异使用等宽字体，状态计数用等宽数字。 |
| 间距和密度 | 使用 4 px 基准。8 px 用于行内间距，12–16 px 用于行与容器内边距，24–28 px 用于分区。工具栏 40 px，紧凑单行 32 px，带说明的列表行随文字增高。正文和确认内容保留可读行距。 |
| 形状 | 标准按钮、输入和选择器统一用圆角矩形，目标圆角 8 px。胶囊留给会话上下文控件和筛选项。较大圆角用于工作区、输入坞和对话框，并由组件定义。 |
| 图标与焦点 | 界面图标沿用 Lucide，常用尺寸 16 px，辅助标记 12–14 px。纯图标操作有可访问名称和提示。当前导航用底色与可访问选中状态，菜单里的已选项用对勾。键盘焦点贯穿行、弹层和对话框，并在关闭后回到触发位置。 |

视觉变量集中定义，共享组件提供尺寸和状态变体。页面组合业务内容时，优先复用现有 Base UI 和 AI Elements 组件。以项目中现有的 CSS 变量为迁移起点。[主题变量](../src/renderer/src/assets/main.css) · [基础按钮](../src/renderer/src/components/ui/button.tsx) · [AI Elements](https://ui.shadcn.com/docs/ai-elements)

## 3. 信息与操作层级

| 模式 | 默认显示 | 用户需要更多时 |
| --- | --- | --- |
| 设置项 | 分组标题，单项名称和说明，右侧一个开关、选择器或进入按钮 | 多字段设置进入编辑视图，编辑界面显示保存状态和就近错误。 |
| 对象列表 | 图标、名称、次级信息、状态和一个高频动作。次级信息另起一行 | 编辑、复制、删除等低频动作进入有名称且可用键盘打开的「更多」菜单。选中对象后进入详情，详情保留返回路径。 |
| 审查与结果 | 页头显示当前对象和主要动作，正文优先显示文件或最新结果 | 历史、完整日志、配置和长差异按需打开。失败检查保留可见原因与重试入口。 |
| 输入坞中的待处理项 | 操作、目标、范围、阻塞原因，以及主要决定和安全退出 | 来源、完整命令参数与配置详情可展开。会影响决定的权限、删除范围和安装副作用在确认前可见。 |
| 对话框 | 小型确认、标准表单、宽幅预览三种结构共享标题、内容区与底栏 | 长内容在内容区滚动，主要动作保持可达。多步骤通过「列表 → 详情 → 确认」切换，每一层都有返回路径。 |
| 输入候选 | `@` 和 `/` 在输入框正上方同宽，单行显示图标、名称和灰阶描述或路径 | 候选区滚动，焦点留在输入框。这个单行结构服务于快速输入，与一般设置行的双行结构分别使用。 |

**按任务复杂度选择展开方式。** 单字段就地编辑或切换，短详情在原列表展开。多个字段需要一起保存时，在当前设置视图内打开对应对象编辑。真正需要先后完成的步骤才使用分步流程，例如先检查安装范围再确认安装。详情关闭后，保留列表位置、选择和焦点。常用和待处理动作直接可见，低频动作由行内菜单或已有的 `Ctrl+K` 命令面板承接。[直截了当](https://ant.design/docs/spec/direct-cn/) · [足不出户](https://ant.design/docs/spec/stay-cn/) · [简化交互](https://ant.design/docs/spec/lightweight-cn/) · [数据列表](https://ant.design/docs/spec/data-list-cn/) · [表单页](https://ant.design/docs/spec/research-form-cn/)

**反馈跟着结果走。** 普通保存、启用和安装成功优先更新原条目。字段错误留在字段旁，加载失败说明原因并提供重试。首次还没有配置时给创建或配置入口，筛选无结果时给清除条件入口，已经没有待处理对象时说明当前状态。[消息与反馈](https://ant.design/docs/spec/research-message-and-feedback-cn/) · [空状态](https://ant.design/docs/spec/research-empty-cn/)

以安装为例，市场显示扩展名称、摘要、状态和「预览安装…」。预览先说明来源、版本、安装范围和主要变化，再提供完整配置与连接选项。底栏提供取消与确认。安装完成后，原结果行反馈状态并给出管理入口。

```text
扩展市场
插件  技能  MCP                         管理来源…
搜索或浏览扩展                         来源（适用时）
──────────────────────────────────────────────────
扩展名称                          预览安装…
用途摘要                          可安装
```

## 4. 现状问题

本轮逐区核对代码。用独立 Windows 测试配置查看首页、模型设置和扩展市场，并在 1100 × 750 与 720 × 480 下查看市场。下表中其余界面的现状来自代码审查，需在对应迁移阶段复测实际窗口表现。P1 是优先收敛的主要流程，P2 随共用组件迁移。

| 优先级 | 位置 | 现状与改法 |
| --- | --- | --- |
| P1 | 扩展市场首屏 | 720 × 480 下，导航栏显示开关、来源 URL 和添加来源表单占据浏览区，结果落在首屏之后。类别、查询和结果优先，来源选择按市场需要显示，来源增删进入「管理来源」，导航显示开关归外观设置。左栏和设置入口都可到市场。 [市场入口](../src/renderer/src/views/SettingsView.tsx#L124) · [插件来源](../src/renderer/src/views/settings/PluginMarketplace.tsx#L118) |
| P1 | 插件、技能、MCP 的结果 | 插件平铺作者、版本和仓库，技能使用紧凑行，MCP 为每种连接展示原始命令或 URL 及操作。同一个市场内要学三套读法。共用结果行，版本、来源、传输方式和完整配置进入安装预览。统一页签样式和市场的可访问名称。 [插件](../src/renderer/src/views/settings/PluginMarketplace.tsx#L217) · [技能](../src/renderer/src/views/settings/SkillsMarketplace.tsx#L98) · [MCP](../src/renderer/src/views/settings/McpRegistryDiscovery.tsx#L295) · [页签](../src/renderer/src/views/settings/MarketplaceView.tsx#L54) |
| P1 | 审查 → 变更 | 阶段、历史、检查点、分支、工作树、发布和 PR 检查挤在变更文件之前。页头显示当前分支和状态，次要 Git 操作收进分支菜单，正文优先给文件，底部承接提交。检查失败时就地显示。 [变更面板](../src/renderer/src/components/ai/git-changes-panel.tsx#L213) · [分支操作](../src/renderer/src/components/ai/git-branch-actions.tsx#L151) |
| P1 | 审查 → 验证 | 手动预设、命令表单、Shell、自动验证设置、历史一起常驻，当前结果出现得靠后。首层显示运行入口、命令摘要和最新结果，修改命令、自动验证设置和历史分别打开。 [验证面板](../src/renderer/src/components/ai/verification-panel.tsx#L371) |
| P1 | 项目配置与输入坞 | 审批、信任、计划审阅共用外框，内部的标题、影响范围和操作位置各自实现。信任卡还展开项目工具、环境和命令，诊断在长内容之后。统一待处理结构，先展示范围、主要影响和阻塞原因，详细配置按类展开。 [项目配置](../src/renderer/src/components/ai/project-config-details.tsx#L78) · [信任卡](../src/renderer/src/components/ai/project-trust-card.tsx#L57) · [审批卡](../src/renderer/src/components/ai/permission-card.tsx#L139) |
| P1 | 模型与提供方 | 在 1100 × 750 下，提供方列表和完整连接编辑器占据首屏，模型偏好位于下方。把模型偏好和提供方管理分成清晰入口。提供方列表进入该对象的编辑视图，连接、模型和高级参数各自成组，保存跟随正在编辑的对象。 [模型设置](../src/renderer/src/views/settings/ProviderSettings.tsx#L150) |
| P2 | 已安装插件与定时任务 | 同一行并列维护、升级、运行、编辑和删除等动作，各页面自己决定优先级。统一对象行，保留最常用入口和最新状态，低频动作进菜单。MCP 管理已有开关和「更多」的组合可复用。 [插件管理](../src/renderer/src/components/ai/external-import-settings.tsx#L174) · [定时任务](../src/renderer/src/views/settings/ScheduledTaskSettings.tsx#L103) · [MCP 管理](../src/renderer/src/components/ai/mcp-settings.tsx#L395) |
| P2 | 工作树与复杂弹窗 | 工作树把创建表单、列表和操作放在同层，打开详情时默认展开长差异。验证设置、提交预览和工作树各自处理滚动和底栏。按列表、详情、确认组织流程，统一滚动和焦点复位。 [工作树](../src/renderer/src/components/ai/git-worktree-dialog.tsx#L225) · [验证设置](../src/renderer/src/components/ai/verification-settings-dialog.tsx#L84) · [提交预览](../src/renderer/src/components/ai/git-commit-dialog.tsx#L110) |
| P2 | 资源行与面板页头 | Git 变更、普通文件夹变更和「文件」目录使用三种密度与选中样式。终端、文件与预览页头的操作布局也不同。共享资源行与紧凑页头，分别表达当前查看、展开和批量勾选。 [Git 文件行](../src/renderer/src/components/ai/git-changes-panel.tsx#L67) · [普通文件变更](../src/renderer/src/components/ai/file-changes-panel.tsx#L45) · [文件目录](../src/renderer/src/components/ai/workspace-reference-panel.tsx#L164) · [终端工具栏](../src/renderer/src/components/ai/terminal-panel.tsx#L199) |
| P2 | 对话回合与模型选择 | 钩子、计划、来源、变更和记忆建议各有容器，可同时堆在回合尾部。模型触发器在支持推理时命名为「思考强度」，切换模型藏在弹层下一层。统一回合产出行与展开样式，将模型和强度作为可直接找到的两项。 [回合内容](../src/renderer/src/components/ai/assistant-reply.tsx#L169) · [模型控件](../src/renderer/src/components/ai/composer-model-controls.tsx#L142) |
| P2 | 导航与搜索 | 搜索随侧栏开合在两处迁移，「首页」会恢复上次聊天视图。给搜索稳定位置，按实际行为明确入口名称。 [应用导航](../src/renderer/src/views/sidebar/AppRail.tsx#L77) · [侧栏](../src/renderer/src/views/Sidebar.tsx#L93) |

## 5. 迁移与验收

1. **共享样式与市场。** 先用扩展市场定型页头、页签、列表行、更多操作和确认预览。三类结果用相同的动作位置，窄窗开页即能找到浏览或查询入口，安装预览可用键盘走完。
2. **审查面板。** 复用页头和资源行，先做变更与验证，再处理工作树、文件、终端与预览。进入变更能先看到文件，进入验证能运行并查看最新结果。操作前后保留当前对象和焦点。
3. **设置与输入坞。** 迁移提供方、已安装项和定时任务，再统一审批、信任和计划审阅。验证脏表单反馈、取消路径、确认范围、错误恢复，以及窄窗下主要操作的可达性。
4. **对话与导航。** 统一回合产出的摘要行与模型选择入口。核对回复、输入候选、停止、审查和全局搜索之间的焦点转移。

每阶段用同一份示例数据对比亮暗主题、简中和英文，在 1100 × 750、720 × 480 及窄窗 150% 缩放下检查。用长名称、长路径、空列表、加载、失败和运行中覆盖截断、状态反馈与布局。用键盘走完选中、展开、确认、取消和返回，检查可见焦点与文字对比度，覆盖系统减少动态效果设置。复核页面源码中的尺寸和状态是否复用已落地的共享组件。[现行自检清单](./DESIGN.md#提交前自检) · [Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines)

## 6. 参考依据

已逐页核对 Ant Design 中文「设计规范」侧栏的 42 个页面。重点细读对齐、亲密性、对比、重复、简化交互、足不出户、按钮、列表、表单和状态反馈，用这些模式定义 Pilot 的层级与操作位置。视觉尺寸依据 Pilot 的现有密度和窗口适配目标确定。探索栏目用于比较工作台、设置、导航及状态的处理方式。[Ant Design 设计模式](https://ant.design/docs/spec/overview-cn) · [按钮](https://ant.design/docs/spec/buttons-cn/) · [数据列表](https://ant.design/docs/spec/data-list-cn/) · [设计模式探索](https://ant.design/docs/spec/research-overview-cn/)

| 产品 | 核对的交互 | Pilot 的取舍 |
| --- | --- | --- |
| VS Code | 活动栏切换视图，命令面板查找操作。扩展结果负责浏览，详情呈现 README 和能力，安装后呈现管理入口。 | 应用导航、命令面板和输入候选各有固定用途。市场将来源、版本、权限与配置放进预览，沿用 Pilot 的安装确认。[工作区界面](https://code.visualstudio.com/docs/getstarted/userinterface#command-palette) · [扩展市场](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace) |
| GitHub Desktop | 点击文件查看差异，单独勾选纳入提交。分支旁先呈现检查状态，工作树先列目录和分支，再提供对象操作。 | 文件占据变更页的首屏，区分查看和暂存。PR 检查摘要跟随分支，失败可就地查看。工作树删除前核对目录和本地改动。[提交和审查](https://docs.github.com/en/desktop/making-changes-in-a-branch/committing-and-reviewing-changes-to-your-project-in-github-desktop) · [PR 检查](https://docs.github.com/en/desktop/working-with-your-remote-repository-on-github-or-github-enterprise/viewing-and-re-running-checks-in-github-desktop) · [工作树](https://docs.github.com/en/desktop/making-changes-in-a-branch/managing-worktrees-in-github-desktop) |
| Cursor | Agent 界面集中审查一次任务的多文件变更，输入框用文件与目录芯片保留上下文。 | 把长差异集中在 Pilot 审查面板，对话保留变更摘要，继续沿用输入框的引用芯片和同宽候选。[Cursor 2.0](https://cursor.com/changelog/2-0) · [Cursor 3](https://cursor.com/blog/cursor-3) |
| Linear | 选中的条目可用快捷键、命令菜单和上下文菜单操作，批量工具栏在多选时出现。 | 常态只露出高频和当前状态所需的操作，勾选文件后再显示批量动作，菜单与快捷键作用于同一对象。[Linear 条目操作](https://linear.app/docs/creating-issues#select-issues) |

产品对照以官方文档和发布说明为依据。实现时用 Pilot 的窄窗、键盘和实际流程验证这些取舍。
