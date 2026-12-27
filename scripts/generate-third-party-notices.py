"""Generate a portable dependency notice from Cargo and pnpm license metadata."""
import argparse
import hashlib
import json
from pathlib import Path
from urllib.parse import quote


def cell(value):
    return str(value).replace('|', '\\|').replace('\n', ' ').replace('\r', ' ')


def collect(cargo, pnpm):
    rust = {}
    for package in cargo['packages']:
        if package.get('source') is None:
            continue
        key = (package['name'], package['version'])
        if not package.get('license'):
            raise ValueError(f'{key[0]}@{key[1]} 未声明许可证，需人工检查 license-file')
        rust[key] = package['license']
    javascript = {}
    for packages in pnpm.values():
        for package in packages:
            if package['name'].startswith('@jt808/') or package['name'] == 'jt808-simulator':
                continue
            license_name = package.get('license')
            if not license_name or license_name.upper() in {'UNKNOWN', 'UNLICENSED'}:
                raise ValueError(f'{package["name"]} 的许可证需人工检查')
            for version in package['versions']:
                key = (package['name'], version)
                previous = javascript.setdefault(key, license_name)
                if previous != license_name:
                    raise ValueError(f'{key[0]}@{key[1]} 存在相互矛盾的许可证声明')
    if not rust or not javascript:
        raise ValueError('依赖清单为空；请检查元数据输入和 pnpm 工作区范围')
    return rust, javascript


def render(root, rust, javascript):
    cargo_hash = hashlib.sha256((root / 'Cargo.lock').read_bytes()).hexdigest()
    pnpm_hash = hashlib.sha256((root / 'pnpm-lock.yaml').read_bytes()).hexdigest()
    lines = [
        '# 第三方组件声明', '',
        '本项目按 [Apache-2.0](LICENSE) 发布，许可范围见 [开源与分发](docs/development/open-source.md)。以下组件保留各自的版权、许可及适用的 NOTICE；根目录的许可不改变第三方许可。', '',
        '本清单由 `scripts/generate-third-party-notices.py` 根据 Cargo 与 pnpm 元数据生成，仅输出包名、版本、声明许可及公共注册表链接，不包含宿主路径或凭据。更新方法见 [开源与分发](docs/development/open-source.md)。', '',
        f'- Rust：{len(rust)} 个外部包版本，包含解析元数据中的平台及构建依赖。',
        f'- JavaScript：{len(javascript)} 个已安装的外部包版本，包含工作区的开发依赖和本机可选包；其他目标平台须重新检查。',
        f'- `Cargo.lock` SHA-256：`{cargo_hash}`。',
        f'- `pnpm-lock.yaml` SHA-256：`{pnpm_hash}`。', '',
        '## 许可边界', '',
        '- 表中保留上游原始许可表达式。`OR` 可按上游条件选择，`AND` 需同时满足，`WITH` 需核对相应例外；旧式斜杠表达式应结合上游文件解释。',
        '- MPL-2.0 组件保留其受保护文件的源代码获取、修改说明及通知要求；它们的代码不能统一改标为 Apache-2.0。',
        '- `ring` 含 BoringSSL 等复用代码；`encoding_rs` 含 WHATWG 编码数据；Unicode 相关组件、`webpki-roots` 的证书数据也有独立或组合许可。分发时须保留对应文本和声明。',
        '- 本文件是源码仓库的依赖清单，不是完整的二进制授权材料。安装包、容器及 Web 产物仍需随附实际使用组件的完整许可证、版权和 NOTICE，并检查系统库及嵌套复用代码。',
        '- 桌面应用图标由本仓库脚本生成；界面图标由 `lucide-react` 提供，其完整许可同时含 ISC 及部分图标继承自 Feather 的 MIT 声明，见 [Lucide / Feather 许可](LICENSES/Lucide-ISC-Feather-MIT.txt)。',
        '- HeroUI 组件及样式、React Aria 基础组件按各自包内 Apache-2.0 声明使用，完整文本和版权分别见 [HeroUI 许可](LICENSES/HeroUI-Apache-2.0.txt) 与 [React Aria 许可](LICENSES/React-Aria-Apache-2.0.txt)。',
        '- 当前字体仅使用本机字体栈，没有随源码附带字体文件或配置远程字体下载。图标与字体的来源、适用版本和分发边界见 [开源与分发](docs/development/open-source.md#图标与字体)。', '',
        '## 随源码附带的工作流模板', '',
        '`.agents/skills/openspec-*/SKILL.md` 为 OpenSpec 工作流模板，文件元数据记录生成器版本 `1.16.0`，保留 MIT 许可；它们不改标为 Apache-2.0。上游版权为 `Copyright (c) 2024 OpenSpec Contributors`，完整许可随仓库保存在 [LICENSES/OpenSpec-MIT.txt](LICENSES/OpenSpec-MIT.txt)。', '',
    ]
    for title, packages, registry in [
        ('Rust 依赖', rust, 'https://crates.io/crates/'),
        ('JavaScript 依赖', javascript, 'https://www.npmjs.com/package/'),
    ]:
        lines.extend([f'## {title}', '', '| 组件 | 版本 | 上游声明许可 |', '| --- | --- | --- |'])
        for (name, version), license_name in sorted(packages.items()):
            separator = '/' if packages is rust else '/v/'
            url = registry + quote(name, safe='@/') + separator + quote(version, safe='')
            lines.append(f'| [{cell(name)}]({url}) | `{cell(version)}` | {cell(license_name)} |')
        lines.append('')
    return '\n'.join(lines)


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cargo-metadata', required=True, type=Path)
    parser.add_argument('--pnpm-licenses', required=True, type=Path)
    parser.add_argument('--output', type=Path, default=root / 'THIRD_PARTY_NOTICES.md')
    parser.add_argument('--check', action='store_true', help='Check that the existing notice matches the supplied metadata')
    args = parser.parse_args()
    rust, javascript = collect(json.loads(args.cargo_metadata.read_text()), json.loads(args.pnpm_licenses.read_text()))
    content = render(root, rust, javascript)
    if args.check:
        if not args.output.is_file() or args.output.read_text() != content:
            parser.exit(1, '第三方组件清单与当前输入不一致，请重新生成并复核。\n')
    else:
        args.output.write_text(content, encoding='utf-8')
    print(f'第三方组件清单：Rust {len(rust)}，JavaScript {len(javascript)}。')


if __name__ == '__main__':
    main()
