# Desktop 与共享项目工作台

Desktop 使用 Tauri 2，直接经本机 IPC 调用 jt808-host；不需要 Web 服务或 Java。它与 Web 使用同一个 ProjectApp，项目树、编辑器、监控、主题和账号布局一致，宿主差异包括执行端位置、原生文件能力及系统窗口边框集成。

```sh
mise install
pnpm install --frozen-lockfile
pnpm check
pnpm dev:desktop
# 原生 debug 程序
pnpm --filter @jt808/desktop tauri build --debug --no-bundle
target/debug/jt808-desktop
```

macOS 需要 Xcode Command Line Tools；其他平台需 Tauri 对应 SDK/WebView。bundle 当前关闭安装包生成。可选 --features xtream 仅增加项目参考适配器。

macOS 使用原生覆盖式标题栏：系统红、黄、绿按钮与工作台工具栏在同一行，保留系统关闭、最小化及全屏行为。登录页和登录后的工作台共用工具栏，顶部显示当前项目名称、公共资源或首页上下文。拖动工具栏空白处和品牌区域可移动窗口，双击沿用系统标题栏行为；项目操作组、主题图标、账号菜单和表单不参与拖动。项目的保存、启动 / 停止和更多菜单位于标题栏右侧，与主题及账号入口用竖线分隔；主区标签栏只负责切换视图。修改密码、退出登录从账号菜单进入。全屏时收回原生按钮的横向留白，退出全屏后恢复。原生窗口外观跟随工作台主题，选择“跟随系统”会解除原生外观锁定，让 macOS 和页面共同跟随系统变化。

窗口适配由 Desktop 入口负责，共享工作台不导入 Tauri API。Web 沿用同一工具栏；其他桌面平台保留系统标题栏。macOS 窗口配置位于 `apps/desktop/src-tauri/tauri.macos.conf.json`，修改后需重新启动 Desktop，只有前端热更新不会更改原生窗口配置。构建、内存 DOM 的拖动事件检查和真实窗口交互分别验证；原生按钮位置、全屏动画及系统双击偏好仍需在实际 macOS 窗口中核验。

本机默认可注册，账号/密码摘要/项目保存在系统 app data 下的 io.jt808.simulator。可用 JT808_DESKTOP_DATA_DIR 指定独立目录；同一目录单宿主独占。本机账号与远程 Web 实例独立，不自动同步，可通过项目交换文件迁移。

每个原生窗口有独立会话和随机代次。IPC 从 Tauri 调用窗口取得身份，不接受 owner 或窗口标签替身。事件定向发送该窗口；账号切换、改密、订阅取消及窗口销毁后释放旧订阅。会话令牌不交给 JavaScript。退出当前账号不停止项目；隐藏/最小化仍由 Rust 执行。

退出应用会收尾本机端点。再次启动时旧段为中断；只有显式开启自动运行、有 running 意图且安全恢复入口合法的项目才会创建新段，默认关闭。需要数日常驻的项目可部署到 Web 宿主。详见 [projects.md](projects.md)。

项目树内组织概览、终端配置、场景资源、终端监控、运行历史和报文工具。配置保留字符串号码及各组 TCP/UDP 覆盖；草稿按项目保留、退出账号后清空，保存生成修订并检测并发冲突。启动使用明确的已保存修订，直接进入终端表及实时收发；历史和完整报文按需读取。Web 与 Desktop 使用相同深浅/系统主题、布局和有界渲染。

导入/保存使用原生系统对话框。取消不修改项目。文件数据必须通过认证的 local_file_read/local_file_save，且路径在对话框授予的 fs_scope 中；前端没有直接文件读写权限。profile 的相对场景在所选配置目录内解析并保持原始文本，拒绝绝对路径、父级跳转和符号链接逃逸。导入项目始终归属当前本机账号且停止，不继承源宿主运行意图。

数据目录格式、升级认领和备份分别见 [storage.md](storage.md)、[migration.md](migration.md)、[backup.md](backup.md)。维护工具可指向同一 Desktop 数据目录创建账号/重置密码；需要独占写库的维护命令先退出应用。HTTP/IPC 和共用适配器契约见 [host-api.md](host-api.md)。原生文件/窗口验收与浏览器验证单独记录。
