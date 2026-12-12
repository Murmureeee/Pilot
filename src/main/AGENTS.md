# 主进程

遵循[根规范的架构边界](../../AGENTS.md#架构铁律)。模型请求、权限、原生资源和凭据保留在主进程；通过共享契约和预加载桥接提供界面所需数据。契约变动同步检查[相关测试](../../AGENTS.md#契约与测试必须同步)。

按改动查阅[运行与数据流](../../docs/architecture/README.md)、[持久化与恢复](../../docs/adr/0003-local-transcripts.md)以及[项目权限与工作树](../../docs/adr/0004-workspace-authority.md)。
