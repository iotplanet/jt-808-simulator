---
sidebarSort: 40
---

# 开源与分发

## 项目许可

[JT808 Simulator](https://github.com/iotplanet/jt-808-simulator) 是 IoTPlanet 的开源项目，按 [Apache License 2.0](../../LICENSE) 发布。项目及第三方声明见 [NOTICE](../../NOTICE)。该许可证允许在遵守其条款的前提下使用、修改和分发，也包含明确的专利授权及终止条款。许可授权限于维护者和贡献者有权授予的权利。第三方组件保留其自己的许可证，不因根目录的许可声明而改换许可。

项目发起者、开发方式与贡献来源见 [贡献说明](../../CONTRIBUTING.md)。AI 生成内容能否获得著作权保护，以及保护范围，取决于具体的人类创作贡献和适用法律。维护者署名或附上开源许可证本身不能替代这一认定，也不能为依法不受著作权保护的内容创设著作权。

Cargo 成员继承工作区的 `license = "Apache-2.0"`，前端各包声明相同的 SPDX 标识。`publish = false` 和 `private: true` 继续保留：它们限制误发布到包注册表，不限制公开源码仓库。

固定协议样本的字段布局与人工核对来源见 [样本说明](../protocol/fixtures.md) 和 [消息矩阵](../protocol/messages.md)。仓库不附带 JT/T 808 标准全文、付费文档或外部服务端实现；引用协议名称及通过已有测试不表示官方认证。

随源码附带的 `.agents/skills/openspec-*/SKILL.md` 为 OpenSpec 工作流模板，保留文件中声明的 MIT 许可及上游版权，完整条款见 [OpenSpec MIT 许可](../../LICENSES/OpenSpec-MIT.txt)。它们属于第三方内容，不纳入本项目自有内容的 Apache-2.0 声明。

## 使用风险与责任边界

本项目用于 JT/T 808 协议开发、调试、互操作验证和经授权的性能测试。用户应遵守适用法律，仅连接自己拥有或已获明确授权的目标，不得用于未经授权的访问、攻击或干扰。维护者不为针对未授权目标的攻击、干扰或规避防护提供协助。

测试对象归用户所有或已获授权，并不表示测试没有风险。批量连接、持续发送、重试、重连、异常报文和长期运行可能导致模拟器、目标服务及其依赖资源过载，造成服务崩溃、业务中断、数据损坏或丢失、网络拥塞和额外费用，也可能影响同一环境中的其他业务。

用户负责确认目标地址、授权范围和环境容量，自行设置并核对终端数量、发送频率、消息内容、重试策略和运行时长，做好必要的数据备份、隔离、监控及停止安排。用户自行决定是否运行测试，并承担使用本工具产生的风险与后果。示例配置、预检通过、历史测试结果或本工具的资源上限，均不构成目标服务能够安全承受测试负载的保证；具体参数和执行方法见 [批量终端与统计](../workbench/load-testing.md)。

本软件按“现状”提供，不保证无缺陷、持续可用或适用于特定目的。在适用法律允许的范围内，维护者和贡献者不对因使用或无法使用本软件而产生的直接、间接、附带或后果性损失承担责任，包括服务故障、业务中断、数据损坏或丢失、利润损失及额外费用。依法不得排除或限制的责任，以及另行书面约定承担的责任，不受本说明排除或限制。

本节说明项目用途、使用风险和责任边界，不修改 Apache-2.0 许可证，也不增加额外的许可授权条件。不提供担保及责任限制以 [LICENSE](../../LICENSE) 第 7、8 条和适用法律为准。

## 图标与字体

当前资源按以下来源管理。图标库的许可证允许在满足其条款时使用、修改和分发，与本项目采用 Apache-2.0 相容；第三方内容继续保留原许可。

| 资源 | 实际来源 | 许可及处理 |
| --- | --- | --- |
| 应用图标与设计原稿 | [「藏帧」图标](../../apps/desktop/src-tauri/icons/app.svg)及[设计原稿](../brand/README.md)，由[生成脚本](../../scripts/generate-icon.py) 从正式图标生成各平台资源 | 按本项目许可发布，未引入外部图片素材 |
| 工作台功能图标 | `lucide-react` 1.66.0 | ISC；其中部分图标继承 Feather 的 MIT 声明，完整保留在 [Lucide / Feather 许可](../../LICENSES/Lucide-ISC-Feather-MIT.txt) |
| 组件内置图标及样式 | `@heroui/react`、`@heroui/styles` 3.2.7 | 按包内 Apache-2.0 声明，完整文本及 `Copyright 2025 NextUI Inc.` 见 [HeroUI 许可](../../LICENSES/HeroUI-Apache-2.0.txt) |
| React Aria 基础组件 | `react-aria-components` 1.22.1、`react-aria` 3.53.1 | Apache-2.0，完整文本及 `Copyright 2019 Adobe` 见 [React Aria 许可](../../LICENSES/React-Aria-Apache-2.0.txt) |
| 界面和代码字体 | CSS 声明的本机字体栈 | 当前没有随仓库附带字体文件，也没有配置远程字体下载 |

字体栈中的 `Inter`、`Segoe UI`、`PingFang SC`、`SFMono-Regular`、`Consolas` 等名称只用于请求用户系统中可用的字体，不表示本项目拥有或再分发这些字体。字体不可用时由浏览器或 WebView 回退；仅声明字体名不需要把字体文件放进项目。系统字体本身的许可不因此变成 Apache-2.0，后续若加入 `.woff2`、`.ttf` 等文件或外部字体服务，应先核对具体版本的字体许可、分发条件和附带声明。

发布包含这些图标或组件的 Web 静态资源或 Desktop 安装包时，把上述适用的完整许可与 `NOTICE` 一起随产物提供，并提供便于查阅的入口。源码仓库中的声明不会自动进入构建产物，也不能只依赖压缩后 JavaScript 的注释保留情况；上述文件只覆盖已核对的图标及组件来源，其余依赖仍按下文处理。

## 第三方组件清单

[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) 记录已解析的 Rust 与前端依赖及其声明许可。更新依赖后，从仓库根目录重新生成：

```sh
mkdir -p .local/open-source
cargo metadata --locked --format-version 1 > .local/open-source/cargo-metadata.json
pnpm -r licenses list --json > .local/open-source/pnpm-licenses.json
python3 scripts/generate-third-party-notices.py \
  --cargo-metadata .local/open-source/cargo-metadata.json \
  --pnpm-licenses .local/open-source/pnpm-licenses.json
```

Cargo 元数据可能需要下载锁文件中其他平台的 crate。pnpm 清单来自当前已安装的工作区依赖，包含开发依赖和本机可选包；其他平台的可选二进制包须在对应构建环境重新检查。中间 JSON 可能含宿主绝对路径，仅保存在被忽略的 `.local/` 中；生成后的公开清单仅保留包名、版本、许可和公共注册表链接。

`OR` 表示上游提供的许可选择，`AND` 表示需要同时满足的许可，`WITH` 表示附加许可例外。上游使用的旧式斜杠表达式按原文记录，不自行改写。新增未知许可、`license-file` 或相互矛盾的元数据时，先核对上游实际文件再发布。

## 分发构建产物

源码仓库没有 vendoring `node_modules` 或 Cargo registry。公开源码与分发已链接的应用、容器和 Web 静态资源是不同的检查范围，打包时应完成以下工作：

1. 随产物提供本项目的 `LICENSE`、`NOTICE`，保留适用的第三方版权、完整许可证及上游 NOTICE。依赖清单不能替代上游许可文本。
2. 根据实际构建目标和依赖功能核对分发范围，包括原生库、加密实现中的复用代码、字体、图标和附带数据。Rust crate 的封装许可不能代替其动态或静态链接的系统库许可。
3. 当前依赖包括 MPL-2.0 组件。分发其受保护文件或修改版本时，遵守相应的源代码获取、修改说明和通知要求；不要将这些文件统一标成 Apache-2.0。
4. Unicode 数据和标识符表、WHATWG 编码数据、证书根数据等附带内容具有独立许可或额外条件，保留相应声明。Linux Desktop 还需核对 GTK / WebKit 等系统组件的实际打包方式。
5. 只说明实际完成的构建和交互验证范围；协议测试、mock、短跑和历史验证不代替所有平台验收或完整标准认证。

### 生成和验证发行许可

[发行构建](release.md) 自动生成 `THIRD_PARTY_LICENSES.txt`。使用下面的命令可以独立检查 Rust 材料，不需要先完成桌面打包。

```sh
python3 scripts/release_licenses.py --dest target/license-check cli web desktop
python3 scripts/release_licenses.py --target x86_64-pc-windows-msvc --dest target/license-check/windows-x64 desktop
```

- Rust 按产品和目标从 Cargo 普通依赖树收集包内许可、版权、NOTICE 和嵌套声明，排除构建、开发和过程宏依赖。清单可能包含最终被链接器裁剪的代码。核对 `encoding_rs` 的 WHATWG 数据、`matchit` 的 HttpRouter、SQLite 等附加材料。对 `option-ext` 0.2.0 附带 MPL-2.0、源码文件和原版源码归档地址。
- Vite 按构建模块生成前端清单，收集上游许可和声明，补充 Tailwind CSS 及 Vite 运行时代码。单独构建前端只包含项目和前端材料。开发服务器展示项目声明和源码清单。发行脚本负责合并对应目标的 Rust 材料。自行部署源码构建的 Web 时，可在目标平台执行 `python3 scripts/release_licenses.py --dest target/license-check --merge-web apps/web/dist/THIRD_PARTY_LICENSES.txt web`。
- 依赖的来源、版本或许可与清单不符，遇到未处理的许可、缺失正文或关键附加声明时，构建失败。处理办法见 [发行许可补件](../../scripts/licenses/README.md)。解包检查覆盖声明文件及常见动态库，仍需核对最终链接内容和各平台安装器。
- Windows 安装版在 `licenses/NSIS-LICENSES.txt` 单独附带 [安装器声明](../../scripts/licenses/NSIS-LICENSES.txt)。安装器插件不属于应用自身的 Cargo 依赖，绿色 ZIP 不携带这些插件。按[原生库复核](../../scripts/licenses/README.md#原生库复核)检查路径、摘要和声明。
- Linux Desktop 首版仅发行 DEB，通过系统包管理器安装运行依赖。暂缓 AppImage，恢复前应逐项核对内含的共享库、版权、许可、对应源码提供方式及库替换条件。
- Docker 构建按容器中的 Linux 目标合并 Web 许可。首版只提供自行构建和测试。对外提供镜像前，按实际镜像再核对 Debian 软件包及其许可、对应源码与提供方式。

## 公开前检查

切换仓库可见性之前，检查历史 Actions 日志、仍可下载的调试产物、Release 附件和容器包可见性。许可不完整的候选文件应在公开前移除或等待过期。核对私有构建列出的原生库，逐平台执行严格检查。

检查当前文件及计划公开的完整 Git 历史，不仅检查最新一次差异。可使用 Gitleaks 等工具扫描，报告保存在忽略目录：

```sh
mkdir -p .local/open-source
gitleaks git . --redact --report-path .local/open-source/gitleaks.json
git status --short
git diff --check
```

同时人工复核扫描命中、真实部署地址、私人路径、账号信息、示例数据来源，以及 Git 作者信息是否适合公开。测试中的固定凭据和用于验证脱敏的非法输入应按测试上下文判断，不能为消除扫描告警而删掉有效回归。

发现真实凭据时先撤销或轮换，再决定如何处理历史；仅删除当前文件不能移除历史对象。需要重写已推送历史、调整远程可见性或向新公共仓库推送时，单独确认发布范围。临时报告、原始报文、数据库、截图和本机配置继续按 `.gitignore` 排除。
