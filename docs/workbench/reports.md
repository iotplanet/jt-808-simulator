---
sidebarSort: 16
---

<script setup>
import ReportBreakdown from '../.vitepress/theme/ReportBreakdown.vue'
</script>

# 运行历史与报告

**3 台终端，45 次成功交互，为什么只确认了 35 个位置点？** 下面用一次实际运行的报告，找出另外 10 次交互。手边没有报告也能[切换示例数据](#拆开看这-45-次交互)。

## 找到上一次运行

打开项目的 **运行历史**。每次启动都会新增一行，同一个项目可以有多次运行。

![运行历史标出了启动时间、执行结果和终端监控入口](./images/history-list.webp)

按 ① 启动时间找到记录，先看 ② 执行结果。想查一台设备，直接点这一行右侧的 ③ **终端监控**，选择号码查看当时保留的报文。想查整个项目，点击时间打开「历史运行详情」。

| 想知道什么 | 在详情里看哪里 |
| --- | --- |
| 什么时候结束，用了哪个修订 | **运行摘要**，查看时间和配置来源 |
| 当时连的哪个端口，后来改过配置怎么办 | **冻结配置**，这里保留启动时的配置 |
| 多少台通过，哪些请求超时 | **运行报告**，下载完整 JSON |

![历史运行详情里的运行报告页签和下载报告按钮](./images/history-report.webp)

切到 ① **运行报告**，点 ② **下载报告**。看到「最终报告待生成」时，等运行结束并完成收尾，再点「刷新报告」。页面最多预览前 64 KiB，找不到字段时在下载的完整文件里搜索。

使用 [CLI](cli.md#连接平台并保存报告) 时，直接打开 `--output` 指定的文件，从下面开始。报告可能包含终端号码、地址和场景内容，分享前请脱敏。

## 先看运行结果

用文本编辑器打开报告，先在最外层找 `outcome`。

| 值 | 含义 | 接下来查什么 |
| --- | --- | --- |
| `passed` | 运行通过 | 结合下表核对台数、位置点和失败数 |
| `failed` | 运行失败 | 在 `failures` 找失败样本，在工作台中可按号码回看[场景步骤和报文](observations.md#找到失败的步骤和报文) |
| `cancelled` | 运行被取消 | 若刚才点了「停止」，这是预期结果。可查看停止前的累计值 |
| `interrupted` | 运行中断 | 先查 `lastSavedAt` 和 `historyGap`。可能只保留了部分统计，缺少的字段不能按零算 |

本例来自 2026 年 12 月 28 日的一次本机测试，使用 0.1.0-rc.1 Web 发行包和本机 Mock。按[终端配置](terminals.md#配置两组终端)分成两台 2013 TCP 和一台 2019 UDP，运行 12 秒，渐进接入 1 秒。使用内置的「注册、鉴权与位置上报」，期间[手动发了一条心跳](observations.md#手动发一条心跳)。接入时刻会影响上报次数，你的结果可能略有不同。

| 报告中的位置 | 本次读数 | 说明 |
| --- | ---: | --- |
| `terminalCounts.online` | 3 | 有 3 台终端曾经上线。运行结束后这里仍为 3 |
| `terminalCounts.passed` | 3 | 3 台都通过 |
| `metrics.successfulOperations` | 45 | 平台成功应答的操作次数 |
| `metrics.failedOperations` | 0 | 没有失败操作 |
| `metrics.confirmedPositionPoints` | 35 | 平台成功确认的位置点数 |

表中的点号表示逐层展开。例如在最外层找到 `metrics`，再在其中找 `successfulOperations`。文件中其他同名字段可能只统计一个分组或一种消息。

## 拆开看这 45 次交互

切到 **TCP** 和 **UDP**，找出多发的那一次心跳在哪组。下图使用同一份报告的摘录，仅在页面内切换。

<ReportBreakdown />

**3 次注册 + 3 次鉴权 + 4 次心跳 = 10 次。** 剩下 35 次成功交互都是单条位置上报，每次确认 1 个点。换成批量位置 `0x0704` 时，一次应答可能确认多个点，详见[分包和重传示例](load-testing.md#先看懂一次上报)。

::: details 在自己的 JSON 里怎么找到同一组数字？
例如要核对 TCP 组的心跳，依次展开 `statistics → byTransport → tcp → byMessageId → 0x0002 → traffic`，查看 `successfulOperations`。本例为 `3`。把 `tcp` 换为 `udp`，本例为 `1`。

想看两组合计，展开 `statistics → overall → byMessageId`。每个消息 ID 下的 `traffic.successfulOperations` 就是上图的次数。
:::

## 应答收到了，为什么成功数是零

如果你正在看 `0x8001`，试试回到原请求的消息 ID。**接收帧数按收到的消息统计，成功次数按发出的请求统计。**

这份报告中，平台发回了 42 帧 `0x8001`，分别确认 3 次鉴权、4 次心跳和 35 次位置上报。其余 3 帧是注册应答 `0x8100`。在 `statistics.overall.byMessageId` 中可以核对下面两项。

| 消息 | `traffic.receivedFrames` | `traffic.successfulOperations` |
| --- | ---: | ---: |
| `0x8001` 平台通用应答 | 42 | 0 |
| `0x0200` 位置上报 | 0 | 35 |

如果实际运行中有失败，先看 `metrics` 下的 `businessFailures`（平台拒绝）和 `timedOutOperations`（等待超时）。两项都已计入 `failedOperations`，无需再往失败总数上加。

> [!TIP]
> 报告里的累计值和报文明细分别保留。想查某一帧，请尽早从历史记录进入终端监控。旧报文被清理以后，报告可能仍在。[查看保留与清理规则](../operations/recording.md)
