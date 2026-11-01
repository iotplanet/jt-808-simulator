# Desktop 与共享工作台

Desktop 使用 Tauri 2，直接经本机 IPC 调用 `jt808-host`、场景和客户端核心。无需运行模拟器 Web 服务，808 与可选参考请求从本机发起。CLI、Desktop、Web 共用公共 JSON 和 Rust 语义。

## 运行与构建

```sh
mise install
pnpm install --frozen-lockfile
pnpm check
pnpm dev:desktop
```

macOS 需要 Xcode Command Line Tools；Linux/Windows 需要 Tauri 2 所要求的平台 SDK/WebView。当前 macOS 原生 debug 构建命令：

```sh
pnpm --filter @jt808/desktop tauri build --debug --no-bundle
target/debug/jt808-desktop
```

当前 bundle 配置关闭安装包生成；以上交付可运行的原生程序。可选参考使用 `tauri build --features xtream`，访问凭据在本机环境配置。

默认数据目录取系统 app data 目录下的 `io.jt808.simulator`；本机验收可用 `JT808_DESKTOP_DATA_DIR` 指定独立目录。单个目录只允许一个宿主持有。退出应用会收尾任务，重启标记未结束任务为中断，不会自动续跑；隐藏或最小化窗口只改变视图。

## 四个工作区

- 终端连接：设置 TCP/UDP、地址、三版独立分组及号段，预检后启动自动场景或手动端点；选中任务查看真实状态、指标、筛选、分页并停止。手动模式由报文页显式发送。
- 分组目标覆盖：各组独立选择 TCP/UDP、地址和端口，留空继承公共目标，“恢复继承”清空覆盖。公共 profile 可保留组目标并交给 CLI/Web；同一任务可同时运行 TCP 和 UDP。
- 报文工作台：编辑公共结构化 JSON 或原始 Hex，调用本机 Rust 编解码，选择原始/还原/重组字节和子包；点击字段或字节双向定位。`0x0704` 记录、附加项和分包使用相同跟踪模型；原始发送保留故障输入。
- 交互时间线：按终端、消息、方向和结果筛选有界历史，点开详情。可选 xtream SSE 明确标出来源及缺口，其连接故障不使 808 终端断开。
- 自动化场景：加载、保存 JSON，自动或逐步执行并取消。步骤表显示独立终端、期望和实际值，关联请求可跳转时间线；重新打开视图保持原等待点。

## 文件与偏好

导入配置调用原生系统文件选择器，读取 profile 及其相对引用场景，按 CLI 的配置文件所在目录解析并在启动时固定内容。没有用户选择权限的任意本机路径不可由前端读取。导出和场景保存使用原生保存对话框；取消选择不启动任务。Web 采用浏览器上传/下载及服务器资源，文件格式相同。

深色霓虹为首次默认，支持浅色和跟随系统，语义 token 覆盖编辑器、Hex、表格、菜单、弹窗和错误。偏好由本机宿主持久化，浏览器偏好存在各自 localStorage；它们互不影响。减弱动效只影响 CSS，协议定时和指标由 Rust 维护。

## 共享 UI 与宿主契约

`packages/workbench` 只依赖 React、HeroUI v3 和公共类型，不导入 Tauri API。`HostAdapter` 提供类型化 call、带游标订阅、文件选择/保存和偏好存储。Desktop bridge 映射到 `host_call`/`host_subscribe` 与 Tauri dialog/fs；Web bridge 映射到同源 HTTP/SSE。两者使用相同操作与错误样本测试。

Rust 每 250 ms 批量发布状态；协议事件 try_send 到有界队列，不等待视图。终端列表每页 20 行，时间线只渲染可见条目，图表最多保留 60 个展示采样点。详细事件丢弃可见，累计计数持续保存；重复显式 Connect 仅保留当前端点行，旧会话指标继续累计。

截图在 [`artifacts/ui`](../artifacts/ui)：两主题的 terminals、codec、timeline、scenarios、menu、settings 以及真实百终端和分包定位场景。真实执行、原生系统对话框的人工协助及未完成环境验收见 [verification.md](verification.md)。
