<p align="center">
  <img src="apps/desktop/src-tauri/icons/app.svg" width="112" height="112" alt="JT808 Simulator 藏帧标志">
</p>

# JT808 Simulator

[在线文档](https://iotplanet.github.io/jt-808-simulator/) · [快速开始](docs/guide/getting-started.md) · [连接第一台终端](docs/guide/first-terminal.md) · [文档导航](docs/README.md) · [下载模拟器](https://github.com/iotplanet/jt-808-simulator/releases)

独立的 Rust JT/T 808 客户端模拟器，支持 2011、2013、2019，提供 CLI、Tauri Desktop 与可部署 Web。三入口共用协议、终端、场景和公共 JSON；面向任意兼容的 JT/T 808 服务端，不依赖特定服务端的管理接口。

已实现注册鉴权、通用应答、心跳、注销、位置/查询/批量位置 0x0704、参数设置查询、属性查询、文本下发、未知数据保留和分包重组。2011/2013 使用相同的报文头格式，具体版本由显式配置确定。范围见 [消息矩阵](docs/protocol/messages.md)。

CLI 支持离线编解码、独立 fixture、双向对照、场景和多版本号段压测，同一任务可混合 TCP/UDP 并为各组指定目标。Desktop/Web 共用 React + HeroUI v3 IDE 工作台，以账号和项目管理修订、场景、终端及运行；支持深色、浅色和系统主题、多标签、分组行内编辑、精确 JSON/Hex 编辑器及按需历史查询。

工作台提供简体中文、繁體中文（台灣）、繁體中文（香港）和 English 四种界面语言，登录前后均可切换；用户配置与协议正文保持原样。

启动模拟后直接进入“终端监控”：左侧表格查看终端号码、版本、状态、待应答及错误，点击终端就在右侧查看其实时发送/接收；点击报文就地显示原始 Hex、消息体和消息头。支持筛选、分页、跟随最新、固定历史报文和暂停显示，停止与报告下载在顶部；无需切换到交互时间线。Web/Desktop 使用相同布局。

## 使用与压测风险

本项目用于协议开发、调试和经授权的测试。请仅连接你拥有或已获明确授权的服务端，勿用于未经授权的访问、攻击或干扰。

官方发行包与默认构建最多同时模拟 **100 台终端**。CLI 按单次运行计算，Web 和 Desktop 按单个执行端的所有账号和活动项目合计。新建项目默认仅配置 3 台。终端额度不限制报文发送频率，也不在多个进程之间共享。

**即使测试的是自己的服务，压测也可能造成服务崩溃、业务中断、数据丢失或额外费用。** 用户应自行评估风险、确认测试范围与容量、备份数据，并合理设置终端数量、发送频率及运行时长；用户自行决定是否运行测试，并承担使用本工具产生的风险与后果。

软件按“现状”提供，不保证无缺陷或适用于特定目的。在适用法律允许的范围内，维护者和贡献者不对使用本工具造成的损失承担责任；依法不得排除或限制的责任除外。完整说明见 [使用风险与责任边界](docs/development/open-source.md#使用风险与责任边界)，不提供担保与责任限制条款见 [LICENSE](LICENSE) 第 7、8 条。

## 安装与发行

[安装说明](docs/guide/installation.md) 包括 Windows 安装版和绿色版、macOS 分架构 DMG、Linux DEB 和 CLI、Web 独立发行包。命令行程序名为 `jt808-simulator` 和 `jt808-simulator-web`。构建与验收见 [发行流程](docs/development/release.md)，版本变化见 [更新日志](CHANGELOG.md)。

## 从源码快速开始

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

目标平台需提供相应协议应答；支持 20 位号段，联网前检查实际重号、容量及场景。详见 [CLI](docs/workbench/cli.md) 和 [压测](docs/workbench/load-testing.md)。

## Web

先 pnpm build，再：

```sh
cargo build -p jt808-web --locked
target/debug/jt808-simulator-web --bind 127.0.0.1 --port 3000 \
  --static-dir apps/web/dist --data-dir .local/web \
  --public-origin http://127.0.0.1:3000 --registration-open
```

打开 http://127.0.0.1:3000 注册并登录；`--registration-open` 用于本机开发，生产环境可通过维护命令预建账号。Linux、容器、systemd、密码文件和 HTTPS/Nginx/SSE 见 [Web 文档](docs/operations/web.md) 及 [deploy](deploy)。JT/T 808 连接从服务器发起，127.0.0.1 指服务器；每个账号只管理自己的项目，关闭页面不取消任务；宿主重启后记录中断，并仅按项目的自动运行设置及恢复入口继续执行。

Desktop 直接使用本机 IPC，不要求 Web 服务；见 [Desktop 文档](docs/workbench/desktop.md)。

## 文档与验证

- [公共格式及相对资源](docs/protocol/formats.md)
- [协议](docs/protocol/protocol.md)、[终端](docs/protocol/terminal.md)、[场景](docs/workbench/scenarios.md)
- [独立样本与离线比较](docs/protocol/comparison.md)
- [验证方法与边界](docs/validation/verification.md)、[需求与证据](docs/validation/requirements-verification.md)、[验证文档约定](docs/validation/README.md)
- [IDE 与百终端性能验证](docs/validation/performance.md)

Rust 依赖为 scenario -> client -> protocol，比较契约在 testkit，三个入口由 jt808-host 共享。共享前端不导入 Tauri API，宿主分别使用 IPC 或 HTTP/SSE。

历史验证覆盖 TCP/UDP 四组 60 秒百终端、macOS 原生运行、Linux Web 构建、HTTPS/SSE、Java 双向编解码对照及三版 TCP/UDP 交互。各项结果的环境、日期和适用范围见 [验证方法与边界](docs/validation/verification.md)；跨物理电脑访问仍待验收，任务状态见 [OpenSpec 任务](openspec/changes/build-generic-jt808-simulator/tasks.md)。

## Logo 设计

<p>
  <img src="apps/web/public/app.svg" width="80" height="80" alt="完整的 808 标志">
  <img src="apps/web/public/app-7e.svg" width="80" height="80" alt="两侧数字里隐藏的 7 和 E">
</p>

「藏帧」的两个 `8` 里各藏着一个字符。只看亮色笔画，左边是 `7`，右边是 `E`。在 JT/T 808 协议中，每一帧都从 `0x7E` 开始，到 `0x7E` 结束。

在 Web 或 Desktop 的「关于 JT808 Simulator」中，悬停或点击图标即可看到隐藏的 `7E`。也可以用 Tab 聚焦图标，按 Enter 或空格键查看。[查看两轮设计原稿](docs/brand/README.md)

*Designed by IoTPlanet with the assistance of OpenAI Codex.*

## 许可与贡献

[JT808 Simulator](https://github.com/iotplanet/jt-808-simulator) 是 IoTPlanet 的开源项目，按 [Apache-2.0](LICENSE) 发布。项目及第三方声明见 [NOTICE](NOTICE)。第三方依赖及素材保留各自许可，清单见 [第三方组件](THIRD_PARTY_NOTICES.md)；许可范围及构建产物的准备见 [开源与分发](docs/development/open-source.md)。

发行包内的 `THIRD_PARTY_LICENSES.txt` 收录对应组件的许可和版权声明。CLI 使用 `jt808-simulator --licenses` 查看。Web 和 Desktop 可从账号菜单打开「关于 JT808 Simulator」，搜索组件或下载声明。

欢迎提交问题与改进，参与方式见 [贡献说明](CONTRIBUTING.md)，安全问题请按 [安全反馈说明](SECURITY.md) 联系维护者。
