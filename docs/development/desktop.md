---
sidebarSort: 16
---

# 桌面端构建与性能诊断

安装与日常操作见[桌面工作台](../workbench/desktop.md)。跨平台打包见[多平台发行](release.md)。

## 本地开发

Desktop 使用 Tauri 2，直接经本机 IPC 调用 jt808-host；不需要 Web 服务或 Java。它与 Web 使用同一个 ProjectApp，项目树、编辑器、监控、主题和账号布局一致，宿主差异包括执行端位置、原生文件能力及系统窗口边框集成。

```sh
mise install
pnpm install --frozen-lockfile
pnpm check
pnpm dev:desktop
```

默认情况下，调试构建使用 `io.jt808.simulator.dev`，发行构建继续使用 `io.jt808.simulator`。Windows 绿色版仍使用同级的 `data/`。需要指定工作区时，给 `JT808_DESKTOP_DATA_DIR` 传入绝对路径，例如在仓库根目录执行以下命令使用独立的测试数据。

```sh
JT808_DESKTOP_DATA_DIR="$PWD/.local/desktop-test" pnpm dev:desktop
```

不要用开发版直接打开仍需被旧发行版使用的工作区。较新的数据库迁移可能导致旧版本无法再打开它。详见[数据目录与工作区](../operations/storage.md)。

## 构建与窗口适配

macOS 开发需要 Xcode Command Line Tools，其他平台使用对应的 Tauri SDK 和 WebView。单独构建并运行原生调试程序时使用以下命令。

```sh
pnpm --filter @jt808/desktop tauri build --debug --no-bundle
./target/debug/jt808-desktop
```

发布模式下可显式打包 macOS 的 `.app`。

```sh
pnpm --filter @jt808/desktop tauri build --bundles app
```

macOS 使用原生覆盖式标题栏：系统红、黄、绿按钮与工作台工具栏在同一行，保留系统关闭、最小化及全屏行为。登录页和登录后的工作台共用工具栏，顶部显示当前项目名称、公共资源或首页上下文。拖动工具栏空白处和品牌区域可移动窗口，双击沿用系统标题栏行为；项目操作组、主题图标、账号菜单和表单不参与拖动。项目的保存、启动 / 停止和更多菜单位于标题栏右侧，与主题及账号入口用竖线分隔；主区标签栏只负责切换视图。修改密码、退出登录从账号菜单进入。全屏时收回原生按钮的横向留白，退出全屏后恢复。原生窗口外观跟随工作台主题，选择“随光而行”（跟随系统外观）会解除原生外观锁定，让 macOS 和页面共同跟随系统变化。

窗口适配由 Desktop 入口负责，共享工作台不导入 Tauri API。Web 沿用同一工具栏；其他桌面平台保留系统标题栏。macOS 窗口配置位于 `apps/desktop/src-tauri/tauri.macos.conf.json`，修改后需重新启动 Desktop，只有前端热更新不会更改原生窗口配置。构建、内存 DOM 的拖动事件检查和真实窗口交互分别验证；原生按钮位置、全屏动画及系统双击偏好仍需在实际 macOS 窗口中核验。

## TCP 分阶段计时

运行摘要约每秒更新一次，完整检查点约每 10 秒保存一次。报文及异常上下文按项目的保留策略写入工作区。

需要定位 TCP 压测中哪一段开始变慢时，可用 `JT808_DESKTOP_TIMING_DIAGNOSTICS=1` 启动 release Desktop。此诊断默认关闭。可用独立工作区导入测试项目，并将 stderr 保存到忽略目录。

```sh
pnpm --filter @jt808/desktop tauri build --no-bundle
mkdir -p .local
JT808_DESKTOP_DATA_DIR="$PWD/.local/timing-diagnostics" \
  JT808_DESKTOP_TIMING_DIAGNOSTICS=1 ./target/release/jt808-desktop \
  2> "$PWD/.local/desktop-timing.log"
```

运行期间，每个项目约每秒向 stderr 输出一条 JSON 汇总，`kind` 为 `jt808-run-timing`。运行结束时输出最后一个采样窗口，`final` 为 `true`。`at` 为 UTC 时间，`elapsedMillis` 是距本次诊断开始的毫秒数，`windowMillis` 是实际采样窗口长度。按 `0x0200`（位置）和 `0x0002`（心跳）分别汇总。

| 字段 | 计时范围 |
| --- | --- |
| `plannedToStepStart` | 周期计划时刻到该周期中直接执行的发送步骤开始 |
| `stepStartToSend` | 发送步骤开始到提交发送调用前，含读取终端数据、解析和校验消息 |
| `sendToWritten` | 发出发送调用到最后一个 TCP 帧写完，含终端命令排队、编码和传输队列 |
| `socketWrite` | 上一项中的 TCP 写入部分，含等待套接字可写 |
| `writtenToMatch` | TCP 写完到终端完成首次应答匹配，含网络、服务端处理、接收解析和客户端调度 |

计时用单调时钟，匹配延迟只统计重试前收到的匹配应答。`writeTimeouts` 统计首次写入超时，`responseTimeouts` 统计最终以等待应答超时结束的请求，`skippedPeriodicTicks` 是运行级的周期跳过次数。分位数为微秒桶上界，`samples` 为样本数。无样本或分位数超出 60 秒时返回 `null`，超出上限的样本数见 `aboveMaxBucket`。各阶段在观测到时分别归入窗口，跨秒完成的同一请求可能出现在相邻窗口。计时汇总独立于监控摘要、报文队列和 SQLite，每条汇总只记录运行标识、时间与聚合值。

## 原生会话与文件访问

每个原生窗口有独立会话和随机代次。IPC 从 Tauri 调用窗口取得身份，不接受 owner 或窗口标签替身。事件定向发送该窗口；账号切换、改密、订阅取消及窗口销毁后释放旧订阅。会话令牌不交给 JavaScript。退出当前账号不停止项目；隐藏/最小化仍由 Rust 执行。

macOS 宿主在项目执行期间登记用户发起的系统活动，用于避免 App Nap 压低模拟任务的调度优先级。退出登录或最小化窗口后，活动随项目继续，最后一个项目完成连接收尾后解除。系统仍可按正常设置进入闲置睡眠。

导入/保存使用原生系统对话框。取消不修改项目。文件数据必须通过认证的 local_file_read/local_file_save，且路径在对话框授予的 fs_scope 中；前端没有直接文件读写权限。profile 的相对场景在所选配置目录内解析并保持原始文本，拒绝绝对路径、父级跳转和符号链接逃逸。导入项目始终归属当前本机账号且停止，不继承源宿主运行意图。
