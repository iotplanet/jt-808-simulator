"""使用临时卷和随机回环端口验证本地 Web 镜像，测试结束清理自建资源。"""
import json
import subprocess
import sys
import time
import urllib.request
import uuid


def docker(*args):
    return subprocess.check_output(['docker', *args], text=True, timeout=60).strip()


def smoke(image):
    json.loads(docker('run', '--rm', image, '--capabilities'))
    volume = docker('volume', 'create', 'jt808-release-' + uuid.uuid4().hex)
    try:
        for cycle in range(2):
            container = docker('run', '-d', '-p', '127.0.0.1::3000',
                               '-v', volume + ':/data', image)
            try:
                address = docker('port', container, '3000/tcp')
                if not address.startswith('127.0.0.1:'):
                    raise ValueError(address)
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                for attempt in range(60):
                    try:
                        with opener.open(f'http://{address}/api/v1/initialization', timeout=3) as resp:
                            assert json.load(resp)['registrationOpen'] is False
                        break
                    except OSError:
                        if attempt == 59:
                            raise
                        time.sleep(.25)
                with opener.open(f'http://{address}/', timeout=5) as resp:
                    assert b'JT808 Simulator' in resp.read()
                with opener.open(f'http://{address}/THIRD_PARTY_LICENSES.txt', timeout=5) as resp:
                    notices = resp.read()
                    assert b'===== npm | react | ' in notices and b'LICENSE-WHATWG' in notices
                    assert b'-unknown-linux-gnu' in notices
                docker('exec', container, 'test', '-s', '/data/workspace.sqlite3')
                if cycle == 0:
                    docker('exec', container, 'touch', '/data/volume-check')
                else:
                    docker('exec', container, 'test', '-f', '/data/volume-check')
            finally:
                try:
                    docker('stop', '-t', '30', container)
                finally:
                    docker('rm', '-f', container)
    finally:
        docker('volume', 'rm', volume)
    print('Web 容器启动、首页、初始化、数据卷重用通过')


if __name__ == '__main__':
    smoke(sys.argv[1])
