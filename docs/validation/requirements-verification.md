---
sidebarSort: 20
---

# 需求到验证证据

> 历史记录：文中参考集成及对应构建命令属于当时版本；2026-11-12 起产品已移除专用集成。当前操作和检查以 README、项目文档及 tests/README.md 为准。

本页记录基础变更七组 spec 的历史验证映射，以及 2026-11-04 账号与项目版本的验证结果。表中状态对应记录时的实现，不代表后续修改已经重新验证。相同目录下的后续短文件名延续前一个完整路径；测试源码和确定性夹具保存在仓库，原始报告、截图及数据库属于被忽略的测试产物，需运行测试生成。验证方法和适用边界见 [verification.md](verification.md)。

## jt808-protocol

| Requirement | 证据 | 状态 |
| --- | --- | --- |
| 显式协议版本与报文头识别 | crates/jt808-protocol/tests/headers.rs | 已验证 |
| 首版消息覆盖与适用版本 | crates/jt808-protocol/tests/common_messages.rs；registration_messages.rs；position_messages.rs；parameter_messages.rs；equipment_messages.rs；examples/fixtures/message-matrix.json | 已验证 |
| 报文头与基础字段的无损表示 | crates/jt808-protocol/tests/public_types.rs；basic_fields.rs | 已验证 |
| 转义与帧完整性 | crates/jt808-protocol/tests/framing.rs | 已验证 |
| 位置数据与常见附加项 | crates/jt808-protocol/tests/position_messages.rs | 已验证 |
| 批量位置数据 | crates/jt808-protocol/tests/batch_locations.rs | 已验证 |
| 有界的协议分包与重组 | crates/jt808-protocol/tests/reassembly.rs | 已验证 |
| 字段跟踪与原始报文模式 | crates/jt808-protocol/tests/field_trace.rs；message_inspection.rs；crates/jt808-client/tests/transport.rs | 已验证 |

## terminal-simulation

| Requirement | 证据 | 状态 |
| --- | --- | --- |
| 独立的通用 TCP 与 UDP 终端 | crates/jt808-client/tests/transport.rs；terminal_lifecycle.rs | 已验证 |
| 流式接收与报文边界 | crates/jt808-client/tests/transport.rs | 已验证 |
| 可观察的终端生命周期 | crates/jt808-client/tests/terminal_lifecycle.rs；artifacts/xtream/tcp-interaction-report.json；udp-interaction-report.json | 已验证 |
| 请求与应答的精确关联 | crates/jt808-client/tests/request_correlation.rs | 已验证 |
| 有界重试与重连 | crates/jt808-client/tests/recovery.rs | 已验证 |
| 终端状态驱动的下发应答 | crates/jt808-client/tests/downlink.rs | 已验证 |
| 停止与资源回收 | crates/jt808-client/tests/recovery.rs；transport.rs | 已验证 |

## scenario-execution

| Requirement | 证据 | 状态 |
| --- | --- | --- |
| 可共享且版本化的场景格式 | crates/jt808-scenario/tests/public_formats.rs；scenario_preflight.rs；artifacts/cross-entry/summary.json | 已验证 |
| 独立变量与确定性输入 | crates/jt808-scenario/tests/position_generation.rs；scenario_execution.rs | 已验证 |
| 默认注册与周期上报场景 | crates/jt808-scenario/tests/builtin_scenarios.rs；artifacts/load/summary.json | 已验证 |
| 可配置的批量位置场景 | crates/jt808-scenario/tests/builtin_scenarios.rs；artifacts/load/summary.json | 已验证 |
| 有界执行与周期背压 | crates/jt808-scenario/tests/scenario_periodic.rs | 已验证 |
| 断言与运行报告 | crates/jt808-scenario/tests/scenario_execution.rs；apps/cli/tests/run_lifecycle.rs；tests/live/workbench.spec.ts | 已验证 |
| 执行端持有场景与重新附着 | crates/jt808-scenario/tests/scenario_control.rs；crates/jt808-host/tests/registry.rs；tests/live/workbench.spec.ts | 已验证 |

## cli-load-testing

