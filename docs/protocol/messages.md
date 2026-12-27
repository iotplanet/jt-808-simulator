---
sidebarSort: 10
---

# 消息 ID 与版本支持

本页描述 `jt808-protocol` 已实现的消息体编解码。网络端点和终端业务状态由 `jt808-client` 实现，其完成状态仍以任务清单为准。消息模型使用本项目通用字段，不依赖 Java 类名或参考 HTTP 接口。

## 支持矩阵和固定预期

下表的测试对每个适用版本检查独立预期字节。样本由 JT/T 808-2011、2013、2019 中对应消息名称的消息体表按字段顺序人工布置，测试文件开头说明布局及核对方式；预期不调用 Rust 编码器生成，也未将 Java 编码结果当成标准依据。这些是本项目的标准布局测试，不表示经过第三方认证。

| 消息 | 2011 | 2013 | 2019 | 固定样本与边界测试 |
|---|---|---|---|---|
| 0001 / 8001 通用应答 | ✓ | ✓ | ✓ | [common_messages](../../crates/jt808-protocol/tests/common_messages.rs) |
| 0002 心跳 / 0003 注销 | ✓ | ✓ | ✓ | [common_messages](../../crates/jt808-protocol/tests/common_messages.rs)，空消息体严格校验 |
| 0100 注册 / 8100 注册应答 / 0102 鉴权 | ✓ | ✓ | ✓ | [registration_messages](../../crates/jt808-protocol/tests/registration_messages.rs) |
| 0200 位置 / 8201 查询 / 0201 查询应答 | ✓ | ✓ | ✓ | [position_messages](../../crates/jt808-protocol/tests/position_messages.rs) |
| 8103 设置参数 / 8104 查询全部 / 0104 查询应答 | ✓ | ✓ | ✓ | [parameter_messages](../../crates/jt808-protocol/tests/parameter_messages.rs) |
| 8106 查询指定参数 | 不适用 | ✓ | ✓ | [parameter_messages](../../crates/jt808-protocol/tests/parameter_messages.rs) |
| 8107 查询属性 / 0107 属性应答 | 不适用 | ✓ | ✓ | [equipment_messages](../../crates/jt808-protocol/tests/equipment_messages.rs) |
| 0704 批量位置 | 不适用 | ✓ | ✓ | [batch_locations](../../crates/jt808-protocol/tests/batch_locations.rs) |
| 8300 文本 | ✓ | ✓ | ✓ | [equipment_messages](../../crates/jt808-protocol/tests/equipment_messages.rs) |

`message_capabilities()` 公开相同范围，供三个入口使用。2011 的不适用组合在结构化模式返回 `unsupportedMessage`；原始发送仍允许试验非标准扩展。未指定版本的旧版头部不被猜成 2011/2013：0100 等有布局差异的消息要求版本，0704、0107、8106、8107 也要求上下文以判断适用性。旧版鉴权、位置和文本的字节布局相同，可保留头部的未知版本并解析原始字段；没有依据时不解释某版特有的保留位含义。

## 模型与编码入口

`MessageBody` 使用 `{ "type": "heartbeat" }` 或带 `data` 的结构。例如平台通用应答：

```json
{
  "type": "platformAck",
  "data": { "replySerialNumber": 32126, "replyMessageId": 512, "result": 3 }
}
```

其消息体固定为 `7D7E020003`：原请求流水号 WORD、原消息 ID WORD、结果 BYTE。它们与应答自身帧头流水号分别保存。结果保留数值代码，扩展代码不会丢失。心跳、注销、位置查询、全部参数查询、属性查询的消息体必须为空。

`encode_body` 只生成逻辑消息体。`encode_message` 校验显式版本、消息 ID、加密能力，然后按 `maxBodyBytesPerFrame` 分包并编码各帧。`decode_body` 返回模型和 body 坐标字段；压测路径可用 `decode_body_with_trace(..., false)` 关闭完整跟踪。所有数值字段采用大端序。

## 注册、鉴权和属性差异

| 消息和字段（字节） | 2011 | 2013 | 2019 |
|---|---|---|---|
| 0100 制造商 / 型号 / 终端 ID | 5 / 8 / 7 | 5 / 20 / 7 | 11 / 30 / 30 |
| 0102 | 鉴权字符串 | 鉴权字符串 | BYTE 鉴权码字节长度、鉴权码、IMEI[15]、软件版本[20] |
| 0107 制造商 / 型号 / 终端 ID | 不适用 | 5 / 20 / 7 | 5 / 30 / 30 |
| 8300 | 标志 BYTE、文本 | 标志 BYTE、文本 | 标志 BYTE、文本类型 BYTE、文本 |

0100/0107 的制造商、型号和终端 ID 是独立的 BYTE 数组，公共格式使用 Hex；编码不足右补 `00`，超长拒绝，解码保留完整数组。注意属性应答的制造商宽度与注册的宽度表不同，不复用注册的 2019 制造商长度。注册的省、市各 WORD，车牌颜色 BYTE，车辆标识严格 GBK；车牌颜色为 0 时，车辆标识字段的业务含义为 VIN。

8100 的鉴权码仅在结果为 0 时出现，成功要求公共模型包含该字段，失败要求为 null；失败报文夹带字符串会得到长度错误。2019 鉴权的长度按 GBK 字节数计算，不能按 Unicode 字符数计算；IMEI 必须是 15 位 ASCII 数字，软件版本不足 20 字节补零，旧版输入这些额外字段会报版本冲突。

