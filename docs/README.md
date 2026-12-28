# 文档导航

第一次使用，建议按[选择入口与首次解码](guide/getting-started.md) → [安装与升级](guide/installation.md) → [连接第一台终端](guide/first-terminal.md) 的顺序阅读。已安装的用户可以直接从下面选择任务。

## 日常使用

| 我想… | 推荐阅读 |
| --- | --- |
| 没有现成平台，想看服务端收到的报文 | [用 Docker 启动 Xtream Codec 和 Dashboard](guide/xtream-codec.md) |
| 创建项目、启停任务、下载报告 | [项目与运行](workbench/projects.md) · [桌面工作台](workbench/desktop.md) |
| 复用服务器或自定义上报间隔 | [公共资源](workbench/shared-resources.md) · [场景编排](workbench/scenarios.md) |
| 命令行预检混合任务、解读报告 | [批量模拟与统计](workbench/load-testing.md) · [CLI](workbench/cli.md) |
| 配置号码、混用 TCP 与 UDP | [终端配置](workbench/terminals.md) · [号段试算](workbench/terminals.md#试算号段) |
| 下载报告、查失败原因、分开看 TCP 和 UDP | [运行历史与报告](workbench/reports.md) · [交互次数示例](workbench/reports.md#拆开看这-45-次交互) |
| 看懂注册、鉴权、超时重试和断线重连 | [终端交互时序图](protocol/terminal.md) |
| 看懂一条平台应答 | [点选字节查看字段含义](protocol/protocol.md#点选字节读懂平台应答) |
| 试写配置、离线检查已知报文 | [两台终端的 JSON 示例](protocol/formats.md#配置两台终端) · [用 CLI 核对平台应答](protocol/comparison.md) |
| 看在线数、查昨晚的运行热度 | [首页仪表盘](workbench/dashboard.md) |
| 看一台设备的收发、排查记录缺口 | [终端监控与报文](workbench/observations.md) |

## 协议与数据格式

- [消息手册与版本支持](protocol/messages.md) · [帧、基础字段与跟踪](protocol/protocol.md) · [终端生命周期](protocol/terminal.md)
- [公共 JSON 格式](protocol/formats.md) · [编解码对照](protocol/comparison.md) · [固定样本](protocol/fixtures.md)

## 部署与维护

- [启动 Web](operations/web.md) · [Linux 开机自启](operations/systemd.md) · [Docker Compose](operations/docker.md)
- [局域网与 HTTPS](operations/access.md) · [账号与密码](operations/accounts.md) · [持续运行](operations/project-soak.md) · [数据目录](operations/storage.md)
- [报文存储与清理](operations/recording.md) · [备份、恢复与回退](operations/backup.md) · [旧工作区迁移](operations/migration.md)

## 开发与验证

- [工作台实现](development/project-runtime.md) · [场景执行规则](development/scenario-runtime.md) · [桌面端构建与诊断](development/desktop.md) · [Web 源码构建](development/web.md)
- [宿主接口](development/host-api.md) · [工作台国际化](development/i18n.md) · [图标设计](brand/README.md)
- [多平台发行](development/release.md) · [开源与分发](development/open-source.md) · [贡献指南](../CONTRIBUTING.md)
- [验证方法](validation/verification.md) · [需求与验证证据](validation/requirements-verification.md) · [性能记录](validation/performance.md) · [历史验收目录](validation/README.md)

文档跟随 `main` 更新，部分内容可能早于下一个发行版。复现特定版本的问题时，请从[发布页](https://github.com/iotplanet/jt-808-simulator/releases)切换到对应标签的文档。
