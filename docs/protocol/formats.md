---
sidebarSort: 40
---

# 公共 JSON 格式

profile、scenario、fixture 和 report 都使用 UTF-8 JSON，必须带整数 `formatVersion: 1`。未知版本在执行前拒绝；数字字符串不会自动转换为 JSON 数字。手机号保留输入前导零，2011/2013 线上的宽度为 12 位，2019 为 20 位，编码时另外左补零；注册消息体终端 ID 是独立字段。

Hex 以字符串交换，读取时允许 ASCII 空白和大小写，保存时输出无空白的大写形式；奇数个十六进制位或非 Hex 字符报错。运行、请求等标识和随机种子使用字符串。时间戳带明确时区，协议 BCD 日历时间不按机器时区自动换算；位置原始数值和位域另由协议模型描述。

持续时间使用非负整数和 `ms`、`s`、`m`、`h` 后缀，例如 `250ms`、`10m`，拒绝负数、小数及溢出。运行时长必须大于零，接入时长允许 `0s`；等待和周期的额外约束由场景预检执行。

## Profile 和来源

[三版分组示例](../../examples/mixed-profile.json) 展示公共地址、公共场景、运行时长、接入时长和独立版本/号段/数量分组。`groups` 的总数量为各组 `count` 之和；号码区间是闭区间，后续运行计划按各组起号升序分配实际所需数量，不展开整个号码池。

显式命令行字段覆盖文件对应值，未指定的值保留。命令行提供分组时整体替换文件分组；没有隐式追加或按组名合并。覆盖可分别作用于 transport、host、port、duration、rampUp、scenario 和 groups。省略的限制取默认值，例如 5 秒应答超时、32 个未完成请求、1023 字节分包阈值。文件中的部分 limits 设置与其余默认值分别保留来源。

每组可选 `server` 支持部分字段：`{"transport":"udp","port":3721}` 继承公共 host，空对象或省略表示全部继承。先应用全局 CLI 参数得到公共 `server`，再逐字段应用组覆盖；组内显式目标优先。相同配置可在一次任务中连接多个 TCP/UDP 平台。导出保留继承关系，不会将公共默认值写入每组；预检/报告另列最终目标。组目标是 `formatVersion: 1` 的可选扩展，旧 profile 继续使用公共目标，旧报告中缺少目标和 byTransport 仍可读取。

`jt808_scenario::load_profile` / `resolve_profile` 返回 `EffectiveProfile`，其 `profile` 保持公共格式，`origins` 按字段记录 `file`（附来源文件）、`commandLine` 或 `default`。主机解析后的场景路径单列在 `scenarios` 中，不改写可移植 profile。这里的读取、覆盖及路径解析不建立网络连接；号码容量、冲突及场景兼容性由后续全量运行计划预检完成。

本机 CLI/Desktop 按引用来源解析相对路径：文件内的公共或分组场景相对于配置文件目录，命令行覆盖的场景相对于当前工作目录。命令行替换分组中未指定场景的组仍继承公共场景及其原始来源。路径指向缺失场景时，场景加载预检必须失败，不能启动部分终端。

Web 在服务器工作区内保存配置和场景，按资源位置解析相同相对引用；浏览器应上传配置及全部引用文件。资源 API 拒绝绝对服务器路径、越界访问和符号链接逃逸，不会读取浏览器本机路径。上传根目录的 `mixed-profile.json` 和 `scenarios/connection-smoke.json` 即可保留示例引用。目标 `127.0.0.1` 在 Web 中指执行服务器，在 CLI/Desktop 中指本机。

## Scenario

[连接场景骨架](../../examples/scenarios/connection-smoke.json) 使用稳定 `id` 和 `type`，支持 connect、send、rawSend、wait、waitState、extract、assert、delay、loop、periodic、disconnect。等待通过请求步骤引用关联；循环中的步骤实例及变量由终端隔离。periodic 提供 interval、onFailure 和 resumeAfterReconnect。未知步骤和字段在解析或预检时失败，不执行 Shell 或 JavaScript。

所有步骤都支持可选字符串 `alias`，作为可用中文的显示别名；留空或省略时显示默认步骤名。别名可以重复，复制、移动、保存及导出时保留。执行器和请求引用仍使用稳定且唯一的 `id`，别名不影响执行逻辑。旧场景无需添加此字段。

`prepare_scenario` 在联网前检查全局唯一的步骤 ID、消息字段和版本适用性、先前请求引用、变量作用域、JSON Pointer、正数等待/周期，以及嵌套深度和步骤数量上限。循环和周期块继承父级变量与请求可见性，子级的提取结果不泄漏到父级或其他实例。

`send.message` 是协议 `MessageBody` 的字面 JSON，动态字段用 `bindings` 显式映射 JSON Pointer 到变量名，例如：

```json
{
  "id": "authenticate",
  "type": "send",
  "message": {"type": "authentication", "data": {"authenticationCode": ""}},
  "bindings": {"/data/authenticationCode": "authCode"}
}
```

变量来自场景 `variables`、调用方初始值或此前的 `extract`。绑定目标必须已经存在于 `/data` 内，不能修改消息类型或相互覆盖。预检校验字面模板和已知变量；响应提取的值在实际发送前重新校验。提取和断言使用序列化应答的 RFC 6901 Pointer，例如注册鉴权码 `/body/data/authenticationCode`。不执行字符串插值或脚本。

内置变量 `terminal.phoneNumber`、`terminal.version`、`terminal.registration`、`terminal.imei`、`terminal.softwareVersion`、`terminal.position`、`terminal.parameters`、`terminal.properties` 和 `generation.timezone` 由 Rust 执行端提供；配置后还包含 `generation.fixedTime`、`generation.seed`。手机号和种子保留字符串。场景不能覆盖 `terminal.*` / `generation.*`。

