# 文档导航

第一次使用，建议按[选择入口与离线解码](guide/getting-started.md) → [安装与升级](guide/installation.md) → [连接第一台终端](guide/first-terminal.md) 的顺序阅读。已安装的用户可以直接从下面选择任务。

## 日常使用

| 我想… | 推荐阅读 |
| --- | --- |
| 新建、启动和停止项目，查看收发记录 | [项目与运行](workbench/projects.md) · [桌面工作台](workbench/desktop.md) |
| 复用服务器或编排交互 | [公共资源](workbench/shared-resources.md) · [场景编排](workbench/scenarios.md) |
| 混合多个版本、号段和 TCP / UDP | [批量模拟与统计](workbench/load-testing.md) · [CLI](workbench/cli.md) |
| 查看历史报文、排查数据缺口 | [运行观测](workbench/observations.md) · [存储](operations/storage.md) |

## 协议与数据格式

- [消息 ID 和版本支持](protocol/messages.md) · [帧、基础字段与跟踪](protocol/protocol.md) · [终端生命周期](protocol/terminal.md)
- [公共 JSON 格式](protocol/formats.md) · [编解码对照](protocol/comparison.md) · [固定样本](protocol/fixtures.md)

## 部署与维护

- [部署 Web](operations/web.md) · [账号与会话](operations/accounts.md) · [长时间运行](operations/project-soak.md)
- [备份、恢复与回退](operations/backup.md) · [旧工作区迁移](operations/migration.md)

## 开发与验证

- [宿主接口](development/host-api.md) · [工作台国际化](development/i18n.md) · [图标设计](brand/README.md)
- [多平台发行](development/release.md) · [开源与分发](development/open-source.md) · [贡献指南](../CONTRIBUTING.md)
- [验证方法](validation/verification.md) · [需求与验证证据](validation/requirements-verification.md) · [性能记录](validation/performance.md) · [历史验收目录](validation/README.md)

文档跟随 `main` 更新，部分内容可能早于下一个发行版。复现特定版本的问题时，请从[发布页](https://github.com/iotplanet/jt-808-simulator/releases)切换到对应标签的文档。
