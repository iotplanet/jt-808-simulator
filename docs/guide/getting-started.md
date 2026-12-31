---
sidebarSort: 10
title: 选择版本与首次解码
pageClass: first-decode
---

<script setup>
import FrameExplorer from '../.vitepress/theme/FrameExplorer.vue'
</script>

# 解开第一帧报文

平台回复了一条 `0x8001`。它确认的是哪条消息？跟着这页找出答案，**无需连接 JT/T 808 服务端**。还没安装也可以先[在页面里点选字节](#看懂平台的应答)。

## 选择入口

| 我想做什么 | 选哪个 | 第一步 |
| --- | --- | --- |
| 在自己电脑上调试 | **Desktop** | [下载安装桌面端](installation.md#desktop) |
| 团队已经部署了工作台 | **Web** | 用浏览器打开团队提供的地址 |
| 在服务器上运行模拟器 | **Web** | [用发行包启动 Web](../operations/web.md) |
| 把解码放进脚本 | **CLI** | [解压 CLI](installation.md#cli)，然后跳到[命令行解码](#用命令行解码) |

## 第一次打开工作台

Desktop 和 Web 的操作步骤相同，账号和项目各自保存。下图来自 Web 工作台。

1. 首次使用点 ① **注册账号**，输入用户名和密码，点 ② **注册并登录**。已有账号直接登录。Web 没有注册入口时，请联系部署者[创建账号](../operations/accounts.md#创建账号或重置密码)。

   ![注册页标出注册账号和注册并登录按钮](./images/register.webp)

2. 点击左侧烧瓶图标打开[协议实验室](../workbench/protocol-lab.md)，点 **HEX** 新建一份报文。无需创建项目。

::: details 用的是 0.1.0-rc.1 或 rc.2，找不到烧瓶图标？
这两个版本从项目进入。点击首页右上角的 **新建项目**，① 填「位置联调」，② 点 **创建项目**。不用启动终端。

![新建项目对话框，项目名称填位置联调](./images/create-project.webp)

展开项目，点 ① **报文工作台**，② 选择 **2013**，切到 ③ **原始 HEX**，粘贴下方示例后点 ④ **解码 Hex**。

![旧版项目报文工作台，选择 2013，切换到原始 HEX 并解码](./images/decode.webp)
:::

## 解开第一帧

在编辑区顶部选择 **2013**。把下面这行粘贴到「原始 Hex」，点 **解码 Hex**。

```text
7E80010005000000000001002A0029020000847E
```

右侧应显示 **0x8001** 和 **2013 · 5 B**。点击「字段映射」中的 `messageId`，上方对应的两个字节 `80 01` 会高亮。窄窗口可用「输入」和「结果」切换视图。

![协议实验室中按 2013 版本解码平台通用应答](./images/lab-first-hex.webp)

> [!TIP]
> 本页用 2013，带 Dashboard 的联调用 2019。**仅凭报文头无法区分 2011 和 2013**，这条应答的消息体在两版中也相同。实际解码时请按设备资料或平台约定选择版本。[了解版本差异](../protocol/protocol.md#版本和报文头)

### 用命令行解码

已在工作台完成解码可以直接往下读。使用 CLI 时，在解压后的 `jt808-simulator-cli` 目录执行同一个练习。Windows PowerShell 把开头换成 `.\jt808-simulator.exe`。

```sh
./jt808-simulator codec decode --version 2013 --hex 7E80010005000000000001002A0029020000847E
```

在输出里搜索 `replySerialNumber`，查看 `decoded.body.data` 下的三个字段。

## 看懂平台的应答

在工作台右侧点 **消息 JSON**。先看 `body.data`，再看 `header`。

| 字段 | 值 | 含义 |
| --- | --- | --- |
| `replyMessageId` | 512 | 十六进制为 `0x0200`，位置上报 |
| `replySerialNumber` | 41 | 终端原请求的流水号 |
| `result` | 0 | 平台处理成功 |
| `header.serialNumber` | 42 | 平台给应答本身分配的流水号 |

所以，**平台确认了终端流水号为 41 的位置上报**。在下面这条示例报文中，分别点选 `00 2A` 和 `00 29`，看看两个流水号各在哪里。

<FrameExplorer />

::: details 如何在工作台里找到对应的字节？
在右侧切回 **字段与字节**，向下滚动字段映射，点 ① `body.replySerialNumber`，上方原始帧中的 ② `00 29` 会高亮。这里显示的字段范围以消息体为起点，上面示例的偏移从整帧开头算起。

![选中应答流水号字段后，原始帧高亮 00 29](./images/reply-field.webp)
:::

## 接下来做什么

- 还没有平台？用 Docker [启动 Xtream Codec 示例服务端](xtream-codec.md)，在 Dashboard 和模拟器里核对同一帧。
- 已有测试平台或想用本机 Mock，继续[连接第一台终端](first-terminal.md)。
- 想看看位置上报里的速度和经纬度，打开[消息手册](../protocol/messages.md)，点选对应字段。
- 想知道报文怎样分包和转义，查看[帧与基础字段](../protocol/protocol.md#版本和报文头)。
