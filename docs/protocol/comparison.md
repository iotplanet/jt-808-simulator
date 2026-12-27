---
sidebarSort: 50
---

# 编解码对照

`jt808-testkit` 负责固定样本、参考能力契约、双向对照和差异报告，不依赖 Java 或任何具体服务器。`ReferenceCodec` 保留为开发测试契约，CLI 支持 `none` / `fixed` 离线比较；模拟器运行时和 GUI 不装配外部参考接口。

## 离线样本与固定参考

从仓库根目录验证 123 个保存的样本：

```sh
cargo run -p jt808-testkit --example verify_reference -- \
  fixtures examples/fixtures > /tmp/jt808-fixtures.json
```

样本来源、独立字节计算和矩阵范围见 [fixtures.md](fixtures.md)。测试注入错误观察值，验证其确实会失败。预期不在验证时通过 Rust codec 生成。

使用保存的固定参考结果复现双向流程：

```sh
cargo run -p jt808-testkit --example verify_reference -- \
  compare examples/fixtures/message-matrix.json matrix-2019-0704-encode \
  > /tmp/jt808-comparison.json
```

`FixtureReference` 只读取保存的 encoding wire 和完整 decoding fields，不调用本地编解码器。它只服务于对应的固定输入，不是通用参考实现，也不代表已经和 Java 实际交叉验证。样本缺少完整字段或输入不匹配时，它返回明确错误。其他实现的已知报文可以整理为固定样本，在开发验证时复用该契约。

两个示例 stdout 为带格式版本的 JSON；全部满足时退出 0，样本或对照不满足退出 1，配置错误退出 2。复现测试：

```sh
cargo test -p jt808-testkit --locked --offline
```

## 固定上下文与五条路径

`ComparisonRequest` 带 `formatVersion: 1`、`CodecMessage` 和可选 fixture。`CodecMessage` 固定完整 header、语义 body 和每帧消息体阈值，明确版本、号码、流水号、时间、加密选择和分包策略。fixture 必须属于同一输入，不能将另一报文的预期拿来当当前结果。结构化加密尚未实现时本地明确报错。

| 路径 | 判定对象 |
| --- | --- |
| `independentEncodingWire` | 双方对同一公共输入各自编码后的全部帧及顺序 |
| `reassembledBodyBytes` | 双方编码结果在本地还原/重组后的原始消息体 |
| `reassembledFields` | 双方编码结果在本地解码后的完整公共 header/body |
| `rustEncodingReferenceDecoding` | Rust 编码由参考对象解码，与本地公共解码结果比较 |
| `referenceEncodingRustDecoding` | 参考编码由 Rust 解码，与参考对自身输出的公共解码结果比较 |

每条路径保存输入上下文、双方输出、参考原响应、实际推断版本、限制及错误。独立固定预期另列在 `localFixture` / `referenceFixture`；即使五条路径一致，违反固定预期仍使报告为 `different`。双方一致只证明这次输入的结果相同，不能证明双方符合完整标准。

能力发现按版本和消息 ID 分别声明 encode/decode。结果区分 `equal`、`different`、`unsupported`、`referenceFailed`、`skipped`。缺能力不会记为通过；未启用时完全不探测参考对象；超时、HTTP 故障、成功 HTTP 中的编解码异常和缺失必需字段由适配器返回参考错误。

参考对象无法保证请求中的分包/流水号策略时，严格 wire 路径标为受限 `unsupported`，仍保留实际字节和可用字段结论。普通分包差异会报告 wire 不同、重组后相同，不能折叠成一个通过。参考旧版检测不能强制版本时，报告保留实际识别信息并明确限制。

## 无损差异与归一化

字节差异按从零开始、左闭右开的区间记录双方 Hex。长度不同产生一侧空区间；各帧和全部原值也保留。字段差异使用 RFC 6901 Pointer，例如 `/body/data/records/3/speed`，记录双方原始与归一化值。`ObservedValue` 的 `missing` / `present` 明确区分缺失和 JSON null，导出再导入不会合并两者。

公共模型已使用原始单位，比较默认不额外转换。适配器有不同表示时，可显式调用 `compare_fields` / `normalize` 并保存规则：

- `hex`：只规范大小写/ASCII 空白，任何字节差异保留。
- `enum`：只使用声明的标签/代码映射，未声明标签失败。
- `scale`：十进制输入乘分子除分母，结果必须精确为整数；使用检查溢出的整数运算，不使用浮点近似或四舍五入。JSON 原数值词法保留高精度。

规则必须定位已有字段，重复路径、非法 Pointer、错误类型和不精确缩放报错。号码不得做归一化，不删除前导零；未知 TLV、重复项及数组顺序均参与比较。差异明细默认最多 1000 条，超出数量单列，`equal` 不会因明细被裁剪变成 true。

## 开发测试库的有界比较队列

以下为 testkit 的库能力，不接入 CLI 压测、项目运行、Desktop 或 Web。

`ComparisonService` 使用 `ComparisonDispatchConfig`，默认 `enabled:false`。测试调用方启用配置并提供参考实现后，`dispatcher.submit(key, request)` 同步返回票据，不等待参考调用或队列空位；调用方按需等待票据或读取快照。

默认采样率为 1,000,000 ppm（100%），随机种子为字符串 `"0"`；将 `sampleRate` 设为 10000 即采样 1%。稳定操作 key 和 seed 决定选择，不依赖任务完成顺序；测试调用方应使用运行、终端和逻辑操作标识，重试使用原逻辑操作 key。

默认并发 4、队列 64、单次参考调用超时 5000ms、收尾 5000ms、单输入预算 4MiB、明细保留 1000。每个对照中的参考调用顺序执行，故实际同时发出的参考请求也不超过并发上限。队列满立即产生 `queueFull`，未采样为 `notSampled`，未启用为 `disabled`；输入预算错误和关闭后提交也有独立状态。没有后台无界等待队列或自动无限重试。

`finish()` 关闭接收并在收尾期限内处理已接收工作，到期取消队列和运行中的调用，每个票据都获得结果。导出的 `ComparisonRunReport` 保存配置、累计各类计数、近期报告、裁剪量和要求参考成功时的失败数量；单条 `ComparisonReport` 也可独立保存。

队列结果同时受条数与编码后字节数限制：总明细预算 8 MiB，单条记录预算 1 MiB。单条超限时省略报告正文并限制错误摘要长度，保留判定结果并设置 `detailsOmitted`；总预算达到上限时淘汰较旧记录。`retainedBytes`、`byteCapacity`、`oversizedRecords` 和 `droppedRecords` 分别报告容量与裁剪情况，累计计数及通过条件不因明细裁剪而重置。直接调用离线比较不经过该保留队列。

对照故障只写对照结果。独立测试调用方可调用 `report.passes(general_success)` 组合最终结果：默认参考故障不改变通用业务结果；`required:true` 时差异、不支持、参考故障、队列满或取消导致最终失败。主动未采样的记录不计失败；配置 required 时必须启用且采样率大于零。明确的本地业务失败始终使整体失败。当前产品入口不装配该队列，通用项目结果仅由协议执行及场景断言决定。
