# 仓库协作说明

本文件适用于整个仓库。开始修改前先检查 `git status`，保留工作区已有改动；如子目录存在更具体的 `AGENTS.md`，同时遵循其约定。默认使用中文沟通和编写用户文档，代码标识及既有接口名称沿用项目风格。

## 分支与提交

- `main` 是默认开发主干，保持可发布，不设常驻 `develop`。开始前确认当前分支，已有对应任务分支时继续使用，避免混入其他任务的改动。
- 文案、局部样式和验证充分的小修复可直接在 `main` 上处理。新功能、较大重构、数据库迁移和探索性性能优化从 `main` 创建短期分支。有 OpenSpec 变更时优先复用其名称，如 `feat/limit-distribution-terminals`。
- 提交前检查暂存差异，只纳入本次任务的文件和改动块。用户要求“提交”时默认只做本地提交。推送、打标签和发布按用户明确授权的范围执行。
- 分支命名与合并见 [贡献说明](CONTRIBUTING.md#分支与合并)，旧版维护和标签规则见 [发行说明](docs/development/release.md#发行分支与标签)。

## 工程结构与依赖边界

- `crates/jt808-protocol`：JT/T 808 编解码、帧、字段及分包重组。
- `crates/jt808-client`：独立 TCP/UDP 终端、生命周期、请求关联及重连。
- `crates/jt808-scenario`：场景、变量、号段分配、预检及批量执行。
- `crates/jt808-testkit`：固定样本和独立参考比较契约，仅用于开发验证与离线对照。
- `crates/jt808-host`：共享账号、项目、运行、持久化及观测服务。
- `apps/cli`、`apps/web-server`、`apps/desktop/src-tauri`：CLI、Web 执行端及 Tauri 原生宿主。
- `packages/workbench`：Web/Desktop 共用的 React 工作台；`apps/web`、`apps/desktop` 负责入口与宿主适配。

模拟器面向任意兼容的 JT/T 808 服务端，仅通过标准 TCP/UDP 协议连接交互，不引入特定服务端的 HTTP/SSE 适配、运行时参考抽样或专用配置。共享前端不直接导入 Tauri API，业务规则和执行状态由 Rust 宿主统一维护。

## 协议、公共格式与持久化

- 同时保持 2011、2013、2019 及混合 TCP/UDP 的兼容性。2011/2013 不能仅凭相同的报文头区分，使用显式版本上下文；消息体按所选版本检查适用性。
- 号码、运行标识和随机种子按公共契约保留为字符串，保留前导零。涉及大整数的场景原文不得通过 JavaScript `Number` 或整份 `JSON.parse/stringify` 往返；编辑时复用现有文本与 AST 工具。
- 保留未知协议数据、原始字节、字段路径及错误分类。原始发送遵循输入字节，不自动修复用于测试的异常报文。
- 身份从宿主认证上下文取得；项目、运行、报文、资源、报告和订阅均校验归属。项目修订、公共资源版本及已接受运行的配置快照保持不可变。
- 新增 SQLite 结构使用后续版本迁移并保留现有升级备份流程，不重写已发布迁移。导入导出保持相对资源路径和完整内容，凭据及宿主绝对路径不进入公共文档。

格式和存储细节见 [公共格式](docs/protocol/formats.md)、[项目](docs/workbench/projects.md)、[存储](docs/operations/storage.md) 和 [迁移](docs/operations/migration.md)。

## 共享界面与性能

- Web/Desktop 使用同一套 UI。按钮、表单、页签、表格、抽屉等优先复用现有 HeroUI v3 组件和封装；通过主题 token、组件属性及必要布局适配，避免重复覆盖组件外观。
- JSON/Hex 编辑与只读详情复用 CodeMirror；前后对比复用共享差异组件。保持深色、浅色和系统主题、键盘操作及窄窗口可用。
- 终端、报文、场景和历史按需分页查询；完整正文仅在查看时加载。隐藏视图停止对应轮询，快速切换时隔离迟到响应并保留项目草稿。
- 高频快照、事件队列、缓存和文件保留均有边界。协议执行不等待浏览器或观测落盘；保留条数、丢弃数量与累计业务指标分别展示。

## 开发与验证

工具链以 [rust-toolchain.toml](rust-toolchain.toml)、[mise.toml](mise.toml) 和各包清单为准：Rust stable / edition 2024、Node 26、pnpm 12。使用 pnpm workspace，保留 `Cargo.lock` 和 `pnpm-lock.yaml`；仅在依赖发生变化时更新锁文件。

按改动范围选择检查。文档修改检查链接、表述和差异；代码修改执行相关包的类型检查和有意义的回归，跨层变更再扩展验证范围。Rust workspace 的默认成员只有 CLI，单独执行 `cargo test` 不等于全仓回归。

```sh
# 依赖已安装时可直接执行后续检查
pnpm install --frozen-lockfile
pnpm check
pnpm --filter @jt808/workbench test

# 根据改动选择相关 crate，完整回归可使用 --workspace
cargo test -p jt808-protocol -p jt808-client -p jt808-scenario --locked
cargo test -p jt808-host -p jt808-web --locked
cargo fmt --all --check

# 离线样本与通用入口
cargo test -p jt808-testkit --locked
cargo check -p jt808-cli -p jt808-web --no-default-features --locked

# 前端与原生应用构建按改动需要执行
pnpm build
pnpm --filter @jt808/desktop tauri build --debug --bundles app
git diff --check
```

依赖已缓存时可给 Cargo 命令追加 `--offline`。避免为解决局部检查问题引入无关的整库格式化或依赖升级。

当前项目浏览器入口为 `playwright.projects.config.ts`，运行准备见 [tests/README.md](tests/README.md)。`tests/ui`、`tests/live`、`tests/performance` 中的旧共享工作区文件不作为当前项目接口的回归入口。构建、静态渲染、内存 DOM、浏览器与原生窗口验证分别记录，未执行的验证明确说明；性能数据注明环境和测量口径。

## 测试数据与运行环境

- 优先使用本项目 mock、临时端口和隔离数据目录，仅清理测试创建的进程与数据。使用已有外部平台时遵循当前任务明确的目标与范围，不自行修改、重启或部署外部服务。
- 正在运行的长期任务及其数据目录保留独立；测试、迁移和性能试验使用新目录或一致备份副本，不直接操作活动数据库。
- `.local/`、`artifacts/`、日志、数据库及附属文件、截图、报告、会话和凭据均按 `.gitignore` 排除。示例使用回环地址、保留示例域名或占位符。
- 可复用测试源码、确定性夹具、公共示例、迁移和使用文档应提交；原始验收产物及临时脚本留在忽略目录中。

长跑和备份方法见 [实时时钟长跑](docs/validation/project-soak.md) 与 [备份、恢复及回退](docs/operations/backup.md)。

## 文档与 OpenSpec

新增或改写的 OpenSpec 内容使用中文，保留 `Requirement`、`Scenario`、`WHEN`、`THEN`、`SHALL` 等格式关键字，以及必要的协议和接口标识。

涉及行为或格式变化时检查相关 OpenSpec 变更，按任务范围维护设计、规格、任务及使用文档。用户指定 OpenSpec 工作流时，使用 `.agents/skills/` 中对应的技能；局部修复和文案调整无需自动创建新提案。

```sh
pnpm exec openspec list --json
pnpm exec openspec validate <change-name> --strict
```

文档描述可重复的操作、行为及边界，历史验证注明日期和适用版本。任务复选框只按实际完成状态更新；构建通过、短跑及可控时钟测试分别记录，不替代原生交互或规定时长的长跑验收。一次部署的账号、SSH 信息、机器路径和实时进度保存在忽略目录中。完整约定见 [验证文档说明](docs/validation/README.md)。
