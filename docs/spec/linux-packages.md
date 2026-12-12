# Linux 安装包与更新

## 目标与范围

用户按 CPU 架构与发行版下载安装包。自 v0.29.0 起，正式版覆盖下表的两种架构和五种 Linux 安装包。[路线图](../PLAN.md#发行待办) · [用户安装步骤](../guide/install-and-update.md)

| 架构 | 包 | 更新清单 |
| --- | --- | --- |
| x86_64 | `linux-x86_64.AppImage`、`linux-amd64.deb`、`linux-x86_64.rpm` | `latest-linux.yml` |
| ARM64 | `linux-arm64.AppImage`、`linux-arm64.deb` | `latest-linux-arm64.yml` |

## 行为

- `pnpm package:linux` 使用运行主机的架构和 Electron 二进制。CI 分别在 x64 和 ARM64 runner 上构建。
- AppImage 下载后可在 Pilot 内原地替换并重启。`.deb` 与 `.rpm` 下载后提供「打开下载位置」，由用户用 APT 或 DNF 安装。桌面入口沿用 `dev.pilot.app.desktop`。
- 发布草稿检查两个 Linux 清单的版本、文件列表和 SHA-512。每个清单只包含该架构的包。

## 验收

| 场景 | 可观察结果 | 验证方式 |
| --- | --- | --- |
| Ubuntu x64 与 ARM64 候选包 | AppImage 和 `.deb` 均启动。AppImage 差分失败后全量下载，安装失败保留原文件，成功后恢复草稿。`.deb` 在应用中下载同架构包，经 APT 更新后恢复草稿，终端可用。 | 原生 runner 的 Linux 打包检查 |
| Fedora x86_64 候选包 | DNF 安装并注册桌面项。Pilot 下载同架构 RPM 并打开下载位置，DNF 更新后恢复草稿。卸载后可重装，终端可用。 | GitHub runner 的 Fedora 44 容器 |
| 公开更新 | x64 和已有旧版的 ARM64 从各自上一正式版升级。首个 ARM64 版本验证下载摘要、应用启动和公开源检查。 | 发布后的 `verify_published_update` |

## 实现与记录

[打包入口](../../scripts/package-linux.mjs) · [Linux 工作流](../../.github/workflows/linux-smoke.yml) · [桌面升级脚本](../../scripts/verify-linux-update.mjs) · [发布草稿校验](../../scripts/draft-release.ps1) · [候选验收记录](../history/2026-12.md#linux-package-coverage-delivery) · [v0.29.0 发行验收](../history/2026-12.md#pilot-0290-release)
