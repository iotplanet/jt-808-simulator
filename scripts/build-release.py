"""在发行构建中统一处理本机源码路径，并按目标平台选择 Tauri 格式。"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess

from release import native_platform
from version import ROOT, check

FORMATS = {'macos': 'app,dmg', 'windows': 'nsis', 'linux': 'deb,appimage'}


def build(target=None, offline=False):
    check()
    system, _ = native_platform(target)
    pnpm = shutil.which('pnpm') or 'pnpm'
    env = os.environ.copy()
    # 用分隔符传给 Cargo，保留包含空格的 Windows 用户目录和额外编译选项。
    flags = env.get('CARGO_ENCODED_RUSTFLAGS')
    flags = flags.split('\x1f') if flags else env.get('RUSTFLAGS', '').split()
    home = Path.home()
    for path, alias in [(home, '/home/build'), (Path(os.environ.get('CARGO_HOME', home / '.cargo')), '/cargo'),
                        (ROOT, '/src')]:
        flags.append(f'--remap-path-prefix={path.resolve()}={alias}')
    env['CARGO_ENCODED_RUSTFLAGS'] = '\x1f'.join(flags)
    env['APPIMAGE_EXTRACT_AND_RUN'] = '1'
    cargo = ['--locked'] + (['--offline'] if offline else [])
    arch = ['--target', target] if target else []
    commands = [
        [pnpm, '--filter', '@jt808/web', 'build'],
        ['cargo', 'build', '--release', '-p', 'jt808-cli', '-p', 'jt808-web', *arch, *cargo],
        [pnpm, '--filter', '@jt808/desktop', 'tauri', 'build', '--ci', *arch,
         '--bundles', FORMATS[system], '--', *cargo],
    ]
    for command in commands:
        subprocess.run(command, cwd=ROOT, env=env, check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--target')
    parser.add_argument('--offline', action='store_true')
    args = parser.parse_args()
    build(args.target, args.offline)