可运行的[注册定位场景](../../examples/scenarios/register-location.json)、[批量位置场景](../../examples/scenarios/batch-location-normal.json) 及执行说明见 [scenarios.md](../workbench/scenarios.md)。`generateLocation` 生成指定变量，发送仍由显式 `send` 完成；生成配置中的类型、数量、位置原始单位、附加项和消息预算在预检阶段校验。

## Fixture 和 Report

[心跳样本](../../examples/fixtures/heartbeat-2013.json) 保存来源、手工复核过程、版本、输入及固定预期。输入操作为 encode 或 decode，预期类型为 wire、fields 或 error；预期字节不能即时调用被测编解码器生成。示例复核说明列出了独立的头部和异或计算。

[报告格式示例](../../examples/reports/cancelled-format-example.json) 保存生效配置、组计划、环境、终端与步骤结果、累计计数、有界失败样本及观测丢弃。该文件标注仅为格式示例，没有实际联网结果。通过、失败、用户取消和进程中断分开表示；中断报告可包含最后保存时间和历史缺口。

错误使用 `category`、`message`、可选 `path` 和 `rawHex`；可选 `code` 与 `messageParams` 为展示层提供稳定语义，参数为字符串映射，保留号码及大整数原值。旧对象缺省读取，新元数据未设置时不输出，原始 message、路径、字节及 CLI Display 保持不变。这些字段方便 CLI、Desktop 和 Web 定位同一个配置、步骤或协议字段。公共文件不包含 Java 类名、参考服务凭据或模拟器访问密码。

## 项目交换文档

项目使用独立的 `formatVersion: 1`、`documentType: "project"` 封套，包含名称、说明及 `config`。`config` 保存原 profile、相对场景资源原文、执行/重连/恢复及观测保留策略。旧文档中的 `config.reference` 只作为兼容输入忽略，新修订及导出不再包含该字段。完整的[混合百终端持续项目](../../examples/projects/mixed-terminal-project.json)包含三版、TCP/UDP、20 位号码和字符串种子；它是配置示例，不代表已经完成长跑验收。

项目导出不包含数据库身份、账号、会话、活动运行或运行意图。资源原文使用字符串存储，未修改的 JSON 文本及任意精度数字可精确保留。导入总是创建当前账号的新本地项目，默认停止、自动运行关闭；外来 owner、运行意图等字段会被拒绝，相对资源缺失或越界时不提交项目。

普通导出及导入会移除已知凭据字面量（password/token/secret/bearer/apiKey/authenticationCode 等字段，包含相应命名变量），并提供具体资源提示；旧参考配置整体忽略，其中的地址与凭据不会进入新导出。需要的值应在目标执行端检查后配置。用户自行在其他业务字符串或原始 Hex 中嵌入的数据属于场景内容，交换前仍需核对；宿主会话不进入项目交换结构。

旧 profile 导入保留有限时长语义及全部引用场景。独立 scenario 导入需要同时提供目标 profile，新资源绑定到该项目的 `scenarios/imported.json`。旧 RunReport 导入为一个停止项目及独立历史运行，保留原结果并标注“导入、未在本机执行”；原运行标识不成为本地身份，来源路径与宿主集成数据不会作为本地文件访问能力。

## 导出为 CLI profile

兼容导出返回 `profile`、相对路径到原文的 `resources`、`cliArguments` 和 `warnings`。将 profile 保存为 `jt808-profile.json`，按相对目录写出资源后，可直接使用 CLI：

```sh
jt808-simulator load --profile jt808-profile.json --dry-run
# 持续项目必须保留返回的额外参数：
jt808-simulator load --profile jt808-profile.json --continuous --dry-run
jt808-simulator load --profile jt808-profile.json --continuous --output report.json
```

有限项目将项目有限时长与有限重连次数写入 profile；持续项目明确返回 `--continuous`。profile v1 不能表达宿主重启、恢复入口、项目故障策略、观测保留和账号归属，这些策略在兼容结果中列为缺失。CLI 的 `--continuous` 同时选择持续重连，因此“有限时长 + 持续重连”及“持续时长 + 有限重连”无法通过现有旧文件完全表达，导出会明确提示差异。

## 公共资源与固定引用

工作区 SQLite v7 保存账号内公共服务器及场景库。项目配置可以附带可省略的 `resourceBindings`，每项包含 `target`（`commonServer`、`groupServer` + `index`、`scenario` + `path`）、`resourceId`、`revision`、`name` 及可选 `inherited`。缺少此字段的旧项目按空引用处理。项目可另带 `serverDefaults: {host, tcpPort, udpPort}`，端口可为 `null`，至少提供一种有效端口；未覆盖的分组地址和端口按分组传输协议继承。缺少该字段的旧项目保持 `profile.server` 的单端口语义。分组显式地址 / 端口优先，缺少所需协议端口时预检拒绝。该字段保存在不可变修订 JSON 中，无需新增 SQLite 结构迁移。场景原文仍在 resources 中；运行和恢复只解析项目快照，不查询公共资源最新版本。CLI profile 导出将默认配置解析为各分组完整端点，沿用 profile v1。

`resourceBindings` 是执行端的来源元数据，普通项目保存会核验它与固定版本内容一致。项目导入/导出会清除此字段并给出提示，保留完整实际端点与场景，避免把本地资源 ID 误关联到其他账号或宿主。CLI profile 不包含此字段，仍使用现有通用格式。详情及操作流程见 [公共资源](../workbench/shared-resources.md)。
