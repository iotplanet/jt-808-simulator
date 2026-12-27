---
sidebarSort: 10
title: 选择版本与首次解码
---

# 快速开始

第一次使用 JT808 Simulator，可以先离线解一条平台应答。这个练习无需启动模拟，也不需要准备 JT/T 808 服务端。

## 选择入口

到 [GitHub Releases](https://github.com/iotplanet/jt-808-simulator/releases) 找到目标版本，按操作系统与 CPU 架构选择下载表中的一行。

| 使用场景 | 入口 | 安装说明 |
| --- | --- | --- |
| 在电脑上调试设备 | Desktop | [桌面端](installation.md#desktop) |
| 从浏览器管理任务 | Web | [服务部署](installation.md#web) |
| 在脚本中验证编解码 | CLI | [命令行](installation.md#cli) |

Apple Silicon 选 arm64，Intel Mac 选 x64。Windows 用户可以选安装程序或完整解压绿色版。下载后请核对发布页的 `SHA256SUMS`，签名和系统依赖见[安装说明](installation.md)。

## 解开第一帧

打开 Desktop，注册本机账号并登录。使用已部署的 Web 工作台时，用该服务上的账号登录。两个工作区相互独立。

1. 在左侧选择「新建项目」，输入名称并创建。
2. 展开项目，进入「报文工作台」，选择协议版本 **2013**。
3. 切到「原始 HEX」，粘贴下面这条完整报文，点击「解码 Hex」。

```text
7E80010005000000000001002A0029020000847E
```

如果已下载 CLI，可以在解压后的 `jt808-simulator-cli` 目录执行同一个练习。Windows PowerShell 将命令开头替换为 `.\jt808-simulator.exe`。

```sh
./jt808-simulator codec decode --version 2013 --hex 7E80010005000000000001002A0029020000847E
```

> [!TIP]
> 2011 与 2013 的报文头格式相同。联调时请根据设备资料选择版本，避免把注册等消息按错误的字段长度拆解。

## 看懂平台的应答

切到「消息 JSON」。这是平台通用应答 `0x8001`，消息头和消息体里各有一个流水号。

| 字段 | 值 | 含义 |
| --- | --- | --- |
| `header.serialNumber` | 42 | 平台给这条应答分配的流水号 |
| `body.data.replySerialNumber` | 41 | 终端原请求的流水号 |
| `body.data.replyMessageId` | 512 | 十六进制为 `0x0200`，位置上报 |
| `body.data.result` | 0 | 成功 |

平台确认了流水号 **41** 的位置上报。切到「字段与字节」，点选应答流水号，查看它对应的两个字节 `00 29`。

## 接下来做什么

- 有可用的测试平台，继续[连接第一台终端](first-terminal.md)。
- 在排查某条报文，按消息 ID 查[消息矩阵](../protocol/messages.md)。
- 需要重复验证一段交互，试试[可视化场景编排](../workbench/scenarios.md)。
