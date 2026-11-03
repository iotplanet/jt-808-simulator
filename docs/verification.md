# 实际验证记录

记录始于 2026-11-01，工作台布局与主题更新于 2026-11-02。以下均为实际执行证据；另一台物理电脑访问尚未执行，用户当前没有其他电脑。相关验收保持待完成，不进入归档。精确状态见 [任务清单](../openspec/changes/build-generic-jt808-simulator/tasks.md)。

## 构建与回归

环境：macOS 27.0.1 / arm64，Rust/Cargo 1.99.1，Node 26.13.0，pnpm 12.16.1。默认关闭 xtream，CLI 不依赖 Java、Web 或桌面 WebView。

已通过的默认 Rust 全套共 181 passed、1 ignored；ignored 是父测试实际启动的子进程入口。随后补充资源写入失败，再跑 registry 为 11 passed、1 ignored。

```sh
cargo test -p jt808-protocol -p jt808-client -p jt808-scenario -p jt808-testkit -p jt808-cli -p jt808-host -p jt808-web --locked --offline
cargo clippy -p jt808-protocol -p jt808-client -p jt808-scenario -p jt808-testkit -p jt808-cli -p jt808-host -p jt808-web -p jt808-desktop --all-targets --locked --offline -- -D warnings
cargo fmt --all -- --check
cargo test -p xtream-adapter --locked --offline
cargo test -p jt808-web --features xtream --locked --offline
cargo clippy -p jt808-host -p jt808-web --features xtream --all-targets --locked --offline -- -D warnings
pnpm check
pnpm build
node --test packages/workbench/tests/*.test.mjs
pnpm exec playwright test -c playwright.config.ts
pnpm exec playwright test -c playwright.live.config.ts
pnpm --filter @jt808/desktop tauri build --debug --no-bundle
openspec validate build-generic-jt808-simulator --strict
```

前端单测 7 passed，主题端到端 3 passed；真实 Rust Web 的 4 个用例最终联合运行全部通过。网络测试通过逐命令授权，使用本项目临时端点。最初沙箱 bind PermissionDenied 属执行限制，后续完整回归通过。固定 fixture 共 123 个，来源和独立预期见 [messages.md](messages.md)。

## 60 秒百终端负载

[artifacts/load](../artifacts/load) 保存环境、配置、每秒 CPU/RSS、stdout、报告和汇总；复现脚本是 scripts/verify-load.py。三版 30/30/40，2011 使用普通位置，批量位置用于适用版本。

| 场景 | 秒 | 通过终端 | 成功操作 | 发送帧 | 确认位置点 | 失败/超时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| TCP 普通混合版 | 60.006 | 100 | 6,400 | 6,400 | 6,000 | 0/0 |
| UDP 普通混合版 | 60.007 | 100 | 6,400 | 6,400 | 6,000 | 0/0 |
| TCP 批量分包 | 60.008 | 100 | 6,400 | 14,800 | 43,800 | 0/0 |
| UDP 批量分包 | 60.007 | 100 | 6,400 | 14,800 | 43,800 | 0/0 |

四组均 100 注册/鉴权/在线/完成，无重试和解码错误。每组详细事件保留 1000、淘汰 24,600，累计值完整，报告约 640 KiB。另有 [Web 显式取消报告](../artifacts/reports/web-hundred-terminal.json)、CLI SIGINT 及场景取消测试。测试端点使用同一 Rust codec，只作为可控业务应答方，不作为独立协议真值。

## 同一任务混合 TCP / UDP

`examples/load/mixed-tcp-udp.json` 在一次 CLI 任务中运行 50 TCP + 50 UDP，覆盖 2011/2013/2019；实际端口由本项目两个独立临时端点分配。`python3 scripts/verify-mixed-transport.py` 已通过，持续 60.014 秒，100 个终端全部注册、鉴权、上线及通过，6,400 次成功交互、6,000 个确认位置点，失败/超时/重试/解码错误均为 0。`statistics.byTransport` 两侧各 50 次上线、3,200 次成功交互、3,000 个确认位置点，加和与总体一致。环境、每秒 CPU/RSS、配置、报告、端点计数和自动断言汇总在 [artifacts/mixed-transport](../artifacts/mixed-transport)。

