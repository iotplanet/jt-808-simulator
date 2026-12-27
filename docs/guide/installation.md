---
sidebarSort: 20
title: 安装与升级
---

# JT808 Simulator 安装和升级

选择与系统和 CPU 一致的发行文件。Apple Silicon 使用 macOS arm64，Intel Mac 使用 macOS x64。Windows 和 Linux 也按 x64 或 arm64 分发。请从[项目官方 Release](https://github.com/iotplanet/jt-808-simulator/releases) 获取发行包和 SHA256SUMS，核对校验值。只在有授权的环境中连接和压测。

## 运行额度

发行包最多同时模拟 100 台终端。CLI 按单次运行计算，Web 和 Desktop 按单个执行端的所有账号、项目和分组合计。空白项目默认配置 3 台，已有配置保持原样。超过额度的项目仍可编辑和导出，启动或自动恢复前请先调低数量。升级时请确认 CLI 和 Web 的 `--max-terminals` 在 1 至 100 之间，或省略该参数。

## 查看许可

CLI 和 Web 压缩包、Windows 绿色版在程序旁附有 `THIRD_PARTY_LICENSES.txt`。CLI 请保留该文件，`--licenses` 会从可执行文件所在目录读取。

Web 与 Desktop 登录后可从账号菜单打开「关于 JT808 Simulator」，按组件、版本或许可搜索并下载完整声明。macOS 用户也可以从系统菜单栏选择「JT808 Simulator → About JT808 Simulator」打开同一弹窗，无需登录。Web 也可直接访问站点根目录下的 `/THIRD_PARTY_LICENSES.txt`。

## Desktop

- **Windows 绿色版**。解压完整的 `portable.zip` 到当前用户可写的独立目录，双击 `jt808-simulator-desktop/jt808-simulator-desktop.exe`。请保留同级的 `portable.marker`。工作区保存在 `data/`，WebView2 使用 `data/webview/`。程序从 EXE 所在位置确定目录，从快捷方式启动也适用。没有写入权限时请换一个目录。
- **Windows 安装版**。运行 `setup.exe`。安装器的插件声明位于安装目录的 `licenses/NSIS-LICENSES.txt`。默认使用系统应用数据目录，与绿色版分开。两个版本都依赖 Microsoft Edge WebView2 Runtime，系统缺少该组件时请从微软官方渠道安装。首版没有商业代码签名，Windows 可能显示安全提示或阻止运行。
- **macOS**。打开 DMG 并把应用拖入「应用程序」。本版使用临时签名，未通过 Apple 公证。如果系统阻止运行，请先核对来源和校验值。确认信任后，可在「系统设置 → 隐私与安全性」中按系统提示允许打开。
- **Linux**。首版桌面应用仅提供 DEB。在能满足 WebKitGTK 等依赖的 Debian 系发行版上，使用 `sudo apt install ./文件名.deb` 安装。

首次使用请注册本机账号。Desktop 与 Web 的账号和工作区相互独立。显式设置 `JT808_DESKTOP_DATA_DIR` 会优先使用指定工作区，Windows 上还会将 WebView2 数据放在该目录下。独立目录模式与 `WEBVIEW2_USER_DATA_FOLDER` 冲突时会提示退出。

**绿色版迁移和升级**。先停止任务并退出登录，彻底退出应用，备份整个目录。升级时替换程序和发行文件，保留原有 `data/`。跨机移动请使用支持硬链接的本地文件系统，如 NTFS。敏感数据可能包含会话、报文和服务器配置，不要把使用过的工作区打包分享。单独迁移项目时优先用项目导出和导入。各版本解压根目录相同，多个实例需要放在不同的父目录。

## CLI

进入 `jt808-simulator-cli/` 后运行下面的离线命令，Windows 可在 PowerShell 中使用 `.\jt808-simulator.exe`。

```sh
./jt808-simulator --version
./jt808-simulator --licenses
./jt808-simulator verify fixtures examples/fixtures
./jt808-simulator load --profile examples/load/mixed-tcp-udp.json --dry-run
```

## Web

进入 `jt808-simulator-web/`，在本机启动服务。Windows 使用 `.\jt808-simulator-web.exe`。

```sh
./jt808-simulator-web --static-dir web --data-dir data --bind 127.0.0.1 --port 3000 --registration-open
```

在浏览器访问 `http://127.0.0.1:3000`。注册完成后移除 `--registration-open` 再启动。外部部署使用 HTTPS，显式设置与浏览器一致的 `--public-origin` 和 `--secure-cookie`，将工作区放在发行目录之外。Linux 包提供 systemd 和 Caddy 示例，部署前调整服务账号、路径和域名。升级时先备份，停止旧服务后再切换，避免两个进程同时写入工作区。
