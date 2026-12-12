# 工程检查与每周趋势

## 什么时候看哪份报告

| 时机 | 入口 | 需要核对的结果 |
| --- | --- | --- |
| 向 `main` 推送或提交 PR，含纯文档变更 | [Engineering checks](../../.github/workflows/engineering.yml) | Ubuntu 不安装项目依赖，直接运行 `node scripts/verify-docs.mjs`。按报错检查文件名大小写、链接路径和标题锚点。 |
| 每周一 02:23 UTC，或在 Actions 手动运行 | [Engineering trends](../../.github/workflows/trends.yml) | Windows 记录桌面与搜索基准；Ubuntu 汇总许可、可更新依赖和已发布安装包体积。手动勾选 `large_search` 会多跑一次 50,000 文件场景。 |
| 准备发布或核实疑似回退 | [桌面验证](./desktop.md#性能对照) · [发行流程](../FEATURE_WORKFLOW.md#分支与发版) | 在相同机器上复测基线与候选，按发行流程验收。每周任务使用 `--report-only`，不替代阈值检查或 Windows 八步验证。 |

先读 Actions Summary，再下载同一次运行的 `Pilot-performance-*` 和 `Pilot-maintenance-*`。附件只收集[报告脚本](../../scripts/report-engineering.mjs)写出的 JSON，保留 60 天。每份包含格式版本 `schema`、提交 `commit`、运行编号 `run`、时间 `measuredAt`、Node 版本和 `data`。任务失败时可能只生成部分报告，先检查失败步骤；缺失的指标不代表零耗时。需要长期对照时，在过期前把提交、样本规模和代表性数据写进对应规格或[开发记录](../DEVELOPMENT_HISTORY.md)。

## 存储空间与清理边界

先按类别统计占用，不能用文件年龄或聊天是否归档决定删除。历史图片随 JSONL 正文保存，分叉会保留自己的副本；清除预览缓存不会缩小转录。草稿图片、未发送队列、检查点和恢复记录都可能是唯一副本，不能纳入通用缓存清理。删除聊天走[会话提交与恢复](../adr/0003-local-transcripts.md)，迁移前先核对[备份范围](../spec/backup-migration.md)。

当前只对可重建的内存数据设限，未提供批量清理历史附件的入口。若增加磁盘清理，应分别预览可重建缓存、诊断日志和用户数据的体积，明确保留期并让用户确认；不得触碰运行中的文件、恢复暂存区、备份和用户项目。验证时用含分叉、图片、待发队列和中断检查点的独立配置复验重启与恢复。

## 性能回退怎么复测

1. 核对提交、操作系统、架构、构建形式、夹具和样本数。托管 runner 负载会波动，先比较多次运行的中位数，再看 p95 和原始样本。三次搜索的 p95 就是最慢的一次。
2. 在 Windows 关闭旧实例，先 `pnpm build`，再分别运行 `pnpm verify:performance --report-only` 和 `pnpm verify:performance --conversations --report-only`。`desktop.json` 记录冷启动、首次打开设置、增量渲染、滚动与切换后的内存；`conversations.json` 记录长短会话打开和切换、旧附件访问、用量刷新、快照与回执字节数、进程内存和主进程事件循环延迟。内存为采样值，不能当作进程的绝对峰值。[会话性能规格](../spec/session-performance.md)
3. 用 `node scripts/verify-workspace-performance.mjs --files 5000 --runs 3` 复测首屏、翻页和打开文件。把 `5000` 换成 `50000` 时，先看 `workspace-50000.json` 的 `scanned` 与 `scanComplete`。达到[扫描上限](../../src/main/workspace/constants.ts)后只比较已扫描范围，不能当作完整遍历五万个文件的耗时。[夹具与断言](../../tests/workspace-search-benchmark.test.ts)

## 依赖与安装包怎么复查

- **声明许可。** `pnpm licenses list --prod --json` 按 Linux runner 的安装结果收集生产依赖。`licenses.json` 只保留许可、包名和版本。发现未知许可、复合许可或版本换证时，查对应版本的许可原文及分发要求。另查各平台原生包、随包二进制和复制进仓库的源码；这份报告不是完整的分发许可清单。
- **直接依赖。** `pnpm outdated --format json` 同时检查运行和开发依赖。`outdated.json` 保留当前版本、声明范围内目标、最新版本与弃用标记。退出码 1 只有在返回非空且格式正确的版本列表时才算发现更新；检查失败要先排查 registry 和网络。按依赖组单独安排升级，先读迁移说明，再按[安装与验证要求](../../AGENTS.md)检查锁文件和桌面行为。工作流不会修改依赖。
- **发行体积。** `releases.json` 取 GitHub Releases API 最近 30 条记录中的稳定版，按发布时间排列，只记录 `pilot-版本-` 开头的安装资产。按平台、架构和包格式与上一次同类资产比较字节差，首次出现的类型没有差值。它不下载安装包，也不反映尚未发布的分支。出现明显增幅时，先核对[打包配置](../../electron-builder.yml)、运行时和原生依赖，再比较两版解包目录中的资源与产物；不同签名、压缩方式或目标平台要分开看。
