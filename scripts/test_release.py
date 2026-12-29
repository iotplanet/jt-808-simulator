import json
from contextlib import nullcontext
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import time
import tomllib
import unittest
from unittest.mock import patch
import zipfile

import check_native_licenses as native
import release
import version
import release_licenses as licenses


smoke_directory = runpy.run_path(str(version.ROOT / 'scripts/smoke-release.py'))['smoke_directory']
bundle_config = runpy.run_path(str(version.ROOT / 'scripts/build-release.py'))['bundle_config']


class SmokeCleanup(unittest.TestCase):
    @staticmethod
    def windows_error(code):
        error = PermissionError(13, 'in use', 'cache.tmp')
        error.winerror = code
        return error

    def mock_cleanup(self, errors):
        directory = self.enterContext(patch('tempfile.TemporaryDirectory')).return_value
        directory.name = 'jt808-smoke-test'
        directory.cleanup.side_effect = errors
        return directory.cleanup

    def test_cleanup_retries_only_transient_windows_errors(self):
        errors = [self.windows_error(code) for code in (32, 33, 145)]
        cleanup = self.mock_cleanup([*errors, None])
        with patch('time.sleep') as sleep, patch('builtins.print'):
            with smoke_directory():
                pass
            self.assertEqual(cleanup.call_count, 4)
            self.assertEqual(sleep.call_count, 3)

    def test_cleanup_propagates_persistent_lock_and_access_denied(self):
        cleanup = self.mock_cleanup(None)
        for code in (32, 5):
            with self.subTest(code=code), patch('time.sleep') as sleep, patch('builtins.print'):
                cleanup.side_effect = self.windows_error(code)
                with self.assertRaisesRegex(PermissionError, 'cache.tmp'):
                    with smoke_directory():
                        pass
                self.assertEqual(sleep.call_count > 0, code == 32)
                self.assertLessEqual(sum(call.args[0] for call in sleep.call_args_list), 11)

    def test_cleanup_does_not_hide_smoke_failure(self):
        self.mock_cleanup(self.windows_error(5))
        with self.assertRaisesRegex(RuntimeError, 'startup') as failure:
            with smoke_directory():
                raise RuntimeError('startup')
        self.assertIn('cache.tmp', failure.exception.__notes__[0])

    @unittest.skipUnless(sys.platform == 'win32', '需要 Windows 文件共享语义')
    def test_windows_cleanup_after_handle_release(self):
        with smoke_directory() as root:
            handle = (root / 'cache.tmp').open('wb')
            self.addCleanup(handle.close)
            # 首次删除因真实句柄失败，退避时释放句柄，允许系统稍后完成清理。
            sleep = time.sleep

            def release_handle(delay):
                handle.close()
                sleep(delay)

            self.enterContext(patch('time.sleep', side_effect=release_handle))
        self.assertTrue(handle.closed)
        self.assertFalse(root.exists())


