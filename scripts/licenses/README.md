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

[安装包检查](../check_native_licenses.py) 输出安装包内额外动态库的相对路径及 SHA-256。私有验收保留待复核清单。公开工作流或指定 `--strict-native` 时，未知摘要会阻止上传。当前 [native.json](native.json) 为空，表示尚未确认额外动态库。

遇到新库时先定位来源包、版本和许可，补齐随包文件，落实适用的源码提供和库替换条件。在 `native.json` 中用 SHA-256 作键，用说明来源、版本及随包材料位置的复核记录作值。重新解包核验后再公开。不要直接批量录入日志中的摘要。安装器自身、静态链接代码、附带数据及没有常规动态库后缀的文件仍需人工检查。
