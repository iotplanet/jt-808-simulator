"""从当前目标的普通依赖生成可离线阅读的发行许可，禁止回退到只含 SPDX 的清单。"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import quote

from version import ROOT

FILE = 'THIRD_PARTY_LICENSES.txt'
NSIS_NOTICE = 'NSIS-LICENSES.txt'
SUPPLEMENTS = ROOT / 'scripts/licenses'
# 对缺文件的发布包，用 .cargo_vcs_info.json 记录的上游提交锁定补件。
EXCEPTIONS = {
    '0a81fd6928ea3b33c8cd484aa4575d50ffb98012': 'alloc-stdlib-BSD.txt',
    'cc80e4a0a90d499b677fdf7743699b4b3a43a989': 'dlopen2-MIT.txt',
    'edc2caf886175ccaebe86078c9cfe1ae2a187328': 'webview2-rs-MIT.txt',
    'b4167b582b2f75f9a1be75495c41b765344fd03c': 'objc2-LICENSE.md',
    '8852b424193ca41602281b3d7540d7c8ed51e49a': 'objc2-LICENSE.md',
    'd7d2fa23ceaa5e6096c923b081040e5d81b3b9df': 'objc2-LICENSE.md',
    '7b1abfd750a2cacaea71d6a56ecfb83cb7de560b': 'objc2-LICENSE.md',
    '8d214f5477365ffcbcbb7de058c86ed9a518efb7': 'objc2-LICENSE.md',
}
REQUIRED = {
    'encoding_rs': {'COPYRIGHT', 'LICENSE-WHATWG'},
    'matchit': {'LICENSE', 'LICENSE.httprouter'},
    'brotli': {'LICENSE.BSD-3-Clause', 'LICENSE.MIT'},
    'dpi': {'LICENSE', 'LICENSE-LIBM-MIT'},
    'regex-syntax': {'src/unicode_tables/LICENSE-UNICODE'},
    'tracing-core': {'src/spin/LICENSE'},
    'crossbeam-channel': {'LICENSE-THIRD-PARTY'},
    'atomic-waker': {'LICENSE-THIRD-PARTY'},
}
# 只接受已检查过的组合。斜杠沿用上游原文，不自行解释为 AND。
APPROVED = {
    'MIT', 'Apache-2.0', 'MIT OR Apache-2.0', 'Apache-2.0 OR MIT', 'MIT/Apache-2.0',
    'Apache-2.0/MIT', 'Apache-2.0 / MIT', 'BSD-3-Clause', 'BSD-3-Clause/MIT',
    'Zlib', 'Zlib OR Apache-2.0 OR MIT', 'MIT OR Zlib OR Apache-2.0',
    'MIT OR Apache-2.0 OR Zlib', '0BSD OR MIT OR Apache-2.0', 'Unicode-3.0',
    'Unlicense OR MIT', 'Unlicense/MIT', 'CC0-1.0 OR MIT-0 OR Apache-2.0',
    'Apache-2.0 OR BSL-1.0',
}


def read(path):
    value = path.read_text(encoding='utf-8').strip()
    if path.is_symlink() or not value or '\x00' in value:
        raise ValueError(f'无效许可文件 {path.name}')
    return value


def section(kind, name, version, expression, body):
    return f'===== {kind} | {name} | {version} | {expression} =====\n\n{body.strip()}\n\n'


def webview_loader(folder):
    # 与 Microsoft.Web.WebView2 1.0.3800.47 NuGet 中的 build/native 逐字节核对。
    for arch, digest in {
        'arm64': '4a1ca4b518337c508aa0d778b220c6e59558fce21f4fd0d79a6ea944dd9d5208',
        'x64': '89c6b872783b8f6c3cedbff618adb42082d455c615453ae10cfc753f1e8f25d8',
    }.items():
        with (folder / arch / 'WebView2LoaderStatic.lib').open('rb') as binary:
            if hashlib.file_digest(binary, 'sha256').hexdigest() != digest:
                raise ValueError(f'WebView2LoaderStatic.lib {arch} 已变化，请重新核对 SDK')
    body = read(SUPPLEMENTS / 'WebView2-LICENSE.txt') + '\n\n' + read(SUPPLEMENTS / 'WebView2-NOTICE.txt')
    return section('Native', 'WebView2LoaderStatic.lib', '1.0.3800.47', 'BSD-3-Clause', body)


def crate_text(package):
    name, version, expression = (package[k] for k in ('name', 'version', 'license'))
    key = f'{name}@{version}'
    folder = Path(package['manifest_path']).parent
    files = {}
    # 递归保留附带数据和复用代码的许可，跳过未启用的可选 vendored 实现。
    for path in sorted(folder.rglob('*')):
        rel = path.relative_to(folder).as_posix()
        if (path.is_file() and re.match(r'^(licen[cs]e|notice|copyright|copying|unlicense|patents|third.party)([._-]|$)', path.name, re.I)
                and path.suffix not in ('.rs', '.toml')
                and not rel.startswith(('vendor/dbus/', 'sqlcipher/'))):
            files[rel] = read(path)
    if not any('/' not in filename for filename in files):
        vcs = folder / '.cargo_vcs_info.json'
        commit = json.loads(read(vcs))['git']['sha1'] if vcs.exists() else ''
        extra = EXCEPTIONS.get(commit)
        if not extra:
            raise ValueError(f'{key} 未找到上游许可正文，请核对版本和来源')
        files[f'{package["repository"]}/tree/{commit}'] = read(SUPPLEMENTS / extra)
        if extra == 'objc2-LICENSE.md':
            # 上游仅链接 MIT，保留原说明和包内作者信息，不猜测版权年份。
            files['MIT'] = 'Authors (Cargo.toml): ' + ', '.join(package['authors']) + '\n\n' + read(SUPPLEMENTS / 'MIT-terms.txt')
    missing = REQUIRED.get(name, set()) - files.keys()
    if missing:
        raise ValueError(f'{key} 缺少附加声明 {sorted(missing)}')
    if expression == 'MPL-2.0' and key == 'option-ext@0.2.0':
        files['MPL-2.0 source'] = (
            'Unmodified source is reproduced below. Original crate archive:\n'
            'https://static.crates.io/crates/option-ext/option-ext-0.2.0.crate')
        for path in [folder / 'Cargo.toml.orig', folder / 'Cargo.toml', folder / 'README.md',
                     *sorted((folder / 'src').rglob('*.rs'))]:
            files[path.relative_to(folder).as_posix()] = read(path)
    elif expression not in APPROVED and (name, expression) not in {
        ('encoding_rs', '(Apache-2.0 OR MIT) AND BSD-3-Clause'), ('matchit', 'MIT AND BSD-3-Clause'),
        ('brotli', 'BSD-3-Clause AND MIT'), ('dpi', 'Apache-2.0 AND MIT'),
    }:
        raise ValueError(f'{key} 需复核许可及源码提供条件 {expression}')
    body = '\n\n'.join(f'--- {file} ---\n{text}' for file, text in files.items())
    if len(body) < 700 or not re.search(
            r'permission is (hereby )?granted|apache license|redistribution and use|'
            r'mozilla public license|cc0 1.0 universal|unlicense.org|unicode license v3', body, re.I):
        raise ValueError(f'{key} 未找到完整许可条款')
    entry = section('Rust', name, version, expression, body)
    if name == 'libsqlite3-sys':
        # 工作区启用了 bundled。SQLite 的版权声明独立于 Rust 封装的 MIT。
        with (folder / 'sqlite3/sqlite3.c').open(encoding='utf-8') as source:
            header = source.read(4096)
        release = re.search(r'\*\* version ([0-9.]+)\. ', header)
        notice = re.search(r'\*\* The author disclaims copyright.*?never taking more than you give\.', header, re.S)
        if not release or not notice:
            raise ValueError('请核对 SQLite 版本和版权声明')
        entry += section('Native', 'SQLite', release[1], 'Public domain', notice[0])
    if name == 'webview2-com-sys':
        entry += webview_loader(folder)
    return entry


def output(*cmd):
    return subprocess.check_output(cmd, cwd=ROOT, encoding='utf-8')


def generate(products, dest, target=None, offline=False):
    compiler = dict(line.split(': ', 1) for line in output('rustc', '-vV').splitlines() if ': ' in line)
    target = target or compiler['host']
    flags = ['--locked'] + (['--offline'] if offline else [])
    metadata = json.loads(output('cargo', 'metadata', '--format-version', '1', '--filter-platform', target, *flags))
    packages = {p['id']: p for p in metadata['packages']}
    by_name = {}
    for pkg in packages.values():
        key = f'{pkg["name"]} v{pkg["version"]}'
        if key in by_name:
            raise ValueError(f'存在同名同版本的不同来源 {key}')
        by_name[key] = pkg
    inventory = read(ROOT / 'THIRD_PARTY_NOTICES.md')
    cache = {}
    dest.mkdir(parents=True, exist_ok=True)
    workspace = {packages[key]['name']: packages[key]['version'] for key in metadata['workspace_members']}
    for product in products:
        # Cargo tree 的默认去重会标记重复节点。仅取包名和版本，绝不输出本机路径。
        features = ['--features', 'tauri/custom-protocol'] if product == 'desktop' else []
        tree = output('cargo', 'tree', '-p', 'jt808-' + product, '--target', target, *flags, *features,
                      '-e', 'normal,no-proc-macro', '--prefix', 'none', '--format', '{p}|{f}')
        for line in tree.splitlines():
            package, _, features = line.rpartition('|')
            if package.startswith('libsqlite3-sys ') and ('bundled' not in features or 'sqlcipher' in features):
                raise ValueError('请重新核对 SQLite 的链接方式与许可')
            if package.startswith('libdbus-sys ') and 'vendored' in features:
                raise ValueError('请核对内嵌 D-Bus 的分发条件')
        keys = sorted({' '.join(line.rpartition('|')[0].split()[:2]) for line in tree.splitlines() if line.strip()})
        parts = []
        for key in keys:
            pkg = by_name[key]
            if pkg['id'] in metadata['workspace_members']:
                continue
            name, version = pkg['name'], pkg['version']
            row = f'| [{name}](https://crates.io/crates/{name}/{quote(version)}) | `{version}` | {pkg["license"]} |'
            if pkg['source'] != 'registry+https://github.com/rust-lang/crates.io-index' or row not in inventory:
                raise ValueError(f'{key} 来源、版本或许可与第三方清单不符')
            if key not in cache:
                cache[key] = crate_text(pkg)
            parts.append(cache[key])
        if not parts:
            raise ValueError(f'{product} 依赖树为空')
        body = ''
        if product == 'cli':
            body += section('Project', 'JT808 Simulator', workspace['jt808-' + product], 'Apache-2.0', read(ROOT / 'LICENSE'))
            body += section('Project', 'NOTICE', '-', 'NOTICE', read(ROOT / 'NOTICE'))
        body += section('Rust', 'Rust standard library', compiler['release'], 'MIT OR Apache-2.0',
                        f'JT808 Simulator · {product} · {target}\nhttps://doc.rust-lang.org/' + compiler['release'] + '/std/\n\n' + read(ROOT / 'LICENSE'))
        (dest / f'{product}.txt').write_text(body + ''.join(parts), encoding='utf-8', newline='\n')
        print(f'{target} · {product} · {len(parts)} 个 Rust 依赖')


def merge_web(path, directory):
    # 允许从另一平台的发行构建复用前端静态资源，替换已有的 Rust 部分。
    frontend = read(path).split('===== Rust | ', 1)[0]
    if '===== npm | react | ' not in frontend:
        raise ValueError('请先构建 Web 前端及许可文件')
    path.write_text(frontend.rstrip() + '\n\n' + read(directory / 'web.txt') + '\n', encoding='utf-8', newline='\n')


def verify_common(folder):
    originals = [ROOT / name for name in ('LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md')]
    for original in originals + list((ROOT / 'LICENSES').glob('*.txt')):
        if (folder / original.relative_to(ROOT)).read_bytes() != original.read_bytes():
            raise ValueError(f'发行许可不一致 {original.name}')


def verify(path, product, build):
    expected = read(build / 'release-licenses' / f'{product}.txt')
    doc = read(path)
    required = ['===== Project | JT808 Simulator | ', '===== Project | NOTICE | ',
                '===== Rust | tokio | ', '===== Rust | encoding_rs | ', 'LICENSE-WHATWG']
    if product != 'cli':
        required.extend(['===== npm | react | ', '===== npm | @uiw/react-codemirror | ',
                         'Copyright (c) 2021 uiw', '===== npm | lucide-react | '])
    if product == 'web':
        required.append('LICENSE.httprouter')
    if not doc.endswith(expected) or any(s not in doc for s in required):
        raise ValueError(f'{product} 随包许可内容不完整或与当前目标不一致，请重新执行 build-release.py')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--target')
    parser.add_argument('--merge-web', type=Path)
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--dest', type=Path, required=True)
    parser.add_argument('products', choices=['cli', 'web', 'desktop'], nargs='+')
    args = parser.parse_args()
    generate(args.products, args.dest, args.target, args.offline)
    if args.merge_web:
        merge_web(args.merge_web, args.dest)
