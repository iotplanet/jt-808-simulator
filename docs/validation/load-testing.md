---
sidebarSort: 85
---

# 批量运行验证

面向源码开发环境。发行包使用方法见[批量终端与统计](../workbench/load-testing.md)。

## 详情与订阅队列

聚合计数和直方图直接在执行路径累计，不依赖详情、广播订阅或工作台。每个终端只保存有限请求、分包和详细观测；终端摘要、启动记录和配置按准备的终端数量增长。报告不把有意采样当作进程数据缺口，真正的收尾异常才设置 historyGap。

运行级 `eventRetention` 与每终端实时订阅队列独立。场景终端的广播缓冲区仅在首次订阅时分配，容量固定为 64 项；常规 CLI 和 Web/Desktop 项目通过直接观测及状态快照采集，不会为全部终端预分配广播历史。增加详情保留预算不会扩大每个终端的广播队列。独立广播订阅者落后时仍通过 `Lagged` 得到遗漏数量；运行报告的保留/丢弃计数和宿主观测队列的缺口继续分别记录，业务累计指标不因这些详情丢弃而减少。

定位、内存分配测量及万终端 CLI 对照见[终端事件内存验证](terminal-event-memory.md)。

## 本地测试平台

仓库提供受控测试端点，支持 TCP/UDP、注册鉴权应答、心跳和位置/批量应答；它使用相同 Rust codec，只用于交互和负载复现，不能作为独立协议参考。

第一个终端启动测试平台（可用 `udp` 替换 `tcp`）：

```sh
cargo run -p jt808-scenario --example mock_platform -- tcp 127.0.0.1:7611 30s
```

在仓库根目录打开另一个终端，运行单台终端与测试平台交互。

```sh
cargo run -p jt808-cli -- load --profile examples/load/single-2013.json --duration 10s
```

测试平台启动时输出其实际监听地址，也支持端口 0 由操作系统分配端口。真实外部平台可直接作为目标地址，不需要特定服务端的管理 API。独立固定字节与其他实现的离线对照属于 [样本/对照能力](../protocol/comparison.md)。

自动复现 50 TCP + 50 UDP 的 60 秒混合任务：先 `cargo build -p jt808-cli --locked` 及 `cargo build -p jt808-scenario --example mock_platform --locked`，再运行 `python3 scripts/verify-mixed-transport.py`。脚本只管理自己创建的两个临时测试端点，配置、报告、各端点计数及每秒 CPU/RSS 保存在 `artifacts/mixed-transport/`。
