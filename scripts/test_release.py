import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import tomllib
import unittest
from unittest.mock import patch
import zipfile

import release
import version


class Distributions(unittest.TestCase):
    def test_six_targets_and_download_table(self):
        current = version.check()
        names = release.matrix(current)
        self.assertEqual(len(set(names)), 22)
        notes = release.notes(current, 'org/repo')
        for name in names:
            self.assertEqual(notes.count('/' + name + ')'), 1)
            self.assertNotRegex(name, r'\s')
        plan = subprocess.check_output([sys.executable, str(version.ROOT / 'scripts/build-matrix.py'), 'all'],
                                       text=True)
        rows = json.loads(plan.split('=', 1)[1])['include']
        self.assertTrue(all(isinstance(row['runner'], str) for row in rows))
        self.assertEqual({x['platform'] for x in rows},
                         {f'{s}-{a}' for s in release.PLATFORMS for a in release.ARCHES})

    def test_merge_checks_each_platform_before_copying(self):
        current = version.check()
        with tempfile.TemporaryDirectory() as tmp:
            incoming, out = Path(tmp) / 'incoming', Path(tmp) / 'release'
            for system in release.PLATFORMS:
                for arch in release.ARCHES:
                    folder = incoming / f'packages-{system}-{arch}'
                    folder.mkdir(parents=True)
                    names = release.filenames(current, system, arch).values()
                    for name in names:
                        (folder / name).write_bytes(name.encode())
                    (folder / 'SHA256SUMS').write_text(release.checksums(folder, names))
            release.merge(current, incoming, out)
            self.assertEqual(set(p.name for p in out.iterdir()), set(release.matrix(current)))
            next(incoming.rglob('*.dmg')).write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, '校验值不匹配'):
                release.merge(current, incoming, out)

    def test_archive_rejects_whitespace_in_nested_directories(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / 'jt808-simulator-cli'
            folder = root / 'example folder'
            folder.mkdir(parents=True)
            (folder / 'profile.json').write_text('{}')
            for name in ['bundle.zip', 'bundle.tar.gz']:
                with self.assertRaisesRegex(ValueError, '空白'):
                    release.archive(root, Path(tmp) / name)

    def test_portable_allowlist_ignores_previous_workspace(self):
        with tempfile.TemporaryDirectory() as tmp:
            build = Path(tmp) / 'build with spaces'
            (build / 'data').mkdir(parents=True)
            (build / 'data/workspace.sqlite3').write_bytes(b'private')
            (build / 'remembered-session.json').write_bytes(b'private')
            (build / 'jt808-desktop.exe').write_bytes(b'program')
            path = Path(tmp) / 'portable.zip'
            release.package('portable', 'windows', path, build)
            with zipfile.ZipFile(path) as archive:
                root = 'jt808-simulator-desktop/'
                self.assertEqual(archive.read(root + 'jt808-simulator-desktop.exe'), b'program')
                self.assertEqual(archive.read(root + 'portable.marker'), b'')
                self.assertIn(root + 'NOTICE', archive.namelist())
                for name in archive.namelist():
                    self.assertTrue(name.startswith(root))
                    self.assertNotRegex(name, r'\s|/data/|remembered-session|\.sqlite')

    def test_missing_extra_and_empty_assets_fail(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            for expected in [['missing'], []]:
                (folder / 'unexpected').touch()
                with self.assertRaises(ValueError):
                    release.summarize('0.1.0', folder, expected)
            with self.assertRaises(ValueError):
                release.summarize('0.1.0', folder, ['unexpected'])

    def test_version_roundtrip(self):
        current = version.check()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            files = ['Cargo.toml', 'Cargo.lock', 'pnpm-lock.yaml', 'THIRD_PARTY_NOTICES.md',
                     *version.JSON_FILES]
            members = tomllib.loads((version.ROOT / 'Cargo.toml').read_text())['workspace']['members']
            for path in files + [m + '/Cargo.toml' for m in members]:
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(version.ROOT / path, root / path)
            with patch.object(version, 'ROOT', root):
                version.set_version('1.2.3-rc.1')
                self.assertEqual(version.check('v1.2.3-rc.1'), '1.2.3-rc.1')
                with self.assertRaises(ValueError):
                    version.check('v1.2.3')
                version.set_version(current)
                self.assertEqual(version.check(), current)
            for path in files:
                self.assertEqual((root / path).read_text(encoding='utf-8'),
                                 (version.ROOT / path).read_text(encoding='utf-8'))