本次相关 Rust 回归 86 passed、1 ignored（子进程入口）；覆盖分组部分继承、全局 CLI 默认值与组覆盖优先级、非法目标预检、旧配置和旧 allocation 报告读取，以及真实混合交互、统一取消、单目标解析失败隔离、逐组目标原子号码预留及释放。默认构建和包含可选集成的 Clippy（含 Desktop）通过，`pnpm check/build`、7 项前端单测通过。

真实 Rust Web 的 5 项浏览器用例联合通过，包含新增混合任务：导入三版公共配置、编辑与清空组字段、无损导出、100 个终端上线、统一停止和分传输报告下载。证据为 [浏览器报告](../artifacts/reports/web-mixed-transport.json) 和 [分组目标界面](../artifacts/ui/live-mixed-transport.png)。共享工作台同时为 Desktop 提供组覆盖编辑；本次没有重复原生文件对话框验收。

## Web、文件与进程恢复

apps/web-server/tests/service.rs 通过真实 HTTP 验证登录、精确 Origin、cookie、会话到期、下载/SSE 保护、两会话共享任务及手动原样发送故障 Hex。视图关闭、退出或会话到期不取消 808 任务。启用 feature 的测试通过固定参考 HTTP/SSE，证明由 Rust 访问参考、来源可见、观测故障不改变终端结果。

crates/jt808-host/tests/registry.rs 验证先持久化再联网、幂等请求/冲突、跨版本实际号码原子预留、配置号段重叠但实际分配不同可用、规范化目标、容量拒绝与回收释放；有界重放及逐步重新附着不推进。重复 Connect 只保留当前端点，旧会话指标继续累计。

资源覆盖嵌套相对引用、缺失、非法/超大格式、越界和符号链接、真实写入失败保留旧文件，以及来源编辑不改变已接受任务。报告保存冻结场景。

apps/web-server/tests/process.rs 启动独立进程，保存完成/活动任务，关闭视图并 kill，再从相同目录重启：ID 保留、旧请求返回原中断任务、不重连端点、已完成报告可读、部分报告带 lastSavedAt/historyGap、旧会话失效。SIGTERM 后 interrupted 报告已保存。

tests/live/workbench.spec.ts 使用真实 Rust 与两个本机 Chrome 上下文：100 online 后刷新、筛选 40 个 2019、独立主题、另一浏览器停止并下载。另丢弃已经接受的 start 响应，刷新重试仍为原任务，逐步保持等待点；故意失败断言能跳转对应请求时间线。0704 三帧及转义字段双向定位通过。

用户随后通过局域网 HTTP 地址发现 `crypto.randomUUID is not a function`：此前 localhost 属安全上下文，没有覆盖浏览器对局域网 HTTP 的 API 限制。请求 ID 已改用非安全上下文也可用的 `crypto.getRandomValues` 生成 UUID v4，仍先持久化完整请求再发送，重试复用原标识。单测同时覆盖有/无 randomUUID 的响应丢失与重试。

使用 `JT808_LIVE_HOST=192.168.71.4 pnpm exec playwright test -c playwright.live.config.ts` 在隔离服务 `http://192.168.71.4:1422` 重跑四项真实浏览器用例，全部通过。浏览器实际 `isSecureContext: false`、`randomUUID: undefined`，100 终端全部 online，刷新后任务唯一，另一浏览器停止及报告下载成功；显式移除 randomUUID 的场景响应丢失/刷新重试也通过。[HTTP 现场证据](../artifacts/web-http/summary.json) 记录环境及结果。这仍是本机通过局域网地址访问，不作为另一台物理电脑的验收。

## Desktop 与主题

2026-11-02 完成共享工作台改版：终端页分为“连接配置”和“运行与报告”，公共平台、组内连接/场景覆盖和运行摘要集中展示，高级资源与完整 JSON 按需展开。启动后自动进入运行视图，草稿修改不会影响已有任务。深色采用中性黑灰分层、蓝色主操作与彩色状态，浅色、系统跟随和减弱动效同步适配。

本轮 `pnpm check`、Web/Desktop 前端 `pnpm build` 和前端单测 7 项全部通过；主题浏览器 4 项、真实 Rust HTTP 浏览器 5 项全部通过。主题检查覆盖两主题四工作区、菜单、弹窗、偏好持久化、组内目标继承/恢复、390px 窄窗口无横向溢出和图标导航；常规语义文本对页面/卡片表面仍至少 4.5:1。真实交互覆盖 50 TCP + 50 UDP 全部上线、预检表格、配置无损往返、20 位号码、两浏览器控制/刷新恢复、停止和报告下载、分包 `0x0704` 字段定位、启动响应丢失后的幂等重试，以及逐步断言失败后的请求追踪。

