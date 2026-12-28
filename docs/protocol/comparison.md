---
sidebarSort: 50
---

# 编解码对照

拿到一条已知报文，可以让 CLI 帮你核对每次解码是否符合预期。下面先跑自带样本，再写一个自己的检查，最后对照一条批量位置报文。全程离线，无需启动平台或安装 Rust。

从[发行包](../guide/installation.md)解压 CLI，进入能同时看到 `jt808-simulator` 和 `examples` 的目录。Windows PowerShell 请把 `./jt808-simulator` 换成 `.\jt808-simulator.exe`。下面两个报告文件请使用空闲文件名。

## 1. 核对一条心跳

```sh
./jt808-simulator verify fixtures examples/fixtures/heartbeat-2013.json
```

这条 2013 心跳的流水号是 1。先看顶层 `passed` 是否为 `true`，再看 `results[0]`。

| 字段 | 应看到的值 |
| --- | --- |
| `actual.wire` | `7E0002000001380000000100013B7E` |
| `status` | `passed` |
| `differences` | `[]`，没有差异 |

要一次检查随包提供的[全部固定样本](fixtures.md)，可以把结果写到文件。`0.1.0-rc.1` 的 `total` 应为 123。部分样本专门检查错误报文能否被正确拒绝。

```sh
./jt808-simulator verify fixtures examples/fixtures --output verification.json
```

## 2. 自己检查一条应答

