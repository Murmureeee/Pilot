# 工程检查与每周趋势

## 什么时候看哪份报告

| 时机 | 入口 | 需要核对的结果 |
| --- | --- | --- |
| 任意分支推送或向 `main` 提交 PR，含纯文档变更 | [Engineering checks](../../.github/workflows/engineering.yml) | Ubuntu 不安装项目依赖，直接运行 `node scripts/verify-docs.mjs`。按报错检查文件名大小写、链接路径和标题锚点。 |
| 每周一 02:23 UTC、手动运行，或开发分支修改趋势工作流本身 | [Engineering trends](../../.github/workflows/trends.yml) | Windows 记录桌面与搜索基准。Ubuntu 汇总许可、可更新依赖和已发布安装包体积。周测默认含 50,000 文件，手动运行时可取消 `large_search`。 |
| 在 main 准备发行 | [Desktop CI 的趋势任务](../../.github/workflows/windows.yml) · [发行流程](../FEATURE_WORKFLOW.md#分支与发版) | `prepare_release` 并行复用同一份只读趋势工作流。结果独立于草稿创建，异常需复核。趋势任务的 `--report-only` 不替代阈值检查或 Windows 八步验证。 |

先读 Actions Summary，再下载同一次运行的 `Pilot-performance-*` 和 `Pilot-maintenance-*`。附件只收集[报告脚本](../../scripts/report-engineering.mjs)写出的 JSON，保留 60 天。每份包含格式版本 `schema`、提交 `commit`、运行编号 `run`、时间 `measuredAt`、Node 版本和 `data`。任务失败时可能只生成部分报告，先检查失败步骤；缺失的指标不代表零耗时。需要长期对照时，在过期前把提交、样本规模和代表性数据写进对应规格或[开发记录](../DEVELOPMENT_HISTORY.md)。

## 存储空间与清理边界

先按类别统计占用，不能用文件年龄或聊天是否归档决定删除。历史图片随 JSONL 正文保存，分叉会保留自己的副本；清除预览缓存不会缩小转录。草稿图片、未发送队列、检查点和恢复记录都可能是唯一副本，不能纳入通用缓存清理。删除聊天走[会话提交与恢复](../adr/0003-local-transcripts.md)，迁移前先核对[备份范围](../spec/backup-migration.md)。

「设置 → 存储与诊断 → 存储空间」按需统计转录、历史图片、当前和轮转日志、HTTP 缓存。仅 HTTP 缓存可由用户预览并确认清除。主进程复核授权窗口、预览时间和占用后调用 Electron 会话的缓存接口，拒绝来自渲染层的任意路径。诊断日志保持原有轮转规则。运行中的文件、恢复暂存区、备份和用户项目均不参与清理。验证时用含分叉、图片、待发队列和中断检查点的独立配置复验重启与恢复。[统计口径与验收](../spec/storage-usage.md)

## 性能回退怎么复测

1. 核对提交、操作系统、架构、构建形式、夹具和样本数。托管 runner 负载会波动，先比较多次运行的中位数，再看 p95 和原始样本。三次搜索的 p95 就是最慢的一次。
2. 在 Windows 关闭旧实例，先 `pnpm build`，再分别运行 `pnpm verify:performance --report-only` 和 `pnpm verify:performance --conversations --report-only`。`desktop.json` 记录冷启动、首次打开设置、增量渲染、滚动与切换后的内存；`conversations.json` 记录长短会话打开和切换、旧附件访问、用量刷新、快照与回执字节数、进程内存和主进程事件循环延迟。内存为采样值，不能当作进程的绝对峰值。[会话性能规格](../spec/session-performance.md)
3. 用 `node scripts/verify-workspace-performance.mjs --files 5000 --runs 3` 复测首屏、翻页和打开文件。把 `5000` 换成 `50000` 时，先看 `workspace-50000.json` 的 `scanned` 与 `scanComplete`。达到[扫描上限](../../src/main/workspace/constants.ts)后只比较已扫描范围，不能当作完整遍历五万个文件的耗时。[夹具与断言](../../tests/workspace-search-benchmark.test.ts)

### 如何复现周测矩阵

在同一台机器上串行运行，生产构建和带 React Profiler 的诊断构建分别对照。默认桌面与会话两档按上节执行，另运行下表各档。报告脚本只接收一次基准输出，拒绝未声明的文本字段。例 `pnpm verify:performance --endurance --report-only | node scripts/report-engineering.mjs performance`。本机先将 `RUNNER_TEMP` 指向独立的临时目录，核对其中的 `pilot-metrics` 后清理。

| 命令或附加参数 | 复核内容 |
| --- | --- |
| `pnpm verify:performance --endurance --report-only` | 空配置启动至输入取 3 个样本。两份相同的初始数据各跑 12、1,200 条会话，以每段 120 个增量对照查找关闭和命中本轮提问的延迟。另在两个独立临时项目中各运行一个任务，轮流切换 60 次。 |
| 在 `--conversations --report-only` 后分别追加 `--messages 5000`、`--attachments 0`、`--attachments 32`、`--sessions 100`、`--sessions 1000` | 每次只改一项。对照档为 1,200 条长会话、8 张旧图、8 个会话。新增会话各含 12 条消息。用量 `firstUsageRefresh` 是首次全量读取，`repeatUsageRefresh` 是后四次，`usageRefresh` 仍含原五次样本。 |
| `node scripts/verify-workspace-performance.mjs --files 50000 --runs 3` | 与 5,000 文件同机比较，按实际扫描数解释结果。 |

`desktop.json` 中的 `scroll.mountedBefore` 和 `mountedAfter` 分别是滚动前与返回顶部后已呈现内容的行数，不含空占位。`endurance.json` 每十次切换及最后一次复核两条流式任务的归属、任务总览、设置往返与垃圾回收后的堆和工作集。以 Electron 的 `suspend`、`resume` 事件配合 Chromium 渲染页冻结，验证恢复后的增量与最终回复，计入 `simulatedResumes`。模拟不改变主机电源状态，不能覆盖真实休眠中的计时器漂移、网络重连或多小时积累。可用 `--switches` 增至 1,200 次延长负载。

会话档的 `sessionLoad` 按渲染侧调用起点分别计到快照和回执到达，单次取样，JSON 字节另行统计。非默认会话文件名后缀依次为长消息数、会话数、图片数、冷启动次数、往返次数。桌面与持续运行档的后缀依次为消息数、冷启动次数和切换次数。采集到 `pilot:chat-render` 时文件名再加 `-profile`，对应阶段的 `chatRender` 汇总提交次数、React 实际渲染时长中位数、p95 和总和。多次会话打开按同类阶段合并，不能把渲染总和直接当成单次用户等待时间。

## 依赖与安装包怎么复查

- **声明许可。** `pnpm licenses list --prod --json` 按 Linux runner 的安装结果收集生产依赖。`licenses.json` 只保留许可、包名和版本。发现未知许可、复合许可或版本换证时，查对应版本的许可原文及分发要求。另查各平台原生包、随包二进制和复制进仓库的源码；这份报告不是完整的分发许可清单。
- **直接依赖。** `pnpm outdated --format json` 同时检查运行和开发依赖。`outdated.json` 保留当前版本、声明范围内目标、最新版本与弃用标记。退出码 1 只有在返回非空且格式正确的版本列表时才算发现更新；检查失败要先排查 registry 和网络。按依赖组单独安排升级，先读迁移说明，再按[安装与验证要求](../../AGENTS.md)检查锁文件和桌面行为。工作流不会修改依赖。
- **发行体积。** `releases.json` 取 GitHub Releases API 最近 30 条记录中的稳定版，按发布时间排列，只记录 `pilot-版本-` 开头的安装资产。按平台、架构和包格式与上一次同类资产比较字节差，首次出现的类型没有差值。它不下载安装包，也不反映尚未发布的分支。出现明显增幅时，先核对[打包配置](../../electron-builder.yml)、运行时和原生依赖，再比较两版解包目录中的资源与产物；不同签名、压缩方式或目标平台要分开看。

## 2026-12-13 开发与维护基准

仓库的 [.node-version](../../.node-version) 和 [packageManager](../../package.json) 固定 Node 26.13.0、pnpm 11.21.0。选择对应 Node 再安装冻结锁文件，支持下限仍看 engines。[工具版本测试](../../tests/engineering-performance.test.ts)同时核对工作流版本。Windows 实测 pnpm 的生产许可有 355 行，MIT 286、Apache 38、两种 BSD 合计 20、ISC 6、BlueOak 2，Python、Unlicense、0BSD 各 1。直接依赖有 11 个生产和 10 个开发更新，返回的弃用标记均为否。该检查无法证明每个上游仍持续维护。保留锁文件，没有批量升级。

在[已发布版本](https://github.com/Murmureeee/Pilot/releases)最近 30 条元数据中按相同架构和包型比较，0.27.0 → 0.28.0 的 Windows x64 安装包为 130.91 MiB（−993 字节），deb 109.94 MiB（−30,976 字节），AppImage 143.68 MiB（+8,073 字节）。已复核 BOM 输入、空目录和只有草稿时拒绝生成发行报告。[平台兼容性和升级证据](../adr/0006-desktop-updates.md)

## 索引与转录 I/O

PowerShell 设 `$env:PILOT_SESSION_IO='1'` 后执行 `pnpm exec vitest --run --disableConsoleIntercept tests/session-io-benchmark.test.ts`，结束移除该环境变量。输出的 `IO_PERFORMANCE_RESULT` 可传给 `node scripts/report-engineering.mjs performance`。默认测试使用小数据并检查重启一致性。Windows x64 的同机独立副本运行[同一夹具](../../tests/session-io-benchmark.test.ts)，各 11 次，每轮末验证检查点恢复，最终核对重启后的索引、消息和检查点。单位为 ms，中位数 / p95。

| 操作 | 955dfe4 | 换机版 e017e24 |
| --- | ---: | ---: |
| 1,000 个会话共 10,000 次按 ID 查询 | 13.106 / 20.572 | 0.161 / 1.057 |
| 重命名并替换 175,750 字节索引 | 5.466 / 16.865 | 5.222 / 6.735 |
| 读取并解析 5,000 条、5,348,936 字节 | 7.746 / 9.935 | 7.839 / 13.514 |
| 增量追加 326 字节检查点 | 0.387 / 0.464 | 0.361 / 0.501 |
| 完整结算并更新索引 | 7.775 / 8.137 | 7.553 / 9.086 |

Map 降低了反复定位成本。磁盘操作的尾部没有一致改善，转录读取 p95 增大，不能推断慢盘和大附件情况。保留流式增量检查点和结算时原子整理，避免提高全量写频率或延迟恢复记录落盘。按周观察主进程阻塞和大文件尾部，持续超过一帧时优先测异步读取与后台整理。

## Windows 矩阵与持续使用记录

2026-12-13，Windows 11 x64，Node 26.13.0、pnpm 11.21.0。同机单独构建，使用[周测参数](#如何复现周测矩阵)和同一份锁文件。表中为历史区分组候选的生产构建，尚未加入缩略图和分组读取用量。仅改变第一列所列的单一参数。各项为 ms，中位数 / p95，首轮用量仅一次。普通对照和旧基线见[会话实测](../spec/session-performance.md#windows-x64-交接后复测)。

| 变化 | 长会话首开 | 切入 | 旧图 | 首轮用量 | 后四次用量 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5,000 条 | 314.2 / 316.1 | 262.7 / 281.2 | 269.7 / 406.0 | 142.8 | 10.2 / 17.4 |
| 无图 | 181.5 / 200.8 | 130.4 / 180.1 | — | 20.4 | 2.2 / 4.9 |
| 32 张图 | 183.9 / 197.8 | 147.3 / 163.8 | 187.8 / 193.2 | 95.9 | 5.2 / 8.9 |
| 100 会话 | 166.8 / 182.9 | 130.2 / 147.7 | 188.6 / 207.5 | 160.6 | 9.4 / 11.4 |
| 1,000 会话 | 231.7 / 249.0 | 147.5 / 180.9 | 187.4 / 276.8 | 896.5 | 60.3 / 72.7 |

空配置冷启动 765.1 / 788.0 ms。两个项目各维持一条生成任务，切换 60 次，切换为 67.6 / 78.4 ms，6 次冻结页面并模拟休眠恢复。恢复后增量、任务状态和最终回复均归属正确。每十次切换收集一次 GC 后指标，渲染堆首尾 14.7 → 18.5 MiB，渲染工作集 137.8 → 173.9 MiB，主进程工作集 165.6 → 169.8 MiB。任务内容一直增长，且反复打开设置。此样本不能排除多小时泄漏或真实休眠中的网络异常。

9df3a3f 的生产桌面阈值实测，500 消息已有配置的 3 次冷启动 759.6 / 766.9 ms，首次设置 232.9 ms。短会话 120 个增量 64.1 / 66.1 ms，最大 66.7 ms。长会话 63.9 / 66.2 ms。180 帧滚动 16.7 / 17.0 ms，挂载行从 24 增至 459，60 次切换后渲染堆 17.6 → 18.4 MiB。保留已读行以维持文本选择、键盘焦点与折叠状态。当前滚动 p95 接近一帧，暂不引入全量虚拟列表，仍须观察更长连续阅读后的占用。

工作区搜索各 3 次。5,000 个文件含目录共扫描 5,051 项，首屏 25.77 / 33.71 ms，打开文件 0.52 / 0.72 ms。50,000 文件夹具触及 20,000 项上限，首屏 220.59 / 253.82 ms，打开文件 0.95 / 1.31 ms，`scanComplete=false`，未完整遍历全部文件。

[第一次远端趋势](https://github.com/Murmureeee/Pilot/actions/runs/49017734130)有四个含图场景失败。保留原断言，在历史定位和图像改动进入分支后，[Windows 全档趋势与 Ubuntu 维护报告](https://github.com/Murmureeee/Pilot/actions/runs/49018253832)和[文档检查](https://github.com/Murmureeee/Pilot/actions/runs/49018253796)均通过。仅观察到失败步骤，无法由此确定第一次远端失败的唯一原因。分支实跑验证任务内容。定时触发和发行前复用仍依赖工作流进入默认分支。
