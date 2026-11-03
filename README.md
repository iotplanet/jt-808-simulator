# JT808 Simulator

独立的 Rust JT/T 808 客户端模拟器，支持 2011、2013、2019，提供 CLI、Tauri Desktop 与可部署 Web。三入口共用协议、终端、场景和公共 JSON；通用功能无需 Java 或 xtream-codec，可选适配器默认关闭。

已实现注册鉴权、通用应答、心跳、注销、位置/查询/批量位置 0x0704、参数设置查询、属性查询、文本下发、未知数据保留和分包重组。2011/2013 的相同头部不强行自动区分。范围见 [消息矩阵](docs/messages.md)。

CLI 支持离线编解码、独立 fixture、双向对照、场景和多版本号段压测，同一任务可混合 TCP/UDP 并为各组指定目标。Desktop/Web 共用同一套 React + HeroUI v3 IDE 工作台：连接工具栏、分组编辑表、配置与任务侧栏、底部工具窗口和状态栏，支持中性黑灰深色、浅色和系统主题；终端分组直接编辑单元格，预检与外部资源在底部展开，运行设置集中在右侧，字段/Hex 联动、交互记录和逐步断言均可在工作区内完成。实时状态使用轻量摘要，步骤按终端分页读取，切换工作区保留编辑草稿。

启动模拟后直接进入“终端监控”：左侧表格查看终端号码、版本、状态、待应答及错误，点击终端就在右侧查看其实时发送/接收；点击报文就地显示原始 Hex、消息体和消息头。支持筛选、分页、跟随最新、固定历史报文和暂停显示，停止与报告下载在顶部；无需切换到交互时间线。Web/Desktop 使用相同布局。

## 快速开始

需要 Rust stable、Node 26、pnpm 12；仓库 mise.toml 指定 Node 大版本，运行 mise install，再用 mise exec -- node --version 确认。

```sh
# CLI 独立使用，无需构建 GUI 或 Web
cargo run -p jt808-cli -- verify fixtures examples/fixtures
cargo run -p jt808-cli -- load --profile examples/load/mixed-register-location.json --dry-run
cargo run -p jt808-cli -- load --profile examples/load/mixed-tcp-udp.json --dry-run

# 共享前端和 Desktop
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm dev:desktop
```

多个 --group 分别指定版本、号段和数量，号码保持字符串：

```sh
cargo run -p jt808-cli -- load --host 127.0.0.1 --port 3927 --duration 60s \
  --group 'version=2011,range=13800000001-13800000999,count=30' \
  --group 'version=2013,range=13900000001-13900000999,count=30' \
  --group 'version=2019,range=15800000001-15800000999,count=40' \
  --output /tmp/jt808-report.json
```

目标平台需提供相应协议应答；支持 20 位号段，联网前检查实际重号、容量及场景。详见 [CLI](docs/cli.md) 和 [压测](docs/load-testing.md)。

## Web

先 pnpm build，再：

```sh
cargo build -p jt808-web --locked
read -s JT808_WEB_PASSWORD
export JT808_WEB_PASSWORD
target/debug/jt808-web --bind 127.0.0.1 --port 3000 \
  --static-dir apps/web/dist --data-dir .local/web \
  --public-origin http://127.0.0.1:3000
```

打开 http://127.0.0.1:3000。Linux、容器、systemd、密码文件和 HTTPS/Nginx/SSE 见 [Web 文档](docs/web.md) 及 [deploy](deploy)。808 和参考连接从服务器发起，127.0.0.1 指服务器；登录用户共享控制，关闭页面不取消任务，重启标记中断且不自动续跑。

Desktop 直接使用本机 IPC，不要求 Web 服务；见 [Desktop 文档](docs/desktop.md)。

## 文档与验证

- [公共格式及相对资源](docs/formats.md)
- [协议](docs/protocol.md)、[终端](docs/terminal.md)、[场景](docs/scenarios.md)
- [独立比较](docs/comparison.md)、[可选 xtream-codec](docs/integrations/xtream-codec.md)
- [实际验证记录](docs/verification.md)、[需求与证据](docs/requirements-verification.md)
- [IDE 与百终端性能验证](docs/performance.md)

Rust 依赖为 scenario -> client -> protocol，比较契约在 testkit，三个入口由 jt808-host 共享。共享前端不导入 Tauri API，宿主分别使用 IPC 或 HTTP/SSE。

已完成 TCP/UDP 四组 60 秒百终端、macOS 原生运行、Linux Web 构建、HTTPS/SSE、真实 Java 对照及三版 TCP/UDP 交互。其他物理电脑访问仍待执行，变更尚未归档；精确状态见 [OpenSpec 任务](openspec/changes/build-generic-jt808-simulator/tasks.md)。
