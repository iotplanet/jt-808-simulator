# 可选 xtream-codec 对接

模拟器的协议、TCP/UDP、场景及压测不依赖 xtream-codec。参考适配器默认不编入三个入口；编入后仍需显式启用配置，构造适配器和查询本地能力状态都不访问参考服务。无需改动或自动启动外部 Java 服务。

## 现有接口

适配器按部署基地址附加 `/dashboard-api/jt808/v1/`，支持基地址中的应用上下文路径。

| 用途 | 方法及相对路径 | 行为 |
| --- | --- | --- |
| 能力发现 | GET `codec/codec-options` | 只将实际暴露、已知映射、版本适用的实体列为能力 |
| 独立编码 | POST `codec/encode-with-entity` | 在适配器内部选择 Java 实体，固定版本、完整宽度号码、流水号及消息体 |
| 参考解码 | POST `codec/decode-with-entity` | 使用参考跟踪节点的值及字段字节构造公共结果，保留原响应 |
| 终端链路观测 | POST `event/link-data` | 只读 SSE；按完整宽度终端号码和可选事件代码筛选 |
| 会话观测 | GET `session/instruction-sessions` | 只读分页查询，不调用删除、关闭或下发管理接口 |

HTTP 超时、请求/响应字节数、并发请求及 SSE 连接数分别有上限。重定向关闭；URL 不接受内嵌用户名、密码、查询或片段。可通过执行端环境变量 `JT808_XTREAM_BEARER` 提供 Bearer 凭据，凭据不属于公共配置、浏览器设置或导出报告。参考原响应可能含业务数据，应按业务数据管理导出文件。

## CLI 配置与对照

先按实际部署修改 [xtream-reference.json](../../examples/integrations/xtream-reference.json) 的 `baseUrl`，然后构建可选能力并执行：

```sh
cargo build -p jt808-cli --features xtream --locked
cargo run -p jt808-cli --features xtream -- \
  --reference-config examples/integrations/xtream-reference.json capabilities
cargo run -p jt808-cli --features xtream -- \
  --reference-config examples/integrations/xtream-reference.json \
  compare --fixtures examples/fixtures/message-matrix.json \
  --fixture matrix-2013-0002-encode --reference xtream \
  --output /tmp/jt808-xtream-comparison.json
```

`capabilities` 只显示本地编入、配置、启用状态及采样设置，不探测外部接口；实际比较时才懒加载 `codec-options`。`--reference none|fixed` 继续使用离线能力。

首批映射覆盖通用应答、心跳、注销、三版注册鉴权、注册应答、单条/查询位置、批量位置、参数查询/应答、属性查询/应答及文本消息；实际可用能力以服务端发现结果为准。公共 fixture、profile 和 scenario 不包含 Java 类名。详细映射保留在适配器内部，原始 Java 跟踪只出现在参考证据中。

## 可比条件和限制

- 所有号码先按所选版补足 12 或 20 位，再传给参考接口；避免参考控制器对短号码的右侧填充影响比较。零流水号也显式传递。
- Java 编码结果使用 `escapedHexString` 作为真实 wire，原样保留转义与校验码。`rawHexString` 不是实际发送字节。
- 参考旧版解码接口没有强制 2011/2013 的参数。旧版头无法区分二者；没有额外识别信息时 `observedVersion` 为 null，不能把输入上下文当成检测结果。参考重组响应暴露的版本元数据仍保留并使用。
- 参考分包编码使用自己的流水号生成器，忽略请求中固定的分包流水号。本适配器在需要分包时将参考编码标为 `unsupported`；参考对 Rust 分包的解码仍可执行，重组跟踪与逐包元数据保留，限制独立说明。
- Java 位置附加项实体使用 Map，无法无损表达公共有序 TLV 的重复 ID。带附加项的参考实体编码明确不支持；参考解码从字段原始 Hex 读取 TLV，保留顺序、重复及未知项。参考缺失字段不使用本地消息体解码结果补齐。
- 参数设置/应答中的 `ByteArrayContainer` 接口无法由现有 Dashboard 的普通 ObjectMapper 直接实例化，因此相关实体仅公布参考解码能力。缺失必需字段的跟踪属于参考失败。
- 现有 2013 属性应答实体缺少完整的 GNSS/通信能力字段，仅对 2019 属性应答公布公共完整映射；缺失字段不填充为默认值，并在能力列表中反映该限制。
- HTTP 200 不等于编解码成功：未完成/ERROR 节点、诊断、无效时间、缺失必需字段及非法返回格式都保留参考证据并返回准确错误。不能比较的输入与参考端故障分开分类。

双方一致不证明协议实现正确。固定独立样本仍单独核验；结果的五条路径、字段差异及归一化边界见 [comparison.md](../comparison.md)。固定 HTTP/SSE 回归与实际 Java 联调证据分开保存，后者见下文。

## 压测采样

使用 [xtream-sampling.json](../../examples/integrations/xtream-sampling.json) 开启 1% 采样：

```sh
cargo run -p jt808-cli --features xtream -- \
  --reference-config examples/integrations/xtream-sampling.json \
  load --profile examples/load/mixed-register-location.json \
  --output /tmp/jt808-load-with-reference.json
```

