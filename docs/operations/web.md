---
sidebarSort: 10
title: 启动 Web 工作台
---

# 启动 Web 工作台

用浏览器管理项目，**由运行 Web 服务的机器模拟终端**。只要服务还在运行，关闭浏览器、退出账号或换一台电脑登录都不会停止项目。

| 想怎么用 | 从哪里开始 |
| --- | --- |
| 在自己的电脑上试一试 | [解压发行包，在本机启动](#本机启动) |
| 让 Linux 服务器开机自启 | [使用 systemd](systemd.md) |
| 已经在用容器 | [自行构建镜像，用 Compose 运行](docker.md) |
| 从其他电脑访问 | [局域网与 HTTPS](access.md) |
| 修改模拟器源码 | [从源码构建 Web](../development/web.md) |

## 本机启动

从 [GitHub Releases](https://github.com/iotplanet/jt-808-simulator/releases) 下载与**运行服务的机器**匹配的 Web 包。[不会选架构？](../guide/installation.md#下载哪个文件) 完整解压，在 `jt808-simulator-web` 目录打开终端。确认旁边有 `web/index.html`。

### 1. 首次启动，临时允许注册

```sh
./jt808-simulator-web --static-dir web --data-dir ../jt808-data --bind 127.0.0.1 --port 3000 --registration-open
```

Windows PowerShell 将开头替换为 `.\jt808-simulator-web.exe`。看到 `JT808 Simulator Web listening on 127.0.0.1:3000` 后保持窗口打开。

### 2. 创建第一个账号

在同一台电脑上打开 `http://127.0.0.1:3000`，点 **注册账号 → 注册并登录**。看到首页仪表盘后，点右上角账号菜单退出登录。

### 3. 关闭注册，再登录一次

回到终端按 `Ctrl+C`，等待服务退出。在**相同目录**执行下方命令，保留原数据目录，去掉注册开关。

```sh
./jt808-simulator-web --static-dir web --data-dir ../jt808-data --bind 127.0.0.1 --port 3000
```

刷新页面，用刚才的账号登录，试试[离线解码](../guide/getting-started.md#第一次打开工作台)。之后需要添加用户时，可以[离线创建账号](accounts.md#创建账号或重置密码)。

> [!IMPORTANT]
> 这两条命令仅供本机访问。要对外提供服务，请先关闭注册，设置[访问地址与 HTTPS](access.md)，并限制可访问工作台的人员和网络范围。

## 分清两个地址

| 地址 | 谁在连接 | 示例 |
| --- | --- | --- |
| 工作台地址 | 浏览器访问 Web 服务 | `http://127.0.0.1:3000` |
| 测试平台地址 | 模拟器通过 TCP 或 UDP 连接 JT/T 808 服务端 | 主机 `127.0.0.1`，TCP 端口 `7611` |

两者可以在不同机器上。假设你的电脑通过浏览器操作一台 Linux 服务器，项目里填 `127.0.0.1`，终端就会连接 Linux 服务器本机。若使用 Docker，它指向运行模拟器的容器。请核对平台的指令端口并确认测试授权，再[连接一台终端](../guide/first-terminal.md)。

## 启动时遇到问题

| 现象 | 先检查 |
| --- | --- |
| 提示端口被占用 | 两次启动都改用同一个空闲端口，例如 `--port 3001`，浏览器也换成相同端口 |
| 提示静态目录无效 | 检查当前目录，确保 `--static-dir` 指向包含 `index.html` 的文件夹 |
| 提示工作区被占用 | 同一数据目录只允许一个执行端使用。确认上次服务已经退出，保留锁文件 |
| 能打开页面但无法登录 | 按示例使用 `127.0.0.1`，不要换成 `localhost`。远程访问请核对[浏览器来源](access.md) |
| 重启后找不到账号或项目 | 检查 `--data-dir` 解析后的[实际目录](storage.md)，再核对登录的账号 |

## 调整容量

以下参数加在启动命令末尾。只需体验时保留默认值即可，完整选项见 `./jt808-simulator-web --help`。

| 参数 | 默认值 | 影响 |
| --- | --- | --- |
| `--max-terminals` | 100 | 所有账号、项目和 TCP / UDP 分组合计的同时运行上限。官方包可设 1 至 100 |
| `--max-active-tasks` | 8 | 同时运行的项目数 |
| `--max-upload-bytes` | 10485760 | 上传限制，默认 10 MiB |
| `--event-retention` | 2000 | 每次运行的近期内存事件条数，[磁盘保留规则](recording.md)另行计算 |

超出额度的项目可以编辑和导出，预检、启动和自动恢复会检查剩余额度。终端接入速度可以在[运行与恢复](../workbench/terminals.md#运行多久-多久发一次)中单独设置。
