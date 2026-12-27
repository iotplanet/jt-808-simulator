# 第三方组件声明

本项目按 [Apache-2.0](LICENSE) 发布，许可范围见 [开源与分发](docs/development/open-source.md)。以下组件保留各自的版权、许可及适用的 NOTICE；根目录的许可不改变第三方许可。

本清单由 `scripts/generate-third-party-notices.py` 根据 Cargo 与 pnpm 元数据生成，仅输出包名、版本、声明许可及公共注册表链接，不包含宿主路径或凭据。更新方法见 [开源与分发](docs/development/open-source.md)。

- Rust：485 个外部包版本，包含解析元数据中的平台及构建依赖。
- JavaScript：124 个已安装的外部包版本，包含工作区的开发依赖和本机可选包；其他目标平台须重新检查。
- `Cargo.lock` SHA-256：`7d8291666aaf12cf33037d810edcd525c4a15bb7879fa3bed5fe89b08d488961`。
- `pnpm-lock.yaml` SHA-256：`70c9d31dcdfe8c17d79249b55111d95dddc6eca64caafbe2331793f9bb3b2bae`。

## 许可边界

- 表中保留上游原始许可表达式。`OR` 可按上游条件选择，`AND` 需同时满足，`WITH` 需核对相应例外；旧式斜杠表达式应结合上游文件解释。
- MPL-2.0 组件保留其受保护文件的源代码获取、修改说明及通知要求；它们的代码不能统一改标为 Apache-2.0。
- `ring` 含 BoringSSL 等复用代码；`encoding_rs` 含 WHATWG 编码数据；Unicode 相关组件、`webpki-roots` 的证书数据也有独立或组合许可。分发时须保留对应文本和声明。
- 本文件是源码仓库的依赖清单，不是完整的二进制授权材料。安装包、容器及 Web 产物仍需随附实际使用组件的完整许可证、版权和 NOTICE，并检查系统库及嵌套复用代码。
- 桌面应用图标由本仓库脚本生成；界面图标由 `lucide-react` 提供，其完整许可同时含 ISC 及部分图标继承自 Feather 的 MIT 声明，见 [Lucide / Feather 许可](LICENSES/Lucide-ISC-Feather-MIT.txt)。
- HeroUI 组件及样式、React Aria 基础组件按各自包内 Apache-2.0 声明使用，完整文本和版权分别见 [HeroUI 许可](LICENSES/HeroUI-Apache-2.0.txt) 与 [React Aria 许可](LICENSES/React-Aria-Apache-2.0.txt)。
- 当前字体仅使用本机字体栈，没有随源码附带字体文件或配置远程字体下载。图标与字体的来源、适用版本和分发边界见 [开源与分发](docs/development/open-source.md#图标与字体)。

## 随源码附带的工作流模板

`.agents/skills/openspec-*/SKILL.md` 为 OpenSpec 工作流模板，文件元数据记录生成器版本 `1.16.0`，保留 MIT 许可；它们不改标为 Apache-2.0。上游版权为 `Copyright (c) 2024 OpenSpec Contributors`，完整许可随仓库保存在 [LICENSES/OpenSpec-MIT.txt](LICENSES/OpenSpec-MIT.txt)。

## Rust 依赖

| 组件 | 版本 | 上游声明许可 |
| --- | --- | --- |
| [adler2](https://crates.io/crates/adler2/2.0.1) | `2.0.1` | 0BSD OR MIT OR Apache-2.0 |
| [aho-corasick](https://crates.io/crates/aho-corasick/1.1.5) | `1.1.5` | Unlicense OR MIT |
| [alloc-no-stdlib](https://crates.io/crates/alloc-no-stdlib/3.0.0) | `3.0.0` | BSD-3-Clause |
| [alloc-stdlib](https://crates.io/crates/alloc-stdlib/0.3.0) | `0.3.0` | BSD-3-Clause |
| [android_system_properties](https://crates.io/crates/android_system_properties/0.1.6) | `0.1.6` | MIT OR Apache-2.0 |
| [anstream](https://crates.io/crates/anstream/1.0.0) | `1.0.0` | MIT OR Apache-2.0 |
| [anstyle](https://crates.io/crates/anstyle/1.0.14) | `1.0.14` | MIT OR Apache-2.0 |
| [anstyle-parse](https://crates.io/crates/anstyle-parse/1.0.0) | `1.0.0` | MIT OR Apache-2.0 |
| [anstyle-query](https://crates.io/crates/anstyle-query/1.1.5) | `1.1.5` | MIT OR Apache-2.0 |
| [anstyle-wincon](https://crates.io/crates/anstyle-wincon/3.0.11) | `3.0.11` | MIT OR Apache-2.0 |
| [anyhow](https://crates.io/crates/anyhow/1.0.104) | `1.0.104` | MIT OR Apache-2.0 |
| [argon2](https://crates.io/crates/argon2/0.5.3) | `0.5.3` | MIT OR Apache-2.0 |
| [atk](https://crates.io/crates/atk/0.18.2) | `0.18.2` | MIT |
| [atk-sys](https://crates.io/crates/atk-sys/0.18.2) | `0.18.2` | MIT |
| [atomic-waker](https://crates.io/crates/atomic-waker/1.1.2) | `1.1.2` | Apache-2.0 OR MIT |
| [autocfg](https://crates.io/crates/autocfg/1.5.1) | `1.5.1` | Apache-2.0 OR MIT |
| [axum](https://crates.io/crates/axum/0.8.9) | `0.8.9` | MIT |
| [axum-core](https://crates.io/crates/axum-core/0.5.6) | `0.5.6` | MIT |
| [base64](https://crates.io/crates/base64/0.21.7) | `0.21.7` | MIT OR Apache-2.0 |
| [base64](https://crates.io/crates/base64/0.22.1) | `0.22.1` | MIT OR Apache-2.0 |
| [base64](https://crates.io/crates/base64/0.23.1) | `0.23.1` | MIT OR Apache-2.0 |
| [base64ct](https://crates.io/crates/base64ct/1.8.3) | `1.8.3` | Apache-2.0 OR MIT |
| [bit-set](https://crates.io/crates/bit-set/0.8.0) | `0.8.0` | Apache-2.0 OR MIT |
| [bit-vec](https://crates.io/crates/bit-vec/0.8.0) | `0.8.0` | Apache-2.0 OR MIT |
| [bitflags](https://crates.io/crates/bitflags/1.3.2) | `1.3.2` | MIT/Apache-2.0 |
| [bitflags](https://crates.io/crates/bitflags/2.13.2) | `2.13.2` | MIT OR Apache-2.0 |
| [blake2](https://crates.io/crates/blake2/0.10.6) | `0.10.6` | MIT OR Apache-2.0 |
| [block-buffer](https://crates.io/crates/block-buffer/0.10.4) | `0.10.4` | MIT OR Apache-2.0 |
| [block2](https://crates.io/crates/block2/0.6.2) | `0.6.2` | MIT |
| [brotli](https://crates.io/crates/brotli/9.1.1) | `9.1.1` | BSD-3-Clause AND MIT |
| [brotli-decompressor](https://crates.io/crates/brotli-decompressor/6.2.0) | `6.2.0` | BSD-3-Clause/MIT |
| [bs58](https://crates.io/crates/bs58/0.5.1) | `0.5.1` | MIT/Apache-2.0 |
| [bumpalo](https://crates.io/crates/bumpalo/3.20.3) | `3.20.3` | MIT OR Apache-2.0 |
| [bytemuck](https://crates.io/crates/bytemuck/1.25.2) | `1.25.2` | Zlib OR Apache-2.0 OR MIT |
| [byteorder](https://crates.io/crates/byteorder/1.5.0) | `1.5.0` | Unlicense OR MIT |
| [bytes](https://crates.io/crates/bytes/1.12.1) | `1.12.1` | MIT |
| [cairo-rs](https://crates.io/crates/cairo-rs/0.18.5) | `0.18.5` | MIT |
| [cairo-sys-rs](https://crates.io/crates/cairo-sys-rs/0.18.2) | `0.18.2` | MIT |
| [camino](https://crates.io/crates/camino/1.2.6) | `1.2.6` | MIT OR Apache-2.0 |
| [cargo-platform](https://crates.io/crates/cargo-platform/0.1.9) | `0.1.9` | MIT OR Apache-2.0 |
| [cargo_metadata](https://crates.io/crates/cargo_metadata/0.19.2) | `0.19.2` | MIT |
| [cargo_toml](https://crates.io/crates/cargo_toml/1.0.1) | `1.0.1` | Apache-2.0 OR MIT |
| [cc](https://crates.io/crates/cc/1.10.0) | `1.10.0` | MIT OR Apache-2.0 |
| [cesu8](https://crates.io/crates/cesu8/1.1.0) | `1.1.0` | Apache-2.0/MIT |
| [cfb](https://crates.io/crates/cfb/0.14.0) | `0.14.0` | MIT |
| [cfg-expr](https://crates.io/crates/cfg-expr/0.15.8) | `0.15.8` | MIT OR Apache-2.0 |
| [cfg-if](https://crates.io/crates/cfg-if/1.0.5) | `1.0.5` | MIT OR Apache-2.0 |
| [cfg_aliases](https://crates.io/crates/cfg_aliases/0.2.2) | `0.2.2` | MIT |
| [chacha20](https://crates.io/crates/chacha20/0.10.2) | `0.10.2` | MIT OR Apache-2.0 |
| [chrono](https://crates.io/crates/chrono/0.4.45) | `0.4.45` | MIT OR Apache-2.0 |
| [clap](https://crates.io/crates/clap/4.6.7) | `4.6.7` | MIT OR Apache-2.0 |
| [clap_builder](https://crates.io/crates/clap_builder/4.6.7) | `4.6.7` | MIT OR Apache-2.0 |
| [clap_derive](https://crates.io/crates/clap_derive/4.6.7) | `4.6.7` | MIT OR Apache-2.0 |
| [clap_lex](https://crates.io/crates/clap_lex/1.1.1) | `1.1.1` | MIT OR Apache-2.0 |
| [colorchoice](https://crates.io/crates/colorchoice/1.0.5) | `1.0.5` | MIT OR Apache-2.0 |
| [combine](https://crates.io/crates/combine/4.6.9) | `4.6.9` | MIT |
| [cookie](https://crates.io/crates/cookie/0.18.4) | `0.18.4` | MIT OR Apache-2.0 |
| [core-foundation](https://crates.io/crates/core-foundation/0.10.1) | `0.10.1` | MIT OR Apache-2.0 |
| [core-foundation-sys](https://crates.io/crates/core-foundation-sys/0.8.7) | `0.8.7` | MIT OR Apache-2.0 |
| [core-graphics](https://crates.io/crates/core-graphics/0.25.0) | `0.25.0` | MIT OR Apache-2.0 |
| [core-graphics-types](https://crates.io/crates/core-graphics-types/0.2.0) | `0.2.0` | MIT OR Apache-2.0 |
| [core_detect](https://crates.io/crates/core_detect/1.0.0) | `1.0.0` | MIT/Apache-2.0 |
| [cpufeatures](https://crates.io/crates/cpufeatures/0.2.17) | `0.2.17` | MIT OR Apache-2.0 |
| [cpufeatures](https://crates.io/crates/cpufeatures/0.3.1) | `0.3.1` | MIT OR Apache-2.0 |
| [crc32fast](https://crates.io/crates/crc32fast/1.5.3) | `1.5.3` | MIT OR Apache-2.0 |
| [crossbeam-channel](https://crates.io/crates/crossbeam-channel/0.5.17) | `0.5.17` | MIT OR Apache-2.0 |
| [crossbeam-utils](https://crates.io/crates/crossbeam-utils/0.8.23) | `0.8.23` | MIT OR Apache-2.0 |
| [crypto-common](https://crates.io/crates/crypto-common/0.1.7) | `0.1.7` | MIT OR Apache-2.0 |
| [cssparser](https://crates.io/crates/cssparser/0.37.0) | `0.37.0` | MPL-2.0 |
| [cssparser-macros](https://crates.io/crates/cssparser-macros/0.7.1) | `0.7.1` | MPL-2.0 |
| [ctor](https://crates.io/crates/ctor/1.0.13) | `1.0.13` | Apache-2.0 OR MIT |
| [darling](https://crates.io/crates/darling/0.24.1) | `0.24.1` | MIT |
| [darling_core](https://crates.io/crates/darling_core/0.24.1) | `0.24.1` | MIT |
| [darling_macro](https://crates.io/crates/darling_macro/0.24.1) | `0.24.1` | MIT |
| [dbus](https://crates.io/crates/dbus/0.9.12) | `0.9.12` | Apache-2.0/MIT |
| [defmt](https://crates.io/crates/defmt/1.2.0) | `1.2.0` | MIT OR Apache-2.0 |
| [defmt-macros](https://crates.io/crates/defmt-macros/1.2.0) | `1.2.0` | MIT OR Apache-2.0 |
| [defmt-parser](https://crates.io/crates/defmt-parser/1.1.0) | `1.1.0` | MIT OR Apache-2.0 |
| [deranged](https://crates.io/crates/deranged/0.5.9) | `0.5.9` | MIT OR Apache-2.0 |
| [derive_more](https://crates.io/crates/derive_more/2.1.1) | `2.1.1` | MIT |
| [derive_more-impl](https://crates.io/crates/derive_more-impl/2.1.1) | `2.1.1` | MIT |
| [digest](https://crates.io/crates/digest/0.10.7) | `0.10.7` | MIT OR Apache-2.0 |
| [dirs](https://crates.io/crates/dirs/7.0.0) | `7.0.0` | MIT OR Apache-2.0 |
| [dirs-sys](https://crates.io/crates/dirs-sys/0.5.0) | `0.5.0` | MIT OR Apache-2.0 |
| [dispatch2](https://crates.io/crates/dispatch2/0.3.1) | `0.3.1` | Zlib OR Apache-2.0 OR MIT |
| [displaydoc](https://crates.io/crates/displaydoc/0.2.7) | `0.2.7` | MIT OR Apache-2.0 |
| [dlopen2](https://crates.io/crates/dlopen2/0.8.2) | `0.8.2` | MIT |
| [dlopen2_derive](https://crates.io/crates/dlopen2_derive/0.4.3) | `0.4.3` | MIT |
| [dom_query](https://crates.io/crates/dom_query/0.28.0) | `0.28.0` | MIT |
| [dpi](https://crates.io/crates/dpi/0.1.2) | `0.1.2` | Apache-2.0 AND MIT |
| [dtoa](https://crates.io/crates/dtoa/1.0.11) | `1.0.11` | MIT OR Apache-2.0 |
| [dtoa-short](https://crates.io/crates/dtoa-short/0.3.5) | `0.3.5` | MPL-2.0 |
| [dunce](https://crates.io/crates/dunce/1.0.5) | `1.0.5` | CC0-1.0 OR MIT-0 OR Apache-2.0 |
| [dyn-clone](https://crates.io/crates/dyn-clone/1.0.20) | `1.0.20` | MIT OR Apache-2.0 |
| [embed-resource](https://crates.io/crates/embed-resource/3.0.12) | `3.0.12` | MIT |
| [embed_plist](https://crates.io/crates/embed_plist/1.2.2) | `1.2.2` | MIT OR Apache-2.0 |
| [encoding_rs](https://crates.io/crates/encoding_rs/0.8.44) | `0.8.44` | (Apache-2.0 OR MIT) AND BSD-3-Clause |
| [equivalent](https://crates.io/crates/equivalent/1.0.3) | `1.0.3` | Apache-2.0 OR MIT |
| [erased-serde](https://crates.io/crates/erased-serde/0.4.11) | `0.4.11` | MIT OR Apache-2.0 |
| [errno](https://crates.io/crates/errno/0.3.14) | `0.3.14` | MIT OR Apache-2.0 |
| [fallible-iterator](https://crates.io/crates/fallible-iterator/0.3.0) | `0.3.0` | MIT/Apache-2.0 |
| [fallible-streaming-iterator](https://crates.io/crates/fallible-streaming-iterator/0.1.9) | `0.1.9` | MIT/Apache-2.0 |
| [fastrand](https://crates.io/crates/fastrand/2.5.0) | `2.5.0` | Apache-2.0 OR MIT |
| [fdeflate](https://crates.io/crates/fdeflate/0.3.7) | `0.3.7` | MIT OR Apache-2.0 |
| [field-offset](https://crates.io/crates/field-offset/0.3.6) | `0.3.6` | MIT OR Apache-2.0 |
| [find-msvc-tools](https://crates.io/crates/find-msvc-tools/0.1.15) | `0.1.15` | MIT OR Apache-2.0 |
| [flate2](https://crates.io/crates/flate2/1.1.10) | `1.1.10` | MIT OR Apache-2.0 |
| [fnv](https://crates.io/crates/fnv/1.0.7) | `1.0.7` | Apache-2.0 / MIT |
| [foldhash](https://crates.io/crates/foldhash/0.1.5) | `0.1.5` | Zlib |
| [foldhash](https://crates.io/crates/foldhash/0.2.0) | `0.2.0` | Zlib |
| [foreign-types](https://crates.io/crates/foreign-types/0.5.0) | `0.5.0` | MIT/Apache-2.0 |
| [foreign-types-macros](https://crates.io/crates/foreign-types-macros/0.2.4) | `0.2.4` | MIT/Apache-2.0 |
| [foreign-types-shared](https://crates.io/crates/foreign-types-shared/0.3.1) | `0.3.1` | MIT/Apache-2.0 |
| [form_urlencoded](https://crates.io/crates/form_urlencoded/1.2.2) | `1.2.2` | MIT OR Apache-2.0 |
| [futures-channel](https://crates.io/crates/futures-channel/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [futures-core](https://crates.io/crates/futures-core/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [futures-executor](https://crates.io/crates/futures-executor/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [futures-io](https://crates.io/crates/futures-io/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [futures-macro](https://crates.io/crates/futures-macro/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [futures-sink](https://crates.io/crates/futures-sink/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [futures-task](https://crates.io/crates/futures-task/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [futures-util](https://crates.io/crates/futures-util/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [gdk](https://crates.io/crates/gdk/0.18.2) | `0.18.2` | MIT |
| [gdk-pixbuf](https://crates.io/crates/gdk-pixbuf/0.18.5) | `0.18.5` | MIT |
| [gdk-pixbuf-sys](https://crates.io/crates/gdk-pixbuf-sys/0.18.0) | `0.18.0` | MIT |
| [gdk-sys](https://crates.io/crates/gdk-sys/0.18.2) | `0.18.2` | MIT |
| [gdkwayland-sys](https://crates.io/crates/gdkwayland-sys/0.18.2) | `0.18.2` | MIT |
| [gdkx11](https://crates.io/crates/gdkx11/0.18.2) | `0.18.2` | MIT |
| [gdkx11-sys](https://crates.io/crates/gdkx11-sys/0.18.2) | `0.18.2` | MIT |
| [generic-array](https://crates.io/crates/generic-array/0.14.7) | `0.14.7` | MIT |
| [getrandom](https://crates.io/crates/getrandom/0.2.17) | `0.2.17` | MIT OR Apache-2.0 |
| [getrandom](https://crates.io/crates/getrandom/0.3.4) | `0.3.4` | MIT OR Apache-2.0 |
| [getrandom](https://crates.io/crates/getrandom/0.4.3) | `0.4.3` | MIT OR Apache-2.0 |
| [gio](https://crates.io/crates/gio/0.18.4) | `0.18.4` | MIT |
| [gio-sys](https://crates.io/crates/gio-sys/0.18.1) | `0.18.1` | MIT |
| [glib](https://crates.io/crates/glib/0.18.5) | `0.18.5` | MIT |
| [glib-macros](https://crates.io/crates/glib-macros/0.18.5) | `0.18.5` | MIT |
| [glib-sys](https://crates.io/crates/glib-sys/0.18.1) | `0.18.1` | MIT |
| [glob](https://crates.io/crates/glob/0.3.4) | `0.3.4` | MIT OR Apache-2.0 |
| [gobject-sys](https://crates.io/crates/gobject-sys/0.18.0) | `0.18.0` | MIT |
| [gtk](https://crates.io/crates/gtk/0.18.2) | `0.18.2` | MIT |
| [gtk-sys](https://crates.io/crates/gtk-sys/0.18.2) | `0.18.2` | MIT |
| [gtk3-macros](https://crates.io/crates/gtk3-macros/0.18.2) | `0.18.2` | MIT |
| [hashbrown](https://crates.io/crates/hashbrown/0.12.3) | `0.12.3` | MIT OR Apache-2.0 |
| [hashbrown](https://crates.io/crates/hashbrown/0.15.5) | `0.15.5` | MIT OR Apache-2.0 |
| [hashbrown](https://crates.io/crates/hashbrown/0.17.1) | `0.17.1` | MIT OR Apache-2.0 |
| [hashlink](https://crates.io/crates/hashlink/0.10.0) | `0.10.0` | MIT OR Apache-2.0 |
| [heck](https://crates.io/crates/heck/0.4.1) | `0.4.1` | MIT OR Apache-2.0 |
| [heck](https://crates.io/crates/heck/0.5.0) | `0.5.0` | MIT OR Apache-2.0 |
| [hex](https://crates.io/crates/hex/0.4.3) | `0.4.3` | MIT OR Apache-2.0 |
| [html5ever](https://crates.io/crates/html5ever/0.39.0) | `0.39.0` | MIT OR Apache-2.0 |
| [http](https://crates.io/crates/http/1.5.0) | `1.5.0` | MIT OR Apache-2.0 |
| [http-body](https://crates.io/crates/http-body/1.1.0) | `1.1.0` | MIT |
| [http-body-util](https://crates.io/crates/http-body-util/0.1.5) | `0.1.5` | MIT |
| [httparse](https://crates.io/crates/httparse/1.10.1) | `1.10.1` | MIT OR Apache-2.0 |
| [httpdate](https://crates.io/crates/httpdate/1.0.3) | `1.0.3` | MIT OR Apache-2.0 |
| [hyper](https://crates.io/crates/hyper/1.12.0) | `1.12.0` | MIT |
| [hyper-rustls](https://crates.io/crates/hyper-rustls/0.27.10) | `0.27.10` | Apache-2.0 OR ISC OR MIT |
| [hyper-util](https://crates.io/crates/hyper-util/0.1.21) | `0.1.21` | MIT |
| [iana-time-zone](https://crates.io/crates/iana-time-zone/0.1.65) | `0.1.65` | MIT OR Apache-2.0 |
| [iana-time-zone-haiku](https://crates.io/crates/iana-time-zone-haiku/0.1.2) | `0.1.2` | MIT OR Apache-2.0 |
| [ico](https://crates.io/crates/ico/0.6.0) | `0.6.0` | MIT |
| [icu_collections](https://crates.io/crates/icu_collections/2.4.0) | `2.4.0` | Unicode-3.0 |
| [icu_locale_core](https://crates.io/crates/icu_locale_core/2.4.0) | `2.4.0` | Unicode-3.0 |
| [icu_normalizer](https://crates.io/crates/icu_normalizer/2.4.0) | `2.4.0` | Unicode-3.0 |
| [icu_normalizer_data](https://crates.io/crates/icu_normalizer_data/2.4.0) | `2.4.0` | Unicode-3.0 |
| [icu_properties](https://crates.io/crates/icu_properties/2.4.0) | `2.4.0` | Unicode-3.0 |
| [icu_properties_data](https://crates.io/crates/icu_properties_data/2.4.0) | `2.4.0` | Unicode-3.0 |
| [icu_provider](https://crates.io/crates/icu_provider/2.4.0) | `2.4.0` | Unicode-3.0 |
| [ident_case](https://crates.io/crates/ident_case/1.0.1) | `1.0.1` | MIT/Apache-2.0 |
| [idna](https://crates.io/crates/idna/1.1.0) | `1.1.0` | MIT OR Apache-2.0 |
| [idna_adapter](https://crates.io/crates/idna_adapter/1.2.2) | `1.2.2` | Apache-2.0 OR MIT |
| [indexmap](https://crates.io/crates/indexmap/1.9.3) | `1.9.3` | Apache-2.0 OR MIT |
| [indexmap](https://crates.io/crates/indexmap/2.14.2) | `2.14.2` | Apache-2.0 OR MIT |
| [infer](https://crates.io/crates/infer/0.22.0) | `0.22.0` | MIT |
| [ipnet](https://crates.io/crates/ipnet/2.12.2) | `2.12.2` | MIT OR Apache-2.0 |
| [is_terminal_polyfill](https://crates.io/crates/is_terminal_polyfill/1.70.2) | `1.70.2` | MIT OR Apache-2.0 |
| [itoa](https://crates.io/crates/itoa/1.0.18) | `1.0.18` | MIT OR Apache-2.0 |
| [javascriptcore-rs](https://crates.io/crates/javascriptcore-rs/1.1.2) | `1.1.2` | MIT |
| [javascriptcore-rs-sys](https://crates.io/crates/javascriptcore-rs-sys/1.1.1) | `1.1.1` | MIT |
| [jiff](https://crates.io/crates/jiff/0.2.38) | `0.2.38` | Unlicense OR MIT |
| [jiff-core](https://crates.io/crates/jiff-core/0.1.1) | `0.1.1` | Unlicense OR MIT |
| [jiff-static](https://crates.io/crates/jiff-static/0.2.38) | `0.2.38` | Unlicense OR MIT |
| [jiff-tzdb](https://crates.io/crates/jiff-tzdb/0.1.9) | `0.1.9` | Unlicense OR MIT |
| [jiff-tzdb-platform](https://crates.io/crates/jiff-tzdb-platform/0.1.3) | `0.1.3` | Unlicense OR MIT |
| [jni](https://crates.io/crates/jni/0.21.1) | `0.21.1` | MIT/Apache-2.0 |
| [jni-sys](https://crates.io/crates/jni-sys/0.3.1) | `0.3.1` | MIT OR Apache-2.0 |
| [jni-sys](https://crates.io/crates/jni-sys/0.4.1) | `0.4.1` | MIT OR Apache-2.0 |
| [jni-sys-macros](https://crates.io/crates/jni-sys-macros/0.4.1) | `0.4.1` | MIT OR Apache-2.0 |
| [js-sys](https://crates.io/crates/js-sys/0.3.107) | `0.3.107` | MIT OR Apache-2.0 |
| [json-patch](https://crates.io/crates/json-patch/4.2.0) | `4.2.0` | MIT/Apache-2.0 |
| [jsonptr](https://crates.io/crates/jsonptr/0.7.1) | `0.7.1` | MIT OR Apache-2.0 |
| [keyboard-types](https://crates.io/crates/keyboard-types/0.8.3) | `0.8.3` | MIT OR Apache-2.0 |
| [libappindicator](https://crates.io/crates/libappindicator/0.9.0) | `0.9.0` | Apache-2.0 OR MIT |
| [libappindicator-sys](https://crates.io/crates/libappindicator-sys/0.9.0) | `0.9.0` | Apache-2.0 OR MIT |
| [libc](https://crates.io/crates/libc/0.2.191) | `0.2.191` | MIT OR Apache-2.0 |
| [libdbus-sys](https://crates.io/crates/libdbus-sys/0.2.7) | `0.2.7` | Apache-2.0/MIT |
| [libloading](https://crates.io/crates/libloading/0.7.4) | `0.7.4` | ISC |
| [libredox](https://crates.io/crates/libredox/0.1.25) | `0.1.25` | MIT |
| [libsqlite3-sys](https://crates.io/crates/libsqlite3-sys/0.35.0) | `0.35.0` | MIT |
| [litemap](https://crates.io/crates/litemap/0.8.3) | `0.8.3` | Unicode-3.0 |
| [lock_api](https://crates.io/crates/lock_api/0.4.14) | `0.4.14` | MIT OR Apache-2.0 |
| [log](https://crates.io/crates/log/0.4.35) | `0.4.35` | MIT OR Apache-2.0 |
| [lru-slab](https://crates.io/crates/lru-slab/0.1.3) | `0.1.3` | MIT OR Apache-2.0 OR Zlib |
| [markup5ever](https://crates.io/crates/markup5ever/0.39.0) | `0.39.0` | MIT OR Apache-2.0 |
| [matchit](https://crates.io/crates/matchit/0.8.4) | `0.8.4` | MIT AND BSD-3-Clause |
| [memchr](https://crates.io/crates/memchr/2.8.3) | `2.8.3` | Unlicense OR MIT |
| [memoffset](https://crates.io/crates/memoffset/0.9.1) | `0.9.1` | MIT |
| [mime](https://crates.io/crates/mime/0.3.17) | `0.3.17` | MIT OR Apache-2.0 |
| [miniz_oxide](https://crates.io/crates/miniz_oxide/0.8.9) | `0.8.9` | MIT OR Zlib OR Apache-2.0 |
| [miniz_oxide](https://crates.io/crates/miniz_oxide/0.9.1) | `0.9.1` | MIT OR Zlib OR Apache-2.0 |
| [mio](https://crates.io/crates/mio/1.2.4) | `1.2.4` | MIT |
| [muda](https://crates.io/crates/muda/0.20.0) | `0.20.0` | Apache-2.0 OR MIT |
| [multiversion_no_op](https://crates.io/crates/multiversion_no_op/1.0.0) | `1.0.0` | Apache-2.0 OR MIT |
| [ndk](https://crates.io/crates/ndk/0.9.0) | `0.9.0` | MIT OR Apache-2.0 |
| [ndk-context](https://crates.io/crates/ndk-context/0.1.1) | `0.1.1` | MIT OR Apache-2.0 |
| [ndk-sys](https://crates.io/crates/ndk-sys/0.6.0%2B11769913) | `0.6.0+11769913` | MIT OR Apache-2.0 |
| [new_debug_unreachable](https://crates.io/crates/new_debug_unreachable/1.0.6) | `1.0.6` | MIT |
| [num-conv](https://crates.io/crates/num-conv/0.2.2) | `0.2.2` | MIT OR Apache-2.0 |
| [num-traits](https://crates.io/crates/num-traits/0.2.19) | `0.2.19` | MIT OR Apache-2.0 |
| [num_enum](https://crates.io/crates/num_enum/0.7.6) | `0.7.6` | BSD-3-Clause OR MIT OR Apache-2.0 |
| [num_enum_derive](https://crates.io/crates/num_enum_derive/0.7.6) | `0.7.6` | BSD-3-Clause OR MIT OR Apache-2.0 |
| [objc2](https://crates.io/crates/objc2/0.6.5) | `0.6.5` | MIT |
| [objc2-app-kit](https://crates.io/crates/objc2-app-kit/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-cloud-kit](https://crates.io/crates/objc2-cloud-kit/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-core-data](https://crates.io/crates/objc2-core-data/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-core-foundation](https://crates.io/crates/objc2-core-foundation/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-core-graphics](https://crates.io/crates/objc2-core-graphics/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-core-image](https://crates.io/crates/objc2-core-image/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-core-location](https://crates.io/crates/objc2-core-location/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-core-text](https://crates.io/crates/objc2-core-text/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-encode](https://crates.io/crates/objc2-encode/4.1.0) | `4.1.0` | MIT |
| [objc2-exception-helper](https://crates.io/crates/objc2-exception-helper/0.1.1) | `0.1.1` | Zlib OR Apache-2.0 OR MIT |
| [objc2-foundation](https://crates.io/crates/objc2-foundation/0.3.2) | `0.3.2` | MIT |
| [objc2-io-surface](https://crates.io/crates/objc2-io-surface/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-quartz-core](https://crates.io/crates/objc2-quartz-core/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-ui-kit](https://crates.io/crates/objc2-ui-kit/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-user-notifications](https://crates.io/crates/objc2-user-notifications/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [objc2-web-kit](https://crates.io/crates/objc2-web-kit/0.3.2) | `0.3.2` | Zlib OR Apache-2.0 OR MIT |
| [once_cell](https://crates.io/crates/once_cell/1.21.4) | `1.21.4` | MIT OR Apache-2.0 |
| [once_cell_polyfill](https://crates.io/crates/once_cell_polyfill/1.70.2) | `1.70.2` | MIT OR Apache-2.0 |
| [option-ext](https://crates.io/crates/option-ext/0.2.0) | `0.2.0` | MPL-2.0 |
| [pango](https://crates.io/crates/pango/0.18.3) | `0.18.3` | MIT |
| [pango-sys](https://crates.io/crates/pango-sys/0.18.0) | `0.18.0` | MIT |
| [parking_lot](https://crates.io/crates/parking_lot/0.12.5) | `0.12.5` | MIT OR Apache-2.0 |
| [parking_lot_core](https://crates.io/crates/parking_lot_core/0.9.12) | `0.9.12` | MIT OR Apache-2.0 |
| [password-hash](https://crates.io/crates/password-hash/0.5.0) | `0.5.0` | MIT OR Apache-2.0 |
| [percent-encoding](https://crates.io/crates/percent-encoding/2.3.2) | `2.3.2` | MIT OR Apache-2.0 |
| [phf](https://crates.io/crates/phf/0.13.1) | `0.13.1` | MIT |
| [phf_codegen](https://crates.io/crates/phf_codegen/0.13.1) | `0.13.1` | MIT |
| [phf_generator](https://crates.io/crates/phf_generator/0.13.1) | `0.13.1` | MIT |
| [phf_macros](https://crates.io/crates/phf_macros/0.13.1) | `0.13.1` | MIT |
| [phf_shared](https://crates.io/crates/phf_shared/0.13.1) | `0.13.1` | MIT |
| [pin-project-lite](https://crates.io/crates/pin-project-lite/0.2.17) | `0.2.17` | Apache-2.0 OR MIT |
| [pkg-config](https://crates.io/crates/pkg-config/0.3.34) | `0.3.34` | MIT OR Apache-2.0 |
| [plist](https://crates.io/crates/plist/1.10.3) | `1.10.3` | MIT |
| [png](https://crates.io/crates/png/0.18.1) | `0.18.1` | MIT OR Apache-2.0 |
| [portable-atomic](https://crates.io/crates/portable-atomic/1.15.0) | `1.15.0` | Apache-2.0 OR MIT |
| [portable-atomic-util](https://crates.io/crates/portable-atomic-util/0.2.8) | `0.2.8` | Apache-2.0 OR MIT |
| [potential_utf](https://crates.io/crates/potential_utf/0.1.6) | `0.1.6` | Unicode-3.0 |
| [powerfmt](https://crates.io/crates/powerfmt/0.2.1) | `0.2.1` | MIT OR Apache-2.0 |
| [precomputed-hash](https://crates.io/crates/precomputed-hash/0.1.1) | `0.1.1` | MIT |
| [proc-macro-crate](https://crates.io/crates/proc-macro-crate/1.3.1) | `1.3.1` | MIT OR Apache-2.0 |
| [proc-macro-crate](https://crates.io/crates/proc-macro-crate/2.0.2) | `2.0.2` | MIT OR Apache-2.0 |
| [proc-macro-crate](https://crates.io/crates/proc-macro-crate/3.5.0) | `3.5.0` | MIT OR Apache-2.0 |
| [proc-macro-error](https://crates.io/crates/proc-macro-error/1.0.4) | `1.0.4` | MIT OR Apache-2.0 |
| [proc-macro-error-attr](https://crates.io/crates/proc-macro-error-attr/1.0.4) | `1.0.4` | MIT OR Apache-2.0 |
| [proc-macro2](https://crates.io/crates/proc-macro2/1.0.107) | `1.0.107` | MIT OR Apache-2.0 |
| [quick-xml](https://crates.io/crates/quick-xml/0.42.0) | `0.42.0` | MIT |
| [quinn](https://crates.io/crates/quinn/0.11.12) | `0.11.12` | MIT OR Apache-2.0 |
| [quinn-proto](https://crates.io/crates/quinn-proto/0.11.19) | `0.11.19` | MIT OR Apache-2.0 |
| [quinn-udp](https://crates.io/crates/quinn-udp/0.5.16) | `0.5.16` | MIT OR Apache-2.0 |
| [quote](https://crates.io/crates/quote/1.0.47) | `1.0.47` | MIT OR Apache-2.0 |
| [r-efi](https://crates.io/crates/r-efi/5.3.0) | `5.3.0` | MIT OR Apache-2.0 OR LGPL-2.1-or-later |
| [r-efi](https://crates.io/crates/r-efi/6.0.0) | `6.0.0` | MIT OR Apache-2.0 OR LGPL-2.1-or-later |
| [rand](https://crates.io/crates/rand/0.10.3) | `0.10.3` | MIT OR Apache-2.0 |
| [rand_core](https://crates.io/crates/rand_core/0.10.1) | `0.10.1` | MIT OR Apache-2.0 |
| [rand_core](https://crates.io/crates/rand_core/0.6.4) | `0.6.4` | MIT OR Apache-2.0 |
| [rand_pcg](https://crates.io/crates/rand_pcg/0.10.2) | `0.10.2` | MIT OR Apache-2.0 |
| [raw-window-handle](https://crates.io/crates/raw-window-handle/0.6.2) | `0.6.2` | MIT OR Apache-2.0 OR Zlib |
| [redox_syscall](https://crates.io/crates/redox_syscall/0.5.18) | `0.5.18` | MIT |
| [redox_users](https://crates.io/crates/redox_users/0.5.3) | `0.5.3` | MIT |
| [ref-cast](https://crates.io/crates/ref-cast/1.0.27) | `1.0.27` | MIT OR Apache-2.0 |
| [ref-cast-impl](https://crates.io/crates/ref-cast-impl/1.0.27) | `1.0.27` | MIT OR Apache-2.0 |
| [regex](https://crates.io/crates/regex/1.13.1) | `1.13.1` | MIT OR Apache-2.0 |
| [regex-automata](https://crates.io/crates/regex-automata/0.4.18) | `0.4.18` | MIT OR Apache-2.0 |
| [regex-syntax](https://crates.io/crates/regex-syntax/0.8.11) | `0.8.11` | MIT OR Apache-2.0 |
| [reqwest](https://crates.io/crates/reqwest/0.12.28) | `0.12.28` | MIT OR Apache-2.0 |
| [reqwest](https://crates.io/crates/reqwest/0.13.5) | `0.13.5` | MIT OR Apache-2.0 |
| [rfd](https://crates.io/crates/rfd/0.17.2) | `0.17.2` | MIT |
| [ring](https://crates.io/crates/ring/0.17.14) | `0.17.14` | Apache-2.0 AND ISC |
| [rusqlite](https://crates.io/crates/rusqlite/0.37.0) | `0.37.0` | MIT |
| [rustc-hash](https://crates.io/crates/rustc-hash/2.1.3) | `2.1.3` | Apache-2.0 OR MIT |
| [rustc_version](https://crates.io/crates/rustc_version/0.4.1) | `0.4.1` | MIT OR Apache-2.0 |
| [rustls](https://crates.io/crates/rustls/0.23.46) | `0.23.46` | Apache-2.0 OR ISC OR MIT |
| [rustls-pki-types](https://crates.io/crates/rustls-pki-types/1.15.1) | `1.15.1` | MIT OR Apache-2.0 |
| [rustls-webpki](https://crates.io/crates/rustls-webpki/0.103.16) | `0.103.16` | ISC |
| [rustversion](https://crates.io/crates/rustversion/1.0.23) | `1.0.23` | MIT OR Apache-2.0 |
| [ryu](https://crates.io/crates/ryu/1.0.23) | `1.0.23` | Apache-2.0 OR BSL-1.0 |
| [same-file](https://crates.io/crates/same-file/1.0.6) | `1.0.6` | Unlicense/MIT |
| [schemars](https://crates.io/crates/schemars/0.8.22) | `0.8.22` | MIT |
| [schemars](https://crates.io/crates/schemars/0.9.0) | `0.9.0` | MIT |
| [schemars](https://crates.io/crates/schemars/1.2.3) | `1.2.3` | MIT |
| [schemars_derive](https://crates.io/crates/schemars_derive/0.8.22) | `0.8.22` | MIT |
| [scopeguard](https://crates.io/crates/scopeguard/1.2.0) | `1.2.0` | MIT OR Apache-2.0 |
| [selectors](https://crates.io/crates/selectors/0.38.0) | `0.38.0` | MPL-2.0 |
| [semver](https://crates.io/crates/semver/1.0.28) | `1.0.28` | MIT OR Apache-2.0 |
| [serde](https://crates.io/crates/serde/1.0.229) | `1.0.229` | MIT OR Apache-2.0 |
| [serde-untagged](https://crates.io/crates/serde-untagged/0.1.9) | `0.1.9` | MIT OR Apache-2.0 |
| [serde_core](https://crates.io/crates/serde_core/1.0.229) | `1.0.229` | MIT OR Apache-2.0 |
| [serde_derive](https://crates.io/crates/serde_derive/1.0.229) | `1.0.229` | MIT OR Apache-2.0 |
| [serde_derive_internals](https://crates.io/crates/serde_derive_internals/0.29.1) | `0.29.1` | MIT OR Apache-2.0 |
| [serde_json](https://crates.io/crates/serde_json/1.0.154) | `1.0.154` | MIT OR Apache-2.0 |
| [serde_path_to_error](https://crates.io/crates/serde_path_to_error/0.1.20) | `0.1.20` | MIT OR Apache-2.0 |
| [serde_repr](https://crates.io/crates/serde_repr/0.1.21) | `0.1.21` | MIT OR Apache-2.0 |
| [serde_spanned](https://crates.io/crates/serde_spanned/0.6.9) | `0.6.9` | MIT OR Apache-2.0 |
| [serde_spanned](https://crates.io/crates/serde_spanned/1.1.2) | `1.1.2` | MIT OR Apache-2.0 |
| [serde_urlencoded](https://crates.io/crates/serde_urlencoded/0.7.1) | `0.7.1` | MIT/Apache-2.0 |
| [serde_with](https://crates.io/crates/serde_with/3.24.0) | `3.24.0` | MIT OR Apache-2.0 |
| [serde_with_macros](https://crates.io/crates/serde_with_macros/3.24.0) | `3.24.0` | MIT OR Apache-2.0 |
| [serialize-to-javascript](https://crates.io/crates/serialize-to-javascript/0.1.2) | `0.1.2` | MIT OR Apache-2.0 |
| [serialize-to-javascript-impl](https://crates.io/crates/serialize-to-javascript-impl/0.1.2) | `0.1.2` | MIT OR Apache-2.0 |
| [servo_arc](https://crates.io/crates/servo_arc/0.4.3) | `0.4.3` | MIT OR Apache-2.0 |
| [sha2](https://crates.io/crates/sha2/0.10.9) | `0.10.9` | MIT OR Apache-2.0 |
| [shlex](https://crates.io/crates/shlex/2.0.1) | `2.0.1` | MIT OR Apache-2.0 |
| [signal-hook-registry](https://crates.io/crates/signal-hook-registry/1.4.8) | `1.4.8` | MIT OR Apache-2.0 |
| [simd-adler32](https://crates.io/crates/simd-adler32/0.3.10) | `0.3.10` | MIT |
| [simdutf8](https://crates.io/crates/simdutf8/0.1.5) | `0.1.5` | MIT OR Apache-2.0 |
| [siphasher](https://crates.io/crates/siphasher/1.0.4) | `1.0.4` | MIT OR Apache-2.0 |
| [slab](https://crates.io/crates/slab/0.4.12) | `0.4.12` | MIT |
| [smallvec](https://crates.io/crates/smallvec/1.16.4) | `1.16.4` | MIT OR Apache-2.0 |
| [socket2](https://crates.io/crates/socket2/0.6.5) | `0.6.5` | MIT OR Apache-2.0 |
| [softbuffer](https://crates.io/crates/softbuffer/0.4.8) | `0.4.8` | MIT OR Apache-2.0 |
| [soup3](https://crates.io/crates/soup3/0.5.0) | `0.5.0` | MIT |
| [soup3-sys](https://crates.io/crates/soup3-sys/0.5.0) | `0.5.0` | MIT |
| [stable_deref_trait](https://crates.io/crates/stable_deref_trait/1.2.1) | `1.2.1` | MIT OR Apache-2.0 |
| [static_vcruntime](https://crates.io/crates/static_vcruntime/3.0.0) | `3.0.0` | MIT OR Apache-2.0 OR Zlib |
| [string_cache](https://crates.io/crates/string_cache/0.9.0) | `0.9.0` | MIT OR Apache-2.0 |
| [string_cache_codegen](https://crates.io/crates/string_cache_codegen/0.6.1) | `0.6.1` | MIT OR Apache-2.0 |
| [strsim](https://crates.io/crates/strsim/0.11.1) | `0.11.1` | MIT |
| [subtle](https://crates.io/crates/subtle/2.6.1) | `2.6.1` | BSD-3-Clause |
| [swift-rs](https://crates.io/crates/swift-rs/1.0.9) | `1.0.9` | MIT OR Apache-2.0 |
| [syn](https://crates.io/crates/syn/1.0.109) | `1.0.109` | MIT OR Apache-2.0 |
| [syn](https://crates.io/crates/syn/2.0.119) | `2.0.119` | MIT OR Apache-2.0 |
| [syn](https://crates.io/crates/syn/3.0.9) | `3.0.9` | MIT OR Apache-2.0 |
| [sync_wrapper](https://crates.io/crates/sync_wrapper/1.0.2) | `1.0.2` | Apache-2.0 |
| [synstructure](https://crates.io/crates/synstructure/0.14.0) | `0.14.0` | MIT |
| [system-deps](https://crates.io/crates/system-deps/6.2.2) | `6.2.2` | MIT OR Apache-2.0 |
| [tao](https://crates.io/crates/tao/0.37.2) | `0.37.2` | Apache-2.0 |
| [tao-macros](https://crates.io/crates/tao-macros/0.1.4) | `0.1.4` | MIT OR Apache-2.0 |
| [target-lexicon](https://crates.io/crates/target-lexicon/0.12.16) | `0.12.16` | Apache-2.0 WITH LLVM-exception |
| [tauri](https://crates.io/crates/tauri/2.12.5) | `2.12.5` | Apache-2.0 OR MIT |
| [tauri-build](https://crates.io/crates/tauri-build/2.7.4) | `2.7.4` | Apache-2.0 OR MIT |
| [tauri-codegen](https://crates.io/crates/tauri-codegen/2.7.4) | `2.7.4` | Apache-2.0 OR MIT |
| [tauri-macros](https://crates.io/crates/tauri-macros/2.7.4) | `2.7.4` | Apache-2.0 OR MIT |
| [tauri-plugin](https://crates.io/crates/tauri-plugin/2.7.2) | `2.7.2` | Apache-2.0 OR MIT |
| [tauri-plugin-dialog](https://crates.io/crates/tauri-plugin-dialog/2.8.4) | `2.8.4` | Apache-2.0 OR MIT |
| [tauri-plugin-fs](https://crates.io/crates/tauri-plugin-fs/2.7.1) | `2.7.1` | Apache-2.0 OR MIT |
| [tauri-runtime](https://crates.io/crates/tauri-runtime/2.12.2) | `2.12.2` | Apache-2.0 OR MIT |
| [tauri-runtime-wry](https://crates.io/crates/tauri-runtime-wry/2.12.3) | `2.12.3` | Apache-2.0 OR MIT |
| [tauri-utils](https://crates.io/crates/tauri-utils/2.10.2) | `2.10.2` | Apache-2.0 OR MIT |
| [tauri-winres](https://crates.io/crates/tauri-winres/0.3.7) | `0.3.7` | MIT |
| [tendril](https://crates.io/crates/tendril/0.5.1) | `0.5.1` | MIT OR Apache-2.0 |
| [thiserror](https://crates.io/crates/thiserror/1.0.69) | `1.0.69` | MIT OR Apache-2.0 |
| [thiserror](https://crates.io/crates/thiserror/2.0.21) | `2.0.21` | MIT OR Apache-2.0 |
| [thiserror-impl](https://crates.io/crates/thiserror-impl/1.0.69) | `1.0.69` | MIT OR Apache-2.0 |
| [thiserror-impl](https://crates.io/crates/thiserror-impl/2.0.21) | `2.0.21` | MIT OR Apache-2.0 |
| [time](https://crates.io/crates/time/0.3.55) | `0.3.55` | MIT OR Apache-2.0 |
| [time-core](https://crates.io/crates/time-core/0.1.9) | `0.1.9` | MIT OR Apache-2.0 |
| [time-macros](https://crates.io/crates/time-macros/0.2.32) | `0.2.32` | MIT OR Apache-2.0 |
| [tinystr](https://crates.io/crates/tinystr/0.8.5) | `0.8.5` | Unicode-3.0 |
| [tinyvec](https://crates.io/crates/tinyvec/1.13.3) | `1.13.3` | Zlib OR Apache-2.0 OR MIT |
| [tokio](https://crates.io/crates/tokio/1.54.1) | `1.54.1` | MIT |
| [tokio-macros](https://crates.io/crates/tokio-macros/2.7.2) | `2.7.2` | MIT |
| [tokio-rustls](https://crates.io/crates/tokio-rustls/0.26.6) | `0.26.6` | MIT OR Apache-2.0 |
| [tokio-util](https://crates.io/crates/tokio-util/0.7.20) | `0.7.20` | MIT |
| [toml](https://crates.io/crates/toml/0.8.2) | `0.8.2` | MIT OR Apache-2.0 |
| [toml](https://crates.io/crates/toml/1.1.8%2Bspec-1.1.0) | `1.1.8+spec-1.1.0` | MIT OR Apache-2.0 |
| [toml_datetime](https://crates.io/crates/toml_datetime/0.6.3) | `0.6.3` | MIT OR Apache-2.0 |
| [toml_datetime](https://crates.io/crates/toml_datetime/1.1.2%2Bspec-1.1.0) | `1.1.2+spec-1.1.0` | MIT OR Apache-2.0 |
| [toml_edit](https://crates.io/crates/toml_edit/0.19.15) | `0.19.15` | MIT OR Apache-2.0 |
| [toml_edit](https://crates.io/crates/toml_edit/0.20.2) | `0.20.2` | MIT OR Apache-2.0 |
| [toml_edit](https://crates.io/crates/toml_edit/0.25.17%2Bspec-1.1.0) | `0.25.17+spec-1.1.0` | MIT OR Apache-2.0 |
| [toml_parser](https://crates.io/crates/toml_parser/1.1.5%2Bspec-1.1.0) | `1.1.5+spec-1.1.0` | MIT OR Apache-2.0 |
| [toml_writer](https://crates.io/crates/toml_writer/1.1.3%2Bspec-1.1.0) | `1.1.3+spec-1.1.0` | MIT OR Apache-2.0 |
| [tower](https://crates.io/crates/tower/0.5.3) | `0.5.3` | MIT |
| [tower-http](https://crates.io/crates/tower-http/0.6.11) | `0.6.11` | MIT |
| [tower-layer](https://crates.io/crates/tower-layer/0.3.3) | `0.3.3` | MIT |
| [tower-service](https://crates.io/crates/tower-service/0.3.3) | `0.3.3` | MIT |
| [tracing](https://crates.io/crates/tracing/0.1.44) | `0.1.44` | MIT |
| [tracing-attributes](https://crates.io/crates/tracing-attributes/0.1.31) | `0.1.31` | MIT |
| [tracing-core](https://crates.io/crates/tracing-core/0.1.36) | `0.1.36` | MIT |
| [tray-icon](https://crates.io/crates/tray-icon/0.25.1) | `0.25.1` | MIT OR Apache-2.0 |
| [try-lock](https://crates.io/crates/try-lock/0.2.5) | `0.2.5` | MIT |
| [typeid](https://crates.io/crates/typeid/1.0.3) | `1.0.3` | MIT OR Apache-2.0 |
| [typenum](https://crates.io/crates/typenum/1.20.1) | `1.20.1` | MIT OR Apache-2.0 |
| [unicode-ident](https://crates.io/crates/unicode-ident/1.0.27) | `1.0.27` | (MIT OR Apache-2.0) AND Unicode-3.0 |
| [unicode-segmentation](https://crates.io/crates/unicode-segmentation/1.13.3) | `1.13.3` | MIT OR Apache-2.0 |
| [untrusted](https://crates.io/crates/untrusted/0.9.0) | `0.9.0` | ISC |
| [url](https://crates.io/crates/url/2.5.8) | `2.5.8` | MIT OR Apache-2.0 |
| [urlpattern](https://crates.io/crates/urlpattern/0.6.0) | `0.6.0` | MIT |
| [utf8_iter](https://crates.io/crates/utf8_iter/1.1.0) | `1.1.0` | Apache-2.0 OR MIT |
| [utf8parse](https://crates.io/crates/utf8parse/0.2.2) | `0.2.2` | Apache-2.0 OR MIT |
| [utf_types](https://crates.io/crates/utf_types/1.0.0) | `1.0.0` | Apache-2.0 OR MIT |
| [uuid](https://crates.io/crates/uuid/1.29.0) | `1.29.0` | Apache-2.0 OR MIT |
| [vcpkg](https://crates.io/crates/vcpkg/0.2.15) | `0.2.15` | MIT/Apache-2.0 |
| [version-compare](https://crates.io/crates/version-compare/0.2.1) | `0.2.1` | MIT |
| [version_check](https://crates.io/crates/version_check/0.9.5) | `0.9.5` | MIT/Apache-2.0 |
| [vswhom](https://crates.io/crates/vswhom/0.1.0) | `0.1.0` | MIT |
| [vswhom-sys](https://crates.io/crates/vswhom-sys/0.1.3) | `0.1.3` | MIT |
| [walkdir](https://crates.io/crates/walkdir/2.5.0) | `2.5.0` | Unlicense/MIT |
| [want](https://crates.io/crates/want/0.3.2) | `0.3.2` | MIT |
| [wasi](https://crates.io/crates/wasi/0.11.1%2Bwasi-snapshot-preview1) | `0.11.1+wasi-snapshot-preview1` | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| [wasip2](https://crates.io/crates/wasip2/1.0.4%2Bwasi-0.2.12) | `1.0.4+wasi-0.2.12` | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| [wasm-bindgen](https://crates.io/crates/wasm-bindgen/0.2.130) | `0.2.130` | MIT OR Apache-2.0 |
| [wasm-bindgen-futures](https://crates.io/crates/wasm-bindgen-futures/0.4.80) | `0.4.80` | MIT OR Apache-2.0 |
| [wasm-bindgen-macro](https://crates.io/crates/wasm-bindgen-macro/0.2.130) | `0.2.130` | MIT OR Apache-2.0 |
| [wasm-bindgen-macro-support](https://crates.io/crates/wasm-bindgen-macro-support/0.2.130) | `0.2.130` | MIT OR Apache-2.0 |
| [wasm-bindgen-shared](https://crates.io/crates/wasm-bindgen-shared/0.2.130) | `0.2.130` | MIT OR Apache-2.0 |
| [wasm-streams](https://crates.io/crates/wasm-streams/0.4.2) | `0.4.2` | MIT OR Apache-2.0 |
| [wasm-streams](https://crates.io/crates/wasm-streams/0.5.0) | `0.5.0` | MIT OR Apache-2.0 |
| [web-sys](https://crates.io/crates/web-sys/0.3.107) | `0.3.107` | MIT OR Apache-2.0 |
| [web-time](https://crates.io/crates/web-time/1.1.0) | `1.1.0` | MIT OR Apache-2.0 |
| [web_atoms](https://crates.io/crates/web_atoms/0.2.6) | `0.2.6` | MIT OR Apache-2.0 |
| [webkit2gtk](https://crates.io/crates/webkit2gtk/2.0.2) | `2.0.2` | MIT |
| [webkit2gtk-sys](https://crates.io/crates/webkit2gtk-sys/2.0.2) | `2.0.2` | MIT |
| [webpki-roots](https://crates.io/crates/webpki-roots/1.0.11) | `1.0.11` | CDLA-Permissive-2.0 |
| [webview2-com](https://crates.io/crates/webview2-com/0.39.1) | `0.39.1` | MIT |
| [webview2-com-macros](https://crates.io/crates/webview2-com-macros/0.8.1) | `0.8.1` | MIT |
| [webview2-com-sys](https://crates.io/crates/webview2-com-sys/0.39.1) | `0.39.1` | MIT |
| [winapi](https://crates.io/crates/winapi/0.3.9) | `0.3.9` | MIT/Apache-2.0 |
| [winapi-i686-pc-windows-gnu](https://crates.io/crates/winapi-i686-pc-windows-gnu/0.4.0) | `0.4.0` | MIT/Apache-2.0 |
| [winapi-util](https://crates.io/crates/winapi-util/0.1.11) | `0.1.11` | Unlicense OR MIT |
| [winapi-x86_64-pc-windows-gnu](https://crates.io/crates/winapi-x86_64-pc-windows-gnu/0.4.0) | `0.4.0` | MIT/Apache-2.0 |
| [window-vibrancy](https://crates.io/crates/window-vibrancy/0.8.1) | `0.8.1` | Apache-2.0 OR MIT |
| [windows](https://crates.io/crates/windows/0.62.2) | `0.62.2` | MIT OR Apache-2.0 |
| [windows-collections](https://crates.io/crates/windows-collections/0.3.2) | `0.3.2` | MIT OR Apache-2.0 |
| [windows-core](https://crates.io/crates/windows-core/0.62.2) | `0.62.2` | MIT OR Apache-2.0 |
| [windows-future](https://crates.io/crates/windows-future/0.3.2) | `0.3.2` | MIT OR Apache-2.0 |
| [windows-implement](https://crates.io/crates/windows-implement/0.60.2) | `0.60.2` | MIT OR Apache-2.0 |
| [windows-interface](https://crates.io/crates/windows-interface/0.59.3) | `0.59.3` | MIT OR Apache-2.0 |
| [windows-link](https://crates.io/crates/windows-link/0.2.1) | `0.2.1` | MIT OR Apache-2.0 |
| [windows-numerics](https://crates.io/crates/windows-numerics/0.3.1) | `0.3.1` | MIT OR Apache-2.0 |
| [windows-result](https://crates.io/crates/windows-result/0.4.1) | `0.4.1` | MIT OR Apache-2.0 |
| [windows-strings](https://crates.io/crates/windows-strings/0.5.1) | `0.5.1` | MIT OR Apache-2.0 |
| [windows-sys](https://crates.io/crates/windows-sys/0.45.0) | `0.45.0` | MIT OR Apache-2.0 |
| [windows-sys](https://crates.io/crates/windows-sys/0.52.0) | `0.52.0` | MIT OR Apache-2.0 |
| [windows-sys](https://crates.io/crates/windows-sys/0.61.2) | `0.61.2` | MIT OR Apache-2.0 |
| [windows-targets](https://crates.io/crates/windows-targets/0.42.2) | `0.42.2` | MIT OR Apache-2.0 |
| [windows-targets](https://crates.io/crates/windows-targets/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [windows-threading](https://crates.io/crates/windows-threading/0.2.1) | `0.2.1` | MIT OR Apache-2.0 |
| [windows-version](https://crates.io/crates/windows-version/0.1.7) | `0.1.7` | MIT OR Apache-2.0 |
| [windows_aarch64_gnullvm](https://crates.io/crates/windows_aarch64_gnullvm/0.42.2) | `0.42.2` | MIT OR Apache-2.0 |
| [windows_aarch64_gnullvm](https://crates.io/crates/windows_aarch64_gnullvm/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [windows_aarch64_msvc](https://crates.io/crates/windows_aarch64_msvc/0.42.2) | `0.42.2` | MIT OR Apache-2.0 |
| [windows_aarch64_msvc](https://crates.io/crates/windows_aarch64_msvc/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [windows_i686_gnu](https://crates.io/crates/windows_i686_gnu/0.42.2) | `0.42.2` | MIT OR Apache-2.0 |
| [windows_i686_gnu](https://crates.io/crates/windows_i686_gnu/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [windows_i686_gnullvm](https://crates.io/crates/windows_i686_gnullvm/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [windows_i686_msvc](https://crates.io/crates/windows_i686_msvc/0.42.2) | `0.42.2` | MIT OR Apache-2.0 |
| [windows_i686_msvc](https://crates.io/crates/windows_i686_msvc/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [windows_x86_64_gnu](https://crates.io/crates/windows_x86_64_gnu/0.42.2) | `0.42.2` | MIT OR Apache-2.0 |
| [windows_x86_64_gnu](https://crates.io/crates/windows_x86_64_gnu/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [windows_x86_64_gnullvm](https://crates.io/crates/windows_x86_64_gnullvm/0.42.2) | `0.42.2` | MIT OR Apache-2.0 |
| [windows_x86_64_gnullvm](https://crates.io/crates/windows_x86_64_gnullvm/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [windows_x86_64_msvc](https://crates.io/crates/windows_x86_64_msvc/0.42.2) | `0.42.2` | MIT OR Apache-2.0 |
| [windows_x86_64_msvc](https://crates.io/crates/windows_x86_64_msvc/0.52.6) | `0.52.6` | MIT OR Apache-2.0 |
| [winnow](https://crates.io/crates/winnow/0.5.40) | `0.5.40` | MIT |
| [winnow](https://crates.io/crates/winnow/1.0.4) | `1.0.4` | MIT |
| [winreg](https://crates.io/crates/winreg/0.56.0) | `0.56.0` | MIT |
| [wit-bindgen](https://crates.io/crates/wit-bindgen/0.57.1) | `0.57.1` | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| [writeable](https://crates.io/crates/writeable/0.6.4) | `0.6.4` | Unicode-3.0 |
| [wry](https://crates.io/crates/wry/0.57.1) | `0.57.1` | Apache-2.0 OR MIT |
| [x11](https://crates.io/crates/x11/2.21.0) | `2.21.0` | MIT |
| [x11-dl](https://crates.io/crates/x11-dl/2.21.0) | `2.21.0` | MIT |
| [yoke](https://crates.io/crates/yoke/0.8.4) | `0.8.4` | Unicode-3.0 |
| [yoke-derive](https://crates.io/crates/yoke-derive/0.8.4) | `0.8.4` | Unicode-3.0 |
| [zerofrom](https://crates.io/crates/zerofrom/0.1.8) | `0.1.8` | Unicode-3.0 |
| [zerofrom-derive](https://crates.io/crates/zerofrom-derive/0.1.8) | `0.1.8` | Unicode-3.0 |
| [zeroize](https://crates.io/crates/zeroize/1.9.1) | `1.9.1` | Apache-2.0 OR MIT |
| [zerotrie](https://crates.io/crates/zerotrie/0.2.5) | `0.2.5` | Unicode-3.0 |
| [zerovec](https://crates.io/crates/zerovec/0.11.9) | `0.11.9` | Unicode-3.0 |
| [zerovec-derive](https://crates.io/crates/zerovec-derive/0.11.7) | `0.11.7` | Unicode-3.0 |
| [zlib-rs](https://crates.io/crates/zlib-rs/0.6.8) | `0.6.8` | Zlib |
| [zmij](https://crates.io/crates/zmij/1.0.23) | `1.0.23` | MIT |

## JavaScript 依赖

| 组件 | 版本 | 上游声明许可 |
| --- | --- | --- |
| [@adobe/react-spectrum](https://www.npmjs.com/package/@adobe/react-spectrum/v/3.47.7) | `3.47.7` | Apache-2.0 |
| [@adobe/react-spectrum-ui](https://www.npmjs.com/package/@adobe/react-spectrum-ui/v/1.2.1) | `1.2.1` | Apache-2.0 |
| [@adobe/react-spectrum-workflow](https://www.npmjs.com/package/@adobe/react-spectrum-workflow/v/2.3.5) | `2.3.5` | Apache-2.0 |
| [@babel/runtime](https://www.npmjs.com/package/@babel/runtime/v/7.29.10) | `7.29.10` | MIT |
| [@codemirror/autocomplete](https://www.npmjs.com/package/@codemirror/autocomplete/v/6.20.4) | `6.20.4` | MIT |
| [@codemirror/commands](https://www.npmjs.com/package/@codemirror/commands/v/6.11.1) | `6.11.1` | MIT |
| [@codemirror/lang-json](https://www.npmjs.com/package/@codemirror/lang-json/v/6.0.2) | `6.0.2` | MIT |
| [@codemirror/language](https://www.npmjs.com/package/@codemirror/language/v/6.13.1) | `6.13.1` | MIT |
| [@codemirror/lint](https://www.npmjs.com/package/@codemirror/lint/v/6.9.7) | `6.9.7` | MIT |
| [@codemirror/merge](https://www.npmjs.com/package/@codemirror/merge/v/6.12.3) | `6.12.3` | MIT |
| [@codemirror/search](https://www.npmjs.com/package/@codemirror/search/v/6.7.2) | `6.7.2` | MIT |
| [@codemirror/state](https://www.npmjs.com/package/@codemirror/state/v/6.7.6) | `6.7.6` | MIT |
| [@codemirror/streamparser](https://www.npmjs.com/package/@codemirror/streamparser/v/6.0.0) | `6.0.0` | MIT |
| [@codemirror/theme-one-dark](https://www.npmjs.com/package/@codemirror/theme-one-dark/v/6.1.3) | `6.1.3` | MIT |
| [@codemirror/view](https://www.npmjs.com/package/@codemirror/view/v/6.43.15) | `6.43.15` | MIT |
| [@esbuild/darwin-arm64](https://www.npmjs.com/package/@esbuild/darwin-arm64/v/0.28.2) | `0.28.2` | MIT |
| [@heroui/react](https://www.npmjs.com/package/@heroui/react/v/3.2.7) | `3.2.7` | Apache-2.0 |
| [@heroui/styles](https://www.npmjs.com/package/@heroui/styles/v/3.2.7) | `3.2.7` | Apache-2.0 |
| [@internationalized/date](https://www.npmjs.com/package/@internationalized/date/v/3.12.4) | `3.12.4` | Apache-2.0 |
| [@internationalized/number](https://www.npmjs.com/package/@internationalized/number/v/3.6.9) | `3.6.9` | Apache-2.0 |
| [@internationalized/string](https://www.npmjs.com/package/@internationalized/string/v/3.2.10) | `3.2.10` | Apache-2.0 |
| [@jridgewell/gen-mapping](https://www.npmjs.com/package/@jridgewell/gen-mapping/v/0.3.13) | `0.3.13` | MIT |
| [@jridgewell/remapping](https://www.npmjs.com/package/@jridgewell/remapping/v/2.3.5) | `2.3.5` | MIT |
| [@jridgewell/resolve-uri](https://www.npmjs.com/package/@jridgewell/resolve-uri/v/3.1.2) | `3.1.2` | MIT |
| [@jridgewell/sourcemap-codec](https://www.npmjs.com/package/@jridgewell/sourcemap-codec/v/1.6.0) | `1.6.0` | MIT |
| [@jridgewell/trace-mapping](https://www.npmjs.com/package/@jridgewell/trace-mapping/v/0.3.31) | `0.3.31` | MIT |
| [@lezer/common](https://www.npmjs.com/package/@lezer/common/v/1.5.5) | `1.5.5` | MIT |
| [@lezer/highlight](https://www.npmjs.com/package/@lezer/highlight/v/1.2.5) | `1.2.5` | MIT |
| [@lezer/json](https://www.npmjs.com/package/@lezer/json/v/1.0.3) | `1.0.3` | MIT |
| [@lezer/lr](https://www.npmjs.com/package/@lezer/lr/v/1.4.12) | `1.4.12` | MIT |
| [@marijn/find-cluster-break](https://www.npmjs.com/package/@marijn/find-cluster-break/v/1.0.4) | `1.0.4` | MIT |
| [@playwright/test](https://www.npmjs.com/package/@playwright/test/v/1.64.1) | `1.64.1` | Apache-2.0 |
| [@radix-ui/primitive](https://www.npmjs.com/package/@radix-ui/primitive/v/1.2.0) | `1.2.0` | MIT |
| [@radix-ui/react-avatar](https://www.npmjs.com/package/@radix-ui/react-avatar/v/1.3.1) | `1.3.1` | MIT |
| [@radix-ui/react-compose-refs](https://www.npmjs.com/package/@radix-ui/react-compose-refs/v/1.1.5) | `1.1.5` | MIT |
| [@radix-ui/react-context](https://www.npmjs.com/package/@radix-ui/react-context/v/1.3.0) | `1.3.0` | MIT |
| [@radix-ui/react-primitive](https://www.npmjs.com/package/@radix-ui/react-primitive/v/2.2.0) | `2.2.0` | MIT |
| [@radix-ui/react-slot](https://www.npmjs.com/package/@radix-ui/react-slot/v/1.5.0) | `1.5.0` | MIT |
| [@radix-ui/react-use-callback-ref](https://www.npmjs.com/package/@radix-ui/react-use-callback-ref/v/1.1.5) | `1.1.5` | MIT |
| [@radix-ui/react-use-is-hydrated](https://www.npmjs.com/package/@radix-ui/react-use-is-hydrated/v/0.1.3) | `0.1.3` | MIT |
| [@radix-ui/react-use-layout-effect](https://www.npmjs.com/package/@radix-ui/react-use-layout-effect/v/1.1.4) | `1.1.4` | MIT |
| [@react-aria/color](https://www.npmjs.com/package/@react-aria/color/v/3.2.1) | `3.2.1` | Apache-2.0 |
| [@react-aria/ssr](https://www.npmjs.com/package/@react-aria/ssr/v/3.10.1) | `3.10.1` | Apache-2.0 |
| [@react-aria/utils](https://www.npmjs.com/package/@react-aria/utils/v/3.34.1) | `3.34.1` | Apache-2.0 |
| [@react-spectrum/color](https://www.npmjs.com/package/@react-spectrum/color/v/3.2.1) | `3.2.1` | Apache-2.0 |
| [@react-spectrum/provider](https://www.npmjs.com/package/@react-spectrum/provider/v/3.11.1) | `3.11.1` | Apache-2.0 |
| [@react-stately/color](https://www.npmjs.com/package/@react-stately/color/v/3.10.1) | `3.10.1` | Apache-2.0 |
| [@react-stately/utils](https://www.npmjs.com/package/@react-stately/utils/v/3.12.1) | `3.12.1` | Apache-2.0 |
| [@react-types/color](https://www.npmjs.com/package/@react-types/color/v/3.2.0) | `3.2.0` | Apache-2.0 |
| [@react-types/shared](https://www.npmjs.com/package/@react-types/shared/v/3.37.0) | `3.37.0` | Apache-2.0 |
| [@rollup/rollup-darwin-arm64](https://www.npmjs.com/package/@rollup/rollup-darwin-arm64/v/4.67.2) | `4.67.2` | MIT |
| [@spectrum-icons/ui](https://www.npmjs.com/package/@spectrum-icons/ui/v/3.7.2) | `3.7.2` | Apache-2.0 |
| [@spectrum-icons/workflow](https://www.npmjs.com/package/@spectrum-icons/workflow/v/4.3.2) | `4.3.2` | Apache-2.0 |
| [@swc/helpers](https://www.npmjs.com/package/@swc/helpers/v/0.5.23) | `0.5.23` | Apache-2.0 |
| [@tailwindcss/node](https://www.npmjs.com/package/@tailwindcss/node/v/4.3.3) | `4.3.3` | MIT |
| [@tailwindcss/oxide](https://www.npmjs.com/package/@tailwindcss/oxide/v/4.3.3) | `4.3.3` | MIT |
| [@tailwindcss/oxide-darwin-arm64](https://www.npmjs.com/package/@tailwindcss/oxide-darwin-arm64/v/4.3.3) | `4.3.3` | MIT |
| [@tailwindcss/vite](https://www.npmjs.com/package/@tailwindcss/vite/v/4.3.3) | `4.3.3` | MIT |
| [@tauri-apps/api](https://www.npmjs.com/package/@tauri-apps/api/v/2.12.4) | `2.12.4` | Apache-2.0 OR MIT |
| [@tauri-apps/cli](https://www.npmjs.com/package/@tauri-apps/cli/v/2.12.4) | `2.12.4` | Apache-2.0 OR MIT |
| [@tauri-apps/cli-darwin-arm64](https://www.npmjs.com/package/@tauri-apps/cli-darwin-arm64/v/2.12.4) | `2.12.4` | Apache-2.0 OR MIT |
| [@tauri-apps/plugin-dialog](https://www.npmjs.com/package/@tauri-apps/plugin-dialog/v/2.8.4) | `2.8.4` | MIT OR Apache-2.0 |
| [@tauri-apps/plugin-fs](https://www.npmjs.com/package/@tauri-apps/plugin-fs/v/2.7.1) | `2.7.1` | MIT OR Apache-2.0 |
| [@types/estree](https://www.npmjs.com/package/@types/estree/v/1.0.10) | `1.0.10` | MIT |
| [@types/node](https://www.npmjs.com/package/@types/node/v/26.6.6) | `26.6.6` | MIT |
| [@types/react](https://www.npmjs.com/package/@types/react/v/19.3.0) | `19.3.0` | MIT |
| [@types/react-dom](https://www.npmjs.com/package/@types/react-dom/v/19.3.0) | `19.3.0` | MIT |
| [@uiw/codemirror-extensions-basic-setup](https://www.npmjs.com/package/@uiw/codemirror-extensions-basic-setup/v/4.25.12) | `4.25.12` | MIT |
| [@uiw/react-codemirror](https://www.npmjs.com/package/@uiw/react-codemirror/v/4.25.12) | `4.25.12` | MIT |
| [aria-hidden](https://www.npmjs.com/package/aria-hidden/v/1.2.6) | `1.2.6` | MIT |
| [client-only](https://www.npmjs.com/package/client-only/v/0.0.1) | `0.0.1` | MIT |
| [clsx](https://www.npmjs.com/package/clsx/v/2.1.1) | `2.1.1` | MIT |
| [codemirror](https://www.npmjs.com/package/codemirror/v/6.0.2) | `6.0.2` | MIT |
| [crelt](https://www.npmjs.com/package/crelt/v/1.0.7) | `1.0.7` | MIT |
| [csstype](https://www.npmjs.com/package/csstype/v/3.2.3) | `3.2.3` | MIT |
| [detect-libc](https://www.npmjs.com/package/detect-libc/v/2.1.2) | `2.1.2` | Apache-2.0 |
| [dom-helpers](https://www.npmjs.com/package/dom-helpers/v/5.2.1) | `5.2.1` | MIT |
| [enhanced-resolve](https://www.npmjs.com/package/enhanced-resolve/v/5.26.0) | `5.26.0` | MIT |
| [esbuild](https://www.npmjs.com/package/esbuild/v/0.28.2) | `0.28.2` | MIT |
| [fdir](https://www.npmjs.com/package/fdir/v/6.5.0) | `6.5.0` | MIT |
| [fsevents](https://www.npmjs.com/package/fsevents/v/2.3.3) | `2.3.3` | MIT |
| [graceful-fs](https://www.npmjs.com/package/graceful-fs/v/4.2.11) | `4.2.11` | ISC |
| [html-parse-stringify](https://www.npmjs.com/package/html-parse-stringify/v/4.0.1) | `4.0.1` | MIT |
| [i18next](https://www.npmjs.com/package/i18next/v/27.1.1) | `27.1.1` | MIT |
| [input-otp](https://www.npmjs.com/package/input-otp/v/1.5.0) | `1.5.0` | MIT |
| [jiti](https://www.npmjs.com/package/jiti/v/2.7.0) | `2.7.0` | MIT |
| [js-tokens](https://www.npmjs.com/package/js-tokens/v/4.0.0) | `4.0.0` | MIT |
| [jsonc-parser](https://www.npmjs.com/package/jsonc-parser/v/3.3.1) | `3.3.1` | MIT |
| [lightningcss](https://www.npmjs.com/package/lightningcss/v/1.32.0) | `1.32.0` | MPL-2.0 |
| [lightningcss-darwin-arm64](https://www.npmjs.com/package/lightningcss-darwin-arm64/v/1.32.0) | `1.32.0` | MPL-2.0 |
| [loose-envify](https://www.npmjs.com/package/loose-envify/v/1.4.0) | `1.4.0` | MIT |
| [lucide-react](https://www.npmjs.com/package/lucide-react/v/1.66.0) | `1.66.0` | ISC |
| [magic-string](https://www.npmjs.com/package/magic-string/v/0.30.21) | `0.30.21` | MIT |
| [nanoid](https://www.npmjs.com/package/nanoid/v/3.3.20) | `3.3.20` | MIT |
| [object-assign](https://www.npmjs.com/package/object-assign/v/4.1.1) | `4.1.1` | MIT |
| [picocolors](https://www.npmjs.com/package/picocolors/v/1.1.1) | `1.1.1` | ISC |
| [picomatch](https://www.npmjs.com/package/picomatch/v/4.0.7) | `4.0.7` | MIT |
| [playwright](https://www.npmjs.com/package/playwright/v/1.64.1) | `1.64.1` | Apache-2.0 |
| [playwright-core](https://www.npmjs.com/package/playwright-core/v/1.64.1) | `1.64.1` | Apache-2.0 |
| [postcss](https://www.npmjs.com/package/postcss/v/8.5.32) | `8.5.32` | MIT |
| [prop-types](https://www.npmjs.com/package/prop-types/v/15.8.1) | `15.8.1` | MIT |
| [react](https://www.npmjs.com/package/react/v/19.3.1) | `19.3.1` | MIT |
| [react-aria](https://www.npmjs.com/package/react-aria/v/3.53.1) | `3.53.1` | Apache-2.0 |
| [react-aria-components](https://www.npmjs.com/package/react-aria-components/v/1.22.1) | `1.22.1` | Apache-2.0 |
| [react-dom](https://www.npmjs.com/package/react-dom/v/19.3.1) | `19.3.1` | MIT |
| [react-i18next](https://www.npmjs.com/package/react-i18next/v/18.0.1) | `18.0.1` | MIT |
| [react-is](https://www.npmjs.com/package/react-is/v/16.13.1) | `16.13.1` | MIT |
| [react-stately](https://www.npmjs.com/package/react-stately/v/3.51.0) | `3.51.0` | Apache-2.0 |
| [react-transition-group](https://www.npmjs.com/package/react-transition-group/v/4.4.5) | `4.4.5` | BSD-3-Clause |
| [rollup](https://www.npmjs.com/package/rollup/v/4.67.2) | `4.67.2` | MIT |
| [scheduler](https://www.npmjs.com/package/scheduler/v/0.28.0) | `0.28.0` | MIT |
| [source-map-js](https://www.npmjs.com/package/source-map-js/v/1.2.2) | `1.2.2` | BSD-3-Clause |
| [style-mod](https://www.npmjs.com/package/style-mod/v/4.1.4) | `4.1.4` | MIT |
| [tailwind-variants](https://www.npmjs.com/package/tailwind-variants/v/3.3.1) | `3.3.1` | MIT |
| [tailwindcss](https://www.npmjs.com/package/tailwindcss/v/4.3.3) | `4.3.3` | MIT |
| [tapable](https://www.npmjs.com/package/tapable/v/2.3.3) | `2.3.3` | MIT |
| [tinyglobby](https://www.npmjs.com/package/tinyglobby/v/0.2.17) | `0.2.17` | MIT |
| [tslib](https://www.npmjs.com/package/tslib/v/2.9.1) | `2.9.1` | 0BSD |
| [tw-animate-css](https://www.npmjs.com/package/tw-animate-css/v/1.4.0) | `1.4.0` | MIT |
| [typescript](https://www.npmjs.com/package/typescript/v/5.9.3) | `5.9.3` | Apache-2.0 |
| [undici-types](https://www.npmjs.com/package/undici-types/v/8.9.0) | `8.9.0` | MIT |
| [use-sync-external-store](https://www.npmjs.com/package/use-sync-external-store/v/1.7.0) | `1.7.0` | MIT |
| [vite](https://www.npmjs.com/package/vite/v/7.3.8) | `7.3.8` | MIT |
| [w3c-keyname](https://www.npmjs.com/package/w3c-keyname/v/2.2.8) | `2.2.8` | MIT |
