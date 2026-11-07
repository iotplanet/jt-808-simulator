# 场景执行

`jt808-scenario` 在 Rust 中执行同一份 JSON，CLI、Desktop、Web 宿主不另写业务调度器。本页命令使用可运行 Rust 库示例；完整 CLI 用法见 [cli.md](cli.md)。

## 在工作台创建场景

打开项目的“场景资源 → 资源编辑 → 新建场景”，直接进入空白场景的可视化编排，选择步骤并填写参数即可。也可以点击独立的“从模板开始”，选择模板并填写名称、资源路径和参数。普通位置模板支持 2011 / 2013 / 2019，正常批量和盲区补报模板支持 2013 / 2019；还提供只连接、等待、断开的连通性模板。点“创建并进入编排”后继续编辑步骤，也可直接修改 JSON。模板中的“返回可视化编排”保留进入模板前的场景内容。模板里的注册、鉴权和变量绑定来自本仓库已验证的示例。

### 可视化编排与 JSON 源码

项目场景与公共场景使用同一个双模式编辑器。在“可视化编排”中，左侧展示执行顺序及循环、周期块的子步骤，右侧展示所选步骤的参数表单。选择步骤类型后点“添加步骤”，普通步骤后插入到同一序列，选中循环/周期时加入其子步骤。支持当前执行器的全部 12 种动作。

所有步骤均可填写“显示别名（可选）”，例如“注册前等待 5 秒”“下一轮位置上报间隔”。填写后列表和参数标题优先显示别名，下方保留唯一的步骤 ID；拖动、目标序列及请求选择也显示别名和 ID，便于区分相同类型的步骤。别名可用中文、可以重复，只用于展示，不改变请求引用或执行行为。复制和移动保留别名；清空后恢复默认步骤名。JSON 中对应可选字符串字段 `alias`，项目与公共场景的导入、导出及保存均保留它。

拖住步骤左侧把手移动：目标行上半部表示插入之前，下半部表示插入之后，插入线会标出最终位置。也可放到循环/周期的“放入子步骤”区域或根步骤末尾；靠近列表边缘会自动滚动。拖动时按 Esc 可取消，放到无效区域或自身子树不会修改场景。Web 与 Desktop 使用相同的鼠标/触控拖动交互，也可用上移、下移和目标序列选择完成相同操作。复制循环/周期会生成新的唯一 ID，并更新副本内部的请求引用；重命名唯一的步骤 ID 会同步更新相关 request。删除和排序可能使等待步骤先于发送步骤，或使引用离开可见作用域，底部格式检查会提示，需要自行调整。删除后可以撤销，撤销与重做仅作用于当前编辑器会话。

发送步骤可选择注册、鉴权、心跳、单点位置和批量位置等常用报文，自动填入完整模板；消息体参数、位置生成、变量绑定和初始变量均可用动态表单编辑。变量绑定的字段名是目标 JSON Pointer，文本值是变量名。经纬度、速度等表单标明协议单位，直接对应 JSON 值。复杂对象和数组还提供局部 JSON 编辑，修改后需点“应用此字段 JSON”。

顶部通过“可视化编排 / JSON 源码”两个标签切换编辑方式。查看或直接修改整份场景时，切换到“JSON 源码”即可。两种方式共用同一份文本；切换本身不会格式化文档。局部编辑、复制和排序保留未编辑的精确数字及未知字段，不会通过 JavaScript 数字重新序列化。JSON 未写完、属性重复或文档超过可视化预算时，显示原因并保留原文，可在源码修正后再进入可视化。

数字或步骤 ID 尚未输入完整、局部 JSON 尚未应用时，编辑器会保留输入并提示，暂时阻止切换步骤和编辑模式，项目/公共场景的保存按钮也会禁用。修正后继续，或点“还原未完成输入”返回已生成的值。固定引用的项目场景在两种模式中均只读，解除引用后才能修改。表单只修改草稿，保存和预检仍由 Rust 校验，不会建立终端连接，也不影响正在运行的快照。

