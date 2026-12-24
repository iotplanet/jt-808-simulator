"""同步工作区版本和本地包锁定项，外部依赖保持原样。"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import tomllib

ROOT = Path(__file__).resolve().parents[1]
JSON_FILES = ('package.json', 'packages/workbench/package.json', 'apps/web/package.json',
              'apps/desktop/package.json', 'apps/desktop/src-tauri/tauri.conf.json')
VERSION = r'(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-rc\.[1-9]\d*)?'


def package_names():
    members = tomllib.loads((ROOT / 'Cargo.toml').read_text(encoding='utf-8'))['workspace']['members']
    return {tomllib.loads((ROOT / m / 'Cargo.toml').read_text(encoding='utf-8'))['package']['name']
            for m in members}


def check(tag=None):
    version = tomllib.loads((ROOT / 'Cargo.toml').read_text(encoding='utf-8'))['workspace']['package']['version']
    if not re.fullmatch(VERSION, version) or (tag and tag != 'v' + version):
        raise ValueError(f'版本与标签不匹配 {version} / {tag}')
    for name in JSON_FILES:
        if json.loads((ROOT / name).read_text(encoding='utf-8'))['version'] != version:
            raise ValueError(f'{name} 版本不一致')
    names = package_names()
    packages = tomllib.loads((ROOT / 'Cargo.lock').read_text(encoding='utf-8'))['package']
    if {p['name'] for p in packages if 'source' not in p and p['version'] == version} != names:
        raise ValueError('Cargo.lock 工作区版本不一致')
    notice = (ROOT / 'THIRD_PARTY_NOTICES.md').read_text(encoding='utf-8')
    for lock in ('Cargo.lock', 'pnpm-lock.yaml'):
        digest = hashlib.sha256((ROOT / lock).read_bytes().replace(b'\r\n', b'\n')).hexdigest()
        if digest not in notice:
            raise ValueError(f'{lock} 已修改，请检查并重新生成第三方清单')
    return version


def set_version(new):
    if not re.fullmatch(VERSION, new):
        raise ValueError('仅接受 x.y.z 或 x.y.z-rc.N')
    old = check()
    for name in ('Cargo.toml', *JSON_FILES, 'Cargo.lock'):
        path = ROOT / name
        text = path.read_text(encoding='utf-8')
        if name == 'Cargo.lock':
            for member in package_names():
                text = text.replace(f'name = "{member}"\nversion = "{old}"',
                                    f'name = "{member}"\nversion = "{new}"')
        else:
            prefix = 'version = ' if name.endswith('toml') else '"version": '
            text = text.replace(f'{prefix}"{old}"', f'{prefix}"{new}"', 1)
        path.write_text(text, encoding='utf-8', newline='\n')
    # 只改本地包版本，第三方组件列表不变。
    notice = ROOT / 'THIRD_PARTY_NOTICES.md'
    digest = hashlib.sha256((ROOT / 'Cargo.lock').read_bytes()).hexdigest()
    text = re.sub(r'(`Cargo.lock` SHA-256：`)[a-f0-9]{64}', r'\g<1>' + digest,
                  notice.read_text(encoding='utf-8'))
    notice.write_text(text, encoding='utf-8', newline='\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tag')
    parser.add_argument('--set', dest='new')
    args = parser.parse_args()
    if args.new:
        set_version(args.new)
    print(check(args.tag))
