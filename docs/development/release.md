---
sidebarSort: 30
---

# 多平台发行

## 发行分支与标签

候选版和正式版通常从 `main` 上通过验收的提交打标签。打标签前核对提交哈希与验收记录，避免把验收后合入的改动带入发行包。已公开发布的标签保持不变，后续修正使用新版本号和新标签。

只有旧版本需要独立维护时，才从该系列最近的正式版标签创建 `release/x.y` 分支。例如，`main` 已开始开发 0.2.0 时，可从 `v0.1.0` 创建 `release/0.1`，在该分支验证并发布 `v0.1.1`。后续补丁沿用该分支，适用于主干的修复同步到 `main`。

## 1. 确定版本和打包范围

源码中的版本由根目录 Cargo.toml 控制。使用 Rust stable、Node 26、pnpm 12 和 Python 3.11+。每次准备候选版或正式版时，在仓库根目录同步版本、更新 [更新日志](../../CHANGELOG.md) 并核对变更。

```sh
python3 scripts/version.py --set 0.1.0-rc.1
python3 scripts/version.py --tag v0.1.0-rc.1
python3 -m unittest discover -s scripts -p test_release.py
```

脚本更新 Cargo 工作区、本地包锁定项、前端各包、Tauri 和清单摘要。外部依赖有变化时先重新生成并复核 [第三方声明](open-source.md)。正式版使用 `0.1.0` 和 `v0.1.0`，重新构建并验收。不要仅重命名候选包。

| 系统 | 架构 | Desktop | CLI 和 Web |
| --- | --- | --- | --- |
| macOS | arm64、x64 | 每种架构单独 DMG，临时签名，未公证 | TAR.GZ |
| Windows | arm64、x64 | NSIS 安装程序、绿色 ZIP，均无商业代码签名 | ZIP |
| Linux | arm64、x64 | DEB | TAR.GZ |

发行文件名采用 `jt808-simulator-产品-版本-系统-架构` 加格式后缀。Windows Desktop 用 `-portable.zip` 和 `-setup.exe` 区分。压缩包根目录固定为 `jt808-simulator-desktop/`、`jt808-simulator-cli/` 或 `jt808-simulator-web/`，所有 ZIP 和 TAR.GZ 包内路径都不得包含空白。安装与工作区迁移见 [安装说明](../guide/installation.md)。

## 2. 构建与自动化

本机需要安装对应平台的 Tauri 构建依赖。默认在当前架构的干净工作区构建，使用默认 Cargo target 目录。构建脚本按平台选择安装格式，并将 Rust 诊断中的本机源码路径映射到固定目录。在 Windows 使用 `python` 调用 Python 脚本。

```sh
pnpm install --frozen-lockfile
python3 scripts/build-release.py
python3 scripts/release.py package --out artifacts/release/local
python3 scripts/smoke-release.py artifacts/release/local
```

官方构建固定为 100 台终端。构建脚本为三个入口设置编译期检查，混入大规模测试特性会导致构建失败。解包后会用 CLI 离线预检混合百台配置和 101 台超额配置，并检查 CLI 与 Web 均拒绝上调额度。发布前请确认所有制品来自通过检查的同一提交，移除先前不含限制的候选包。

仅在自有或明确授权的隔离测试环境中，维护者可从源码显式选择 `jt808-host/large-scale` 构建特性，保留最多 10000 台的测试能力。默认构建、官方包和仓库内的默认容器构建均不启用此特性。自建版本也应从少量终端开始评估目标容量、流量和存储成本。

在 Mac 上交叉编译另一个 Mac 架构时，先用 rustup 添加对应 target，给构建、打包、冒烟测试三个 Python 脚本都传入相同的 `--target x86_64-apple-darwin` 或 `--target aarch64-apple-darwin`，并使用不同的输出目录。执行 Intel 构建需要 Intel Mac 或可用的 Rosetta。交叉编译不替代原生验收。

发行图标使用「藏帧」。修改 [app.svg](../../apps/desktop/src-tauri/icons/app.svg) 后，在仓库根目录执行 `python3 scripts/generate-icon.py`，同步生成系统图标以及 Web 和 Desktop 入口的 `app.svg`、`app-7e.svg`。保留同级的 `digits` 和 `delimiter` 图层，生成脚本移除前者后得到「关于」中显示的 `7E`。两轮[设计原稿](../brand/README.md)仅供查阅。

