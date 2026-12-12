# 运行与数据流

从一条用户消息查到实际执行和持久化位置。进程图、依赖与平台见[技术栈](../TECHNOLOGY.md)，用户可观察的行为见[功能规格](../spec/README.md)。

## 从草稿到回复

| 阶段 | 数据归属与边界 | 入口 |
| --- | --- | --- |
| 选择会话 | 空白新聊天有自己的草稿身份，不代表已有持久会话。第一条消息被接收后，聊天进入会话列表。 | [界面状态](../../src/renderer/src/stores/agent.ts) · [侧栏与新聊天](../spec/sidebar-chat-organization.md) |
| 跨进程调用 | 预加载只暴露声明过的操作。主进程核对发送窗口与主框架，按通道校验实参。 | [桥接](../../src/preload/index.ts) · [传输](../../src/main/ipc/transport.ts) · [校验](../../src/main/ipc/validation.ts) |
| 启动运行 | 主进程为会话选择实际工作目录，核对运行槽和项目配置。每个运行独立持有审批、停止与检查点状态。 | [宿主](../../src/main/agent-host/host.ts) · [单次运行](../../src/main/agent-host/run.ts) · [权限](../../src/main/agent-host/permissions.ts) |
| 生成与切换 | 当前会话随选择改变，未结束的运行仍属于原会话。选择快照和运行增量经同一事件通道发送，后台会话的增量不得拼到前台。 | [共享事件](../../src/shared/contract.ts) · [事件适配](../../src/renderer/src/adapters/agent-events.ts) · [ADR 0002](../adr/0002-agent-events.md) |
| 结算与恢复 | 转录保存消息及检查点，元数据索引负责列表。已接收的待发输入按提交 ID 去重。 | [会话存储](../../src/main/agent-host/session-store.ts) · [下一轮发送](../spec/next-turn-queue.md) · [ADR 0003](../adr/0003-local-transcripts.md) |

## 按职责找实现

- **运行。** [宿主](../../src/main/agent-host/host.ts)负责选择、运行槽与跨操作互斥。[请求准备](../../src/main/agent-host/run-request.ts)处理模型输入和当前轮技能，[计划结算](../../src/main/agent-host/run-plan.ts)核对修订来源。任务排队和确认回执见[下一轮调度](../../src/main/agent-host/next-turn-scheduler.ts)。
- **工作区。** [工作树会话](../../src/main/agent-host/worktree-sessions.ts)处理关联与候选，[Git 审查](../../src/main/agent-host/git-review.ts)生成差异和结算视图，[目标](../../src/main/agent-host/session-goals.ts)管理验收状态。
- **会话。** [存储](../../src/main/agent-host/session-store.ts)管理多文件写入和恢复，[转录解析](../../src/main/agent-host/transcript-parser.ts)处理 JSONL 和检查点，[消息转换](../../src/main/agent-host/transcript-messages.ts)生成界面内容，[历史图片](../../src/main/agent-host/session-images.ts)仅向当前会话提供按需读取。
- **IPC。** 从[注册清单](../../src/main/ipc/index.ts)进入[会话](../../src/main/ipc/sessions.ts)、[项目](../../src/main/ipc/projects.ts)、[Git](../../src/main/ipc/git.ts)、[工作区文件](../../src/main/ipc/workspace-files.ts)和[验证](../../src/main/ipc/verification.ts)。修改通道后同时检查[主进程注册](../../tests/ipc-routes.test.ts)、[入参校验](../../tests/ipc-validation.test.ts)和[桥接映射](../../tests/preload-contract.test.ts)。

## IPC 契约

按应用、Agent、会话、工作区、设置、扩展与工具查[通道常量](../../src/shared/ipc/constants.ts)和[桥接方法](../../src/shared/api.ts)。业务分组可以跨已有前缀，例如文件搜索仍使用 `agent:`，工作树仍使用 `session:`。共享契约的 `IPC` 导出和既有通道名保持稳定。

[通道映射](../../src/shared/ipc/types.ts)从 `PiApi` 推导每个通道的参数元组和结果。预加载的 `invoke` 按通道约束实参，定时任务省略的 ID 在桥接时变为 `null`。本地文件路径解析与事件订阅不经 invoke。主进程先检查发送窗口与主框架，再用对应的 Zod 元组校验不可信输入。处理器接收解析后的值，返回同步值或 Promise，类型均须符合共享结果。

新增或调整通道时核对 [Zod 参数样例](../../tests/ipc-validation.test.ts)、[主进程注册和返回类型](../../tests/ipc-routes.test.ts)、[桥接转发](../../tests/preload-contract.test.ts)、[通道前缀](../../tests/contract.test.ts)与[事件语义](../../tests/agent-events.test.ts)。初始化同步与显式读取的差别见 [ADR 0002](../adr/0002-agent-events.md)。

## 从异常定位边界

- 切换聊天后审批或消息出现在错误位置：核对会话 ID、运行 ID 和事件先后，再查[事件测试](../../tests/agent-events.test.ts)。
- 同一项目的两个工作树出现授权、路径或证据混用：区分项目分组和实际执行目录，查[工作树边界](../adr/0004-workspace-authority.md)。
- 重启后会话或草稿丢失：区分转录、索引、草稿和队列，核对当前存储版本及未结束的操作，查[会话测试](../../tests/session-store.test.ts)和[迁移规格](../spec/session-migration.md)。
- 首次打开、滚动或切换变慢：分别量主进程读取、传输及界面呈现，使用[长会话夹具](../spec/session-performance.md)，保留[已验证过的取舍](../adr/0005-desktop-performance.md)。
- 升级后文件未替换：先分清安装渠道。Windows 安装版、AppImage、系统包的更新动作不同，见[安装指南](../guide/install-and-update.md#在应用内更新)和[Linux 发行规格](../spec/linux-packages.md)。
