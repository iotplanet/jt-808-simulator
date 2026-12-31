# 更新日志

## 未发布

- Web 和 Desktop 新增协议实验室。登录后无需创建项目即可离线编解码、对照字段和字节，使用内置示例和消息支持矩阵，按账号保存报文。
- 项目树移除「报文工作台」和 `Alt+6`。从终端监控或运行历史打开报文详情，点击「在实验室中分析」即可按运行时的终端版本解码独立副本。手动发送仍在终端监控。
- Desktop 调试版默认使用独立工作区。发行版和 Windows 绿色版沿用原目录。
- 工作区初始化失败时显示原因、处理建议和重试入口，避免误报注册已关闭。数据库版本过高时同时显示工作区版本和程序支持版本。
- Desktop「关于」新增工作区信息，可查看构建类型和数据库版本，复制或打开数据目录。

## 0.1.0-rc.2(2026-12-31)

### 修复

- 修复 Desktop 发行版中「关于」窗口无法加载许可声明、下载按钮不可用的问题。

### 文档

- 新增[在线文档站](https://iotplanet.github.io/jt-808-simulator/)，提供安装、首次联调、项目管理、场景编排、终端监控和部署运维等图文指南。
- 新增[交互式消息手册](docs/protocol/messages.md)、[报文结构图解](docs/protocol/protocol.md)和[终端交互时序图](docs/protocol/terminal.md)。
- 补充[使用 Xtream Codec 联调](docs/guide/xtream-codec.md)和[使用 CLI 离线核对编解码结果](docs/protocol/comparison.md)的示例。

## 0.1.0-rc.1(2026-12-27)

- 提供 JT/T 808 终端模拟器的 Desktop、CLI 和 Web 三种入口，支持 2011、2013 和 2019 版本，以及混合 TCP/UDP 分组。
- 提供报文编解码、可视化场景编排、多项目运行、实时终端监控、批量压测和历史报告。
- 官方包和默认构建的 CLI 单次运行、Web 或 Desktop 单个执行端最多模拟 100 台终端。空白项目默认 3 台。旧项目仍可编辑和导出，升级前请核对 `--max-terminals` 参数和自动恢复项目。
- Desktop 和 Web 共享四种界面语言。Windows 提供安装程序和带独立工作区的便携 ZIP，macOS 分开提供 Apple Silicon 和 Intel 构建，Linux 桌面提供 x64 和 arm64 的 DEB 包。
- 发行包附带组件许可。CLI 增加 `--licenses`，Web 和 Desktop 的「关于」页面支持搜索和下载声明。容器提供 Dockerfile 自行构建。
- 试用旧构建的用户请更新脚本。命令 `jt808` 改为 `jt808-simulator`，`jt808-web` 改为 `jt808-simulator-web`。原有工作区和 Desktop 应用标识保持不变。
