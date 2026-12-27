"""打包当前原生构建，检查完整发行矩阵并生成校验码与下载表。"""
import argparse
import hashlib
import itertools
from pathlib import Path
import platform
import shutil
import subprocess
import tarfile
import tempfile
import zipfile

from version import ROOT, check
from release_licenses import FILE, verify

PLATFORMS = ('macos', 'windows', 'linux')
ARCHES = ('arm64', 'x64')
BUNDLES = {'macos': {'dmg': '.dmg'}, 'windows': {'nsis': '-setup.exe'},
           'linux': {'deb': '.deb'}}
LEGAL = ('LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md')
RELEASE = ROOT / 'target/release'


def filenames(version, system, arch):
    def prefix(product):
        return f'jt808-simulator-{product}-{version}-{system}-{arch}'
    suffix = '.zip' if system == 'windows' else '.tar.gz'
    names = {product: prefix(product) + suffix for product in ('cli', 'web')}
    if system == 'windows':
        names['portable'] = prefix('desktop') + '-portable.zip'
    for kind, extension in BUNDLES[system].items():
        names[kind] = prefix('desktop') + extension
    return names


def copy(source, dest):
    if source.is_symlink() or not source.is_file():
        raise ValueError(f'缺失或不允许的发行文件 {source}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, dest)


def archive(folder, path):
    files = sorted(f for f in folder.rglob('*') if not f.is_dir())
    for file in files:
        if file.is_symlink() or any(c.isspace() for c in file.relative_to(folder.parent).as_posix()):
            raise ValueError(f'发行包内的路径包含空白或符号链接 {file}')
    if path.suffix == '.zip':
        with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as stream:
            for file in files:
                stream.write(file, file.relative_to(folder.parent))
    else:
        with tarfile.open(path, 'w:gz') as stream:
            for file in files:
                info = stream.gettarinfo(str(file), file.relative_to(folder.parent).as_posix())
                info.uid = info.gid = 0
                info.uname = info.gname = ''
                with file.open('rb') as data:
                    stream.addfile(info, data)


def package(product, system, dest, build=RELEASE):
    exe = '.exe' if system == 'windows' else ''
    folder = 'desktop' if product == 'portable' else product
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / ('jt808-simulator-' + folder)
        text = build / FILE if product == 'cli' else build / 'release-licenses' / f'{folder}-bundle.txt'
        verify(text, folder, build)
        copy(text, root / FILE)
        for filename in LEGAL:
            copy(ROOT / filename, root / filename)
        for file in (ROOT / 'LICENSES').glob('*.txt'):
            copy(file, root / 'LICENSES' / file.name)
        # 安装指南也用作随包说明，去掉文档站的导航元数据。
        readme = root / 'README.md'
        copy(ROOT / 'docs/guide/installation.md', readme)
        guide = readme.read_text(encoding='utf-8')
        if guide.startswith('---\n'):
            _, end, body = guide.partition('\n---\n')
            if not end:
                raise ValueError('安装指南的 frontmatter 未闭合')
            readme.write_text(body.lstrip(), encoding='utf-8')
        if product == 'portable':
            copy(build / 'jt808-desktop.exe', root / 'jt808-simulator-desktop.exe')
            (root / 'portable.marker').touch()
        elif product == 'cli':
            copy(build / ('jt808-simulator' + exe), root / ('jt808-simulator' + exe))
            # 仅允许版本库中的公共 JSON 示例，过滤本地配置与临时产物。
            tracked = subprocess.check_output(['git', 'ls-files', '-z', 'examples'], cwd=ROOT)
            for item in tracked.decode().split('\0'):
                if item.endswith('.json'):
                    copy(ROOT / item, root / item)
        elif product == 'web':
            copy(build / ('jt808-simulator-web' + exe), root / ('jt808-simulator-web' + exe))
            dist = ROOT / 'apps/web/dist'
            if (dist / FILE).read_bytes() != text.read_bytes():
                raise ValueError('Web 前端已变化，请重新执行 build-release.py')
            for name in ('index.html', 'app.svg', 'app-7e.svg', FILE):
                copy(dist / name, root / 'web' / name)
            assets = [p for p in (dist / 'assets').iterdir() if p.suffix in ('.js', '.css')]
            if not any(p.suffix == '.js' for p in assets):
                raise ValueError('请先构建 Web 前端')
            for file in assets:
                copy(file, root / 'web/assets' / file.name)
            if system == 'linux':
                for name in ('jt808-simulator-web.service', 'Caddyfile.example', 'nginx.conf', 'compose.yaml'):
                    copy(ROOT / 'deploy' / name, root / 'deploy' / name)
        else:
            raise ValueError(product)
        archive(root, dest)


def native_platform(target=None):
    system = {'Darwin': 'macos', 'Linux': 'linux', 'Windows': 'windows'}[platform.system()]
    host = next(line.split()[1] for line in subprocess.check_output(
        ['rustc', '-vV'], text=True).splitlines() if line.startswith('host:'))
    if target:
        if system != 'macos' or target not in ('aarch64-apple-darwin', 'x86_64-apple-darwin'):
            raise ValueError('只支持在 macOS 上切换 Mac 架构')
        host = target
    arch = {'aarch64': 'arm64', 'x86_64': 'x64'}[host.split('-')[0]]
    return system, arch


def collect(version, out, expected, target=None):
    system, arch = native_platform(target)
    build = ROOT / 'target' / target / 'release' if target else RELEASE
    if expected and expected != f'{system}-{arch}':
        raise ValueError(f'当前编译器目标与构建矩阵不一致 {system}-{arch} / {expected}')
    out.mkdir(exist_ok=True, parents=True)
    names = filenames(version, system, arch)
    for product, name in names.items():
        if product in BUNDLES[system]:
            pattern = '*' + BUNDLES[system][product]
            matches = [f for f in (build / 'bundle' / product).glob(pattern) if f'_{version}_' in f.name]
            if len(matches) != 1:
                raise ValueError(f'请检查 {product} 构建产物 {matches}')
            copy(matches[0], out / name)
        else:
            package(product, system, out / name, build)
    return names.values()


def checksums(out, names):
    expected = set(names)
    found = {f.name for f in out.iterdir() if f.name != 'SHA256SUMS'}
    if found != expected:
        raise ValueError(f'缺失 {expected-found}，多余 {found-expected}')
    lines = []
    for name in sorted(expected):
        file = out / name
        if file.is_symlink() or not file.is_file() or not file.stat().st_size:
            raise ValueError(name)
        with file.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        lines.append(f'{digest}  {name}\n')
    return ''.join(lines)


def summarize(version, out, names):
    manifest = checksums(out, names)
    (out / 'SHA256SUMS').write_text(manifest, encoding='utf-8', newline='\n')
    print(f'{version} · {len(manifest.splitlines())} 个发行文件')


def merge(version, incoming, out):
    # 各自校验后再合并，避免同名 SHA256SUMS 在下载时相互覆盖。
    batches = {}
    for system, arch in itertools.product(PLATFORMS, ARCHES):
        folder = incoming / f'packages-{system}-{arch}'
        names = filenames(version, system, arch).values()
        if checksums(folder, names) != (folder / 'SHA256SUMS').read_text(encoding='utf-8'):
            raise ValueError(f'校验值不匹配 {folder.name}')
        batches[folder] = names
    if set(incoming.iterdir()) != set(batches):
        raise ValueError('构建平台与预期不一致')
    out.mkdir(parents=True, exist_ok=True)
    for folder, names in batches.items():
        for name in names:
            copy(folder / name, out / name)


def matrix(version):
    return [name for system, arch in itertools.product(PLATFORMS, ARCHES)
            for name in filenames(version, system, arch).values()]


def notes(version, repository):
    base = f'https://github.com/{repository}/releases/download/v{version}/'
    lines = ['JT/T 808 终端模拟器，支持 2011、2013、2019 和混合 TCP/UDP 模拟。', '',
             '发行包最多同时模拟 100 台终端，CLI 按单次运行计算，Web 和 Desktop 按单个执行端合计。仅用于自有或已获授权的服务端。', '',
             '| 系统 | 架构 | Desktop | CLI | Web |', '|---|---|---|---|---|']
    for system, arch in itertools.product(PLATFORMS, ARCHES):
        files = filenames(version, system, arch)
        links = {k: f'[{k.upper()}]({base}{v})' for k, v in files.items()}
        cli, web = links.pop('cli'), links.pop('web')
        desktop = ' · '.join(links.values())
        lines.append(f'| {system} | {arch} | {desktop} | {cli} | {web} |')
    lines.extend(['', 'Windows 绿色版请解压完整 ZIP，保留 portable.marker。需要 WebView2。'
                  'Windows 包未商业签名，macOS 使用临时签名且未公证。请先核对来源及校验值。', '',
                  f'[SHA256SUMS]({base}SHA256SUMS) · [安装和升级](https://github.com/{repository}/blob/v{version}/docs/guide/installation.md)'
                  f' · [更新日志](https://github.com/{repository}/blob/v{version}/CHANGELOG.md)'])
    return '\n'.join(lines) + '\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['package', 'aggregate'])
    parser.add_argument('--out', type=Path, default=ROOT / 'artifacts/release')
    parser.add_argument('--platform')
    parser.add_argument('--target')
    parser.add_argument('--repository', default='iotplanet/jt-808-simulator')
    parser.add_argument('--notes', type=Path)
    parser.add_argument('--incoming', type=Path)
    args = parser.parse_args()
    version = check()
    if args.operation == 'package':
        summarize(version, args.out, collect(version, args.out, args.platform, args.target))
    else:
        if args.incoming:
            merge(version, args.incoming, args.out)
        summarize(version, args.out, matrix(version))
        if args.notes:
            args.notes.write_text(notes(version, args.repository), encoding='utf-8')