`pnpm --filter @jt808/desktop tauri build --debug --no-bundle` 已重新构建本机程序，产物为 `target/debug/jt808-desktop`；新界面包含在本次产物中。调整步骤表列宽后，重复执行对应真实场景用例通过。OpenSpec 严格校验和 `git diff --check` 通过。

回归发现折叠完整快照后，步骤表原先只显示 `steps[n]`，步骤名称仅存在原始 JSON 中；现已直接展示名称与路径、中文结果和期望/实际值，失败定位用例通过。长请求 ID 在独立列内换行，避免挤压断言证据。截图证据：[深色配置](../artifacts/ui/redesign-dark-config.png)、[浅色配置](../artifacts/ui/redesign-light-config.png)、[窄窗口](../artifacts/ui/redesign-mobile-config.png)、[混合配置](../artifacts/ui/redesign-mixed-config.png)、[百终端混合运行](../artifacts/ui/live-mixed-transport.png)、[失败断言](../artifacts/ui/redesign-failed-step.png)。混合任务报告仍见 [web-mixed-transport.json](../artifacts/reports/web-mixed-transport.json)。本轮共享 UI 验收使用浏览器，没有重复下述原生系统对话框及最小化运行的人工验收。

macOS 原生 debug 构建和 IPC 编码通过，无 Web 前提。用户协助完成系统 Open/Save 对话框；代理确认实际导入 profile/相对场景，读取导出并核对目标、分组及字符串号码，CLI dry-run 通过。导出副本：[exported-profile.json](../artifacts/desktop/exported-profile.json)。本机偏好实际为 theme: light；浏览器偏好独立通过测试。

Desktop 100 终端运行 60 秒，6,400 成功操作、6,000 确认位置点、0 失败/超时，见 [报告](../artifacts/reports/desktop-hundred-terminal.json)。点击最小化期间，磁盘快照成功计数从 1,900 增至 4,100，[前后证据](../artifacts/desktop/minimized-run.json)。首次人工启动时临时端点已到期，报告如实失败；重新启动端点后的有效运行才记通过。

两主题四工作区、菜单、设置弹窗、百终端及分包截图在 [artifacts/ui](../artifacts/ui)；native-* 为原生程序，其余为浏览器。常规语义文本对 page/panel 表面均 ≥4.5:1，系统跟随及 reduced-motion 通过。

scripts/verify-cross-entry.py 从 Desktop 成功报告提取完整 effectiveConfig，CLI/Web 原样各运行 100 终端 60 秒；[报告与汇总](../artifacts/cross-entry) 三入口均 passed，各 6,400 成功操作、6,000 确认位置点、0 失败/超时，公共格式及输入一致，执行位置分别为 desktop-local、cli-local、web-server。

## 统一 IDE 与高频观测修复

Web 和 Desktop 现使用相同的 IDE 外壳：活动栏、任务侧栏、工作区标签、独立滚动面板与底部状态栏。宿主只适配文件、登录和执行位置；切换工作区保留编辑草稿，隐藏场景页停止步骤轮询。实时快照改为进度摘要及新增事件元数据，步骤按所选终端每页 50 条读取，报文详情和完整 JSON 按需查询，预览上限 64 KiB。完整任务、旧文件及报告继续兼容。

生产前端在合成 100 终端 / 10,000 条步骤历史下渲染 50 行，页面 1,064 个 DOM 节点，首次切入 43.1 ms、后续切换 P95 32.9 ms。真实 100 终端三版 TCP 运行 60 秒，6,400 次成功交互、6,000 个确认位置点、0 失败/超时/重试/解码错误，运行中切换 P95 29.2 ms。Rust Web debug 单进程平均 CPU 为单核心的 28.7%，约第 58 秒 RSS 118.6 MiB；这些数字不包含 Chrome/WebKit，不能与用户原生 Desktop 的 118.3% 瞬时观察直接比较。完整基线约 604 KiB，同次完整快照约 4.90 MiB。方法、原始数据及复现命令见 [performance.md](performance.md)。

