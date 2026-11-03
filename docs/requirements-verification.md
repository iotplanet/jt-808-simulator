# 需求到验证证据

本页逐条对应七组 spec 的 Requirement。相同目录下的后续短文件名延续前一个完整路径；原始用例、报告和截图保存于仓库。运行结果和人工协助范围见 [verification.md](verification.md)。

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
| 高频运行展示与有界历史 | artifacts/reports/desktop-hundred-terminal.json；artifacts/desktop/minimized-run.json；tests/live/workbench.spec.ts；tests/performance/workbench.spec.ts；crates/jt808-host/tests/registry.rs；docs/performance.md | 已验证，含万条步骤有界 DOM、按需查询、百终端 60 秒及增量/游标恢复 |
| 统一 IDE 工作台布局 | packages/workbench/src/workbench.tsx；workspace-connections.tsx；ide.css；tests/ui/theme.spec.ts；tests/performance/workbench.spec.ts；artifacts/ui/app-plan-dark.png；app-plan-light.png；ide-large-history-dark.png | 已验证，Web/Desktop 共用固定连接工具栏、分组编辑表与底部工具窗口，含独立滚动、预检失效、资源草稿保留、键盘导航及矮窗口适配 |
| 共享界面与执行位置反馈 | packages/workbench/tests/contracts.test.mjs；apps/desktop/src-tauri/src/main.rs；artifacts/cross-entry/summary.json | 已验证 |
| 终端状态与实时收发一体监控 | packages/workbench/src/workspace-terminal-monitor.tsx；packages/workbench/tests/terminal-traffic.test.mjs；tests/ui/theme.spec.ts；tests/live/workbench.spec.ts；tests/performance/workbench.spec.ts；artifacts/ui/terminal-monitor-dark.png；terminal-monitor-light.png；artifacts/performance/terminal-monitor.json | 已验证，任务/终端隔离、状态分页、收发原文与解析、暂停/跟随、迟到请求与淘汰、2,000 条报文有界渲染 |
| 宿主适配的文件操作 | artifacts/desktop/exported-profile.json；crates/jt808-host/tests/registry.rs；tests/live/workbench.spec.ts | 已验证 |

## web-service

| Requirement | 证据 | 状态 |
| --- | --- | --- |
| 独立部署与服务器执行 | artifacts/https/summary.json；artifacts/cross-entry/web-report.json；docs/web.md | Linux/HTTPS 与服务器执行已验；其他物理电脑待执行 |
| 共享密码与工作区 | apps/web-server/tests/service.rs；artifacts/https/summary.json | 已验证 |
| 由服务器持有的任务生命周期 | apps/web-server/tests/service.rs；tests/live/workbench.spec.ts | 已验证 |
| 幂等任务控制 | crates/jt808-host/tests/registry.rs；packages/workbench/tests/task-intent.test.mjs；tests/live/workbench.spec.ts；artifacts/web-http/summary.json | 已验证，含局域网 HTTP 无 randomUUID 的启动/重试 |
| 活动任务之间的号码冲突检查 | crates/jt808-host/tests/registry.rs | 已验证，含混合任务逐组目标预留、冲突整体拒绝及释放 |
| 状态快照与 SSE 重连 | crates/jt808-host/tests/registry.rs；packages/workbench/tests/event-cursor.test.mjs | 已验证 |
| 服务器文件存储与可移植导入导出 | crates/jt808-host/tests/registry.rs；tests/live/workbench.spec.ts | 已验证 |
| 服务进程重启后的可解释恢复 | apps/web-server/tests/process.rs；crates/jt808-host/tests/registry.rs | 已验证 |
| 有界服务资源与浏览器观测隔离 | crates/jt808-host/tests/registry.rs；tests/live/workbench.spec.ts；artifacts/load/summary.json | 已验证 |
| 可选参考能力在服务器执行 | apps/web-server/tests/service.rs；crates/jt808-host/tests/reference.rs | 已验证 |

最终任务 11.6 仍未勾选：10.12 的其他物理电脑验收尚无证据，用户当前没有其他电脑。不得把本页已建立映射当成全部交付完成。
