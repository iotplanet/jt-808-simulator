"""GitHub Actions 的原生 Runner。"""
import json
import sys

RUNNERS = {
    'macos-arm64': 'macos-15',
    'macos-x64': 'macos-15-intel',
    'windows-arm64': 'windows-11-arm',
    'windows-x64': 'windows-2025',
    'linux-arm64': 'ubuntu-22.04-arm',
    'linux-x64': 'ubuntu-22.04',
}
selected = sys.argv[1]
rows = [dict(platform=name, runner=runner)
        for name, runner in RUNNERS.items() if selected in ('all', name)]
if not rows:
    raise SystemExit('未知平台')
print('matrix=' + json.dumps({'include': rows}))