本轮通过主题/界面浏览器 5 项、真实 HTTP/TCP/UDP 浏览器 5 项、生产性能浏览器 2 项（其中百终端用例修正测试请求 Origin 后单独重跑通过）、前端单测 8 项；Rust host/scenario、Web 及可选集成回归通过。新增用例覆盖旧格式大历史投影与分页边界、实时事件增量/详情、累积指标与最终报告、游标重复与断序恢复。Web/Desktop 前端和 macOS Tauri debug 已构建；本轮未重复原生文件对话框和最小化人工验收。原生 CPU 尚未以新版重复采样。其他物理电脑的验收状态保持不变。

## 连续工作面与工具窗口调整

2026-11-03 进一步调整共享 UI：侧栏展示当前配置的真实目标、分组、数量和运行任务；标签与导入导出合并在同一工具栏。公共平台和分组共用连续工作面，各组名称、版本、起止号码和数量按列对齐，连接/场景覆盖就地展开。右侧“运行设置”集中提供时长、场景、预检与启动，缩小统计数字并减少重复说明。深浅主题通过工作面、顶部栏、侧栏与工具窗口的明度区分层次，统一控件高度、字号、间距和选中态。

`pnpm check`、前端单测 8 项、主题/界面浏览器 5 项、真实 HTTP/TCP/UDP 浏览器 5 项及生产大历史回归 1 项通过；Web/Desktop 前端生产构建与 macOS Tauri debug 构建通过，原生程序为 `target/debug/jt808-desktop`。真实回归覆盖 50 TCP + 50 UDP 上线、三版分组及 20 位号码配置往返、继承/覆盖/恢复、预检/停止/报告、刷新恢复、分包字段联动与失败步骤追踪。万条合成历史渲染 50 行、1,059 个 DOM 节点，首次切入 46.5 ms、后续 P95 32.8 ms；隐藏页停止轮询，草稿保留，原始快照仅在展开后查询。见 [性能方法与证据](performance.md)。

两主题四工作区、菜单/设置弹窗、窄窗口及真实运行截图已更新：[深色配置](../artifacts/ui/redesign-dark-config.png)、[浅色配置](../artifacts/ui/redesign-light-config.png)、[窄窗口](../artifacts/ui/redesign-mobile-config.png)、[混合运行](../artifacts/ui/live-mixed-transport.png)。本次视觉调整沿用既有协议与宿主行为；百终端 60 秒资源数字仍来自上轮测试，原生 CPU、系统文件对话框和最小化没有重新验收，其他物理电脑的验收仍待执行。

## 配置编辑器与底部工具窗口

2026-11-03 在主配置区进一步使用应用编辑器的空间组织：公共连接收成顶部工具栏，运行方式并入右侧设置，分组表填充剩余空间，单元格在悬停或聚焦时显示输入边界。列表独立滚动且表头保持可见；预检和外部资源移到可收起的底部工具窗口，预检后自动展开，修改配置后标记旧结果失效。工具标签支持左右方向键与 Home/End；收起及切换后资源目录、名称和已选择文件内容保留，完整预检 JSON 按需挂载及卸载。

前端类型检查、单测 8 项、主题/界面浏览器 6 项、真实 HTTP/TCP/UDP 浏览器 5 项和生产大历史回归 1 项通过。新增界面用例验证底部窗口展开后连接工具栏与表头位置不变，15 个分组独立滚动，500px 高窗口仍可操作工具栏与底部窗口，390px 窄窗口无整页横向溢出，资源草稿和上传就绪状态在切换后保留。真实交互仍覆盖 50 TCP + 50 UDP 上线、三版与 20 位号码配置往返、继承/覆盖/恢复、预检/启动/停止/报告、刷新恢复、分包字段定位及失败步骤追踪。

万条合成历史渲染 50 行、1,073 个 DOM 节点，首次切入 46.2 ms、后续切换 P95 32.5 ms；方法和证据见 [performance.md](performance.md)。Web/Desktop 前端及 macOS Tauri debug 已构建，原生程序为 `target/debug/jt808-desktop`。截图：[编辑区](../artifacts/ui/redesign-dark-config.png)、[深色预检](../artifacts/ui/app-plan-dark.png)、[浅色预检](../artifacts/ui/app-plan-light.png)、[资源窗口](../artifacts/ui/app-resources-dark.png)、[真实混合计划](../artifacts/ui/app-plan-mixed.png)。本轮不重复百终端 60 秒 CPU/RSS、原生系统对话框或最小化验收，其他物理电脑验收状态保持不变。

## 终端状态与实时收发监控