资源和使用位置是两个概念：资源路径（如 `scenarios/location.json`）标识当前项目中的场景 JSON；公共场景或分组场景选择这个路径。创建时可勾选同时设为公共场景，否则需要回到终端配置选择；已有资源不会被模板覆盖。最后保存项目修订、预检，再启动；活动运行继续使用启动时的冻结配置。

工作台的“编写指南”可直接查看所有步骤的字段和 JSON 示例，也解释请求、变量与消息体。下面是最小的完整文档：

```json
{
  "formatVersion": 1,
  "name": "连接连通性检查",
  "steps": [
    { "id": "connect", "type": "connect" },
    { "id": "pause", "alias": "等待连接稳定", "type": "delay", "duration": "100ms" },
    { "id": "disconnect", "type": "disconnect" }
  ]
}
```

`formatVersion` 固定为数字 1；`name` 是可用中文的显示名称；`variables` 是可选的初始变量对象；`steps` 是按顺序执行的步骤数组。每个步骤都需要整份文档内唯一的 `id`，以及下表支持的 `type`；所有步骤都可额外填写 `alias` 字符串作为显示别名，省略或留空时使用默认步骤名。数字、布尔值和字符串需保留正确 JSON 类型，字段名区分大小写，不支持注释和末尾逗号。

| type | 作用 | 其他字段 |
| --- | --- | --- |
| `connect` | 连接终端配置中的 TCP / UDP 目标 | 无 |
| `send` | 发送结构化消息体 | `message`；可选 `bindings` |
| `wait` | 等待先前发送的请求应答 | `request`、`timeout` |
| `extract` | 从应答提取自定义变量 | `request`、`path`、`variable` |
| `assert` | 断言应答字段等于期望值 | `request`、`path`、`equals` |
| `delay` | 暂停当前序列 | `duration` |
| `loop` | 固定次数执行子步骤 | `count`、`steps` |
| `periodic` | 按周期独立执行子步骤 | `interval`、`steps`；可选 `onFailure`、`resumeAfterReconnect` |
| `generateLocation` | 生成位置或批量位置到变量 | `variable`、`config` |
| `waitState` | 等待终端生命周期状态 | `state`、`timeout` |
| `rawSend` | 原样发送 Hex，测试边界或异常帧 | `hex`；可选 `response` |
| `disconnect` | 断开当前终端的连接 | 无 |

完整注册鉴权和普通位置示例见 [register-location.json](../examples/scenarios/register-location.json)，批量位置见 [batch-location-normal.json](../examples/scenarios/batch-location-normal.json)。场景编辑器会提示基本结构错误，完整消息体、协议版本和绑定值以 Rust 保存预检结果为准。

## 运行

先启动要验证的 808 TCP/UDP 服务，再从仓库根目录执行：

```sh
cargo run -p jt808-scenario --example run_scenario -- \
  examples/scenarios/register-location.json tcp 127.0.0.1:7611 2013 000000000001 10s
```

同一文件适用于 2011、2013、2019；2019 的 IMEI 和软件版本绑定到终端配置。将 transport 改为 `udp` 使用独立 UDP 端点。这个示例要求数字 IP 和端口。stdout 只输出最终 JSON，错误写 stderr；成功为 0、交互失败为 1、配置错误为 2、Ctrl-C 为 130。

内置场景可直接替换文件路径：

```sh
cargo run -p jt808-scenario --example run_scenario -- \
  builtin:batch-location-blind udp 127.0.0.1:7611 2019 00000000000000000001 10s
```

支持 `builtin:register-location`、`builtin:batch-location-normal`、`builtin:batch-location-blind`。默认心跳 30 秒、位置/批次 1 秒、每批 10 点；通过 `BuiltinScenarioOptions` 修改间隔、等待超时、批量大小和位置参数。2011 不支持 `0x0704`，构造或预检时失败。

固定输入可通过示例环境变量重放：

```sh
JT808_FIXED_TIME=2026-01-01T00:00:00Z JT808_SEED=42 \
  cargo run -p jt808-scenario --example run_scenario -- \
  examples/scenarios/batch-location-normal.json tcp 127.0.0.1:7611 2013 000000000001 10s
```