`sampleRate` 为百万分比，`10000` 表示 1%；字符串 `seed` 和终端、会话代次、逻辑请求 ID 决定选择。每个结构化逻辑发送只提交一次，传输重试不会重复采样。故意损坏的原始发送不作为结构化对照输入。对照发生在首次实际发送之后，不等待参考 HTTP；队列饱和立即记 `queueFull`，未采样、超时及关闭都单独计数，详细结果保留有界。

最终公共运行报告的 `integrations.reference` 显示启用和执行位置，`integrations.comparison` 保存独立比较报告。默认 `required:false` 时参考故障不改变 808 业务结果；`required:true` 时差异、不支持、调用失败或队列溢出使最终运行失败。808 终端仍按原场景完成并正常收尾。取消时先停止通用场景，再在配置期限内收尾比较。

## 只读事件与其他入口

Rust 宿主通过 `ReferenceRuntime::observe(target, options)` 显式订阅，`target` 包含本地终端 ID、字符串号码及版本；订阅事件带 `source:xtreamSse`、本地序号、接收时间和关联终端，参考事件 ID 仅在实际提供时保存。服务没有提供可靠重放接口，恢复后 `replayAvailable:false`，累计 `gaps` 明确表示无法补齐的历史。

观测默认保留 1000 条、单事件最多 256KiB、空闲超时 30 秒，断开后间隔 500ms，整个订阅生命周期最多重连 3 次，成功连接不重置次数。快照只保留最新状态，慢观察者不会阻塞协议。`sessions` 的每页大小限制为 1..100，原始返回记录在 `source:xtreamSessionQuery` 的结果中。

观测事件不写入 808 请求关联器。SSE 中的成功事件不能代替协议应答，观测失败也不改变终端的连接状态。服务端注册/鉴权、位置应答等业务策略仍须由目标平台自行提供；可选管理查询不能补足平台缺失的协议处理。

三个入口通过 `jt808-host` 复用参考配置和采样装配，`xtream` feature 均默认关闭。Desktop 的参考凭据来自本机环境，Web 来自服务器环境；Web 浏览器仅访问模拟器同源 API，参考地址和 `127.0.0.1` 都从服务器解析。Desktop 可用 `JT808_REFERENCE_CONFIG` 加载本机配置；Web 使用 `--reference-config`。项目内参考设置的作用范围和操作方式见 [项目文档](../projects.md#可选参考对照)。

## 实际 Java 对照：2026-11-01

联调环境为独立运行的 Dashboard `http://127.0.0.1:8888`，TCP 指令端口 3927、UDP 3721。采集的 codec-options 保存在 [`artifacts/xtream-codec-options.json`](../../artifacts/xtream-codec-options.json)，66 个公共输入、逐条完整路径与原始 Java 跟踪及摘要保存在 [`artifacts/xtream`](../../artifacts/xtream)。这些文件属于被 Git 忽略的测试产物，需运行验证脚本生成。

结果为 46 个一致、16 个受限；另外 4 个 2011 不适用消息由本地拒绝，通用比较器将本地错误记为 different，不能解读成 Java 与 Rust 的有效消息差异。受限用例包含有序/重复位置附加项的参考编码、固定流水号的参考分包编码、参数实体接口和旧版属性字段限制。每份报告仍保留能够执行的 Rust 编码→Java 解码等路径；整体 unsupported 不代表所有路径都未执行。该批次没有 referenceFailed。

对照发现并修复了两处适配问题：Java `BYTE[n]` DTO 实际是 GBK String，编码必须传原字节可无损往返的文本并显式补足 NUL，不能传 Hex 文本；不能由 GBK String 表达的任意字节仍报 unsupported。软件版本只归一化协议允许的尾部 NUL，原始跟踪完整保留。位置 `extraItems` 父节点 Hex 可能包含整个位置体，适配器从有序 MAP_ENTRY 子节点读取准确 TLV，保留重复及未知 ID。回归样本模拟了该真实跟踪形态，没有用本地位置解码填充参考结果。

不带附加项的 `0x0200/0x0201/0x0704` 另补双向对照。TCP 与 UDP 各以 2011/2013/2019 三个终端运行 3 秒，均通过，各有 18 次成功操作、9 个确认位置点，失败/超时为 0。报告为 `tcp-interaction-report.json` 和 `udp-interaction-report.json`；这两份是通用 808 交互证据，不依赖参考 HTTP 来完成应答。

复现实际 HTTP 批次：先按目标环境修改 `scripts/verify-xtream.py` 中 baseUrl，再执行：

```sh
cargo build -p jt808-cli --features xtream --locked
python3 scripts/verify-xtream.py
```

该脚本只调用已运行的编解码接口。不会启动外部服务。协议端交互需显式使用上述地址或目标平台实际端口，参见 CLI 文档。

```sh
cargo test -p xtream-adapter --locked --offline
cargo test -p jt808-host --features xtream --locked --offline
cargo check -p jt808-cli -p jt808-web --no-default-features --locked --offline
```
