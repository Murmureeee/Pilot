# 渲染层开发

遵循[根规范](../../AGENTS.md)。渲染层禁止导入 pi 模块和类型，通过预加载桥接与共享契约访问主进程。

## UI 组件复用与适配

- **Pilot 基于 shadcn/ui 和 AI Elements。** 先查 `src/renderer/src/components/ui/` 和现有页面组合，优先复用
  `MessageScroller`、`Trace`、`CodeBlock` 等本地组件。现有实现覆盖不了时，手写前先查官方组件和 registry。
  对话、输入框、模型选择、工具步骤、确认、子代理、终端及引用优先查 AI Elements。
  [Pilot 组件规则](../../docs/design/components.md#5-组件规则) · [shadcn/ui 组件](https://ui.shadcn.com/docs/components) · [AI Elements](https://ui.shadcn.com/docs/ai-elements)
- **按项目配置取用源码。** 查 `components.json` 的 `radix-rhea`、Tailwind CSS 和 `@renderer/` 别名。
  用官方 CLI 的 `docs`、`search` 或 `view` 查看 Radix 版本的组件。添加或更新前先通过
  `add --dry-run` 和适用的 `--diff` 核对文件、依赖及主题变量，按需合入所需源码并保留 Pilot 的客制化。
  引入后检查别名、键盘焦点、亮暗主题与窄窗表现。[组件配置](../../components.json) · [shadcn CLI](https://ui.shadcn.com/docs/cli)

## UI 设计规范（牢记，写代码前过一遍）

Pilot 界面开发与验收以设计规范为准。按改动范围查对应页面、共享组件和验收项。[界面开发入口](../../docs/DESIGN.md#开发入口)

1. **写界面前**定下所属区域、默认展示和展开内容、主要动作、键盘焦点及窄窗行为。定位可复用的本地组件。
2. **实现时**按对应章节组合共享组件。尺寸、颜色、控件形状和状态样式由主题或组件变体提供。规则或交互结构有变化时，
   在同一提交更新 DESIGN.md 指向的对应规则章节。迁移「目标」规则时同步标记已落地的部分。
3. **提交前**执行[界面自检](../../docs/DESIGN.md#提交前自检)，核验受影响的正常、空、失败、返回和取消场景。
   在交付说明记录复用组件和实际验证过的窗口、主题、语言及键盘路径。代码改动继续走[根规范的验证流水线](../../AGENTS.md#验证流水线代码改动后按序全绿缺一不可才能宣布完成)。
