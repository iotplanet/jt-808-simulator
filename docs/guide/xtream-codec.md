---
sidebarSort: 40
title: 用 Xtream Codec 联调
---

# 用 Xtream Codec 联调

手边没有 JT/T 808 平台？用 [Xtream Codec](https://github.com/hylexus/xtream-codec) 的 **Quick Start with Dashboard** 在本机启动一个 Java 服务端。让模拟器上报位置，再去 Dashboard 对照服务端发出的应答，看看两边的字节能否对上。

已有平台可以直接[连接第一台终端](first-terminal.md)。模拟器只通过标准 JT/T 808 协议和平台通信，无需配置 Dashboard 地址。

## 启动示例服务端

在运行 Desktop 或直接运行 Web 发行包的电脑上启动 Docker，复制下面的命令。公开镜像支持 Linux 的 amd64 和 arm64 架构。端口只映射到本机，适合临时联调。

::: code-group

```sh [macOS / Linux]
docker run -d --rm --name jt808-demo-server \
  -p 127.0.0.1:8888:8888 \
  -p 127.0.0.1:3927:3927/tcp \
  -p 127.0.0.1:3721:3721/udp \
  registry.cn-hangzhou.aliyuncs.com/xtream-codec/jt-808-server-quick-start-with-dashboard:latest
```

```powershell [PowerShell]
docker run -d --rm --name jt808-demo-server `
  -p 127.0.0.1:8888:8888 `
  -p 127.0.0.1:3927:3927/tcp `
  -p 127.0.0.1:3721:3721/udp `
  registry.cn-hangzhou.aliyuncs.com/xtream-codec/jt-808-server-quick-start-with-dashboard:latest
```

:::

等待几秒，打开 [JT/T 808 控制台](http://127.0.0.1:8888/dashboard-ui/)。看见「指令 TCP」和「指令 UDP」后，把这个页面留着，稍后要在这里查会话。

| 本机端口 | 用在哪里 |
| --- | --- |
| `8888` HTTP | 浏览器打开服务端 Dashboard |
| `3927` TCP | 模拟器连接平台，本次使用这个端口 |
| `3721` UDP | 想换 UDP 时使用 |

若页面打不开，执行 `docker logs --tail 50 jt808-demo-server` 查看启动进度。若模拟器本身也在容器里，`127.0.0.1` 只指向模拟器容器，参见[容器间连接](../operations/docker.md#启动和停止)。

::: details 想读 Java 实现，如何从源码启动？
以下方式和 Docker 任选一种，避免占用相同端口。[示例模块的 Gradle 配置](https://github.com/hylexus/xtream-codec/blob/develop/quick-start/jt/jt-808-server-quick-start-with-dashboard/jt-808-server-quick-start-with-dashboard.gradle.kts)展示了如何引入带 Dashboard 的 Spring Boot Starter。

切换到 [Xtream Codec 的 develop 分支](https://github.com/hylexus/xtream-codec/tree/develop)，参照仓库根目录的 `mise.toml` 准备 JDK 21、Node.js 26 和 pnpm 12。在 macOS 或 Linux 上进入仓库根目录，执行以下命令，保留前端构建开关，首次构建需要下载依赖。

```sh
./gradlew :quick-start:jt:jt-808-server-quick-start-with-dashboard:bootRun \
  -Pxtream.frontend.build.jt-808-server-dashboard-ui.enabled=true \
  --args='--server.address=127.0.0.1 --jt808-server.instruction-server.tcp-server.host=127.0.0.1 --jt808-server.instruction-server.udp-server.host=127.0.0.1'
```

保持终端窗口打开。联调结束后按 `Ctrl+C` 停止。
:::

## 让一台 2019 终端上线

在模拟器中[新建一个项目](getting-started.md#第一次打开工作台)，打开 **终端配置 → 终端与连接**。默认服务器填 `127.0.0.1`，TCP 端口填 `3927`，默认场景选「注册、鉴权与位置上报」。

只保留 **2019** 分组，点击这一行展开编辑。

![分组选择 2019，起止号码相同，实际连接目标为本机 TCP 3927](./images/xtream-terminal.webp)

① 版本选 **2019**，数量填 `1`。② 起始和结束号码都填 `00000000000000000001`，保留前导零。③ 传输协议选 TCP，继承项目默认服务器和场景，核对实际目标为 `tcp://127.0.0.1:3927`。

点 **保存 → … → 预检**，确认只有一台终端后点 **启动**。默认运行 60 秒，看到终端「在线」就切回 Dashboard。时间到了可以再次启动。

## 在 Dashboard 找到位置上报

在左侧点 **指令会话**，点「刷新」。找到 ① 对应的终端号码，点最右边的 ② 眼睛图标 **链路监控**。窗口较窄时，向右滚动表格查看操作列。

![Xtream Codec 指令会话列表中的终端号码和链路监控入口](./images/xtream-session.webp)

> [!TIP]
> 如果换成 2013 终端，先把版本筛选设为「全部」，按号码查找。2011 和 2013 共用旧版报文头，平台可能把会话显示为 2011。[为什么不能只凭报文头判断版本？](../protocol/protocol.md#版本和报文头)

等几秒，看到一组「收到请求」和「发送响应」后点 **停止监听**，方便对照。终端会继续运行。

![Xtream Codec 链路监控中同一条位置上报和服务端回复的完整 Hex](./images/xtream-reply.webp)

① **收到请求** 显示终端上报的 `0x0200`。② **发送响应** 里的「`0x0200` 定位数据上报 - 回复」标注了它回复的请求。看下方的 Hex，开头是 `7e 80 01`，去掉帧起始符 `7e`，应答消息 ID 就是 `0x8001`。

## 在模拟器核对同一帧

切回 **终端监控**，选中同一号码，点「暂停显示」。按时间找到刚才那一秒接收的 `0x8001`，点开 ① **原始 Hex**，把 ② 整行和 Dashboard 的「发送响应」比较。十六进制字母大小写不影响结果。

![模拟器收到的 0x8001 原始 Hex 与 Dashboard 发出的响应一致](./images/xtream-hex.webp)

下面是两张图中相同的那一帧。也可以复制到[协议实验室](getting-started.md#解开第一帧)，选 **2019** 解码。

```text
7E800140050100000000000000000001000F000E020000C77E
```

| 切到「消息体」查看 | 本次值 | 含义 |
| --- | --- | --- |
| `replyMessageId` | `512` | 回复的是 `0x0200` 位置上报 |
| `replySerialNumber` | `14` | 对应终端流水号为 14 的位置上报，线上为 `00 0E` |
| `result` | `0` | 平台确认成功 |

消息头中的 `00 0F` 是平台应答自己的流水号 15。你运行时流水号可能不同，按同一终端、原消息 ID 和应答流水号配对即可。

::: details 再用 CLI 验证 UDP
在同一台电脑的 [CLI 发行包目录](installation.md#cli)运行下面的命令。Windows PowerShell 请把程序名换成 `.\jt808-simulator.exe`。换用尾号 2，避免和上面的 TCP 终端共用号码。

```sh
./jt808-simulator scenario run builtin:register-location --version 2019 --phone 00000000000000000002 --host 127.0.0.1 --transport udp --port 3721 --duration 4s
```

在报告里确认 `outcome` 为 `passed`，`confirmedPositionPoints` 大于 0。想同时观察两种传输方式，可以[配置两组终端](../workbench/terminals.md#配置两组终端)。
:::

## 结束联调

想再发一条消息，可以趁终端在线[手动发一条心跳](../workbench/observations.md#手动发一条心跳)。结束时，在模拟器里停止项目或等它自动结束，到[运行历史](../workbench/reports.md)查看报告。用 Docker 启动的示例服务端执行以下命令即可停止并移除容器。

```sh
docker stop jt808-demo-server
```

截图来自 JT808 Simulator 0.1.0-rc.1 和 Xtream Codec 0.11.0 的本机联调。`latest` 会更新，界面细节可能随版本变化。
