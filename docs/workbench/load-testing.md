---
sidebarSort: 60
---

# 批量终端与统计

用 Web 或 Desktop 管理分组，请看[终端配置](terminals.md)。本页演示在 [CLI 发行包](cli.md)目录预检混合任务，以及如何读懂运行报告。已有报告可以先[分别看 TCP 和 UDP 的结果](reports.md#拆开看这-45-次交互)。

> [!WARNING]
> 只测试自己拥有或获明确授权的服务。负载过高可能导致服务中断、数据丢失或额外费用。先评估容量、备份数据，再从少量终端和较低频率开始。详见 [使用风险与责任边界](../development/open-source.md#使用风险与责任边界) 及 [LICENSE](../../LICENSE) 第 7、8 条。

## 同一任务混合 TCP 和 UDP

先用 3 台终端做一次**离线预检**。下面的例子给 2013 组分配两个号码，给 2019 组分配一个号码。命令使用 Bash 或 Zsh，Windows PowerShell 请将换行处的反斜杠替换为空格并合为一行。

```sh
./jt808-simulator load --host 127.0.0.1 --duration 60s --ramp-up 10s --dry-run \
  --group 'name=tcp,version=2013,range=000000000001-000000000002,count=2,transport=tcp,port=7611' \
  --group 'name=udp,version=2019,range=00000000000000000003-00000000000000000003,count=1,transport=udp,port=7612'
```

在输出中检查 `plan.totalTerminals` 为 `3`，再核对 `plan.groups` 中的两组目标。这个示例与[工作台的分组示例](terminals.md#配置两组终端)一致。换用自己的测试号码时，可以先[试算结束号码](terminals.md#试算号段)，再填写 `range`。

| 参数 | 如何理解 |
| --- | --- |
| `range` 和 `count` | 从起号开始连续分配指定数量，区间包含两端。同一任务内各组实际使用的号码不能重复 |
| `transport` 和 `port` | 每组可以指定自己的传输方式和端口。组内显式设置优先于全局参数 |
| `--ramp-up 10s` | 将接入分散到前 10 秒。填 `0s` 时所有终端同时开始尝试接入 |
| `--duration 60s` | 整个任务的时限，包含接入阶段。有限运行时，接入时长必须短于总时长 |

使用[本机 Mock](terminals.md#配置两组终端)时需要分别启动 TCP 和 UDP 两个进程。使用 [Xtream Codec 示例平台](../guide/xtream-codec.md)时，把两个分组的端口分别改为 `3927` 和 `3721`，再做一次预检。

确认两种服务均已就绪、号码和数量都在授权范围内，再去掉 `--dry-run` 并加上 `--output report.json`。若某组连接失败，其他组仍可继续，但整次运行会记为失败。

## 复用配置文件

```sh
./jt808-simulator load --profile examples/load/mixed-tcp-udp.json --dry-run
```

- [single-2013.json](../../examples/load/single-2013.json)：单版、单终端。
- [mixed-register-location.json](../../examples/load/mixed-register-location.json)：30/30/40 同时接入，三版均用单条位置。
- [mixed-batch-location.json](../../examples/load/mixed-batch-location.json)：十秒渐进接入；2011 单条位置，2013 正常批量，2019 盲区补报；128 字节子包上限可观察分包。
- [mixed-tcp-udp.json](../../examples/load/mixed-tcp-udp.json) 包含 50 台 TCP 和 50 台 UDP，默认端口分别为 3927 和 3721。

官方 CLI 单次最多 **100 台**，可用 `--max-terminals` 进一步降低上限。超额时整次预检失败，不会只运行一部分。

> [!TIP]
> `--group` 会整体替换文件中的分组。全局 `--port` 只改变默认端口，组内明确指定的端口继续生效。文件内的相对场景路径从配置文件所在目录解析，命令行路径从当前目录解析。

## 先看懂一次上报

假设一批有 20 个位置点，拆成 3 帧。第一次没等到回复，完整重传一次后收到了成功应答。

| 计数 | 第一次发完 | 重传后成功 |
| --- | ---: | ---: |
| 逻辑消息 | 1 | 1 |
| 发送尝试 | 1 | 2 |
| 发送帧 | 3 | 6 |
| 已发送位置点 | 20 | 40 |
| 已确认位置点 | 0 | 20 |

所以想知道**平台确认了多少个位置点**，请看 `confirmedPositionPoints`。排查分包或重传带来的流量时，再看 `sentFrames` 和 `sentBytes`。

## 统计口径

总体快捷计数位于 `metrics`，完整统计位于 `statistics.overall`、`statistics.byGroup`、`statistics.byVersion`、`statistics.byTransport`。传输维度使用 `tcp` / `udp` 键，只列出实际有统计的协议。每个完整统计含 `total`、`byMessageId` 和 `lifecycle`。消息 ID 使用 `0x0704` 等字符串；收包帧数按收到的消息 ID，匹配应答和操作结果按原请求消息 ID 归属。

例如 TCP 成功交互数为 `statistics.byTransport.tcp.total.traffic.successfulOperations`，延迟在同级 `total.responseLatency`，鉴权与上线次数分别在 `lifecycle.authentications`、`lifecycle.online`。

| 字段 | 口径 |
| --- | --- |
| plannedOperations | 实际执行或因容量/错过周期而跳过的计划发送操作；不会预填未到来的频率目标 |
| sentMessages | 首次完整写出的逻辑操作数；重传不增加 |
| sentAttempts / retries | 完整写出的逻辑尝试数 / 已发起重试次数；重试写入失败时两者可能不同 |
| sentFrames / receivedFrames | 结构化发送的完整协议帧 / 已通过帧校验的接收帧；分包逐帧计数 |
| sentBytes / receivedBytes | 操作系统实际完成写入 / 返回给应用的字节，包含边界、转义、无效接收数据及写入失败前的部分数据 |
| receivedMessages | 完整重组的接收逻辑消息数 |
| matchedResponses | 已匹配原请求的应答，包括明确拒绝 |
| successfulOperations / failedOperations | 成功业务应答 / 非取消的失败，后者含业务拒绝和超时 |
| businessFailures / timedOutOperations / cancelledOperations | 明确业务拒绝 / 超时 / 取消，分别累计 |
| sentPositionPoints | 每次完整逻辑发送中的位置点数，含重传；一次分包只加一次 |
| confirmedPositionPoints | 成功应答确认的原始逻辑操作点数，重传不重复确认 |
| skipped | 背压或错过周期而跳过的计划发送操作；不会补发突发流量 |
| decodeErrors / unmatchedResponses | 解码错误 / 无法匹配的应答，另列 duplicateResponses 和 lateResponses |
| rawBuffers / noResponseOperations | 原始发送缓冲区数 / 不要求应答的操作数；原始故障字节不计为可确认的结构化帧 |

`terminalCounts` 是终端数量，`lifecycle` 是实际生命周期发生次数：重连可能使同一终端多次注册和上线。端点准备、注册、鉴权和在线单独统计，UDP 打开本地端点不能计为鉴权成功。

延迟从首次实际开始写入到匹配应答计算，包含重试等待。明确拒绝也是有效匹配样本；超时、取消、未完成及无法匹配的应答不生成样本。`responseLatency` 使用固定 65 桶的对数直方图，P50/P95/P99 为桶上界近似值并截于观测最大值，不是精确排序值。无样本时分位数为 null，合并分组时合并桶计数。

## 记录上限与结果

`limits.eventRetention` 是跨全部终端共享的步骤/请求详情总预算，采用 `firstRecordsAcrossRun` 策略：保留本次运行最先通过预算的记录，满后丢弃新详情。失败样本有独立的 `failureRetention` 预算，即使普通详情已满仍可保留。`observation` 公开策略、容量与保留量，`droppedEvents` 和 `droppedFailureSamples` 公开被舍弃的观测数量。步骤和请求可能分别观测同一次业务失败，failureObservations 计观测次数，业务失败总量应读取 metrics。

累计统计独立于详情保留数量。详情被裁剪后，仍可用报告的累计计数对照。长时间运行见 [CLI 持续运行](cli.md#持续运行)，本地测试平台和内存测量见[批量运行验证](../validation/load-testing.md)。
