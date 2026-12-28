---
sidebarSort: 50
---

# CLI 使用

下载并解压 [CLI 发行包](../guide/installation.md#cli)，在 `jt808-simulator-cli` 目录打开终端。下面的命令用 macOS / Linux 写法。Windows PowerShell 请把开头的 `./jt808-simulator` 换成 `.\jt808-simulator.exe`。

## 离线解开一条心跳

```sh
./jt808-simulator codec decode --version 2013 --hex 7E000200000000000000010007047E
```

输出里找到 `"type": "heartbeat"` 就表示解出了终端心跳。它的消息 ID 是 `0x0002`，没有消息体。2011 和 2013 的报文头相同，解码时请按实际设备指定版本。

想换一条消息？在[消息手册](../protocol/messages.md)里选 `0x0704`，把「JSON 示例」保存到 CLI 目录下的 `message.json`，运行下面的命令。输出的 `wire` 应和同版「Hex 示例」一致。

```sh
./jt808-simulator codec encode --input message.json
```

## 先预检一台终端

```sh
./jt808-simulator load --profile examples/load/single-2013.json --duration 10s --dry-run
```

预检只打印计划，不连接平台。先核对这几项。

| 输出字段 | 示例结果 |
| --- | --- |
| `networkOpened` | `false`，尚未联网 |
| `plan.totalTerminals` | `1` 台 |
| `plan.groups[0].server` | TCP，`127.0.0.1:7611` |
| `plan.groups[0].allocated` | 只分配 `13900000001` |
| `effectiveConfig.duration` | `10s`，命令行参数覆盖了文件中的时长 |

## 连接平台并保存报告

确认本机测试平台正在监听上述 TCP 端口，并允许使用示例号码。换平台时，请先把文件中的目标和号码改为已授权的测试值，再预检一次。

```sh
./jt808-simulator load --profile examples/load/single-2013.json --duration 10s --output report.json
```

运行结束后打开 `report.json` 看 `outcome`。[用一份实际报告练习核对台数和位置点](reports.md#先看运行结果)。同名文件会被替换，想保留多次结果请更换文件名。报告可能包含号码、主机和本地路径，对外分享前请脱敏。

| 退出码 | 下一步 |
| --- | --- |
| `0` | 查看成功请求数和确认位置点数 |
| `1` | 在报告中检查连接、业务应答或断言失败 |
| `2` | 核对参数、文件路径和输入格式 |
| `130` | 手动按下 Ctrl+C，等待程序收尾并保存部分报告 |

JSON 结果写到标准输出，进度和错误写到标准错误。配置校验失败不会覆盖已有结果。

## 直接指定终端和场景

只测一台设备可用 `terminal run`。想换成自编场景，用 `scenario run` 指定文件。两条命令都会连接测试平台，请按需选一条。

```sh
./jt808-simulator terminal run --version 2019 --phone 15800000001 --host 127.0.0.1 --port 7611 --duration 10s
```

```sh
./jt808-simulator scenario run examples/scenarios/register-location.json --version 2013 --phone 13900000001 --transport tcp --port 7611 --duration 10s
```

场景文件也可以换成内置名称 `builtin:register-location`、`builtin:batch-location-normal` 或 `builtin:batch-location-blind`。后两个仅适用于 2013 和 2019。见[内置场景](scenarios.md#直接选一个内置场景)。

## 持续运行

`load`、`terminal run` 和 `scenario run` 都支持 `--continuous`。先预检以下计划，确认无误后去掉 `--dry-run`，按 Ctrl+C 结束。

```sh
./jt808-simulator load --profile examples/load/single-2013.json --continuous --dry-run
```

- `--continuous` 不能和命令行的 `--duration` 同用。预检看 `executionPolicy`，文件里的时长仍会显示，但不再作为截止时间。
- 持续模式默认持续重连。只有场景中明确的周期活动会重复执行，离线期间错过的周期不会集中补发。
- CLI 在结束时保存报告。要在运行中查询历史报文，可以用[工作台监控](observations.md)。

## 编码和校验样本

以下命令都能离线执行。依次编码心跳、验证随包样本、用固定结果对照 2019 版批量位置消息。

```sh
./jt808-simulator codec encode --input examples/codec/heartbeat.json
./jt808-simulator verify fixtures examples/fixtures
./jt808-simulator compare --fixtures examples/fixtures --fixture matrix-2019-0704-encode --reference fixed
```

解码也可用 `--input` 读取 Hex 文本文件。传 `--input -` 从标准输入读取，文本上限 16 MiB。分包消息请提供完整的所有分包。

更多用法见[混合模拟与统计](load-testing.md)、[公共 JSON 格式](../protocol/formats.md)和[编解码对照](../protocol/comparison.md)。从源码执行时，在仓库根目录将 `./jt808-simulator` 替换为 `cargo run -p jt808-cli --`。
