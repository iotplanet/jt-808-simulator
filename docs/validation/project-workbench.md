---
sidebarSort: 40
---

# 项目工作台验证

> 下方历史执行记录中的参考集成属于当时版本；2026-11-12 起产品已移除专用集成。自动化入口使用当前通用客户端命令。

本页记录账号/项目版本的验证范围和可复现入口。详细测试文件与需求映射见 [需求与验证](requirements-verification.md)，长跑方法见 [实时时钟长跑](../operations/project-soak.md)。

## 自动化入口

```sh
cargo test -p jt808-host --lib --locked
cargo test -p jt808-host --test contract --test project_process --locked
cargo test -p jt808-web --test service --locked
cargo test -p jt808-web --test accounts_maintenance --locked
pnpm check
pnpm --filter @jt808/workbench test
```

项目浏览器用例使用独立工作区、账号和本项目 TCP/UDP mock：

```sh
cargo build -p jt808-web -p jt808-cli --locked
cargo build -p jt808-scenario --example mock_platform --locked
pnpm build
pnpm exec playwright install chromium
pnpm exec playwright test -c playwright.projects.config.ts
```

可用 `JT808_CHROME` 指定已安装浏览器的可执行文件路径；未指定时使用 Playwright Chromium。当前配置收集 `tests/projects/`，旧共享工作区用例的兼容边界见 [tests/README.md](../../tests/README.md)。

## 覆盖范围

| 范围 | 测试入口与关注点 |
| --- | --- |
| 账号和会话 | `accounts`、`native_host`、`project_events` 及 Web service：用户归属、改密撤销、会话代次、迟到响应和私有游标 |
| 项目修订及控制 | `project_runs`、`project_exchange`：冻结配置、请求幂等、原子预检、跨项目号段预留、独立/成组启停 |
| 报文与场景 | `packet_journal`、`project_host`、项目浏览器用例：任务/终端隔离、迟到详情、暂停显示、精确资源与号段往返 |
| 历史与资源 | 历史分页、旧数据投影、异常及指标保留、按需读取正文、累计统计不因清理归零 |
| 进程与恢复 | `process_crash_tests`、`project_process`、Web process：接受/停止/报告发布边界、SIGKILL、恢复链和旧请求结果 |
| 维护 | `backup`、`legacy_migration`、`accounts_maintenance`：在线快照、事务发布、归属及文件边界，见 [维护记录](project-maintenance.md) |
| 界面 | 项目树、多标签、分组行内编辑、草稿隔离、混合三版百终端、隐藏页停止轮询、滚动及焦点 |

故障子进程 helper 在普通测试发现中标为 ignored，由父测试显式启动。手动密码哈希性能校准同样不属于日常功能回归。

## 历史执行记录（2026-11-05）

2026-11-05，macOS arm64、Rust debug 构建：

- 启用 xtream 的宿主单元回归 64 项通过；手动校准和子进程 helper 共 2 项忽略。
- 宿主契约 4 项、独立进程恢复 1 项、Web service 5 项通过。
- 共享前端 27 项单测和 `pnpm check` 通过。
- Web 生产构建、Desktop debug app 构建及 ad hoc 签名校验通过。
- 浏览器配置发现 25 项用例，仅完成用例发现；该次验证未覆盖浏览器交互、布局或点击延迟。

此前项目版本已执行浏览器及原生文件导入/导出、多账号隔离、双项目并行、最小化运行与最终报告核对。原始截图、运行身份和进程细节属于独立验收产物；这些历史结果不代替后续 UI 修改的回归。

## 通用客户端收拢验证（2026-11-12）

macOS 本机、Rust debug 构建，使用隔离数据目录、本项目 TCP/UDP mock 与已安装的 Chrome。移除专用集成后，旧项目的参考字段按兼容输入忽略，报文工作台保持离线，终端监控通过 `runInteract` 展示本次关联应答。

- `cargo test --workspace --exclude jt808-desktop --locked --offline`：303 项通过、4 项忽略。新增交互回归覆盖成功应答、业务拒绝及原始应答保留、超时、无须应答消息、原始发送、停止取消、跨用户拒绝与并发预算。
- `pnpm --filter @jt808/workbench test`：131 项通过，包含迟到结果隔离、切页保留、防重复发送及缓存边界；`pnpm check` 通过。
- 项目浏览器回归中的 4 项相关用例通过，覆盖配置与资源草稿、离线编解码、监控工具、实际发送与关联应答、切页保留、深浅主题；通用交互用例补充 800px 窄窗口断言后单独复跑通过。未执行全部浏览器用例。
- Web/Desktop 前端生产构建、CLI/Web 二进制构建及 `cargo check -p jt808-desktop --locked --offline` 通过；Rust 格式检查、相关 OpenSpec 严格校验及差异检查通过。

本轮未执行原生窗口交互或应用包验收，未连接外部平台，也未开展新的实时时钟长跑；这些范围不能由上述回归替代。原始日志与截图保存在忽略目录中。

## 性能及长期运行边界

旧实现启动时重复解码并索引已发布报文，且桌面初始化同步等待宿主恢复。回归通过触发器确认已索引封口记录不会再次尝试插入，未索引孤立文件仍被恢复；原生初始化异步执行，等待者取消不取消共享初始化。

终端切换期间的清理索引和重复汇总问题见 [专项性能记录](terminal-switch-performance.md)。页面采用终端/报文分页、按需正文和序列轮询；构建通过不等于原生 UI 延迟已实测。

持续运行的工具和短跑已经建立，至少 72 小时的最终资源曲线与需求复核仍未完成。每个实际实例的状态和运维记录在独立数据目录保存，不在仓库文档维护实时进度。跨物理电脑访问也仍需单独验收。