class Distributions(unittest.TestCase):
    def test_desktop_csp_allows_bundled_license_fetch(self):
        # “关于”通过同源 fetch 读取许可。显式 connect-src 会覆盖 default-src 的同源许可。
        config = version.ROOT / 'apps/desktop/src-tauri/tauri.conf.json'
        csp = json.loads(config.read_text(encoding='utf-8'))['app']['security']['csp']
        directives = {name: sources for name, *sources in
                      (part.split() for part in csp.split(';') if part.strip())}
        self.assertIn("'self'", directives.get('connect-src', directives.get('default-src', [])))

    def test_project_identity_matches_bundled_notice(self):
        bundle = json.loads((version.ROOT / 'apps/desktop/src-tauri/tauri.conf.json').read_text(encoding='utf-8'))['bundle']
        workbench = json.loads((version.ROOT / 'packages/workbench/package.json').read_text(encoding='utf-8'))
        notice = (version.ROOT / 'NOTICE').read_text(encoding='utf-8')
        self.assertEqual(bundle['homepage'], workbench['homepage'])
        self.assertIn(bundle['homepage'], notice)
        self.assertIn(bundle['publisher'], notice)

    def test_six_targets_and_download_table(self):
        current = version.check()
        names = release.matrix(current)
        self.assertEqual(len(set(names)), 20)
        for arch in release.ARCHES:
            self.assertEqual(set(release.filenames(current, 'linux', arch)), {'cli', 'web', 'deb'})
            self.assertEqual(set(release.filenames(current, 'windows', arch)), {'cli', 'web', 'nsis', 'portable'})
        notes = release.notes(current, 'org/repo')
        self.assertIn('100 台终端', notes)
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
            extra = incoming / 'packages-linux-arm64/desktop.AppImage'
            extra.write_bytes(b'old candidate')
            with self.assertRaisesRegex(ValueError, '多余'):
                release.merge(current, incoming, out)
            extra.unlink()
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
            directory = build / 'release-licenses'
            directory.mkdir()
            rust = '===== Rust | tokio | ...\n===== Rust | encoding_rs | ...\nLICENSE-WHATWG'
            front = ('===== Project | JT808 Simulator | ...\n===== Project | NOTICE | ...\n'
                     '===== npm | react | ...\n===== npm | @uiw/react-codemirror | ...\n'
                     'Copyright (c) 2021 uiw\n===== npm | lucide-react | ...\n')
            (directory / 'desktop.txt').write_text(rust)
            doc = directory / 'desktop-bundle.txt'
            doc.write_text(front + rust)
            release.package('portable', 'windows', path, build)
            with zipfile.ZipFile(path) as archive:
                root = 'jt808-simulator-desktop/'
                self.assertEqual(archive.read(root + 'jt808-simulator-desktop.exe'), b'program')
                self.assertEqual(archive.read(root + 'portable.marker'), b'')
                self.assertTrue(archive.read(root + 'README.md').startswith(b'# JT808 Simulator'))
                self.assertIn(root + 'NOTICE', archive.namelist())
                self.assertNotIn(root + licenses.NSIS_NOTICE, archive.namelist())
                self.assertEqual(archive.read(root + licenses.FILE), doc.read_bytes())
                for name in archive.namelist():
                    self.assertTrue(name.startswith(root))
                    self.assertNotRegex(name, r'\s|/data/|remembered-session|\.sqlite')

            doc.write_text(front + 'truncated')
            with self.assertRaisesRegex(ValueError, '随包许可'):
                release.package('portable', 'windows', path, build)

    def test_component_review_fails_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            meta = {'manifest_path': str(root / 'Cargo.toml'), 'name': 'example',
                    'version': '1.0.0', 'license': 'MIT'}
            with self.assertRaisesRegex(ValueError, '未找到'):
                licenses.crate_text(meta)
            (root / 'LICENSE').write_text('SPDX-License-Identifier: MIT')
            with self.assertRaisesRegex(ValueError, '完整许可'):
                licenses.crate_text(meta)
            shutil.copyfile(licenses.SUPPLEMENTS / 'uiw-MIT.txt', root / 'LICENSE')
            with self.assertRaisesRegex(ValueError, '需复核'):
                licenses.crate_text(dict(meta, license='UNKNOWN'))
            with self.assertRaisesRegex(ValueError, 'LICENSE.httprouter'):
                licenses.crate_text(dict(meta, name='matchit', license='MIT AND BSD-3-Clause'))
            (root / 'NOTICE').write_text('keep additional notices')
            self.assertIn('keep additional notices', licenses.crate_text(meta))

    def test_unknown_native_library_needs_review_before_public_upload(self):
        root = Path('.')
        names = {'deb': 'example.deb'}
        with patch.object(native, 'extract', return_value=nullcontext(root)), \
             patch.object(native, 'inspect_tree', return_value={'lib/test.so.1': 'new-digest'}), \
             patch('builtins.print') as report:
            native.check_native(root, names, root, strict=False)
            self.assertIn('lib/test.so.1', str(report.call_args))
            with self.assertRaisesRegex(ValueError, '未经复核'):
                native.check_native(root, names, root, strict=True)

    def test_installer_plugins_are_bound_to_format_path_and_digest(self):
        root = Path('.')
        plugins = json.loads((licenses.SUPPLEMENTS / 'native.json').read_text())['nsis']
        self.assertEqual(set(plugins), {'$PLUGINSDIR/' + name for name in (
            'NSISdl.dll', 'StartMenu.dll', 'System.dll', 'nsDialogs.dll', 'nsis_tauri_utils.dll')})
        for digest in plugins.values():
            self.assertRegex(digest, '^[0-9a-f]{64}$')
        path = '$PLUGINSDIR/System.dll'
        with patch.object(native, 'extract', return_value=nullcontext(root)), \
             patch.object(native, 'inspect_tree', return_value=plugins) as inspect, patch('builtins.print'):
            native.check_native(root, {'nsis': 'setup.exe'}, root, strict=True)
            for kind, files in [('deb', plugins), ('nsis', {**plugins, path: 'changed'}),
                                ('nsis', {**plugins, 'System.dll': plugins[path]}), ('nsis', {})]:
                with self.subTest(kind=kind, files=files), self.assertRaisesRegex(ValueError, '未经复核'):
                    inspect.return_value = files
                    native.check_native(root, {kind: 'package'}, root, strict=True)
            with self.assertRaisesRegex(ValueError, '不支持'):
                native.check_native(root, {'appimage': 'desktop.AppImage'}, root, strict=False)

    def test_installer_requires_its_own_complete_notices(self):
        config = bundle_config('windows')['bundle']
        self.assertEqual(config['windows']['nsis']['compression'], 'zlib')
        dest = 'licenses/' + licenses.NSIS_NOTICE
        for system in ('macos', 'linux'):
            self.assertNotIn(dest, bundle_config(system)['bundle']['resources'].values())
        source, = [path for path, target in config['resources'].items() if target == dest]
        original = version.ROOT / 'apps/desktop/src-tauri' / source
        for marker in ('NSIS 3.13', 'Thomas Gaugler', 'Joost Verburg', 'tauri-bundler 2.10.4', 'nsis-tauri-utils 0.5.3',
                       'The Chromium Authors', 'Microsoft Corporation', 'David Tolnay'):
            self.assertIn(marker, original.read_text(encoding='utf-8'))
        with tempfile.TemporaryDirectory() as tmp, patch.object(native, 'verify'):
            root = Path(tmp)
            directory = root / 'licenses'
            directory.mkdir()
            for name in release.LEGAL:
                shutil.copyfile(version.ROOT / name, directory / name)
            shutil.copytree(version.ROOT / 'LICENSES', directory / 'LICENSES')
            (root / 'release-licenses').mkdir()
            (root / 'release-licenses/desktop-bundle.txt').write_bytes(b'common')
            (directory / licenses.FILE).write_bytes(b'common')
            for content in (None, b'truncated'):
                if content:
                    (root / dest).write_bytes(content)
                with self.assertRaisesRegex(ValueError, licenses.NSIS_NOTICE):
                    native.inspect_tree(root, 'nsis', root)
            shutil.copyfile(original, root / dest)
            self.assertEqual(native.inspect_tree(root, 'nsis', root), {})

    def test_webview_loader_is_bound_to_reviewed_sdk(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'arm64').mkdir()
            (root / 'arm64/WebView2LoaderStatic.lib').write_bytes(b'changed')
            with self.assertRaisesRegex(ValueError, '重新核对 SDK'):
                licenses.webview_loader(root)

    def test_container_replaces_host_dependencies(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            doc = directory / licenses.FILE
            doc.write_text('===== npm | react | ...\n===== Rust | wrong-target')
            (directory / 'web.txt').write_text('===== Rust | correct-target')
            licenses.merge_web(doc, directory)
            licenses.merge_web(doc, directory)
            self.assertEqual(doc.read_text(), '===== npm | react | ...\n\n===== Rust | correct-target\n')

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
