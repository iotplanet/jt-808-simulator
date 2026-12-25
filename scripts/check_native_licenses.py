"""从原生安装包读取许可文件，记录需要人工复核的原生库。"""
from contextlib import contextmanager
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

from release import BUNDLES
from release_licenses import FILE, NSIS_NOTICE, SUPPLEMENTS, verify, verify_common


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
    if kind == 'nsis':
        notice = doc.parent / NSIS_NOTICE
        original = (SUPPLEMENTS / NSIS_NOTICE).read_bytes()
        if not original or notice.is_symlink() or not notice.is_file() or notice.read_bytes() != original:
            raise ValueError(f'安装器缺少或未完整附带 {NSIS_NOTICE}')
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
    for kind in sorted(names.keys() - {'cli', 'web', 'portable'}):
        if not any(kind in formats for formats in BUNDLES.values()):
            raise ValueError(f'不支持的安装包格式 {kind}')
        with extract((folder / names[kind]).resolve(), kind) as root:
            libs = inspect_tree(root, kind, build)
        # 同一 DLL 出现在应用目录与安装器临时目录时，分发范围不同。
        expected = approved.get(kind, {})
        for path, digest in sorted(libs.items()):
            if expected.get(path) != digest:
                pending[f'{kind}/{path}'] = digest
        for path in sorted(expected.keys() - libs.keys()):
            pending[f'{kind}/{path}'] = '解包结果缺少已登记文件'
    if pending:
        print('以下原生库需要复核再分发条件、随包声明和对应源码', flush=True)
        print(json.dumps(pending, indent=2, ensure_ascii=False), flush=True)
        if strict:
            raise ValueError('存在未经复核的原生库，停止公开分发')
