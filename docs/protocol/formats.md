---
sidebarSort: 40
---

# 公共 JSON 格式

先选要做的事。下方三个完整示例可以单独复制到 UTF-8 文件中，在[解压后的 CLI 目录](../workbench/cli.md)执行。所有示例检查都可离线完成。Windows PowerShell 请把 `./jt808-simulator` 换成 `.\jt808-simulator.exe`。

| 想做什么 | 用哪种文件 | 怎么识别 |
| --- | --- | --- |
| 配置终端、地址和时长 | [profile.json](#配置两台终端) | 有 `server`、`groups` |
| 编排每台终端的动作 | [scenario.json](#编排三个步骤) | 有 `steps` |
| 把一条消息编码成 Hex | [message.json](#编码一条心跳) | 有 `header`、`body` |
| 在工作台之间迁移项目 | [项目交换文档](#项目交换文档) | `documentType` 为 `project` |
| 核对固定预期、查看运行结果 | [样本与报告](#样本与报告) | 分别用于离线检查、记录执行结果 |

## 配置两台终端

保存为 `profile.json`。第一台走 TCP，第二台走 UDP，两台共用地址和内置场景。

```json
{
  "formatVersion": 1,
  "server": { "transport": "tcp", "host": "127.0.0.1", "port": 7611 },
  "scenario": "builtin:register-location",
  "duration": "10s",
  "rampUp": "0s",
  "groups": [
    {
      "name": "tcp-2013",
      "version": "2013",
      "range": { "start": "000000000001", "end": "000000000001" },
      "count": 1
    },
    {
      "name": "udp-2019",
      "version": "2019",
      "range": { "start": "00000000000000000002", "end": "00000000000000000002" },
      "count": 1,
      "server": { "transport": "udp", "port": 7612 }
    }
  ]
}
```

```sh
./jt808-simulator load --profile profile.json --dry-run
```

看到 `networkOpened: false` 和 `plan.totalTerminals: 2` 就说明已生成两台终端的计划。展开 `plan.groups`，检查第一组继承了 TCP 7611，第二组继承了地址并改用 UDP 7612。预检不验证端口是否可达。

| 要调整的内容 | 修改哪里 |
| --- | --- |
| 目标地址 | 公共 `server` 提供默认值，组内 `server` 只覆盖写出的字段 |
| 终端数量 | `count` 决定分配多少个号码。`range` 包含起止号码，扩大数量时也要留足[号段](../workbench/terminals.md#试算号段) |
| 运行与接入 | `duration` 为正数时长。`rampUp` 为接入时长，`0s` 表示不主动分散接入 |
| 执行内容 | `scenario` 可填内置场景或相对路径。组内可单独指定场景 |

## 编排三个步骤

保存为 `scenario.json`，与上面的文件放在一起。这次只建立连接、等待 100 毫秒、断开连接，不发送注册或定位消息。

```json
{
  "formatVersion": 1,
  "name": "connection-smoke",
  "steps": [
    { "id": "connect", "type": "connect" },
    { "id": "pause", "type": "delay", "alias": "短暂停留", "duration": "100ms" },
    { "id": "disconnect", "type": "disconnect" }
  ]
}
```

```sh
./jt808-simulator load --profile profile.json --scenario scenario.json --dry-run
```

`--scenario` 只在本次命令覆盖公共场景。检查 `effectiveConfig.scenario`，原文件仍保留内置场景。`id` 用于步骤引用，必须唯一。`type` 决定动作，`alias` 只影响显示。需要注册、鉴权和周期上报时，建议先用[可视化编排](../workbench/scenarios.md)生成场景。

## 编码一条心跳

保存为 `message.json`。单条消息直接写报文头和消息体，无需添加 `formatVersion`。`messageId` 的十进制值 2 对应 `0x0002`，流水号为 7。

```json
{
  "header": {
    "messageId": 2,
    "version": "2013",
    "phoneNumber": "000000000001",
    "serialNumber": 7,
    "encryption": 0,
    "reserved": false
  },
  "body": { "type": "heartbeat" }
}
```

```sh
./jt808-simulator codec encode --input message.json
```

结果中的 `wire` 应为 `7E000200000000000000010007047E`。在场景里使用 `send` 时，`message` 只填上面的 `body` 部分。想自动核对结果，继续看[编解码对照](comparison.md)。

## 文件规则与常见问题

::: details 号码、时长和 Hex 怎么写？

profile、scenario、fixture 和 report 都使用 UTF-8 JSON，必须带整数 `formatVersion: 1`。未知版本在执行前拒绝；数字字符串不会自动转换为 JSON 数字。手机号保留输入前导零，2011/2013 线上的宽度为 12 位，2019 为 20 位，编码时另外左补零；注册消息体终端 ID 是独立字段。

Hex 以字符串交换，读取时允许 ASCII 空白和大小写，保存时输出无空白的大写形式；奇数个十六进制位或非 Hex 字符报错。运行、请求等标识和随机种子使用字符串。时间戳带明确时区，协议 BCD 日历时间不按机器时区自动换算；位置原始数值和位域另由协议模型描述。

持续时间使用非负整数和 `ms`、`s`、`m`、`h` 后缀，例如 `250ms`、`10m`，拒绝负数、小数及溢出。运行时长必须大于零，接入时长允许 `0s`；等待和周期的额外约束由场景预检执行。

:::

::: details 命令行覆盖与相对路径

[三版分组示例](../../examples/mixed-profile.json) 展示公共地址、公共场景、运行时长、接入时长和独立版本/号段/数量分组。`groups` 的总数量为各组 `count` 之和；号码区间是闭区间，后续运行计划按各组起号升序分配实际所需数量，不展开整个号码池。

显式命令行字段覆盖文件对应值，未指定的值保留。命令行提供分组时整体替换文件分组；没有隐式追加或按组名合并。覆盖可分别作用于 transport、host、port、duration、rampUp、scenario 和 groups。省略的限制取默认值，例如 5 秒应答超时、32 个未完成请求、1023 字节分包阈值。文件中的部分 limits 设置与其余默认值分别保留来源。

每组可选 `server` 支持部分字段：`{"transport":"udp","port":3721}` 继承公共 host，空对象或省略表示全部继承。先应用全局 CLI 参数得到公共 `server`，再逐字段应用组覆盖；组内显式目标优先。相同配置可在一次任务中连接多个 TCP/UDP 平台。导出保留继承关系，不会将公共默认值写入每组；预检/报告另列最终目标。组目标是 `formatVersion: 1` 的可选扩展，旧 profile 继续使用公共目标，旧报告中缺少目标和 byTransport 仍可读取。

`jt808_scenario::load_profile` / `resolve_profile` 返回 `EffectiveProfile`，其 `profile` 保持公共格式，`origins` 按字段记录 `file`（附来源文件）、`commandLine` 或 `default`。主机解析后的场景路径单列在 `scenarios` 中，不改写可移植 profile。这里的读取、覆盖及路径解析不建立网络连接；号码容量、冲突及场景兼容性由后续全量运行计划预检完成。

本机 CLI/Desktop 按引用来源解析相对路径：文件内的公共或分组场景相对于配置文件目录，命令行覆盖的场景相对于当前工作目录。命令行替换分组中未指定场景的组仍继承公共场景及其原始来源。路径指向缺失场景时，场景加载预检必须失败，不能启动部分终端。

Web 在服务器工作区内保存配置和场景，按资源位置解析相同相对引用；浏览器应上传配置及全部引用文件。资源 API 拒绝绝对服务器路径、越界访问和符号链接逃逸，不会读取浏览器本机路径。上传根目录的 `mixed-profile.json` 和 `scenarios/connection-smoke.json` 即可保留示例引用。目标 `127.0.0.1` 在 Web 中指执行服务器，在 CLI/Desktop 中指本机。

:::

::: details 场景变量、步骤引用和动态字段

[连接场景骨架](../../examples/scenarios/connection-smoke.json) 使用稳定 `id` 和 `type`，支持 connect、send、rawSend、wait、waitState、extract、assert、delay、loop、periodic、disconnect。等待通过请求步骤引用关联；循环中的步骤实例及变量由终端隔离。periodic 提供 interval、onFailure 和 resumeAfterReconnect。未知步骤和字段在解析或预检时失败，不执行 Shell 或 JavaScript。

所有步骤都支持可选字符串 `alias`，作为可用中文的显示别名；留空或省略时显示默认步骤名。别名可以重复，复制、移动、保存及导出时保留。执行器和请求引用仍使用稳定且唯一的 `id`，别名不影响执行逻辑。旧场景无需添加此字段。

`prepare_scenario` 在联网前检查全局唯一的步骤 ID、消息字段和版本适用性、先前请求引用、变量作用域、JSON Pointer、正数等待/周期，以及嵌套深度和步骤数量上限。循环和周期块继承父级变量与请求可见性，子级的提取结果不泄漏到父级或其他实例。

`send.message` 是协议 `MessageBody` 的字面 JSON，动态字段用 `bindings` 显式映射 JSON Pointer 到变量名。下面是 2013 鉴权的单个步骤片段，需要此前已提取 `authCode`。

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

可运行的[注册定位场景](../../examples/scenarios/register-location.json)、[批量位置场景](../../examples/scenarios/batch-location-normal.json) 及执行说明见 [场景步骤与执行规则](../development/scenario-runtime.md)。`generateLocation` 生成指定变量，发送仍由显式 `send` 完成；生成配置中的类型、数量、位置原始单位、附加项和消息预算在预检阶段校验。

:::

## 样本与报告

- **样本（fixture）** 用来核对已知输入和预期结果。[心跳样本](../../examples/fixtures/heartbeat-2013.json)记录了头部和校验码的手工计算过程。可以对照[自己的平台应答](comparison.md)，检查整帧、字段或错误类别。
- **报告（report）** 记录实际运行时用到的配置、终端、步骤、累计计数和部分失败样本。先看[运行结果与统计](../workbench/reports.md)，再定位失败步骤。[取消报告示例](../../examples/reports/cancelled-format-example.json)只展示格式，没有实际联网。

::: details 报错时看哪些字段

先读 `category` 和 `message`，再找 `path` 指向的配置、步骤或协议字段。若有 `rawHex`，可与现场字节核对。`code` 和 `messageParams` 供界面展示，参数采用字符串，保留号码及大整数原值。旧报告可能没有这些可选字段。

:::

## 项目交换文档

在工作台之间迁移，选择「导出项目」，到另一台工作台「导入项目」。给 CLI 使用时，需要[另行导出配置](#导出为-cli-profile)。

| 导入后 | 需要注意 |
| --- | --- |
| 新建一个停止的项目 | 归当前账号所有，自动运行关闭，不会接着原任务跑 |
| 保留配置与相对场景文件 | 缺少引用文件或路径越界会导致导入失败 |
| 不携带账号、会话或运行历史 | 需要的凭据请在目标执行端重新检查和配置 |

> [!WARNING]
> 分享前请检查号码、位置、业务字符串和原始 Hex。普通导入导出会移除已识别的密码、令牌和鉴权码，无法识别所有自行嵌入的敏感数据。

::: details 项目文件结构与旧格式兼容

[混合百终端持续项目](../../examples/projects/mixed-terminal-project.json)展示了 `formatVersion: 1`、`documentType: "project"`、名称、说明和 `config`。其中 `config` 保存 profile、相对场景资源原文、执行、重连、恢复和观测保留策略。资源按字符串保存，未修改的文本及任意精度数字可精确保留。导入拒绝外部指定的所有者和运行意图。旧 `config.reference` 会被忽略，后续导出不再包含它。

- 旧 profile 保留有限时长及全部引用场景。
- 独立 scenario 需要同时提供目标 profile，新资源绑定到 `scenarios/imported.json`。
- 旧 RunReport 导入为一个停止项目和一条独立历史，标示为导入记录。原运行标识不会成为本地身份，来源路径不会授予本地文件访问权限。

:::

## 导出为 CLI profile

将兼容导出中的 `profile` 保存为 `jt808-profile.json`，按 `resources` 中的相对路径写出各场景。先看 `warnings`，再根据 `cliArguments` 选择一条命令预检。

```sh
# 有限时长项目
./jt808-simulator load --profile jt808-profile.json --dry-run
# 持续项目保留额外参数
./jt808-simulator load --profile jt808-profile.json --continuous --dry-run
```

有限项目将项目有限时长与有限重连次数写入 profile；持续项目明确返回 `--continuous`。profile v1 不能表达宿主重启、恢复入口、项目故障策略、观测保留和账号归属，这些策略在兼容结果中列为缺失。CLI 的 `--continuous` 同时选择持续重连，因此“有限时长 + 持续重连”及“持续时长 + 有限重连”无法通过现有旧文件完全表达，导出会明确提示差异。

## 公共资源与固定引用

项目导出会带上已选版本的实际配置和场景。跨工作台导入后，原公共库的变动不会影响它。要重新关联，请在目标工作台选择[公共资源](../workbench/shared-resources.md)。

::: details 公共引用的存储和导出规则

工作区 SQLite v7 保存账号内公共服务器及场景库。项目配置可以附带可省略的 `resourceBindings`，每项包含 `target`（`commonServer`、`groupServer` + `index`、`scenario` + `path`）、`resourceId`、`revision`、`name` 及可选 `inherited`。缺少此字段的旧项目按空引用处理。项目可另带 `serverDefaults: {host, tcpPort, udpPort}`，端口可为 `null`，至少提供一种有效端口；未覆盖的分组地址和端口按分组传输协议继承。缺少该字段的旧项目保持 `profile.server` 的单端口语义。分组显式地址 / 端口优先，缺少所需协议端口时预检拒绝。该字段保存在不可变修订 JSON 中，无需新增 SQLite 结构迁移。场景原文仍在 resources 中；运行和恢复只解析项目快照，不查询公共资源最新版本。CLI profile 导出将默认配置解析为各分组完整端点，沿用 profile v1。

`resourceBindings` 是执行端的来源元数据，普通项目保存会核验它与固定版本内容一致。项目导入/导出会清除此字段并给出提示，保留完整实际端点与场景，避免把本地资源 ID 误关联到其他账号或宿主。CLI profile 不包含此字段，仍使用现有通用格式。详情及操作流程见 [公共资源](../workbench/shared-resources.md)。

:::
