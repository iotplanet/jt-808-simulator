# 参与贡献

欢迎提交问题、使用反馈、文档改进和代码贡献。首次参与可先阅读 [README](README.md)、[工程协作说明](AGENTS.md) 和 [验证入口](tests/README.md)。

## 问题与变更

提交问题时请说明应用版本、操作系统、Web / Desktop / CLI 入口、预期行为和最小复现步骤。协议问题尽量提供脱敏后的版本上下文、报文 Hex 和实际结果；不要附带真实账号、鉴权码、终端号码、位置轨迹、数据库或部署凭据。

较大的功能或公共格式调整，建议先讨论范围和兼容性，再维护相应 OpenSpec 设计、规格与任务。局部修复和文案调整无需新建提案。

## 分支与合并

`main` 是默认开发主干，保持可发布，可能包含尚未发行的功能。复现已发布版本的问题时，请检出对应的版本标签。

- 从 `main` 创建短期分支，按用途命名，如 `feat/track-replay`、`fix/udp-reconnect`、`perf/packet-persistence`。其他常用前缀有 `refactor/`、`docs/`、`test/`、`chore/` 和 `ci/`。
- Pull Request 默认提交到 `main`，说明具体问题、修改后的行为、验证方法及尚未验证的范围。合并前确认 CI 通过，合并后可删除短期分支。
- 需要为旧版本单独发布补丁时，先与维护者确认目标分支，参见 [发行分支与标签](docs/development/release.md#发行分支与标签)。

## 开发与验证

工具链版本见 `rust-toolchain.toml`、`mise.toml` 和各包清单。依赖或公共格式没有变化时，不顺带更新锁文件或重写已有迁移。

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm --filter @jt808/workbench test
git diff --check
```

Rust 改动按涉及的 crate 运行测试；跨协议、客户端、宿主或持久化的变更需覆盖相应边界。根目录 `cargo test` 的默认成员仅为 CLI，不代表全仓回归。完整命令及浏览器准备见 [验证说明](docs/validation/verification.md)。

测试优先使用本项目 mock、回环地址、临时端口和独立数据目录。不得直接修改正在运行的长期任务及其数据库。构建、浏览器、原生窗口和实时时钟长跑的验证结果需分别说明。

界面文案同时维护简体中文、台湾繁体、香港繁体和英文；术语、原始数据及编辑状态的边界见 [国际化说明](docs/development/i18n.md)。

## 维护文档站

[文档导航](docs/README.md) 也供直接浏览仓库的读者使用。文档站使用 VitePress 和 Teek，独立安装依赖，不参与模拟器打包。在仓库根目录执行以下命令。

```sh
pnpm --dir docs install --frozen-lockfile
pnpm --dir docs dev
```

开发地址使用 `/jt-808-simulator/` 子路径。提交前执行 `pnpm --dir docs build`，可用 `pnpm --dir docs preview` 预览构建结果。

每个一级目录有独立的侧栏。「全部文档」的侧栏链接到各栏目的第一篇文章。

- 新增页面时放入对应的英文目录，在 Markdown 顶部用 `sidebarSort: 10` 等数字设置栏目内的顺序。侧栏优先读取 frontmatter 的 `title`，未设置时使用首个一级标题。调整排序后重启开发服务。
- 长栏目用[导航配置](docs/.vitepress/config.mts)中的 `groupStarts` 标记每组的起始页。新增组内文章只需设置排序。新增一级目录时同步更新 `sections` 和顶部导航。
- 文内优先使用指向原文件的相对链接，构建时会将跳出文档目录的源码和示例链接转换为 GitHub 地址。

首次部署在仓库 Settings → Pages → Build and deployment → Source 选择 GitHub Actions。[Documentation 工作流](.github/workflows/docs.yml) 在相关 PR 中只构建，在 `main` 更新文档、共用图标、消息手册使用的 `examples/fixtures/message-matrix.json` 或工作流时发布到 GitHub Pages，也可以在 `main` 手动运行。只上传 `docs/.vitepress/dist/`。

## 贡献来源与许可

贡献默认按本仓库的 [Apache-2.0 许可证](LICENSE) 提交。请只提交自己有权分发的内容；引用第三方代码、素材或数据时，记录来源，保留原有版权、许可证及适用的 NOTICE，并说明修改范围。

本项目在开源前的开发过程中广泛使用 [OpenAI Codex](https://developers.openai.com/codex/) 辅助代码生成与迭代。项目由 `hylexus` 发起和维护，维护者主导需求定义、设计取舍、交互反馈与功能验收。

欢迎使用 AI 编程工具参与贡献。贡献者仍需阅读、理解并验证提交内容，检查第三方来源及许可证；生成工具不能替代代码审查、协议验证或许可核对。

新增或升级依赖时，同步锁文件并更新 [第三方组件清单](THIRD_PARTY_NOTICES.md)。分发安装包、容器或已构建 Web 资源时，还需核对实际产物的许可材料，步骤见 [开源与分发](docs/development/open-source.md)。

安全问题的反馈方式见 [安全说明](SECURITY.md)。
