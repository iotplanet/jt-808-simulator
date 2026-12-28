---
sidebarSort: 20
title: 安装与升级
---

# JT808 Simulator 安装与升级

只想在自己的电脑上试试？下载 **Desktop** 就够了。Web 和 CLI 各自独立运行，三种发行包都无需编译源码。

## 下载哪个文件

打开 [GitHub Releases](https://github.com/iotplanet/jt-808-simulator/releases)，进入要使用的版本，在下载表中选择系统和架构。也可以在 **Assets** 中按以下关键字查找。

| 使用环境 | 架构怎么选 | 桌面端文件名末尾 |
| --- | --- | --- |
| macOS | M 系列选 `arm64`，Intel 选 `x64` | `macos-arm64.dmg` 或 `macos-x64.dmg` |
| Windows | 看「设置 → 系统 → 系统信息」中的系统类型 | 免安装选 `-portable.zip`，安装版选 `-setup.exe` |
| Debian 系 Linux | `uname -m` 输出 `x86_64` 选 `x64`，`aarch64` 选 `arm64` | `linux-x64.deb` 或 `linux-arm64.deb` |

例如 M 系列 Mac 使用的桌面包名为 `jt808-simulator-desktop-0.1.0-rc.1-macos-arm64.dmg`。下载其他版本时，中间的版本号会变化。Web 和 CLI 找带 `-web-` 或 `-cli-` 的文件，Windows 选 ZIP，macOS 和 Linux 选 tar.gz。**Source code** 是项目源码。

<details>
<summary>怎样核对下载文件？</summary>

同时下载同一版本的 `SHA256SUMS`。在下载目录选择对应命令，把 `文件名` 换成实际文件名，计算结果应与清单中该文件对应的 SHA-256 一致。若不一致，先不要运行。

```sh
# macOS
shasum -a 256 "文件名"
# Linux
sha256sum "文件名"
```

```powershell
Get-FileHash -Algorithm SHA256 -Path ".\文件名"
```

</details>

## Desktop

### Windows

- **绿色版**。完整解压到当前用户可写的独立目录，双击 `jt808-simulator-desktop/jt808-simulator-desktop.exe`。保留同级的 `portable.marker`，程序会把工作区放在 `data/`，WebView2 数据放在 `data/webview/`。从快捷方式启动时也按 EXE 所在位置定位。
- **安装版**。运行下载的 `-setup.exe`，跟随安装向导操作。默认工作区与绿色版分开。安装器插件声明位于安装目录的 `licenses/NSIS-LICENSES.txt`。

两种版本都需要 Microsoft Edge WebView2 Runtime。系统缺少时请通过微软官方渠道安装。首版没有商业代码签名，Windows 可能提示风险或阻止运行，请先核对来源与校验值。

### macOS

打开 DMG，把应用拖入「应用程序」。本版使用临时签名，未通过 Apple 公证。若系统阻止打开，请先核对下载来源与校验值，确认信任后到「系统设置 → 隐私与安全性」按系统提示允许打开。

### Linux

在能满足 WebKitGTK 等依赖的 Debian 系发行版上，进入下载目录执行 `sudo apt install ./文件名.deb`，将文件名换成下载的 DEB 包。

安装完成后，[注册本机账号，解开第一帧](https://iotplanet.github.io/jt-808-simulator/guide/getting-started.html#第一次打开工作台)。需要指定工作区时参考[数据目录](https://iotplanet.github.io/jt-808-simulator/operations/storage.html)。

## CLI

解压后在 `jt808-simulator-cli` 目录打开终端。Windows PowerShell 把命令开头换成 `.\jt808-simulator.exe`。

```sh
./jt808-simulator --version
./jt808-simulator verify fixtures examples/fixtures
./jt808-simulator load --profile examples/load/mixed-tcp-udp.json --dry-run
```

看到版本号、`"passed": true` 和 `"dryRun": true` 就可以了。这三条命令不会连接平台。接下来试试[离线解码](https://iotplanet.github.io/jt-808-simulator/guide/getting-started.html#用命令行解码)或[运行单台终端](https://iotplanet.github.io/jt-808-simulator/workbench/cli.html)。

## Web

如果已经有团队的 Web 地址，直接用浏览器登录。自己部署时，完整解压 `jt808-simulator-web`，保留程序旁的 `web/`。在解压后的程序目录中执行以下命令，Windows PowerShell 把开头换成 `.\jt808-simulator-web.exe`。

```sh
./jt808-simulator-web --static-dir web --data-dir ../jt808-data --bind 127.0.0.1 --port 3000 --registration-open
```

在本机打开 `http://127.0.0.1:3000`，点「注册账号」创建第一个账号。按 `Ctrl+C` 停服，去掉 `--registration-open`，在原目录重新执行命令，再用刚才的账号登录。Linux 包的 `deploy/` 目录提供部署示例，详见[启动 Web 工作台](https://iotplanet.github.io/jt-808-simulator/operations/web.html)。

## 升级前先保留数据

1. 下载需要的报告，保存项目草稿。迁移单个项目可用[项目导出](https://iotplanet.github.io/jt-808-simulator/workbench/projects.html#复制、导出和整理项目)，迁移全部账号和历史请先[备份工作区](https://iotplanet.github.io/jt-808-simulator/operations/backup.html)。
2. 停止任务并退出程序。Web 请停止旧服务，使用同一个数据目录启动新版本。CLI 请单独保存修改过的示例、配置与报告。
3. **Windows 绿色版**请先退出登录，彻底退出应用后备份整个目录。解压新版到另一父目录，把原有 `data/` 放到新 EXE 旁。使用支持硬链接的本地文件系统（如 NTFS）。工作区可能含有会话、报文和服务器信息，不要分享使用过的目录。
4. 打开新版本核对项目和号码。官方包最多同时运行 **100 台**，CLI 按单次运行计算，Desktop 和 Web 各按执行端的全部账号与项目合计。曾设置 `--max-terminals` 的 CLI 和 Web 请改为 1 至 100 或省略该参数。超额项目可以编辑、导出，启动前先调低数量。

<details>
<summary>在哪里查看第三方许可？</summary>

CLI、Web 压缩包和 Windows 绿色版在程序旁附有 `THIRD_PARTY_LICENSES.txt`。请保留该文件，CLI 用 `./jt808-simulator --licenses` 读取它。

Web 和 Desktop 登录后可在账号菜单打开「关于 JT808 Simulator」。macOS 还可从系统菜单「JT808 Simulator → About JT808 Simulator」直接查看，无需登录。Web 也提供站点根目录下的 `/THIRD_PARTY_LICENSES.txt`。

</details>
