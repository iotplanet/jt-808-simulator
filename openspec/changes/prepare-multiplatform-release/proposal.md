## Why

使用者需要按操作系统和处理器架构直接下载模拟器。命令名应表明模拟器身份，Windows 还需要免安装、方便迁移的桌面工作区。

## What Changes

- **BREAKING** 将命令 `jt808`、`jt808-web` 分别改为 `jt808-simulator`、`jt808-simulator-web`，同步部署示例和文档。
- 为 macOS、Windows、Linux 各提供 x64 和 arm64 构建，统一版本、图标、发行包名称与校验清单。
- Windows 提供 NSIS 安装程序和绿色 ZIP，macOS 提供 DMG，Linux 首版仅提供 DEB。Web 提供独立发行包与双架构容器构建。
- 区分本地构建、候选验收和人工正式发布。首版容器限自行构建与验证。
- 按入口和平台提供随包许可、查询与下载，公开分发前复核额外原生库。

## Capabilities

### New Capabilities

- `simulator-distribution` 规定发行格式、绿色工作区和发布条件。

### Modified Capabilities

无。

## Impact

影响可执行文件入口、桌面宿主初始化、共享界面、打包脚本、工作流和部署示例。保留 Cargo 包名、Desktop 应用标识、既有工作区和公共数据格式。使用旧命令的脚本与服务需更新启动路径。