| Requirement | 证据 | 状态 |
| --- | --- | --- |
| 独立 CLI 与公共配置 | apps/cli/tests/commands.rs；crates/jt808-scenario/tests/config_resolution.rs；artifacts/desktop/exported-profile.json | 已验证 |
| 按版本分组的号段与数量 | crates/jt808-scenario/tests/number_allocation.rs；apps/cli/tests/load_preflight.rs | 已验证 |
| 联网前的号码与场景校验 | apps/cli/tests/load_preflight.rs；crates/jt808-scenario/tests/scenario_preflight.rs | 已验证 |
| 批量独立交互与接入调度 | crates/jt808-scenario/tests/batch_execution.rs；artifacts/load/summary.json | 已验证 |
| 同任务 TCP/UDP 及分组目标覆盖 | apps/cli/tests/load_preflight.rs；crates/jt808-scenario/tests/batch_execution.rs；tests/live/workbench.spec.ts；artifacts/mixed-transport/summary.json | 已验证：50 TCP + 50 UDP 三版持续 60 秒，含取消和单目标故障隔离 |
| 吞吐与位置数据统计口径 | crates/jt808-client/tests/metrics.rs；artifacts/load/summary.json | 已验证 |
| 交互结果与延迟分布 | crates/jt808-client/tests/metrics.rs；terminal_lifecycle.rs；crates/jt808-scenario/tests/batch_execution.rs | 已验证 |
| 有界观测与参考对照采样 | crates/jt808-testkit/tests/comparison_dispatch.rs；artifacts/load/summary.json | 已验证 |
| 可机器读取的报告与退出状态 | apps/cli/tests/run_lifecycle.rs；artifacts/cross-entry/summary.json | 已验证 |

## codec-comparison

| Requirement | 证据 | 状态 |
| --- | --- | --- |
| 可选参考对象与依赖隔离 | crates/jt808-host/tests/reference.rs；apps/cli/tests/commands.rs；apps/web-server/tests/service.rs | 已验证 |
| 独立固定样本 | crates/jt808-testkit/tests/fixture_verification.rs；examples/fixtures | 已验证 |
| 双向编解码交叉验证 | crates/jt808-testkit/tests/comparison_contract.rs；artifacts/xtream/summary.json | 已验证 |
| 字节级与字段级比较 | crates/jt808-testkit/tests/lossless_differences.rs | 已验证 |
| 可解释的比较结果 | crates/jt808-testkit/tests/comparison_contract.rs；tests/ui/theme.spec.ts | 已验证 |
| 可选 xtream-codec 适配 | crates/xtream-adapter/tests/catalog.rs；http_reference.rs；artifacts/xtream/summary.json | 已验证 |
| 可选服务端观测 | crates/xtream-adapter/tests/observation.rs；apps/web-server/tests/service.rs | 已验证 |
| 按执行端接入参考对象 | apps/web-server/tests/service.rs；crates/jt808-host/tests/reference.rs | 已验证 |

## desktop-workbench

| Requirement | 证据 | 状态 |
| --- | --- | --- |
| 四个共享能力的工作区 | tests/live/workbench.spec.ts；artifacts/cross-entry/summary.json；artifacts/ui/native-light-terminals.png | 已验证 |
| 报文编辑与字段字节联动 | crates/jt808-host/tests/contract.rs；tests/live/workbench.spec.ts；artifacts/ui/live-dark-codec-fragmented.png | 已验证 |
| 可追踪的时间线与场景执行 | tests/live/workbench.spec.ts；apps/web-server/tests/service.rs | 已验证 |
| 中性黑灰与彩色强调的完整主题 | tests/ui/theme.spec.ts；artifacts/ui/redesign-dark-config.png；redesign-light-config.png；redesign-mobile-config.png | 已验证，2026-11-03 连续工作面、分层工具窗口、组内覆盖与窄屏导航 |
| 主题偏好与可读性 | packages/workbench/tests/theme.test.mjs；tests/ui/theme.spec.ts | 已验证 |
| 高频运行展示与有界历史 | artifacts/reports/desktop-hundred-terminal.json；artifacts/desktop/minimized-run.json；tests/live/workbench.spec.ts；tests/performance/workbench.spec.ts；crates/jt808-host/tests/registry.rs；docs/validation/performance.md | 已验证，含万条步骤有界 DOM、按需查询、百终端 60 秒及增量/游标恢复 |
| 统一 IDE 工作台布局 | packages/workbench/src/workbench.tsx；workspace-connections.tsx；ide.css；tests/ui/theme.spec.ts；tests/performance/workbench.spec.ts；artifacts/ui/app-plan-dark.png；app-plan-light.png；ide-large-history-dark.png | 已验证，Web/Desktop 共用固定连接工具栏、分组编辑表与底部工具窗口，含独立滚动、预检失效、资源草稿保留、键盘导航及矮窗口适配 |
| 共享界面与执行位置反馈 | packages/workbench/tests/contracts.test.mjs；apps/desktop/src-tauri/src/main.rs；artifacts/cross-entry/summary.json | 已验证 |
| 终端状态与实时收发一体监控 | packages/workbench/src/workspace-terminal-monitor.tsx；packages/workbench/tests/terminal-traffic.test.mjs；tests/ui/theme.spec.ts；tests/live/workbench.spec.ts；tests/performance/workbench.spec.ts；artifacts/ui/terminal-monitor-dark.png；terminal-monitor-light.png；artifacts/performance/terminal-monitor.json | 已验证，任务/终端隔离、状态分页、收发原文与解析、暂停/跟随、迟到请求与淘汰、2,000 条报文有界渲染 |
| 宿主适配的文件操作 | artifacts/desktop/exported-profile.json；crates/jt808-host/tests/registry.rs；tests/live/workbench.spec.ts | 已验证 |

