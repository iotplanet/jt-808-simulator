#!/usr/bin/env python3
"""Isolated wall-clock project soak (72h by default); --smoke is never a 72h pass.

Creates its own workspace and Web child; default mode also owns mocks/browser.
SIGTERM/SIGINT requests a durable project stop, final reports and child cleanup.
--target-host uses an existing platform, without mocks or fault injection.
"""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import platform
import secrets
import select
import signal
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request

REPO = Path(__file__).resolve().parent.parent


def utc():
    return datetime.now(timezone.utc).isoformat()


def atomic_json(path, data):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
    tmp.replace(path)


def cpu_seconds(value):
    days, _, rest = value.rpartition('-')
    fields = [float(p) for p in rest.split(':')]
    return (int(days) * 86400 if days else 0) + sum(v * 60 ** i for i, v in enumerate(reversed(fields)))


class Soak:
    def __init__(self, args):
        self.args = args
        self.root = args.output.resolve()
        # Never reuse/overwrite an existing workspace or a previous run.
        self.root.mkdir(parents=True, exist_ok=False, mode=0o700)
        self.start = time.monotonic()
        self.started_at = utc()
        self.stop_requested = False
        self.children = {}
        self.handles = []
        self.cpu = {}
        self.previous_counts = {}
        self.project = None
        self.run = None
        self.cookie_jar = http.cookiejar.CookieJar()
        self.http = urllib.request.build_opener(urllib.request.ProxyHandler({}), urllib.request.HTTPCookieProcessor(self.cookie_jar))
        self.username = 'soak-' + secrets.token_hex(5)
        self.password = secrets.token_urlsafe(24)
        credentials = self.root / 'credentials.json'
        credentials.write_text(json.dumps({'username': self.username, 'password': self.password}))
        credentials.chmod(0o600)
        self.events = (self.root / 'events.jsonl').open('a', buffering=1)
        self.samples = (self.root / 'samples.jsonl').open('a', buffering=1)
        self.handles.extend([self.events, self.samples])
        self.duration = args.seconds or (100 if args.smoke else 72 * 3600)
        self.plan = [] if args.target_host else ([(15, 'target-down'), (22, 'target-up'), (35, 'browser'), (60, 'host-crash')]
                     if args.smoke else [(60, 'target-down'), (80, 'target-up'), (180, 'browser'), (300, 'host-crash')])
        self.completed_faults = []
        self.last_error = None
        self.event('created', wallClock=True, durationSeconds=self.duration, smoke=args.smoke)

    def event(self, kind, **data):
        record = dict(at=utc(), elapsedSeconds=round(time.monotonic() - self.start, 3), kind=kind, **data)
        self.events.write(json.dumps(record, ensure_ascii=False) + '\n')
        self.events.flush()
        os.fsync(self.events.fileno())
        self.status('running', lastEvent=record)
        return record

    def status(self, state, **extra):
        atomic_json(self.root / 'state.json', dict(state=state, pid=os.getpid(), startedAt=self.started_at,
                    updatedAt=utc(), actualElapsedSeconds=round(time.monotonic() - self.start, 3),
                    requestedSeconds=self.duration, smoke=self.args.smoke, projectId=self.project,
                    runId=self.run, children={k: p.pid for k, p in self.children.items() if p.poll() is None},
                    completedFaults=self.completed_faults, **extra))

    def spawn(self, name, command, pipe=False):
        log = (self.root / f'{name}.log').open('ab', buffering=0)
        self.handles.append(log)
        child = subprocess.Popen(command, cwd=REPO, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE if pipe else log, stderr=log)
        self.children[name] = child
        return child

    def stop_child(self, name, abrupt=False):
        child = self.children.get(name)
        if not child or child.poll() is not None:
            return
        child.kill() if abrupt else child.terminate()
        try:
            child.wait(timeout=15)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait(timeout=5)
        if child.stdout:
            child.stdout.close()

    def mock(self, transport, port=0):
        child = self.spawn(transport, [str(self.args.mock), transport, f'127.0.0.1:{port}', f'{int(self.duration + 3600)}s'], pipe=True)
        if not select.select([child.stdout], [], [], 10)[0]:
            raise RuntimeError(f'{transport} mock did not report readiness')
        ready = json.loads(child.stdout.readline())
        return int(ready['listening'].rsplit(':', 1)[1])

    def request(self, path, payload=None):
        request = urllib.request.Request(self.origin + path,
                  data=None if payload is None else json.dumps(payload).encode(),
                  headers={'Origin': self.origin, 'Content-Type': 'application/json'})
        try:
            with self.http.open(request, timeout=15) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            # No request, cookie or credential content in logs.
            raise RuntimeError(f'HTTP {error.code} for {path}: {error.read(2048).decode()}') from None

    def rpc(self, operation, **input):
        return self.request('/api/v1/rpc', {'operation': operation, 'input': input})

    def start_host(self):
        self.spawn('web', [str(self.args.binary), '--bind', '127.0.0.1', '--port', str(self.port),
                   '--public-origin', self.origin, '--data-dir', str(self.root / 'workspace'),
                   '--static-dir', str(self.args.static_dir), '--session-seconds', '604800'])
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if self.children['web'].poll() is not None:
                raise RuntimeError('Web child exited before readiness; see web.log')
            try:
                self.request('/api/v1/initialization')
                return
            except (OSError, RuntimeError):
                time.sleep(.1)
        raise RuntimeError('Web readiness deadline exceeded')

    def wait_online(self):
        deadline = time.monotonic() + self.args.online_timeout
        while time.monotonic() < deadline and not self.stop_requested:
            project = self.rpc('projectGet', projectId=self.project)
            active = project['summary']['activeRun']
            if active:
                self.run = active['id']
                monitor = self.rpc('runMonitor', runId=self.run)
                if sum(t['state'] == 'online' for t in monitor['snapshot']['terminals']) == 100:
                    return monitor
            time.sleep(.25)
        raise RuntimeError('100 terminals did not become online within the checkpoint deadline')

    def setup(self):
        self.tcp_port = self.args.tcp_port if self.args.target_host else self.mock('tcp')
        self.udp_port = self.args.udp_port if self.args.target_host else self.mock('udp')
        with socket.socket() as reserved:
            reserved.bind(('127.0.0.1', self.args.web_port))
            self.port = reserved.getsockname()[1]
        self.origin = f'http://127.0.0.1:{self.port}'
        config = json.loads(self.args.project.read_text())['config']
        config['profile']['server']['host'] = self.args.target_host or '127.0.0.1'
        config['profile']['server']['port'] = self.tcp_port
        for group in config['profile']['groups']:
            if 'server' in group:
                group['server']['host'] = self.args.target_host or '127.0.0.1'
            if group.get('server', {}).get('transport') == 'udp':
                group['server']['port'] = self.udp_port
            elif 'port' in group.get('server', {}):
                group['server']['port'] = self.tcp_port
        config['profile']['rampUp'] = self.args.ramp_up
        config['profile']['limits'] = {'connectTimeout': self.args.connect_timeout,
                                       'responseTimeout': self.args.response_timeout, 'reconnectAttempts': 0,
                                       'initialBackoff': self.args.initial_backoff,
                                       'maxBackoff': self.args.max_backoff, 'shutdownGrace': '1s'}
        config['retention'] = {'recentSeconds': 600, 'recentBytes': 16 * 1024 * 1024,
                              'anomalyBeforeSeconds': 5, 'anomalyAfterSeconds': 5, 'anomalyBytes': 8 * 1024 * 1024,
                              'metricBucketSeconds': 60 if self.args.target_host else 10,
                              'metricRetentionSeconds': 7 * 86400 if self.args.target_host else 2 * 86400, 'historyRuns': 20}
        self.project_name = '三版混合百终端 ' + ('external-platform soak' if self.args.target_host else 'wall-clock soak')
        description = 'existing platform; no fault injection' if self.args.target_host else 'isolated loopback soak'
        atomic_json(self.root / 'project.json', dict(formatVersion=1, documentType='project', name=self.project_name,
                    description=description, config=config))
        # Maintenance creates the account with registration closed. No secret argv.
        password_file = self.root / 'account-password'
        password_file.write_text(self.password)
        password_file.chmod(0o600)
        try:
            result = subprocess.run([str(self.args.binary), '--data-dir', str(self.root / 'workspace'),
                     'create-user', '--username', self.username, '--password-file', str(password_file)],
                     capture_output=True, text=True, timeout=30, cwd=REPO)
            if result.returncode:
                raise RuntimeError('Local account creation failed: ' + result.stderr)
        finally:
            password_file.unlink(missing_ok=True)
        self.start_host()
        self.request('/api/v1/session', {'username': self.username, 'password': self.password})
        project = self.rpc('projectCreate', name=self.project_name, description=description, config=config)
        self.project = project['summary']['id']
        self.rpc('projectAutoRun', projectId=self.project, enabled=True)
        self.original = dict(controlEpoch='0', requestId='original-soak-start', projects=[dict(projectId=self.project, revision=1)])
        self.accepted = self.rpc('projectsStart', **self.original)
        self.run = self.accepted['members'][0]['runId']
        atomic_json(self.root / 'environment.json', dict(at=utc(), platform=platform.platform(), python=sys.version,
                    hostBinary=str(self.args.binary), hostSha256=hashlib.sha256(self.args.binary.read_bytes()).hexdigest(),
                    mockBinary=None if self.args.target_host else str(self.args.mock),
                    mockSha256=None if self.args.target_host else hashlib.sha256(self.args.mock.read_bytes()).hexdigest(),
                    origin=self.origin, tcpPort=self.tcp_port, udpPort=self.udp_port, terminalCount=100,
                    targetHost=self.args.target_host or '127.0.0.1', externalPlatform=bool(self.args.target_host),
                    versions=['2011','2013','2019'], transports=['tcp','udp'], locationIntervalSeconds=1,
                    heartbeatIntervalSeconds=30, rampUp=config['profile']['rampUp'],
                    limits=config['profile']['limits'], onlineTimeoutSeconds=self.args.online_timeout,
                    retention=config['retention'],
                    plan=[dict(afterSeconds=t, action=a) for t, a in self.plan]))
        self.wait_online()
        self.event('all-online', runId=self.run, terminals=100)

    def process_samples(self):
        result = {}
        now = time.monotonic()
        for name, child in self.children.items():
            if child.poll() is not None:
                result[name] = dict(pid=child.pid, exited=child.returncode)
                continue
            value = subprocess.check_output(['ps', '-p', str(child.pid), '-o', 'rss=,time='], text=True).split()
            if len(value) != 2:
                raise RuntimeError(f'Unable to sample {name}')
            rss, elapsed = int(value[0]) * 1024, cpu_seconds(value[1])
            previous = self.cpu.get(child.pid)
            percent = None if previous is None else max(0, (elapsed - previous[1]) / (now - previous[0]) * 100)
            self.cpu[child.pid] = (now, elapsed)
            result[name] = dict(pid=child.pid, rssBytes=rss, cpuSeconds=elapsed, cpuPercentOneCore=percent)
        return result

    def disk_samples(self):
        root = self.root / 'workspace'
        groups = Counter()
        files = Counter()
        for directory, _, names in os.walk(root):
            for name in names:
                path = Path(directory) / name
                try:
                    stat = path.stat()
                except FileNotFoundError:
                    continue
                category = path.relative_to(root).parts[0] if path.parent != root else 'databaseAndControl'
                groups[category] += stat.st_size
                files[category] += 1
        with sqlite3.connect(f'file:{root / "workspace.sqlite3"}?mode=ro', uri=True, timeout=5) as db:
            counts = {table: db.execute(f'SELECT count(*) FROM {table}').fetchone()[0]
                      for table in ['runs', 'artifact_indices', 'metric_buckets', 'packet_gaps']}
        return dict(bytesByArea=groups, filesByArea=files, totalBytes=sum(groups.values()), rows=counts)

    def sample(self):
        monitor = self.rpc('runMonitor', runId=self.run)
        snapshot = monitor['snapshot']
        counts = snapshot['metrics']['total']['traffic']
        prior = self.previous_counts.get(self.run, {})
        for key, value in prior.items():
            if isinstance(value, int) and counts.get(key, 0) < value:
                raise RuntimeError(f'Cumulative {key} regressed in segment {self.run}')
        self.previous_counts[self.run] = counts
        record = dict(at=utc(), elapsedSeconds=round(time.monotonic() - self.start, 3), run=monitor['run'],
                      terminalStates=dict(Counter(t['state'] for t in snapshot['terminals'])),
                      traffic=counts, lifecycle=snapshot['metrics']['lifecycle'],
                      responseLatency=snapshot['metrics']['total']['responseLatency'],
                      observation=monitor['observation'], processes=self.process_samples(), disk=self.disk_samples(),
                      retention=self.rpc('projectRetention', projectId=self.project))
        self.samples.write(json.dumps(record, ensure_ascii=False) + '\n')
        self.samples.flush()
        self.status('running', lastSampleAt=record['at'])

    def fault(self, kind):
        self.event('fault-begin', action=kind, runId=self.run)
        if kind == 'target-down':
            self.before_outage = self.rpc('runMonitor', runId=self.run)['snapshot']['metrics']['total']['traffic']['successfulOperations']
            self.stop_child('tcp', abrupt=True)
            self.stop_child('udp', abrupt=True)
        elif kind == 'target-up':
            assert self.mock('tcp', self.tcp_port) == self.tcp_port
            assert self.mock('udp', self.udp_port) == self.udp_port
            monitor = self.wait_online()
            deadline = time.monotonic() + 10
            while monitor['snapshot']['metrics']['total']['traffic']['successfulOperations'] <= self.before_outage:
                if time.monotonic() > deadline:
                    raise RuntimeError('Traffic did not recover after target restart')
                time.sleep(.25)
                monitor = self.rpc('runMonitor', runId=self.run)
            self.event('target-recovered', runId=self.run, terminalStates=dict(Counter(t['state'] for t in monitor['snapshot']['terminals'])), traffic=monitor['snapshot']['metrics']['total']['traffic'])
        elif kind == 'browser':
            payload = dict(origin=self.origin, username=self.username, password=self.password,
                           projectName=self.project_name, runId=self.run, screenshot=str(self.root / 'reopened-browser.png'))
            result = subprocess.run(['node', 'scripts/project-soak-browser.mjs'], input=json.dumps(payload),
                                    text=True, capture_output=True, timeout=50, cwd=REPO)
            if result.returncode:
                raise RuntimeError('Browser checkpoint failed: ' + result.stderr[-3000:])
            self.event('browser-reopened', evidence=json.loads(result.stdout))
        elif kind == 'host-crash':
            old_run = self.run
            self.stop_child('web', abrupt=True)
            self.event('host-killed', runId=old_run)
            self.start_host()
            self.wait_online()
            assert self.run != old_run, 'Restart must create a new segment'
            run = self.rpc('runGet', runId=self.run)
            assert run['resumedFromRunId'] == old_run
            old = self.rpc('runGet', runId=old_run)
            assert old['lifecycle'] == 'finished' and old['outcome'] == 'interrupted'
            assert self.rpc('projectsStart', **self.original) == self.accepted
            atomic_json(self.root / f'report-{old_run}.json', self.rpc('runReport', runId=old_run))
            self.event('host-recovered', interruptedRun=old, newRun=run, originalRequestUnchanged=True)
        self.completed_faults.append(kind)
        self.event('fault-complete', action=kind, runId=self.run)

    def finish(self):
        if not self.project or not self.children.get('web') or self.children['web'].poll() is not None:
            return
        retention = self.rpc('projectRetention', projectId=self.project)
        stopped = self.rpc('projectsStop', controlEpoch=retention['controlEpoch'], requestId='final-soak-stop', projectIds=[self.project])
        deadline = time.monotonic() + 20
        while self.rpc('runGet', runId=self.run)['lifecycle'] != 'finished':
            if time.monotonic() > deadline:
                raise RuntimeError('Final stop did not release endpoints')
            time.sleep(.2)
        history = []
        offset = 0
        while True:
            page = self.rpc('runHistory', projectId=self.project, offset=offset, limit=100)
            history.extend(page['entries'])
            offset = page['offset'] + len(page['entries'])
            if offset >= page['total']:
                break
            if not page['entries']:
                raise RuntimeError('Run history pagination made no progress')
        for run in history:
            atomic_json(self.root / f'report-{run["id"]}.json', self.rpc('runReport', runId=run['id']))
        atomic_json(self.root / 'final-history.json', dict(at=utc(), history=history, stop=stopped,
                    intent=self.rpc('projectIntent', projectId=self.project)))
        self.event('stopped', runCount=len(history))

    def execute(self):
        status = 'failed'
        try:
            self.setup()
            next_sample = time.monotonic()
            remaining = list(self.plan)
            while not self.stop_requested and time.monotonic() - self.start < self.duration:
                if self.args.target_host and self.children['web'].poll() is not None:
                    self.event('external-host-exited', returnCode=self.children['web'].returncode)
                    self.start_host()
                    self.wait_online()
                    self.event('external-host-recovered', runId=self.run)
                elapsed = time.monotonic() - self.start
                if remaining and elapsed >= remaining[0][0]:
                    _, action = remaining.pop(0)
                    self.fault(action)
                if time.monotonic() >= next_sample:
                    self.sample()
                    next_sample = time.monotonic() + self.args.sample_seconds
                time.sleep(.2)
            self.sample()
            elapsed = time.monotonic() - self.start
            if self.stop_requested:
                status = 'stopped-early'
            elif remaining:
                status = 'incomplete-fault-plan'
            elif self.args.smoke:
                status = 'smoke-passed'
            elif elapsed >= 72 * 3600:
                status = 'completed-awaiting-review'
            else:
                status = 'short-run-passed'
        except Exception as error:
            self.last_error = f'{type(error).__name__}: {error}'
            self.event('error', message=self.last_error)
        finally:
            try:
                self.finish()
            except Exception as error:
                self.event('cleanup-error', message=f'{type(error).__name__}: {error}')
                status = 'failed'
            for name in ['web', 'tcp', 'udp']:
                self.stop_child(name)
            result = dict(status=status, startedAt=self.started_at, endedAt=utc(),
                          actualElapsedSeconds=round(time.monotonic() - self.start, 3),
                          actual72HoursElapsed=time.monotonic() - self.start >= 72 * 3600,
                          needsEvidenceReview=True, error=self.last_error, completedFaults=self.completed_faults)
            atomic_json(self.root / 'result.json', result)
            self.status(status)
            for handle in self.handles:
                handle.close()
            print(json.dumps(dict(output=str(self.root), **result), ensure_ascii=False, indent=2))
        return 0 if status in ['smoke-passed', 'short-run-passed', 'completed-awaiting-review', 'stopped-early'] else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True, help='A new directory; never reuse an old run')
    parser.add_argument('--binary', type=Path, default=REPO / 'target/debug/jt808-simulator-web')
    parser.add_argument('--mock', type=Path, default=REPO / 'target/debug/examples/mock_platform')
    parser.add_argument('--smoke', action='store_true', help='100s real-time smoke; not a long-run acceptance')
    parser.add_argument('--seconds', type=int, help='Actual wall-clock duration; default 72h (smoke:100s)')
    parser.add_argument('--sample-seconds', type=float, default=30)
    parser.add_argument('--target-host', help='Existing TCP/UDP platform; disables mock, browser and fault injection')
    parser.add_argument('--tcp-port', type=int, default=3927)
    parser.add_argument('--udp-port', type=int, default=3721)
    parser.add_argument('--web-port', type=int, default=0, help='Loopback simulator HTTP port; 0 allocates an available port')
    parser.add_argument('--ramp-up', default='5s', help='Terminal launch ramp duration')
    parser.add_argument('--connect-timeout', default='2s')
    parser.add_argument('--response-timeout', default='2s', help='Client request timeout; built-in scenario waits remain 5s')
    parser.add_argument('--initial-backoff', default='200ms')
    parser.add_argument('--max-backoff', default='2s')
    parser.add_argument('--online-timeout', type=float, default=35, help='All-online checkpoint deadline in seconds')
    parser.add_argument('--static-dir', type=Path, default=REPO / 'apps/web/dist')
    parser.add_argument('--project', type=Path, default=REPO / 'examples/projects/mixed-terminal-project.json')
    args = parser.parse_args()
    if (args.seconds is not None and args.seconds < 85) or args.sample_seconds < 1 or args.online_timeout < 1:
        parser.error('duration must be >=85s and sample/online intervals >=1s')
    args.binary = args.binary.resolve(strict=True)
    if not args.target_host:
        args.mock = args.mock.resolve(strict=True)
    for port in [args.tcp_port, args.udp_port, args.web_port]:
        if not 0 <= port <= 65535:
            parser.error('ports must be between 0 and 65535')
    if args.target_host and (not args.tcp_port or not args.udp_port):
        parser.error('existing TCP/UDP target ports must be nonzero')
    args.project = args.project.resolve(strict=True)
    args.static_dir = args.static_dir.resolve(strict=True)
    soak = Soak(args)
    def stop(_signal, _frame):
        soak.stop_requested = True
    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    return soak.execute()


if __name__ == '__main__':
    sys.exit(main())
