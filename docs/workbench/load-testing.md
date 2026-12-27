---
sidebarSort: 50
---

# 批量终端与统计

> **压测风险：即使目标是你自己的服务，也可能因测试负载过高而崩溃，或发生业务中断、数据丢失和额外费用。** 仅测试自己拥有或已获明确授权的目标；运行前自行评估容量、备份数据并核对参数，建议从少量终端、较低频率和较短时长开始。用户自行决定是否运行并承担使用风险与后果；在适用法律允许的范围内，维护者和贡献者不承担相应损失责任。完整边界见 [使用风险与责任边界](../development/open-source.md#使用风险与责任边界) 及 [LICENSE](../../LICENSE) 第 7、8 条。

先用 `--dry-run` 核对号码，再运行相同命令去掉该参数。下面从三个闭区间各自的起点升序分配，共 100 个独立终端：

```sh
cargo run -p jt808-cli -- load --dry-run \
  --group 'name=old,version=2011,range=13800000001-13800000999,count=30' \
  --group 'name=middle,version=2013,range=13900000001-13900000999,count=30' \
  --group 'name=new,version=2019,range=15800000001-15800000999,count=40'
```

组语法为 `version=版本,range=起点-终点,count=数量[,name=名称][,scenario=场景][,transport=tcp|udp][,host=地址][,port=端口]`。支持同一版本多个组。容量检查采用 u128，不会把 20 位号码转换成浮点数，也不会展开整段号码池。重号检查基于实际分配区间，范围重叠但实际号码不重叠时可用。即使分组连接不同目标，同一运行中的实际逻辑号码仍须跨组唯一。

官方发行包和默认构建的 CLI 单次最多运行 **100 台**，所有版本、目标和 TCP/UDP 分组合计。`--dry-run` 与实际执行检查相同的额度。`--max-terminals` 仅可收紧限制，例如 `--max-terminals 20`。参数超出 1 至 100 或计划总数超过有效上限时，整次请求在建立连接前失败，不会仅运行前一部分。

可直接运行的配置：

- [single-2013.json](../../examples/load/single-2013.json)：单版、单终端。
- [mixed-register-location.json](../../examples/load/mixed-register-location.json)：30/30/40 同时接入，三版均用单条位置。
- [mixed-batch-location.json](../../examples/load/mixed-batch-location.json)：十秒渐进接入；2011 单条位置，2013 正常批量，2019 盲区补报；128 字节子包上限可观察分包。
- [mixed-tcp-udp.json](../../examples/load/mixed-tcp-udp.json)：一次运行 50 TCP + 50 UDP，三版各有独立号段；默认 TCP 3927、UDP 3721，持续 60 秒。

```sh
cargo run -p jt808-cli -- load --profile examples/load/single-2013.json --duration 10s
cargo run -p jt808-cli -- load --profile examples/load/mixed-register-location.json --duration 10s --ramp-up 0s --output /tmp/jt808-mixed.json
cargo run -p jt808-cli -- load --profile examples/load/mixed-batch-location.json --transport udp --output /tmp/jt808-batch.json
cargo run -p jt808-cli -- load --profile examples/load/mixed-tcp-udp.json --output /tmp/jt808-mixed-transport.json
```

## 同一任务混合 TCP 和 UDP

例如下面两个分组在同一个进程、同一个任务中运行，共用接入节奏、运行期限、停止信号和最终报告。每个终端独立完成注册、鉴权、心跳与位置上报：

```sh
cargo run -p jt808-cli -- load --host 127.0.0.1 --duration 60s --ramp-up 0s \
  --group 'name=tcp,version=2011,range=13800000001-13800000050,count=50,transport=tcp,port=3927' \
  --group 'name=udp,version=2019,range=15800000001-15800000050,count=50,transport=udp,port=3721' \
  --output /tmp/jt808-mixed-transport.json
```

公共 `server` 是默认目标；分组可用 `server: {"transport":"udp","port":3721}` 逐字段覆盖，未指定的 host 继承公共值。全局 CLI `--transport/--host/--port` 先覆盖公共默认值，分组显式字段再覆盖默认值；例如 `--port 9000` 不会覆盖示例 UDP 组的显式 3721。要统一修改它们，应编辑组配置或用 `--group` 替换分组。旧 profile 不含组目标时行为保持原样。

预检在联网前校验所有组，计划 `plan.groups[].server` 展示各组最终目标。运行后每个地址独立解析，某组解析或连接失败只影响该组，其他目标继续执行；整体报告仍判为 failed。`groupPlan[].server` 和 `allocation.groups[].server` 保存各组使用的目标。

内置场景的心跳周期为 30 秒，位置/批量周期为 1 秒，默认每批 10 个位置点。需要不同频率或批量大小时，使用 [场景 JSON](scenarios.md) 的 periodic 和 generateLocation 步骤。`duration` 是从本次运行开始计算的总时长，包含接入阶段；`rampUp` 必须小于它。零接入时长使全部终端立即具备连接资格，实际调度仍受操作系统和运行时影响。非零时长按终端序号等间隔安排，报告 `launches` 同时保存单调时钟的计划/实际偏移及 UTC 时间；较晚接入的终端只运行剩余时间。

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

例如 20 个位置点分为 3 帧、发送一次，增加 1 个 sentMessages、1 个 sentAttempts、3 个 sentFrames、20 个 sentPositionPoints。完整重传后变为 1、2、6、40，最终成功应答只增加 20 个 confirmedPositionPoints。无效接收数据、部分写入或取消前尚未处理的流量无法可靠归属某条消息时，额外计入 byMessageId 的 unattributed 项；总量仍持续累计。传输字节是应用与操作系统之间的字节，不估算 TCP/IP 头部、链路层或 TCP 重传。

`terminalCounts` 是终端数量，`lifecycle` 是实际生命周期发生次数：重连可能使同一终端多次注册和上线。端点准备、注册、鉴权和在线单独统计，UDP 打开本地端点不能计为鉴权成功。

延迟从首次实际开始写入到匹配应答计算，包含重试等待。明确拒绝也是有效匹配样本；超时、取消、未完成及无法匹配的应答不生成样本。`responseLatency` 使用固定 65 桶的对数直方图，P50/P95/P99 为桶上界近似值并截于观测最大值，不是精确排序值。无样本时分位数为 null，合并分组时合并桶计数。

## 记录上限与结果

`limits.eventRetention` 是跨全部终端共享的步骤/请求详情总预算，采用 `firstRecordsAcrossRun` 策略：保留本次运行最先通过预算的记录，满后丢弃新详情。失败样本有独立的 `failureRetention` 预算，即使普通详情已满仍可保留。`observation` 公开策略、容量与保留量，`droppedEvents` 和 `droppedFailureSamples` 公开被舍弃的观测数量。步骤和请求可能分别观测同一次业务失败，failureObservations 计观测次数，业务失败总量应读取 metrics。

聚合计数和直方图直接在执行路径累计，不依赖详情、广播订阅或工作台。每个终端只保存有限请求、分包和详细观测；终端摘要、启动记录和配置按准备的终端数量增长。报告不把有意采样当作进程数据缺口，真正的收尾异常才设置 historyGap。

运行级 `eventRetention` 与每终端实时订阅队列独立。场景终端的广播缓冲区仅在首次订阅时分配，容量固定为 64 项；常规 CLI 和 Web/Desktop 项目通过直接观测及状态快照采集，不会为全部终端预分配广播历史。增加详情保留预算不会扩大每个终端的广播队列。独立广播订阅者落后时仍通过 `Lagged` 得到遗漏数量；运行报告的保留/丢弃计数和宿主观测队列的缺口继续分别记录，业务累计指标不因这些详情丢弃而减少。

定位、内存分配测量及万终端 CLI 对照见[终端事件内存验证](../validation/terminal-event-memory.md)。

## 无 Java 的本地复现

仓库提供受控测试端点，支持 TCP/UDP、注册鉴权应答、心跳和位置/批量应答；它使用相同 Rust codec，只用于交互和负载复现，不能作为独立协议参考。

第一个终端启动测试平台（可用 `udp` 替换 `tcp`）：

```sh
cargo run -p jt808-scenario --example mock_platform -- tcp 127.0.0.1:7611 30s
```

第二个终端运行上面的 10 秒 CLI 命令。测试平台启动时输出其实际监听地址，也支持端口 0 由操作系统分配端口。真实外部平台可直接作为目标地址，不需要特定服务端的管理 API。独立固定字节与其他实现的离线对照属于 [样本/对照能力](../protocol/comparison.md)。

自动复现 50 TCP + 50 UDP 的 60 秒混合任务：先 `cargo build -p jt808-cli --locked` 及 `cargo build -p jt808-scenario --example mock_platform --locked`，再运行 `python3 scripts/verify-mixed-transport.py`。脚本只管理自己创建的两个临时测试端点，配置、报告、各端点计数及每秒 CPU/RSS 保存在 `artifacts/mixed-transport/`。
## 长期 CLI 压测

需要持续联调时，在现有混合 TCP/UDP profile 命令上增加 `--continuous`。号段、三版配置、按组目标覆盖及相对场景引用保持原语义；`--dry-run` 会展示持续策略且不会打开网络端点。

```sh
jt808-simulator load --profile examples/mixed-profile.json --continuous --dry-run
jt808-simulator load --profile examples/mixed-profile.json --continuous --output .local/long-run.json
```

输出文件在运行结束/取消时保存，不是每条报文持续追加的文件。长期项目的滚动报文及异常上下文由宿主项目观测能力提供，CLI 仍使用有界报告详情；不能把累计计数当作全部报文已保留。测试前确认目标、号段和频率，Ctrl-C 后等待报告写入结束。

自动重连成功后，仅恢复场景声明允许的周期活动，不追赶离线期间全部漏掉的 tick。周期错误、重连耗尽与人工取消分别记录。实际数天验收需保存实时时间和资源曲线，可控时钟测试仅用于边界验证。
