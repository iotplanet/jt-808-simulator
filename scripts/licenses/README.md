# 发行许可补件

常规依赖从包内取原文。本目录保存已核对的例外，构建时无需访问上游仓库。文本统一使用 LF 并去掉行尾空白。更新依赖时核对版本、包内版权和上游附加声明。

| 组件 | 来源及处理 |
| --- | --- |
| `@uiw/react-codemirror`、`@uiw/codemirror-extensions-basic-setup` 4.25.12 | 使用 [上游同版本 LICENSE](https://github.com/uiwjs/react-codemirror/blob/v4.25.12/LICENSE) |
| `@tauri-apps/plugin-dialog` 2.8.4 | npm 包的 SPDX 文件保留，另附同版本 `tauri-plugin-dialog` crate 的 `LICENSE_MIT` |
| `alloc-stdlib` 0.3.0 | [上游工作区 LICENSE](https://github.com/dropbox/rust-alloc-no-stdlib/blob/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE) |
| `dlopen2` 0.8.2 | [上游工作区 LICENSE](https://github.com/OpenByteDev/dlopen2/blob/cc80e4a0a90d499b677fdf7743699b4b3a43a989/LICENSE) |
| objc2 系列、block2、dispatch2 | 按 crate 的 `.cargo_vcs_info.json` 锁定各自提交，当前五个提交的 [LICENSE.md](https://github.com/madsmtm/objc2/blob/d7d2fa23ceaa5e6096c923b081040e5d81b3b9df/LICENSE.md) 相同。保留 Apple SDK 相关说明和清单中的作者信息，附 MIT 授权条款与免责声明。条款取自 Rust 工具链的 `share/doc/rust/licenses/MIT.txt` |
| `webview2-com`、`webview2-com-sys` 0.39.1 | [上游工作区 LICENSE](https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE) |
| Windows WebView2 静态加载器 | [Microsoft.Web.WebView2 1.0.3800.47](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47) 的 LICENSE.txt 和 NOTICE.txt。构建时校验两个架构的 `WebView2LoaderStatic.lib` 与该版本 `build/native` 下相应文件的 SHA-256。系统 Runtime 另行安装 |

[收集脚本](../release_licenses.py) 按提交及版本匹配 Rust 补件。[前端脚本](../../apps/license-assets.ts) 按包名和版本匹配 npm 补件。

## 原生库复核

[安装包检查](../check_native_licenses.py) 按[登记表](native.json)核对安装包格式、解包相对路径和 SHA-256。新增、缺失、改名、移动或内容变更都需要复核。私有调试默认列出差异，手动勾选 `strict_native` 或本地传入 `--strict-native` 可阻止存在差异的包通过验收。公开仓库始终严格检查。声明缺失或与仓库原文不一致时，所有模式都失败。

### Windows 安装器

[发行脚本](../build-release.py) 仅向 NSIS 安装版加入 [NSIS-LICENSES.txt](NSIS-LICENSES.txt)，安装目标为 `licenses/NSIS-LICENSES.txt`。使用 zlib 压缩，变更压缩算法时一并复核压缩模块。两个目标架构使用相同的安装器插件，按 7-Zip 解出的 `$PLUGINSDIR/` 路径登记。

| 插件 | 来源与随包条款 |
| --- | --- |
| `NSISdl.dll` | NSIS 3.13，zlib/libpng。保留 JNetLib 版权和 `Docs/NSISdl/License.txt` 原文。该许可标题沿用 1.1，插件自述及源码标为 1.3 |
| `StartMenu.dll`、`nsDialogs.dll` | NSIS 3.13，zlib/libpng，附作者信息 |
| `System.dll` | NSIS 3.13，zlib/libpng。另附 `Contrib/System/Source/Call.S` 的 MIT 条款 |
| `nsis_tauri_utils.dll` | [nsis-tauri-utils 0.5.3](https://github.com/tauri-apps/nsis-tauri-utils/releases/tag/nsis_tauri_utils-v0.5.3)，选用 MIT。另附 Windows 绑定和 semver 的 MIT 条款，以及 Chromium 移植代码的 BSD-3-Clause 条款 |

复核时按以下步骤还原来源。

1. 从锁定版 [Tauri CLI 2.12.4 的打包代码](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.12.4/crates/tauri-bundler/src/bundle/windows/nsis/mod.rs) 核对下载地址和上游校验值。[NSIS 3.13 ZIP](https://github.com/tauri-apps/binary-releases/releases/tag/nsis-3.13) 的 SHA-256 为 `ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8`。取包内 `nsis-3.13/Plugins/x86-unicode/` 下的四个文件，以及 Tauri 插件发布页的独立 DLL，逐一与两个安装器解出的文件对照。
2. 核对 NSIS 二进制包的 `COPYING`、`Docs/Modern UI 2/License.txt`、各插件文档和[同版本源码](https://sourceforge.net/projects/nsis/files/NSIS%203/3.13/)中的 `Contrib`、`Source/exehead` 及 `Source/zlib`。保留适用的压缩模块、Modern UI 2、插件及单独授权的源文件声明。
3. 检查 [Tauri 插件的构建脚本](https://github.com/tauri-apps/nsis-tauri-utils/blob/nsis_tauri_utils-v0.5.3/crates/nsis-tauri-utils/build.rs) 合并的三个模块。核对 `nsis-process` 的 [Chromium 来源](https://chromium.googlesource.com/chromium/src/+/36e1c43ace542988d624bd1bc0813c184482d2ab/LICENSE)。上游标签未附 Cargo.lock，附加 MIT 文本取自 `windows-sys` 0.61.2、`windows-link` 0.2.1 和 `semver` 1.0.28，不能据此推断预编译 DLL 的确切传递依赖版本。
4. 更新补件和登记表后，在两个 Windows 目标重新打包，严格解包检查并验证安装与卸载。不要直接将构建日志中的摘要复制进登记表。

新增原生库时先核对来源、版本和分发条件，补齐随包声明及适用的源码提供和库替换安排。安装器自身、静态链接代码、附带数据及没有常规动态库后缀的文件仍需人工检查。