2026-11-03 将原“运行与报告”改为“终端监控”，启动后直接显示当前任务：顶部任务选择、停止、报告及累计指标，左侧为真实终端状态表，右侧为所选终端的收发列表和内联详情。终端支持号码/版本/状态筛选与每页 20 行；报文支持方向筛选与每页 30 行。默认跟随最新，点击历史条目固定详情，暂停只冻结显示。报文按任务与真实终端 ID 精确匹配，排除全局状态日志和参考 SSE；原始 Hex 保留分包边界，发送通过指定版本的 Rust codec 解码，接收复用执行端结构化数据。

`pnpm check`、前端单测 11 项、主题/界面浏览器 8 项、真实 HTTP/TCP/UDP 浏览器 5 项、生产性能浏览器 2 项均通过；`pnpm build` 和 macOS Tauri debug 构建通过，产物为 `target/debug/jt808-desktop`。界面用例覆盖 20 位号码、任务复用同一终端 ID 时的隔离、终端切换与迟到详情、实时更新/暂停/恢复、解析失败时保留原文、原文省略、详情淘汰，以及深浅主题和 390px 窄窗口。真实混合任务 50 TCP + 50 UDP 全部上线，在两种传输的终端中核对 `0x0200` 发送与 `0x8001` 接收的原文、消息体和完整号码；最终报告两种传输均 0 失败。双浏览器共享停止/下载、刷新恢复、配置往返、分包 `0x0704` 和失败断言追踪同步通过。

生产监控回归保留 2,000 条报文、100 个终端状态，实际渲染 30 条报文和 20 行终端，DOM 为 1,012；8 次快速增量合并为 3 次详情请求，最大在途 1，无完整任务/快照请求，切换 P95 32.6 ms。万条步骤回归渲染 50 行、1,044 DOM，首次切入 46.6 ms、切换 P95 33.0 ms。首次性能执行与原生编译及真实浏览器并行时超出延迟阈值，随后在无并行负载条件下完整重跑通过，未放宽原有阈值。详见 [性能记录](performance.md) 和 [监控原始结果](../artifacts/performance/terminal-monitor.json)。

截图：[真实混合终端监控](../artifacts/ui/live-mixed-transport.png)、[深色监控](../artifacts/ui/terminal-monitor-dark.png)、[浅色监控](../artifacts/ui/terminal-monitor-light.png)、[窄窗口监控](../artifacts/ui/terminal-monitor-narrow.png)；运行报告：[TCP/UDP 混合报告](../artifacts/reports/web-mixed-transport.json)。本轮只验证共享 UI、自己的测试端点与构建，不重复原生系统文件对话框、最小化及 60 秒 CPU/RSS 采样；其他物理电脑访问验收仍待执行。

## Linux 与 HTTPS

在 rust:1.99-bookworm Linux aarch64 容器内 cargo build -p jt808-web --locked 通过，源码只读，输出隔离；运行该二进制提供静态工作台。无 Java/Tauri 前提。

用仓库 Nginx 示例派生本地配置，在独立容器网络代理 Linux Web。nginx -t 通过；一次性自签名证书下，Python HTTPS 客户端验证静态页、未登录 401、登录、Secure/HttpOnly/SameSite cookie、受保护能力和即时 SSE 快照，全部通过。[HTTPS 证据](../artifacts/https/summary.json)，复现 scripts/verify-https.py。只在测试证书下跳过信任检查，正式部署用有效证书。

[web.md](web.md) 包含 Docker、systemd、Nginx、数据目录、Origin、升级说明。systemd 示例未在真正 systemd 主机安装；Linux 构建、退出和代理路径分别验证。其他物理电脑访问未执行，不能用容器或同机双浏览器替代。

## 实际 Java

用户现有 HTTP 8888、TCP 3927、UDP 3721。66 个用例：46 equal、16 unsupported，4 个本地拒绝的 2011 不适用消息显示 different，无 referenceFailed。[完整证据](../artifacts/xtream) 和 [限制说明](integrations/xtream-codec.md) 保留每条路径。

TCP/UDP 各三版 1 个终端运行 3 秒，均 passed，各 18 成功操作、9 确认位置点、0 失败/超时。没有修改、自动启动或停止 Java 服务。默认通用构建的成功不依赖该服务。

## 交付边界

另一台物理电脑验收任务 10.12 保持未完成；11.6 需等全部实施任务有证据后才可勾选。需求映射见 [requirements-verification.md](requirements-verification.md)。当前不归档。