把下面的内容保存为 `check.json`。用[快速开始里的平台应答](protocol.md#点选字节读懂平台应答)检查三件事，平台确认了流水号 41、消息 ID 为 `0x0200`（十进制 512）、结果为成功。

```json
{
  "formatVersion": 1,
  "name": "check-location-ack",
  "version": "2013",
  "source": {
    "description": "位置上报的平台通用应答",
    "references": ["JT/T 808-2013 0x8001"],
    "verification": "手工读取消息体 00 29 02 00 00，分别为 41、512、0"
  },
  "input": {
    "operation": "decode",
    "hex": "7E80010005000000000001002A0029020000847E"
  },
  "expected": {
    "kind": "fields",
    "fields": {
      "body": {
        "type": "platformAck",
        "data": { "replySerialNumber": 41, "replyMessageId": 512, "result": 0 }
      }
    }
  }
}
```

```sh
./jt808-simulator verify fixtures check.json
```

第一次应该通过。**只把预期里的 `41` 改成 `42`**，保持 Hex 不变，再运行同一条命令。此时 `passed` 变为 `false`，在 `results[0].differences` 里能找到 `/body/data/replySerialNumber` 的差异。42 属于应答自身的报文头，消息体确认的仍是 41。改回 41 即可再次通过。

换成自己的报文时，请按设备约定指定版本，并从设备说明或其他已确认的记录中取预期值。对象只核对写出的字段，数组还会核对长度和顺序。不要直接复制本次解码结果充当预期。

## 3. 对照一条批量位置报文

```sh
./jt808-simulator compare --fixtures examples/fixtures --fixture matrix-2019-0704-encode --reference fixed --output comparison.json
```

在 `comparison.json` 里先找顶层 `status`，再展开 `paths`。这条 2019 报文带两条位置记录，整帧 88 字节，消息体 66 字节。可以在[消息手册](messages.md?id=0704&version=2019)查看字段布局。

| 检查位置 | 这次的结果 |
| --- | --- |
| `status` | `equal`，所有对照一致 |
| `localFixture.status` 和 `referenceFixture.status` | 均为 `passed`，也符合各自保存的预期 |
| `paths` | 五项均为 `equal`。先看整帧字节，再看重组消息体和字段 |

`--reference fixed` 读取样本中预先保存的字节和完整字段。这个过程不会调用 Java 或连接其他服务端。省略该选项时默认 `none`，结果为 `skipped`。要检查其他实现，可以像第 2 步那样录入其已知报文。

## 怎么读不一致的结果

- 整帧不同、重组后的消息体相同，先核对号码、流水号、版本和分包策略。
- 字段不同，沿报告中的路径定位。例如 `/body/data/records/3/speed` 指第 4 条位置记录的速度。
- `unsupported` 表示缺少相应能力，`referenceFailed` 表示参考处理失败。自动检查时同时判断退出码和报告状态，跳过也可能返回 0。

::: details 对照报告的五条路径和参考契约

`ComparisonRequest` 带 `formatVersion: 1`、`CodecMessage` 和可选 fixture。`CodecMessage` 固定完整 header、语义 body 和每帧消息体阈值，明确版本、号码、流水号、时间、加密选择和分包策略。fixture 必须属于同一输入，不能将另一报文的预期拿来当当前结果。结构化加密尚未实现时本地明确报错。

| 路径 | 判定对象 |
| --- | --- |
| `independentEncodingWire` | 双方对同一公共输入各自编码后的全部帧及顺序 |
| `reassembledBodyBytes` | 双方编码结果在本地还原/重组后的原始消息体 |
| `reassembledFields` | 双方编码结果在本地解码后的完整公共 header/body |
| `rustEncodingReferenceDecoding` | Rust 编码由参考对象解码，与本地公共解码结果比较 |
| `referenceEncodingRustDecoding` | 参考编码由 Rust 解码，与参考对自身输出的公共解码结果比较 |

每条路径保存输入上下文、双方输出、参考原响应、实际推断版本、限制及错误。独立固定预期另列在 `localFixture` / `referenceFixture`；即使五条路径一致，违反固定预期仍使报告为 `different`。双方一致只证明这次输入的结果相同，不能证明双方符合完整标准。

能力发现按版本和消息 ID 分别声明 encode/decode。结果区分 `equal`、`different`、`unsupported`、`referenceFailed`、`skipped`。缺能力不会记为通过；未启用时完全不探测参考对象；开发测试中的参考实现会单独报告超时、编解码异常或缺失字段。

参考对象无法保证请求中的分包/流水号策略时，严格 wire 路径标为受限 `unsupported`，仍保留实际字节和可用字段结论。普通分包差异会报告 wire 不同、重组后相同，不能折叠成一个通过。参考旧版检测不能强制版本时，报告保留实际识别信息并明确限制。

:::

::: details 字节差异和归一化规则

字节差异按从零开始、左闭右开的区间记录双方 Hex。长度不同产生一侧空区间；各帧和全部原值也保留。字段差异使用 RFC 6901 Pointer，例如 `/body/data/records/3/speed`，记录双方原始与归一化值。`ObservedValue` 的 `missing` / `present` 明确区分缺失和 JSON null，导出再导入不会合并两者。

公共模型已使用原始单位，比较默认不额外转换。适配器有不同表示时，可显式调用 `compare_fields` / `normalize` 并保存规则：

- `hex`：只规范大小写/ASCII 空白，任何字节差异保留。
- `enum`：只使用声明的标签/代码映射，未声明标签失败。
- `scale`：十进制输入乘分子除分母，结果必须精确为整数；使用检查溢出的整数运算，不使用浮点近似或四舍五入。JSON 原数值词法保留高精度。

规则必须定位已有字段，重复路径、非法 Pointer、错误类型和不精确缩放报错。号码不得做归一化，不删除前导零；未知 TLV、重复项及数组顺序均参与比较。差异明细默认最多 1000 条，超出数量单列，`equal` 不会因明细被裁剪变成 true。

:::

::: details 开发者参考 · 测试库的有界比较队列

以下为 testkit 的库能力，不接入 CLI 压测、项目运行、Desktop 或 Web。

`ComparisonService` 使用 `ComparisonDispatchConfig`，默认 `enabled:false`。测试调用方启用配置并提供参考实现后，`dispatcher.submit(key, request)` 同步返回票据，不等待参考调用或队列空位；调用方按需等待票据或读取快照。

默认采样率为 1,000,000 ppm（100%），随机种子为字符串 `"0"`；将 `sampleRate` 设为 10000 即采样 1%。稳定操作 key 和 seed 决定选择，不依赖任务完成顺序；测试调用方应使用运行、终端和逻辑操作标识，重试使用原逻辑操作 key。

默认并发 4、队列 64、单次参考调用超时 5000ms、收尾 5000ms、单输入预算 4MiB、明细保留 1000。每个对照中的参考调用顺序执行，故实际同时发出的参考请求也不超过并发上限。队列满立即产生 `queueFull`，未采样为 `notSampled`，未启用为 `disabled`；输入预算错误和关闭后提交也有独立状态。没有后台无界等待队列或自动无限重试。

`finish()` 关闭接收并在收尾期限内处理已接收工作，到期取消队列和运行中的调用，每个票据都获得结果。导出的 `ComparisonRunReport` 保存配置、累计各类计数、近期报告、裁剪量和要求参考成功时的失败数量；单条 `ComparisonReport` 也可独立保存。

队列结果同时受条数与编码后字节数限制：总明细预算 8 MiB，单条记录预算 1 MiB。单条超限时省略报告正文并限制错误摘要长度，保留判定结果并设置 `detailsOmitted`；总预算达到上限时淘汰较旧记录。`retainedBytes`、`byteCapacity`、`oversizedRecords` 和 `droppedRecords` 分别报告容量与裁剪情况，累计计数及通过条件不因明细裁剪而重置。直接调用离线比较不经过该保留队列。

对照故障只写对照结果。独立测试调用方可调用 `report.passes(general_success)` 组合最终结果：默认参考故障不改变通用业务结果；`required:true` 时差异、不支持、参考故障、队列满或取消导致最终失败。主动未采样的记录不计失败；配置 required 时必须启用且采样率大于零。明确的本地业务失败始终使整体失败。当前产品入口不装配该队列，通用项目结果仅由协议执行及场景断言决定。

:::
