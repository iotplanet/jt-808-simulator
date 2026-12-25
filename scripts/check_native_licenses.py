"""从原生安装包读取许可文件，记录需要人工复核的原生库。"""
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

from release_licenses import FILE, SUPPLEMENTS, verify, verify_common


@contextmanager
def extract(package, kind):
    with tempfile.TemporaryDirectory(prefix='jt808-inspect-') as tmp:
        root = Path(tmp)
        if kind == 'dmg':
            subprocess.run(['hdiutil', 'attach', '-nobrowse', '-readonly', '-mountpoint', root, package], check=True)
            try:
                yield root
            finally:
                subprocess.run(['hdiutil', 'detach', root], check=True)
            return
        if kind == 'deb':
            subprocess.run(['dpkg-deb', '-x', package, root], check=True)
        elif kind == 'appimage':
            binary = root / 'desktop.AppImage'
            shutil.copyfile(package, binary)
            binary.chmod(0o700)
            subprocess.run([binary, '--appimage-extract'], cwd=root, check=True, stdout=subprocess.DEVNULL)
            root /= 'squashfs-root'
        elif kind == 'nsis':
            subprocess.run(['7z', 'x', '-y', package], cwd=root, check=True, stdout=subprocess.DEVNULL)
        else:
            raise ValueError(kind)
        yield root


def inspect_tree(root, kind, build):
    matches = [p for p in root.rglob(FILE) if p.parent.name == 'licenses']
    if len(matches) != 1:
        raise ValueError(f'{kind} 缺少或重复的 {FILE}')
    doc = matches[0]
    verify(doc, 'desktop', build)
    if doc.read_bytes() != (build / 'release-licenses/desktop-bundle.txt').read_bytes():
        raise ValueError(f'{kind} 许可与内嵌前端不一致')
    verify_common(doc.parent)
    libraries = {}
    for item in root.rglob('*'):
        if item.is_symlink() or not item.is_file():
            continue
        if item.suffix.lower() in ('.dll', '.dylib', '.so') or '.so.' in item.name or 'Frameworks' in item.parts:
            with item.open('rb') as stream:
                libraries[item.relative_to(root).as_posix()] = hashlib.file_digest(stream, 'sha256').hexdigest()
    return libraries


def check_native(folder, names, build, strict):
    approved = json.loads((SUPPLEMENTS / 'native.json').read_text(encoding='utf-8'))
    pending = {}
    for kind in ('dmg', 'deb', 'appimage', 'nsis'):
        if kind not in names:
            continue
        with extract((folder / names[kind]).resolve(), kind) as root:
            libs = inspect_tree(root, kind, build)
        for path, digest in sorted(libs.items()):
            if not approved.get(digest):
                pending[f'{kind}/{path}'] = digest
    if pending:
        print('以下原生库需要复核再分发条件、随包声明和对应源码', flush=True)
        print(json.dumps(pending, indent=2, ensure_ascii=False), flush=True)
        if strict:
            raise ValueError('存在未经复核的原生库，停止公开分发')