账号菜单的「关于」页面可查看、搜索和下载随包许可。

- [CI](../../.github/workflows/ci.yml) 在推送到 `main`、创建或重新打开 PR、向已有 PR 推送提交时检查版本、打包脚本、类型和格式，并运行测试。同一 PR 的新一轮 CI 会取消该 PR 尚未完成的上一轮 CI。主干和发行构建的 CI 各自独立运行。
- [Build distributions](../../.github/workflows/release.yml) 手动触发时可选单个平台或 all，仅上传验收产物到 Actions。向发布仓库推送 `v*` 标签后，校验标签与源码版本，在六组独立环境编译、解压验证，复核各平台校验清单并汇总 20 个发行文件（Desktop 8 个、CLI 和 Web 各 6 个），另附 SHA256SUMS 和下载表，最后创建草稿。候选标签生成预发布草稿。请使用干净构建目录，避免带入其他版本的产物。
- [Verify Docker images](../../.github/workflows/verify-docker.yml) 可手动构建两个原生架构的镜像并验证能力查询、首页、初始化接口和容器重建后的数据卷。用 `python3 scripts/smoke-container.py jt808-simulator-web:local` 可在本机执行相同检查。首版暂不上传镜像压缩包或推送 GHCR，Compose 默认使用本机自建镜像。

CI 和原生构建默认按系统、架构复用 pnpm 包内容和索引。Cargo 下载缓存和第三方编译结果还按测试、发行用途隔离。首次构建或工具链变化后可能需要重新下载和编译。展开 `setup-build` 步骤可查看两类缓存的命中情况。每次构建仍会安装锁定依赖、编译工作区代码并执行原有检查。

如需排查缓存问题，可手动运行 Build distributions 并勾选 `no_cache`。本次前置 CI 和所选平台都跳过这两类缓存的读取与写入，已有缓存保留。`no_cache` 和 `strict_native` 可独立使用。

原生验收会只读挂载 DMG、用 7-Zip 解开 NSIS、用 dpkg-deb 解开 DEB。Windows 安装器采用 zlib 压缩，单独检查插件和安装器声明。私有仓库调试时默认列出待复核动态库。公开前手动选择 `all` 并勾选 `strict_native`，按公开仓库的标准验收。公开仓库始终启用严格检查。本地可给 `smoke-release.py` 添加 `--strict-native`。按 [原生库复核](../../scripts/licenses/README.md#原生库复核) 处理差异，再重跑对应平台。

Linux Desktop 使用 Ubuntu 22.04 构建，Web 镜像基于 Debian 12。手动运行工作流前请确认默认分支已经包含相应工作流。下载 Actions 制品时先解开外层归档，再对原始发行文件执行校验。

## 3. 正式发布前验收

1. 检查 [开源与分发](open-source.md) 中的历史、隐私和许可项。源码清单和随附的 LICENSES 是复核起点，仍需逐平台核对原生库、附带数据、许可全文和源码获取义务。确认安装包及容器没有私有工作区、凭据、开发日志和机器绝对路径。
2. 核对全部发行包名称和架构。Linux 用 `sha256sum -c SHA256SUMS`，macOS 用 `shasum -a 256 -c SHA256SUMS`，Windows 用 `Get-FileHash -Algorithm SHA256` 对照。校验文件仅用于检查完整性。
3. 在两种 Mac 上安装 DMG，核验签名和启动。Windows 两种架构分别验证安装与卸载、绿色版异目录启动、只读目录错误、缺失 WebView2 提示、移动和覆盖升级，以及两个独立副本的隔离。Linux 验证两种架构的 DEB 安装和启动。每个平台核验登录、文件对话框、运行停止、报告保存和退出重开。
4. 解压运行 CLI 的样本校验、混合号段预检和 Web 首页，验证本机注册、登录、工作区持久化与升级备份。分别检查两个容器架构的启动、数据卷重建和 HTTPS 反向代理。实测记录标明环境和覆盖范围。
5. 复核草稿内容与附件，核实访问权限、版本和已知限制后由维护者人工发布。检查两个容器架构的构建记录和各平台发行包下载链接，保留每次发行的校验文件。发布流程不部署或重启已有服务。
