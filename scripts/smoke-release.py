"""从真实压缩包启动 CLI 与 Web，只使用回环地址和临时数据。"""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import urllib.request

from release import native_platform, filenames
from version import ROOT, check
from check_native_licenses import check_native
from release_licenses import FILE, verify, verify_common


def run(work, *args):
    return subprocess.check_output(args, cwd=work, timeout=30, encoding='utf-8')


def cleanup_smoke_directory(directory):
    # taskkill 返回后，WebView2 缓存可能仍被占用，或在遍历时产生新文件。
    # 只重试 Windows 的共享冲突、文件锁和目录非空，累计等待不超过 10.5 秒。
    retries = 13
    for attempt in range(retries + 1):
        try:
            directory.cleanup()
            return
        except OSError as exc:
            if getattr(exc, 'winerror', None) not in (32, 33, 145) or attempt == retries:
                raise
            if attempt == 0:
                print(f'临时目录仍在使用，稍后重试清理 {exc}', flush=True)
            time.sleep(min(.1 * 2 ** attempt, 1))


@contextmanager
def smoke_directory():
    directory = tempfile.TemporaryDirectory(prefix='jt808-smoke-')
    try:
        yield Path(directory.name)
    except BaseException as failure:
        # 保留最初的冒烟失败位置，附上清理失败的文件路径。
        try:
            cleanup_smoke_directory(directory)
        except OSError as exc:
            failure.add_note(f'临时目录清理也失败了 {exc}')
        raise
    else:
        cleanup_smoke_directory(directory)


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
                print('绿色版数据库和 WebView2 目录检查通过，正在关闭测试进程', flush=True)
                return
            time.sleep(.5)
        raise RuntimeError('绿色版没有在预期位置创建数据库和 WebView2 文件')
    finally:
        if app.poll() is None:
            subprocess.run(['taskkill', '/pid', str(app.pid), '/t', '/f'], check=True)
            app.wait(timeout=10)


def check_terminal_limit(cli, web, work):
    # 所有检查只解析参数或执行离线预检，意外使用大容量构建也不会建立连接。
    load = [cli, 'load', '--dry-run', '--profile', 'examples/load/mixed-tcp-udp.json']
    preview = json.loads(run(work, *load))
    if preview['plan']['totalTerminals'] != 100 or preview['networkOpened']:
        raise ValueError('百终端混合配置预检异常')
    for command in (load, [web, '--capabilities']):
        run(work, *command, '--max-terminals', '100')
        result = subprocess.run([*command, '--max-terminals', '101'], cwd=work,
                                capture_output=True, timeout=30)
        if result.returncode != 2 or b'--max-terminals' not in result.stderr:
            raise ValueError(f'{command[0].name} 未正确拒绝超过发行上限的参数')
    result = subprocess.run([cli, 'load', '--dry-run', '--group',
                             'version=2013,range=10000-10100,count=101'],
                            cwd=work, capture_output=True, timeout=30)
    if result.returncode != 2 or json.loads(result.stderr).get('path') != 'groups':
        raise ValueError('CLI 未正确拒绝 101 台终端的运行计划')


def smoke(folder, target=None, strict=False):
    system, arch = native_platform(target)
    version = check()
    names = filenames(version, system, arch)
    build = ROOT / 'target' / (target or '') / 'release'
    check_native(folder, names, build, strict)
    ext = '.exe' if system == 'windows' else ''
    with smoke_directory() as root:
        for product in ('cli', 'web', 'portable'):
            if product in names:
                shutil.unpack_archive(folder / names[product], root)
        for p in root.rglob('*'):
            if any(c.isspace() for c in p.relative_to(root).as_posix()):
                raise ValueError(f'路径含空白 {p}')
        cli = root / 'jt808-simulator-cli'
        web = root / 'jt808-simulator-web'
        for product in ('cli', 'web', 'desktop') if system == 'windows' else ('cli', 'web'):
            app = root / ('jt808-simulator-' + product)
            verify(app / FILE, product, build)
            verify_common(app)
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
        assert subprocess.check_output([binaries[0], '--licenses'], cwd=root, timeout=30) == (cli / FILE).read_bytes()
        run(cli, cli / ('jt808-simulator' + ext), 'verify', 'fixtures', 'examples/fixtures')
        check_terminal_limit(binaries[0], binaries[1], cli)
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
            assert b'id="delimiter"' in get('app-7e.svg')
            assert get(FILE) == (web / FILE).read_bytes()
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
    parser.add_argument('--strict-native', action='store_true')
    args = parser.parse_args()
    smoke(args.folder, args.target, args.strict_native)
