# 当前浏览器验收入口

账号和项目工作台的主要验收入口为 `tests/projects/workbench.spec.ts`，终端监控工作区使用 `tests/projects/monitor-workspace.spec.ts`。运行历史的分页与详情抽屉在 `workbench.spec.ts` 中验证，包含万段分页、报告按需读取和下载、键盘打开、上下文保留及深浅主题 / 窄窗口。

协议实验室用例覆盖真实编解码、转义和分包字段映射、文档隔离、可调整分栏、迟到响应、支持矩阵和深浅主题及窄窗口。按执行端能力核对内置示例及三版编解码往返，验证按 ID 或名称搜索不会改写当前文档。监控和历史回看覆盖原始帧、协议版本、单次解码和返回选择，异常上下文另验证预览截断不影响副本。

监控用例覆盖分栏与底部工具窗、按需查询、首次切换的稳定布局、迟到响应隔离和终端草稿保留，以及长报文详情的单层滚动、模板与发送草稿分离、2011 模板限制、手动收发来源标记及历史保留。200 台终端的分页用例需在本机隔离环境使用 `cargo build -p jt808-web --features jt808-host/large-scale --locked` 构建测试宿主，默认构建限 100 台。分页用例核对已知总页数的省略页码和首尾跳转；布局同时核对深浅主题和窄窗口。

终端分页另验证运行摘要不加载全量终端与场景、单页最多 20 行、翻页保留所选终端、筛选及迟到页隔离，以及离开监控后停止摘要和终端页查询。万终端 mock 短测及浏览器操作计时的方法与限制见 [万终端监控性能](../docs/validation/large-terminal-monitor.md)，该短测不替代原生窗口验收及长期运行。

终端分组用例包含真实键盘的中间编辑，核对三版起止号码、名称和独立主机输入时的光标、选区、焦点与 DOM 节点连续性，并验证草稿保存；整段 `fill` 不替代此类输入回归。

主题色用例核对九宫格的鼠标与键盘选择、强调色即时生效、背景及业务语义色保留、恢复默认、刷新与登录前后保留、系统模式和窄窗口。前端单测另验证偏好延迟读取不覆盖新选择、本地存储不可用时的回退和会话内切换；原生窗口交互须单独验证。

四语国际化入口为 `tests/projects/localization.spec.ts`，覆盖设备语言及禁用存储、即时切换与刷新、四语日期分段键盘顺序和毫秒、编辑器节点 / 选区 / 撤销与未完成场景输入，以及公共场景、三版混合 TCP / UDP 运行、手动发送和历史报告。切换时核对运行 ID、控制 / 发送请求及订阅连续性，用户正文和精确大整数保持原样。四语深浅主题与 640 / 800 / 1000 / 1440px 布局在浏览器中核对，macOS 标题栏仅作 CSS 留白模拟，不能替代原生窗口验收。既有项目用例明确使用 `zh-CN`，四语资源及术语检查另由共享前端单测执行。

启动面板另覆盖四语、深浅主题、360 / 640 / 1440px 布局、主题色与减少动态效果设置。测试暂缓初始化响应以检查加载状态，确认语言和主题切换不重复发起初始化请求，放行后正常进入登录表单并聚焦用户名。

专项还覆盖语言菜单的键盘操作、差异编辑器的选区与导航、满屏编排与分栏宽度、长帮助，以及通知的超时、3 条活动提示 / 100 条历史上限和退出账号隔离。浏览器及截图产物写入被忽略的输出目录，原生窗口的语言入口和系统对话框需另行验证。

```sh
pnpm exec playwright test -c playwright.projects.config.ts tests/projects/localization.spec.ts
```

当前项目配置为 `playwright.projects.config.ts`；默认的 `playwright.config.ts`、真实交互的 `playwright.live.config.ts` 均执行同一套项目用例。`playwright.performance.config.ts` 从中选择百终端响应、草稿隔离、延迟报文和万段历史分页用例。测试使用生产前端、本项目 TCP/UDP mock 和独立工作区。

```sh
cargo build -p jt808-web -p jt808-cli --locked
cargo build -p jt808-scenario --example mock_platform --locked
pnpm build
pnpm exec playwright install chromium
pnpm exec playwright test -c playwright.projects.config.ts
```

默认使用 Playwright Chromium，也可通过 `JT808_CHROME` 指定已有浏览器的可执行文件路径。

`tests/ui`、`tests/live`、`tests/performance` 中的旧文件保留作上一版共享工作区的历史验证源码。它们调用已被账号/项目接口替代的共享密码及全局 task API，当前配置不会收集它们；不要直接指定旧文件执行，也不要把旧记录的性能数字作为当前版本结果。相关新语义由当前项目浏览器用例、宿主/传输单测及真实进程测试覆盖。旧的其他物理电脑待验收项仍保持未完成。

当前原始证据输出到被 Git 忽略的 `artifacts/validation` 和 `artifacts/ui`，可复核的执行记录放在 `docs/validation/project-workbench.md`。实时时钟长跑使用 `scripts/project-soak.py`，详见 `docs/validation/project-soak.md`。
