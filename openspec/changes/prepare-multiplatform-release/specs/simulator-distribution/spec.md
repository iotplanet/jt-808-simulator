## ADDED Requirements

### Requirement: 发行文件与入口
系统 SHALL 分别提供 macOS、Windows、Linux 的 x64 和 arm64 发行文件，并校验源码、应用和标签版本。

#### Scenario: 完整构建
- **WHEN** 六个目标均完成构建
- **THEN** 每个目标提供 CLI 和 Web，macOS 另提供 DMG，Windows 另提供安装程序和绿色 ZIP，Linux 桌面仅提供 DEB
- **AND** 汇总 20 个发行文件及其 SHA256SUMS，缺失、多余、空文件或校验不符时拒绝生成草稿

#### Scenario: 应用图标与帧定界符
- **WHEN** 用户打开 Web 或 Desktop
- **THEN** 两个入口使用同一份「藏帧」图标，桌面系统图标由同一源文件生成
- **WHEN** 用户在「关于」中悬停、点击图标或用键盘激活图标
- **THEN** 图标短暂显示亮色笔画组成的 `7E` 和帧定界符说明，随后自动恢复，保留许可搜索与选择
- **AND** 系统偏好减少动态效果时直接切换图案和说明

#### Scenario: 用户解压
- **WHEN** 用户解开任意发行 ZIP 或 TAR.GZ
- **THEN** 包内只有一个固定根目录，按产品分别为 jt808-simulator-cli、jt808-simulator-web、jt808-simulator-desktop，所有相对路径均无空白
- **AND** CLI 与 Web 命令分别为 jt808-simulator、jt808-simulator-web，Windows 附加 .exe，随包提供适用的许可文件和安装说明

### Requirement: Windows 独立工作区
Windows Desktop SHALL 支持免安装启动，保留已有安装版数据位置。

#### Scenario: 从其他工作目录启动
- **WHEN** EXE 同级存在 portable.marker 且未指定显式工作区
- **THEN** 数据位于 EXE 同级 data 目录，WebView2 使用 data/webview，发行 ZIP 不携带运行数据

#### Scenario: 明确指定或未启用绿色版
- **WHEN** 设置 JT808_DESKTOP_DATA_DIR 或未提供绿色标记
- **THEN** 显式目录优先，未指定且无标记时使用安装版默认工作区

#### Scenario: 无法使用绿色目录或运行时
- **WHEN** 绿色目录不可写、存在冲突的 WebView2 用户目录设置或缺少 WebView2
- **THEN** 应用提示原因并退出，避免自动回退到安装版工作区

### Requirement: 发布控制
发行工作流 SHALL 区分手动验收、草稿和稳定版发布。

#### Scenario: 试构建与正式发布
- **WHEN** 手动触发构建或推送版本标签
- **THEN** 手动构建只上传验收产物，匹配版本的标签经完整校验后创建草稿，候选版本标记为预发布
- **AND** 首版 Web 容器仅支持手动构建与测试，不上传镜像或镜像归档

#### Scenario: 手动排查构建缓存
- **WHEN** 手动构建时启用 `no_cache`
- **THEN** 前置 CI 和所选原生构建均跳过 pnpm 与 Rust 的 Actions 缓存读写
- **AND** 无论是否使用缓存，测试、许可生成、原生库检查与制品校验规则保持一致

### Requirement: 发行许可
系统 SHALL 随包提供项目及目标依赖的许可、版权、附加声明和适用源码，并提供用户查看入口。

#### Scenario: 用户查看
- **WHEN** 在发行目录以外运行 CLI 的 `--licenses` 或打开工作台的「关于」
- **THEN** CLI 从程序同级读取许可，Web 和 Desktop 允许按名称、版本、许可搜索并下载完整声明
- **AND** Web 静态目录可直接访问声明文件

#### Scenario: macOS 系统菜单和工作台共用关于弹窗
- **WHEN** 用户从 macOS 应用菜单或登录后的账号菜单选择「关于」
- **THEN** 两个入口打开同一工作台弹窗，重复选择时保留当前搜索内容
- **AND** 未登录时也可从系统菜单查看、搜索并通过系统保存对话框下载许可声明

#### Scenario: 检查分发材料
- **WHEN** 生成许可或解包验收时发现未处理的依赖许可、缺少正文、必要补件或随包文件
- **THEN** 构建失败并指出待处理内容
- **AND** 私有验收列出原生库差异，手动构建可启用严格检查，公开工作流强制在上传前执行严格检查

#### Scenario: 核对安装器插件
- **WHEN** 解包检查 Windows 安装程序
- **THEN** 安装目录下的 `licenses/NSIS-LICENSES.txt` 必须与已复核声明一致，绿色 ZIP 不附带安装器插件和专用声明
- **AND** 严格检查按安装格式、解包相对路径和 SHA-256 核对动态库，拒绝新增、缺失、移位或内容变化的库
