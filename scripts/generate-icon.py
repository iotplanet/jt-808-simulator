"""从同一个 SVG 生成 Tauri 安装图标和工作台图标。"""
import shutil
import subprocess
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
icons = root / 'apps/desktop/src-tauri/icons'
with tempfile.TemporaryDirectory() as out:
    subprocess.run([shutil.which('pnpm') or 'pnpm', '--filter', '@jt808/desktop',
                    'tauri', 'icon', str(icons / 'app.svg'), '--output', out], cwd=root, check=True)
    for name in ('32x32.png', '128x128.png', '128x128@2x.png', 'icon.png', 'icon.icns', 'icon.ico'):
        shutil.copyfile(Path(out) / name, icons / name)
    for app in ('desktop', 'web'):
        folder = root / 'apps' / app / 'public'
        folder.mkdir(exist_ok=True)
        shutil.copyfile(icons / 'app.svg', folder / 'app.svg')
