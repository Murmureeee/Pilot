# 安装与更新

[中文手册](./README.md)

## 下载安装

打开最新正式版的发布页，展开 **Assets**，按系统和安装方式下载。 [下载最新正式版](https://github.com/Murmureeee/Pilot/releases/latest)

在 Linux 终端运行 `uname -m`。`x86_64` 选文件名含 `x86_64` 或 `amd64` 的包。`aarch64` 选文件名含 `arm64` 的包。Fedora RPM 和 Linux ARM64 包将随下一正式版提供。

| 系统 | 文件名 | 安装步骤 |
| --- | --- | --- |
| Windows x64 | `pilot-<版本号>-x64-setup.exe` | 双击安装程序，按向导选择安装目录。安装后从开始菜单打开 Pilot。 |
| Linux x64（AppImage） | `pilot-<版本号>-linux-x86_64.AppImage` | 放到自己有写入权限的目录，授予执行权限后启动。 |
| Debian / Ubuntu x64 | `pilot-<版本号>-linux-amd64.deb` | 用系统软件包管理器安装，随后从应用菜单打开 Pilot。 |
| Fedora x64 | `pilot-<版本号>-linux-x86_64.rpm` | 用 DNF 安装，随后从应用菜单打开 Pilot。 |
| Linux ARM64（AppImage） | `pilot-<版本号>-linux-arm64.AppImage` | 放到自己有写入权限的目录，授予执行权限后启动。 |
| Debian / Ubuntu ARM64 | `pilot-<版本号>-linux-arm64.deb` | 用 APT 安装，随后从应用菜单打开 Pilot。 |

在文件所在目录打开终端。运行下列命令前，把文件名中的 `版本号` 换成实际版本号。ARM64 用户在 AppImage 和 Debian 命令中使用表内对应的 `arm64` 文件名。

**AppImage**

```bash
chmod +x ./pilot-版本号-linux-x86_64.AppImage
./pilot-版本号-linux-x86_64.AppImage
```

**Debian / Ubuntu**

```bash
sudo apt install ./pilot-版本号-linux-amd64.deb
```

**Fedora x86_64**

```bash
sudo dnf install ./pilot-版本号-linux-x86_64.rpm
```

首次打开 Pilot 时，跟随配置向导选择演示模型或连接自己的模型服务。 [模型配置](./model-configuration.md)

### Linux Wayland 全局快捷键

从「设置 → 常规」开启「全局快捷键」。如果桌面弹出系统确认窗口，核对 `Ctrl+Shift+Space` 后完成绑定。组合键有冲突时，可在桌面环境的快捷键设置中检查 Pilot 的绑定。

桌面门户使用 `dev.pilot.app.desktop` 识别 Pilot。`.deb` 和 `.rpm` 包提供桌面项。使用 AppImage 时，先用支持 AppImage 的桌面集成工具注册其内置桌面项，再从应用菜单启动。使用较旧 AppImage 注册过的用户可重新集成新版。如果任务栏之前固定的 Pilot 入口失效，从应用菜单重新固定。

## 在应用内更新

1. 打开「应用菜单 → 检查更新…」。也可以在「设置 → 关于」的「软件更新」区域点「检查更新」，同页可查看当前版本。
2. 「自动下载更新」默认开启。关闭后 Pilot 仍会检查新版，发现新版时可点「下载更新」。
3. 下载完成后按安装包类型操作。

   | 类型 | 操作 |
   | --- | --- |
   | Windows | 点「更新并重启」。 |
   | AppImage | 点「更新并重启」。Pilot 会替换正在使用的 AppImage，其所在目录需要可写。 |
   | `.deb` | 点「打开下载位置」，退出 Pilot，再用系统软件包管理器安装下载的 `.deb`。 |
   | `.rpm` | 点「打开下载位置」，退出 Pilot，再用 `sudo dnf install ./文件名.rpm` 安装下载的新版。 |

4. 重新打开 Pilot 后，在「设置 → 关于」确认版本号。

## 手动更新

Linux v0.5.0 及更早版本可从发布页手动升级一次。应用内更新失败时也可用同样的步骤。 [下载最新正式版](https://github.com/Murmureeee/Pilot/releases/latest)

1. 需要保留一份升级前数据时，从「设置 → 存储与诊断」导出备份。 [备份与恢复](./troubleshooting.md#备份与恢复)
2. 通过「应用菜单 → 退出 Pilot」关闭应用，再下载同类型的新安装包。
3. Windows 运行新版安装程序，并选用原安装目录。AppImage 换用新文件，授予执行权限后启动。`.deb` 用 APT 安装新版，`.rpm` 用 DNF 安装新版。

遇到安装警告、AppImage 无法启动或更新失败时，可按症状排查。 [安装与更新问题](./troubleshooting.md#安装与更新) · [发行签名政策](../CODE_SIGNING.md) · [更新记录](../../CHANGELOG.md)
