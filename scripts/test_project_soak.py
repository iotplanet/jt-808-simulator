"""长跑收尾回归：分页历史中的每个运行段都应导出报告。"""
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock


spec = importlib.util.spec_from_file_location('project_soak', Path(__file__).with_name('project-soak.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class FinishTests(unittest.TestCase):
    def soak(self, root, rpc):
        soak = module.Soak.__new__(module.Soak)
        soak.root = Path(root)
        soak.project = 'project-test'
        soak.run = 'run-104'
        soak.children = {'web': SimpleNamespace(poll=lambda: None)}
        soak.rpc = Mock(side_effect=rpc)
        soak.event = Mock()
        return soak

    def test_exports_all_history_pages_after_durable_stop(self):
        history = [{'id': f'run-{i}'} for i in range(105)]

        def rpc(operation, **input):
            if operation == 'projectRetention':
                return {'controlEpoch': '3'}
            if operation == 'projectsStop':
                self.assertEqual(input['controlEpoch'], '3')
                return {'stopped': True}
            if operation == 'runGet':
                return {'lifecycle': 'finished'}
            if operation == 'runHistory':
                offset, limit = input['offset'], input['limit']
                return dict(entries=history[offset:offset + limit], total=len(history), offset=offset, limit=limit)
            if operation == 'runReport':
                return {'runId': input['runId']}
            if operation == 'projectIntent':
                return {'desiredState': 'stopped'}
            self.fail(operation)

        with tempfile.TemporaryDirectory() as root:
            soak = self.soak(root, rpc)
            soak.finish()
            saved = json.loads((Path(root) / 'final-history.json').read_text())
            self.assertEqual(saved['history'], history)
            reports = list(Path(root).glob('report-*.json'))
            self.assertEqual(len(reports), 105)
            self.assertEqual(json.loads((Path(root) / 'report-run-104.json').read_text()), {'runId': 'run-104'})
            offsets = [call.kwargs['offset'] for call in soak.rpc.call_args_list if call.args[0] == 'runHistory']
            self.assertEqual(offsets, [0, 100])
            soak.event.assert_called_once_with('stopped', runCount=105)

    def test_inconsistent_empty_page_fails_without_looping(self):
        responses = {
            'projectRetention': {'controlEpoch': '0'},
            'projectsStop': {},
            'runGet': {'lifecycle': 'finished'},
            'runHistory': {'entries': [], 'total': 1, 'offset': 0, 'limit': 100},
        }
        with tempfile.TemporaryDirectory() as root:
            soak = self.soak(root, lambda operation, **_: responses[operation])
            with self.assertRaisesRegex(RuntimeError, 'pagination made no progress'):
                soak.finish()
            self.assertFalse((Path(root) / 'final-history.json').exists())


if __name__ == '__main__':
    unittest.main()