文件中的 `batchKind` 改为 `blindArea` 即为盲区补报。`count` 是逻辑消息中的位置记录数，与协议子包数无关；超过每帧 1023 字节时由协议层分包。

## 预检与变量

先 `read_document::<Scenario>`，再 `terminal_variables`、`prepare_scenario`，最后 `ScenarioExecution::start`。准备阶段没有网络副作用；执行阶段也只有显式 `connect` 才打开端点。场景持有首次注册和鉴权，自动终端不会再插入一套首次握手；重连仍按终端配置恢复鉴权。预置鉴权码时，内置场景省略注册。

稳定 `id` 在整份文档中唯一；报告另带 `stepPath`，例如 `steps[3]#2.steps[0]` 表示循环/周期的第三个实例。等待、提取和断言引用同作用域内先前发送的 ID，按客户端的请求关联结果取值；提取和断言自身也会在 `step_timeout` 内等待应答，不要求额外写 wait。响应使用 RFC 6901 Pointer，例如 `/body/data/authenticationCode`、`/body/data/result`。

变量来自场景初值、执行输入、响应提取和 `generateLocation`。每端独立，每个循环实例继承父级快照，子级修改不回写父级；每个周期实例同样从自身块的快照开始，位置生成器的序列在该周期块中持续推进。不同周期块不共享提取值。`send.bindings` 指定消息 `/data` 内的目标字段及变量名，保留模板的完整结构；已知值绑定后检查版本和编码，响应提取值在实际发送前检查。

Rust 提供 `terminal.phoneNumber`、`terminal.version`、`terminal.registration`、`terminal.imei`、`terminal.softwareVersion`、`terminal.position`、`terminal.parameters`、`terminal.properties` 和 `generation.*`。手机号保留字符串，旧版 IMEI/软件版本为 JSON null。发送前刷新当前终端的位置、参数和属性变量；位置上报也更新终端内存中的当前位置。场景初值、提取和生成不能覆盖内置命名空间。

结构化发送后只有匹配的成功应答才计入成功请求。`send` 步骤表示提交；其 `actual.submitted` 不表示服务端接受，即使没有 wait，后台关联到的拒绝或超时仍使最终结果失败。通用应答等无需再应答的消息只记录提交。

`rawSend` 保留 Hex 原字节。有效单帧自动读取消息 ID、流水号并登记请求；任意损坏字节可提供 `response: {"messageId": 2, "serialNumber": 71}` 显式关联。若不能推断身份且未指定 response，仍可原样发送，但其他步骤不能引用它等待；预检会明确报错。关联字段只用于等待，不修复字节。已占用流水号会拒绝，不能覆盖另一请求。

## 调度、背压与收尾

周期块独立运行，第一轮立即开始，之后按单调时间安排。每块同一时刻只执行一轮；上一轮过慢时跳过已过的周期，不追赶补发。达到每端未应答上限也跳过，`skippedTicks` 可见。`plannedAtMicros`、`actualAtMicros`、`sentAtMicros` 分别记录计划时间、步骤开始时间和实际 socket 写入时间相对执行起点的偏移；请求结果单列 `elapsedMicros`，不把业务日历时间当调度时钟。

`onFailure: recordAndContinue` 默认保留错误后继续周期，最终结果仍失败；`stopTerminal` 停止该端场景。达到容量属于跳过，不制造业务失败；非周期的容量冲突明确失败。默认最多 32 个活动周期块，嵌套或循环创建的周期也受同一限制；周期块可以显式连接和断开，所有块仍共享本终端的连接。

