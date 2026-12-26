# Proposal

## Why

公开发行前需要降低误操作带来的连接压力。目前新项目默认启动百台终端，宿主允许上万台，CLI 还能通过参数提高上限。

## What Changes

- **BREAKING** 官方包与默认构建限制 CLI 单次运行、Web 和 Desktop 单个宿主各最多 100 台。运行参数只能收紧额度。
- 新建项目默认仅包含三个协议版本各一台终端。已存配置、历史和导入导出继续可用。
- 对超额预检、启动及恢复给出容量诊断。保留授权环境中显式源码构建的大规模测试能力。

## Capabilities

### New Capabilities

- `terminal-execution-limits` 统一发行容量、执行检查、配置兼容与初始项目行为。

### Modified Capabilities

无。

## Impact

影响 Rust 宿主、CLI、Web、Desktop、共享工作台、发行验证和文档。无需迁移数据库或修改协议报文。
