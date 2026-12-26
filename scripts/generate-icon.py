"""从同一个 SVG 生成 Tauri 安装图标和工作台图标。"""
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

root = Path(__file__).resolve().parents[1]
icons = root / 'apps/desktop/src-tauri/icons'
source = icons / 'app.svg'

# 「关于」只显示原图中 7 和 E 的亮色笔画，保留底板和同一套坐标。
ET.register_namespace('', 'http://www.w3.org/2000/svg')
svg = ET.parse(source)
mark = svg.find(".//*[@id='delimiter']/..")
digits = svg.find(".//*[@id='digits']")
if mark is None or digits is None or digits not in mark:
    raise ValueError('app.svg 必须包含同级的 digits 和 delimiter 图层')
mark.remove(digits)
ET.indent(svg)

with tempfile.TemporaryDirectory() as out:
    subprocess.run([shutil.which('pnpm') or 'pnpm', '--filter', '@jt808/desktop',
                    'tauri', 'icon', str(source), '--output', out], cwd=root, check=True)
    for name in ('32x32.png', '128x128.png', '128x128@2x.png', 'icon.png', 'icon.icns', 'icon.ico'):
        shutil.copyfile(Path(out) / name, icons / name)
    for app in ('desktop', 'web'):
        folder = root / 'apps' / app / 'public'
        folder.mkdir(exist_ok=True)
        shutil.copyfile(source, folder / 'app.svg')
        (folder / 'app-7e.svg').write_bytes(ET.tostring(svg.getroot(), encoding='utf-8') + b'\n')