有限模式要求正数运行时长，以单调时钟截止；持续模式的期限规则见 [持续执行期限](#持续执行期限)。取消/截止后停止新步骤，已提交请求在 `shutdown_grace` 内收尾，随后关闭终端并取消未完成请求。有限场景提前完成时同样收尾。默认保留最近 1000 条步骤和 1000 条请求结果，累计计数继续增长，`droppedSteps` / `droppedRequests` 标识裁剪。等待、活动周期数、客户端队列、应答及报文缓存均有边界。

断线中的请求保留失败结果；`resumeAfterReconnect: true` 允许周期在重新鉴权后继续生成下一轮。默认 false 的周期停止恢复。已经提交的根步骤、历史循环和提取不重放。网络配置和下发参数的边界见 [terminal.md](terminal.md)。

## 逐步模式、快照与报告

`ExecutionMode::Step` 在每个步骤等待显式推进，包括循环/周期内步骤。使用 `control.snapshot()` / `snapshots()` 获取变量、活动作用域、终端生命周期、当前等待路径、近期结果及累计数，再调用 `advance(expected_path)`。旧路径或重复推进返回冲突；不会留下可推进下一步的多余许可。

执行器持有工作任务，控制句柄和 watch 订阅只是观察者。丢弃、重新创建订阅或丢弃 `ScenarioExecution` 不取消任务、不重新注册、不改变等待点；宿主必须保留任务注册表并显式调用 `cancel()` 才停止。watch 只保留最新快照，不承诺完整历史。慢观察者不会阻塞终端或周期。

`ScenarioReport` 是带 `formatVersion: 1` 的单端场景报告，包含固定场景、终端/版本/分组、UTC 起止时间、实际位置时间源、步骤及请求关联、断言期望/实际值和有界保留信息。宿主的整次运行报告另使用 `RunReport` 保存完整生效 profile 与组计划。失败路径包含具体实例和字段 Pointer，缺失字段以缺失 actual 与实际 JSON null 区分。

用户停止为 `cancelled`；执行宿主退出可调用 `interrupt()`，得到 `interrupted` 的部分报告。`lastSavedAt` 与 `historyGap` 可描述恢复到最后落盘记录后的缺口。重新附着只适用于仍存活的执行器；进程重启不恢复原实例的内存变量、执行栈或 socket。项目宿主可按显式配置建立新的运行段，见 [项目恢复规则](projects.md#宿主重启后的新运行段)。

## 验证入口

```sh
cargo test -p jt808-scenario --locked --offline
```

`documented_scenarios.rs` 从实际 JSON 文件加载，在本项目临时 TCP/UDP 端点完成注册、鉴权及位置上报；`builtin_scenarios.rs` 覆盖三版及正常/盲区批量；`position_generation.rs` 使用固定坐标、日历和 SplitMix64 常量核对生成结果。`scenario_execution.rs`、`scenario_periodic.rs`、`scenario_control.rs` 分别验证作用域、关联与断言，慢服务端和失败策略，以及取消、逐步重新附着、失败隔离及重连边界。均不依赖参考 API。
## 持续执行期限

Rust 执行层提供 `DeadlinePolicy::Finite` 和 `DeadlinePolicy::Continuous`，与逐步/自动执行模式分别设置。持续模式没有截止时间；根步骤执行一次后保持连接并继续显式周期块，直到停止、进程中断或场景终止条件触发，不会隐式循环一次性业务。有限模式保留原时长与收尾语义。

执行层使用可选截止时间，持续模式不依赖超大时长。可控时钟测试覆盖跨越五天、根步骤不重放、批量期限传递和显式取消；这些测试不代表真实运行了五天。CLI 通过 `--continuous` 使用相同策略，Web/Desktop 在项目的“运行与恢复”中选择持续运行。

客户端新增有限/持续重连策略，显式策略会将 capped exponential backoff 按终端和次数减少 0 至 20% 以分散重试；旧有限 profile 的默认重连次数和间隔保留。持续重连不耗尽旧次数，人工停止立即取消退避。重新注册鉴权与 `resumeAfterReconnect` 规则保留，周期调度跳过漏 tick，不进行集中补发。

显式重连策略下，内置场景把连接、注册和鉴权交给客户端，握手超时也会进入有界退避；第一次服务端离线不会被场景的单次连接等待提前终止。自定义场景仍显式描述自己的注册和业务步骤，恢复不自动重跑这些步骤；长期项目应单独声明恢复场景，详见 [项目恢复规则](projects.md#宿主重启后的新运行段)。
