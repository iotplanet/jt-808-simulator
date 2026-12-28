---
sidebarSort: 10
---

# 验证方法与结果边界

以下记录面向需要复核实现和历史测试的人。日常联调可以直接选择对应的操作指南。

| 我想确认 | 从哪里开始 |
| --- | --- |
| 一个报文的字节和字段是否符合预期 | [用发行版 CLI 离线对照](../protocol/comparison.md) |
| 平台有没有收到上报、有没有回复 | [核对一条位置上报](../workbench/observations.md#核对一条位置上报) |
| 运行是否成功、哪里出现超时 | [读懂运行报告](../workbench/reports.md) |
| 某项功能有哪些测试和未验证的边界 | [需求与验证证据](requirements-verification.md) · [验证文档约定](README.md) |

历史数据只适用于记录中的版本、平台和条件。构建、浏览器验证、原生交互和长期运行分别记录。

## 构建与单元/集成测试

需要 Rust stable、Node 26 和 pnpm 12。`mise.toml` 指定 Node 大版本；依赖准备完成后可追加 `--offline` 使用本机 Cargo 缓存。

```sh
cargo test -p jt808-protocol -p jt808-client -p jt808-scenario -p jt808-testkit -p jt808-cli -p jt808-host -p jt808-web --locked
cargo fmt --all --check
cargo clippy -p jt808-host -p jt808-web --all-targets --locked -- -D warnings
pnpm check
pnpm --filter @jt808/workbench test
pnpm build
```

固定协议样本及独立预期见 [消息矩阵](../protocol/messages.md) 和 [固定样本](../protocol/fixtures.md)。协议测试覆盖三版字段、转义、校验、分包、错误输入及未知数据保留；客户端/场景测试使用独立本机端点覆盖 TCP/UDP、应答关联、重试重连、周期背压和停止回收。

项目宿主测试覆盖归属、会话、修订冻结、号码预留、幂等控制、私有事件、历史分页、容量边界及持久化。真实进程测试在隔离临时目录启动子进程并在确定性边界终止，验证接受、停止、报告发布和恢复语义。相关入口和最近执行结果见 [项目工作台验证](project-workbench.md)。

## 浏览器与原生 Desktop

```sh
cargo build -p jt808-web -p jt808-cli --locked
cargo build -p jt808-scenario --example mock_platform --locked
pnpm build
pnpm exec playwright install chromium
pnpm exec playwright test -c playwright.projects.config.ts
pnpm exec playwright test -c playwright.performance.config.ts
pnpm --filter @jt808/desktop tauri build --debug --bundles app
```

浏览器默认使用 Playwright Chromium；如需已有浏览器，可通过 `JT808_CHROME` 指定可执行文件路径。测试启动项目自己的 HTTP/TCP/UDP 端点和独立工作区。当前配置及旧 API 用例的范围见 [tests/README.md](../../tests/README.md)。

浏览器验证包含多账号、项目树、多标签、草稿隔离、混合三版百终端、配置往返、固定/跟随报文、迟到详情隔离、分页及滚动。Web/Desktop 共用前端，但浏览器通过不能代替原生文件对话框、IPC、最小化运行和系统窗口验收；打包或签名通过也不能代替原生交互验收。

HTTP 非安全上下文需要覆盖请求 ID 在缺少 `crypto.randomUUID` 时的生成和重试。曾使用本机的局域网地址验证该路径，但这不等同于另一台物理电脑访问。跨物理电脑的注册登录、刷新重附着、停止、报告下载和编解码仍需独立验收。

## 负载与独立参考

CLI 负载验证使用 `scripts/verify-load.py`、`scripts/verify-mixed-transport.py` 及公共配置。如需复现，参阅[批量运行验证](load-testing.md)。

::: details 历史结果 · 三版百终端 60 秒试验

| 场景 | 终端数 | 成功操作 | 确认位置点 | 失败 / 超时 |
| --- | ---: | ---: | ---: | ---: |
| TCP 普通位置 | 100 | 6,400 | 6,000 | 0 / 0 |
| UDP 普通位置 | 100 | 6,400 | 6,000 | 0 / 0 |
| TCP 批量分包 | 100 | 6,400 | 43,800 | 0 / 0 |
| UDP 批量分包 | 100 | 6,400 | 43,800 | 0 / 0 |
| 同任务 50 TCP + 50 UDP | 100 | 6,400 | 6,000 | 0 / 0 |

:::

本项目 mock 与客户端使用同一 Rust codec，适合交互和资源回归，不构成独立协议真值。独立协议验证使用有来源的固定样本或其他实现导出的已知报文，保留原始输入、期望和逐项差异；方法见 [比较](../protocol/comparison.md)。目标地址由运行参数提供，仓库不记录实际部署信息。

性能计时、CPU/RSS 口径及旧版受控结果见 [性能方法](performance.md)，当前索引优化见 [终端切换性能](terminal-switch-performance.md)。短跑、平均 CPU、某次 RSS 或构建成功都不能代替至少 72 小时的资源曲线和最终复核。长跑方法见 [实时时钟长跑](project-soak.md)，实例状态保存在对应输出目录。

## 验收状态

需求映射见 [需求与验证证据](requirements-verification.md)，计划状态见 OpenSpec 的 [基础变更](../../openspec/changes/build-generic-jt808-simulator/tasks.md) 与 [项目管理变更](../../openspec/changes/add-project-terminal-manager/tasks.md)。跨物理电脑访问、长期资源曲线和最终核查的未完成项保持待验收；历史结果不自动勾选新版本任务。
