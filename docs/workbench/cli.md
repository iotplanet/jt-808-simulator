---
sidebarSort: 60
---

# CLI 使用

在仓库根目录运行 `cargo run -p jt808-cli -- --help`，或用 `cargo build -p jt808-cli --release` 构建 `target/release/jt808-simulator`。通用构建不需要 Java、Desktop、Web 服务或参考服务。下文使用开发构建命令，安装后的 `jt808-simulator` 参数相同。

所有结果写为 JSON 到 stdout；运行摘要和错误写入 stderr。全局 `--output PATH` 同时保存与 stdout 相同的 JSON，通过同目录临时文件、同步写入和原子重命名替换已有文件。运行报告包含 `formatVersion: 1`，保存时填写 `lastSavedAt`。配置校验失败不覆盖之前的结果。

## 离线编解码与样本

```sh
cargo run -p jt808-cli -- codec encode --input examples/codec/heartbeat.json
cargo run -p jt808-cli -- codec decode --hex 7E000200000000000000010007047E --version 2013
cargo run -p jt808-cli -- verify fixtures examples/fixtures --output /tmp/jt808-fixtures.json
cargo run -p jt808-cli -- compare --fixtures examples/fixtures --fixture matrix-2019-0704-encode --reference fixed
```

`codec encode` 接收 `{header, body, maxBodyBytesPerFrame?}`，返回每帧 Hex 和拼接的 `wire`；输入示例见 [heartbeat.json](../../examples/codec/heartbeat.json)。`codec decode` 接收 `--hex` 或 `--input HEX_TEXT_FILE`，保留帧/逻辑消息、字段坐标及不支持或非法消息体的解释结果。省略 `--version` 时不会把旧版帧头猜成 2011 或 2013，版本无关的消息体仍可解析。分包输入必须包含完整的逻辑消息。

`--input -` 从 stdin 读取，文本输入上限 16 MiB。比较的 `--input` 使用带 `formatVersion` 的 `ComparisonRequest`，详见 [comparison.md](../protocol/comparison.md)。`fixed` 只回放样本中保存的独立期望；默认 `none` 不探测任何参考网络。不提供外部参考接口选项；`--reference-config` 和 `--reference xtream` 已移除。`capabilities` 只返回执行位置和消息支持矩阵，不访问网络。

## 单终端与场景

先运行目标平台服务，再指定其 TCP/UDP 监听地址：

```sh
cargo run -p jt808-cli -- terminal run --version 2019 --phone 15800000001 --host 127.0.0.1 --port 7611 --duration 10s --output /tmp/jt808-terminal.json
cargo run -p jt808-cli -- scenario run examples/scenarios/register-location.json --version 2013 --phone 13900000001 --transport tcp --port 7611 --duration 10s
cargo run -p jt808-cli -- scenario run builtin:batch-location-normal --version 2019 --phone 15800000001 --transport udp --port 7611 --duration 10s
```

省略目标参数时使用 TCP、`127.0.0.1:7611`、60 秒。`terminal run` 选择内置注册位置场景；`scenario run` 可选择实际 JSON 文件或 `builtin:` 名称。执行和断言规则与 [scenarios.md](scenarios.md) 相同。内置周期会自动执行；CLI 逐步交互界面尚未提供，核心的逐步控制接口供后续工作台装配。

网络连接由运行 CLI 的电脑发起。注册和鉴权成功才计为在线；本地打开 UDP 端点不代表平台在线。首版采用有限重连策略，服务端拒绝、超时、断言失败会在最终报告中保留可定位的失败样本。

## 批量运行与配置来源

```sh
cargo run -p jt808-cli -- load --profile examples/load/mixed-register-location.json --dry-run
cargo run -p jt808-cli -- load --profile examples/load/mixed-register-location.json --duration 10s --output /tmp/jt808-load.json
cargo run -p jt808-cli -- load --profile examples/load/mixed-tcp-udp.json --output /tmp/jt808-mixed-transport.json
```

CLI 显式参数覆盖文件值；重复 `--group` 会整体替换文件分组。报告的 `effectiveConfig` 和 `origins` 保存生效值及 default/file/commandLine 来源，`allocation` 保存实际号码分配，`scenarios` 保存本次冻结的场景，`resolvedGeneration` 保存各终端实际采用的时间和种子。文件内场景相对 profile 所在目录解析，命令行场景相对当前目录解析。

`--group` 还可指定 `transport=tcp|udp,host=地址,port=端口`，与 profile 中的可选组 `server` 一致，逐字段覆盖公共目标。全局目标参数只修改公共默认值；组中显式的目标字段优先。一次运行支持混合 TCP/UDP、多目标，并输出 `statistics.byTransport`。完整示例见[混合压测](load-testing.md#同一任务混合-tcp-和-udp)。

号码、20 位号码上界和种子均使用字符串。跨版本左补零后的同一逻辑号码会报冲突，错误发生在联网前。`--dry-run` 完成全量预检后输出计划，既不解析目标 DNS，也不打开端点。完整参数与统计说明见 [load-testing.md](load-testing.md)。

## 退出状态

| 退出码 | 意义 |
| --- | --- |
| 0 | 适用的交互、断言或样本校验通过；未启用参考时比较明确标为 skipped |
| 1 | 目标连接、协议交互、业务应答、断言或样本比较失败 |
| 2 | 参数、配置、文件或输入格式错误，或选择构建中没有的能力 |
| 130 | 用户 SIGINT 中断；保存取消的部分运行报告 |

Ctrl-C 停止新增终端，并在 `limits.shutdownGrace` 内收尾已有终端。正常到期也停止新增周期，已有请求只在有限收尾期限内等待。任一终端失败不取消其他终端。报告中 `outcome` 区分 passed/failed/cancelled/interrupted，进程恢复接口预留 interrupted，CLI 不会自动续跑旧连接。
## 持续运行

`load`、`terminal run` 和 `scenario run` 可以增加 `--continuous`。此时不使用 profile 中的有限截止时间，也不因场景根步骤结束而重新执行一次性业务；连接及显式周期活动保留到 Ctrl-C 或配置终止条件。`--continuous` 与显式 `--duration` 互斥，原 profile 文件无需改版。

```sh
jt808-simulator load --profile examples/mixed-profile.json --continuous --dry-run
jt808-simulator load --profile examples/mixed-profile.json --continuous --output .local/continuous-report.json
```

预检输出中的 `executionPolicy` 说明持续期限及重连策略；`effectiveConfig.duration` 保留文件原文，持续模式不使用它作为截止时间。持续模式允许 ramp-up 超过该原时长，有限运行仍要求 ramp-up 短于时长。

CLI 持续模式默认持续重连，退避间隔沿用 profile 的 initialBackoff/maxBackoff，按终端和尝试次数分散重试，间隔不超过最大值。Ctrl-C 取消调度及退避、回收端点、保存报告，退出码继续为 130；不加持续选项时原期限、重连次数及退出码保持。