## web-service

| Requirement | 证据 | 状态 |
| --- | --- | --- |
| 独立部署与服务器执行 | artifacts/https/summary.json；artifacts/cross-entry/web-report.json；docs/operations/web.md | Linux/HTTPS 与服务器执行已验；其他物理电脑待执行 |
| 共享密码与工作区 | apps/web-server/tests/service.rs；artifacts/https/summary.json | 历史版本已验证；现由账号与项目隔离替代 |
| 由服务器持有的任务生命周期 | apps/web-server/tests/service.rs；tests/live/workbench.spec.ts | 已验证 |
| 幂等任务控制 | crates/jt808-host/tests/registry.rs；packages/workbench/tests/task-intent.test.mjs；tests/live/workbench.spec.ts；artifacts/web-http/summary.json | 已验证，含局域网 HTTP 无 randomUUID 的启动/重试 |
| 活动任务之间的号码冲突检查 | crates/jt808-host/tests/registry.rs | 已验证，含混合任务逐组目标预留、冲突整体拒绝及释放 |
| 状态快照与 SSE 重连 | crates/jt808-host/tests/registry.rs；packages/workbench/tests/event-cursor.test.mjs | 已验证 |
| 服务器文件存储与可移植导入导出 | crates/jt808-host/tests/registry.rs；tests/live/workbench.spec.ts | 已验证 |
| 服务进程重启后的可解释恢复 | apps/web-server/tests/process.rs；crates/jt808-host/tests/registry.rs | 已验证 |
| 有界服务资源与浏览器观测隔离 | crates/jt808-host/tests/registry.rs；tests/live/workbench.spec.ts；artifacts/load/summary.json | 已验证 |
| 可选参考能力在服务器执行 | apps/web-server/tests/service.rs；crates/jt808-host/tests/reference.rs | 已验证 |

基础变更中的 10.12（跨物理电脑访问）和 11.6（最终交付核查）仍待完成。本页的需求映射不表示全部验收条件已满足。

## 账号与项目版本（2026-11-04）

本节记录 2026-11-04 的账号与项目版本验证。后续回归入口及带日期的执行记录见 [项目工作台验证](project-workbench.md)；跨物理电脑访问仍单独跟踪。

| 能力 | 验证依据 | 状态 |
| --- | --- | --- |
| 账号、项目归属、会话代次及订阅隔离 | host accounts/project/native/events 测试；Web service；13 项项目浏览器用例；原生双账号切换 | 已验证 |
| 项目树、修订/草稿、独立/成组控制 | tests/projects/workbench.spec.ts；Desktop 双项目百终端并行测试；持久化运行及意图记录 | 已验证 |
| 按项目/运行/终端查看收发与历史 | project-monitor；延迟选择/暂停/同号项目测试；万段历史 20 行分页；原生 Hex/解析截图 | 已验证 |
| 公共文件及原生文件能力 | 项目实际下载重导、CLI dry-run；原生 Open/Save 导出项目及百终端报告 | 已验证 |
| 崩溃、幂等、停止、迁移/备份恢复 | process_crash_tests；host/Web 独立进程测试；maintenance-drill.py | 已验证 |
| 持续运行工具和计划故障 | project-soak.py / project-soak-browser.mjs；实时时钟短跑及复查工具 | 短跑检查点已执行，72 小时最终复核待完成 |
| 至少 72 小时资源曲线与最终需求核查 | 独立长跑的 samples/events/报告，达到规定时长后复查 | 待完成实时时钟长跑及最终核查 |
