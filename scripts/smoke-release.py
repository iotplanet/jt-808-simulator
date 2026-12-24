"""从真实压缩包启动 CLI 与 Web，只使用回环地址和临时数据。"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import urllib.request

from release import native_platform, filenames
from version import check


def run(work, *args):
    return subprocess.check_output(args, cwd=work, timeout=30, encoding='utf-8')


def smoke_windows(folder, temp):
    # 启动时刻意使用不同的工作目录，防止数据落到启动器所在目录。
    env = os.environ.copy()
    env.pop('JT808_DESKTOP_DATA_DIR', None)
    exe = folder / 'jt808-simulator-desktop.exe'
    data = folder / 'data'
    assert (folder / 'portable.marker').is_file() and not data.exists()
    app = subprocess.Popen([exe], cwd=temp, env=env)
    try:
        for _ in range(180):
            if app.poll() is not None:
                raise RuntimeError('绿色版提前退出')
            if (data / 'workspace.sqlite3').is_file() and any((data / 'webview').glob('*')):
                assert not (temp / 'data').exists()
                return
            time.sleep(.5)
        raise RuntimeError('绿色版没有在预期位置创建数据库和 WebView2 文件')
    finally:
        if app.poll() is None:
            subprocess.run(['taskkill', '/pid', str(app.pid), '/t', '/f'], check=True)
            app.wait(timeout=10)


def smoke(folder, target=None):
    system, arch = native_platform(target)
    version = check()
    names = filenames(version, system, arch)
    ext = '.exe' if system == 'windows' else ''
    with tempfile.TemporaryDirectory(prefix='jt808-smoke-') as tmp:
        root = Path(tmp)
        for product in ('cli', 'web', 'portable'):
            if product in names:
                shutil.unpack_archive(folder / names[product], root)
        for p in root.rglob('*'):
            if any(c.isspace() for c in p.relative_to(root).as_posix()):
                raise ValueError(f'路径含空白 {p}')
        cli = root / 'jt808-simulator-cli'
        web = root / 'jt808-simulator-web'
        binaries = [cli / ('jt808-simulator' + ext), web / ('jt808-simulator-web' + ext)]
        if system == 'windows':
            binaries.append(root / 'jt808-simulator-desktop/jt808-simulator-desktop.exe')
        for binary in binaries:
            data = binary.read_bytes()
            home = Path.home()
            if any(str(prefix).encode() in data for prefix in (home, home.as_posix())):
                raise ValueError(f'发行文件含构建账号的本机目录 {binary.name}')
        for app, name in [(cli, 'jt808-simulator'), (web, 'jt808-simulator-web')]:
            assert run(app, app / (name + ext), '--version').strip() == f'{name} {version}'
        run(cli, cli / ('jt808-simulator' + ext), 'verify', 'fixtures', 'examples/fixtures')
        run(cli, cli / ('jt808-simulator' + ext), 'load', '--profile',
            'examples/load/mixed-tcp-udp.json', '--dry-run')
        server = subprocess.Popen([web / ('jt808-simulator-web' + ext), '--port', '0',
                                   '--static-dir', 'web', '--data-dir', 'data'],
                                  cwd=web, stderr=subprocess.PIPE, encoding='utf-8')
        try:
            import concurrent.futures
            pool = concurrent.futures.ThreadPoolExecutor(1)
            try:
                line = pool.submit(server.stderr.readline).result(timeout=30)
            finally:
                pool.shutdown(wait=False)
            if 'listening on 127.0.0.1:' not in line:
                raise RuntimeError(f'Web 启动失败 {line}')
            port = int(line.split('127.0.0.1:')[1].split()[0])
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            def get(path):
                with opener.open(f'http://127.0.0.1:{port}/{path}', timeout=10) as resp:
                    return resp.read()
            assert b'JT808 Simulator' in get('') and b'<svg' in get('app.svg')
            assert json.loads(get('api/v1/initialization'))['registrationOpen'] is False
        finally:
            server.terminate()
            server.wait(timeout=30)
            server.stderr.close()
        if system == 'windows':
            smoke_windows(root / 'jt808-simulator-desktop', root)
    print(f'{system}-{arch} {version} 发行包冒烟通过')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--target')
    args = parser.parse_args()
    smoke(args.folder, args.target)