0107 另有终端类型 WORD、ICCID BCD[10]、硬件/固件版本各自的 BYTE 字节长度和 GBK 字符串、GNSS 和通信属性各 BYTE。ICCID 使用 20 位字符串，保留前导零，拒绝非法 BCD；长度不允许截断。8300 标志及文本类型保存原始代码，文本采用严格 GBK。

## 位置单位和附加项

位置基本体为 28 字节：报警 DWORD、状态 DWORD、纬度 DWORD、经度 DWORD、高程 WORD、速度 WORD、方向 WORD、日历 BCD[6]。纬度/经度保存无符号百万分之一度，状态 bit2 表示南纬、bit3 表示西经。高程单位米，速度保存 0.1 km/h，方向为 0..359 度。展示换算不修改原始整数。时间保留 2000..2099 的日历字段，不自动转换机器时区。

固定基础体 `000000010000000C000F4240001E8480000A007B005A240229123456` 表示报警 1、状态 12、南纬 1 度、西经 2 度、高程 10 米、速度 12.3 km/h、方向 90 度和 2024-02-29 12:34:56。0201 在它之前增加原查询流水号 WORD。

附加项按 `ID BYTE + 长度 BYTE + 值` 保存为有序列表，未知项和重复项保持原始顺序。已知项通过 `LocationExtra::parsed()` 提供类型化值，并严格核对长度：

| ID | 值宽度 | 原始单位 |
|---|---|---|
| 01 里程 | DWORD | 0.1 km |
| 02 油量 | WORD | 0.1 L |
| 03 记录速度 | WORD | 0.1 km/h |
| 30 信号强度 | BYTE | 原始强度代码 |
| 31 卫星数 | BYTE | 数量 |

## 参数项

8103 包含数量 BYTE 和项目列表。每项为 ID DWORD、值长度 BYTE、原始值。0104 在其前面加原查询流水号 WORD。8106 包含数量 BYTE 和指定 ID DWORD 列表。未知项按原始字节及顺序保留；已知项目用 `Parameter::parsed()` 解释，不把未知项目标成已解析。

| ID | 值宽度/类型 | 含义 |
|---|---|---|
| 0001 | DWORD 秒 | 心跳间隔 |
| 0002 / 0004 | DWORD 秒 | TCP / UDP 应答超时 |
| 0003 / 0005 | DWORD | TCP / UDP 重传次数 |
| 0013 | GBK 字符串 | 主服务器地址 |
| 0018 / 0019 | DWORD | TCP / UDP 端口（线上不是 WORD） |
| 0029 | DWORD 秒 | 缺省位置上报间隔 |

数量和值长度不得超过 BYTE。参数存储与运行连接目标分开：设置地址/端口不隐式迁移连接，参数间隔不覆盖场景显式周期。终端自动处理闭环由客户端层实现。

## 0704、分包和定位

0704 为数量 WORD、类型 BYTE（0 正常，1 盲区），随后每条记录是长度 WORD 加完整 0200 消息体。长度含附加项，不含另一份帧头/校验。记录数量与实际字节不符、记录不足 28 字节、超长或越界都报对应记录路径。WORD 容量边界已有固定检查。

分包阈值范围为 1..1023，默认由宿主配置为 1023。同一逻辑消息各帧使用相同流水号，包序从 1 开始。100 条无附加项记录的逻辑体为 3003 字节，在 1023 阈值下拆为 1023、1023、957 字节三帧。单条记录可以跨子包；收到完整逻辑体后才解析记录。

`Reassembler` 每终端独立持有，身份包含上下文、连接代次、逻辑手机号、消息 ID、流水号。它拒绝包总数/元数据不一致和同包号不同内容，允许乱序及相同重复包，并用有界、带期限的完成缓存防止重复交付。默认每消息 4 MiB、16 个活动组、30 秒期限、16 个完成缓存及 128 MiB 原始字节缓冲预算；完整跟踪另受包数/帧长及采样控制。宿主定时调用 `expire`，错误或超限释放相应活动组，其他组保持独立。未实现 8003 驱动的自动补包。

`LogicalMessage` 分别保存逻辑长度、原始子帧、重组消息体和子包区间；不会伪造超长单帧头。字段使用 `reassembled` 坐标，经 `wire_ranges` 映射到具体包号和 wire 区间。[reassembly 测试](../../crates/jt808-protocol/tests/reassembly.rs) 包含跨包速度 `7D7E` 的两个字节分别被转义的样本。

## 未知、加密和原始发送

`interpret_body` 区分 structured、opaque 和 invalid。未知 ID、不适用版本、未实现加密或所需版本缺失都保留完整头部和原始字节并说明原因；已知消息体损坏标为 invalid，不能成为成功业务断言。`PreparedSend::raw` 直接保存用户的 Hex 缓冲，连错误校验、截断和额外边界也不修正，发送记录包含 raw 标记。见 [message_inspection](../../crates/jt808-protocol/tests/message_inspection.rs)。

执行验证：`cargo test -p jt808-protocol`。基础帧、GBK、BCD、校验及原始样本来源另见 [protocol.md](protocol.md)。
