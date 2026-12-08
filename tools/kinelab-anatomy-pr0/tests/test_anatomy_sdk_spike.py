"""Offline regressions for the PR 0 bench; no Chrome, network or test media."""
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
import json
import tarfile


spec = spec_from_file_location('anatomy_sdk_spike',
                               Path(__file__).resolve().parents[1] / 'bench' / 'anatomy-sdk-spike.py')
spike = module_from_spec(spec)
spec.loader.exec_module(spike)

MEMBER = 'package/wasm/vision_wasm_internal.wasm'
MEMBER_BYTES = b'benign miniature member; not executable'
SENTINEL = 'innocent-diagnostic-sentinel'


def archive_fixture():
    output = BytesIO()
    with tarfile.open(fileobj=output, mode='w:gz') as archive:
        member = tarfile.TarInfo(MEMBER)
        member.size = len(MEMBER_BYTES)
        archive.addfile(member, BytesIO(MEMBER_BYTES))
    return output.getvalue()


class ArchiveTests(TestCase):
    def test_wasm_member_comes_from_the_verified_memory_snapshot(self):
        archive = archive_fixture()
        digest = sha256(archive).hexdigest()
        pins = {'vision.bin': ('https://example.invalid/vision.tgz', digest, None, None)}
        with TemporaryDirectory() as directory:
            cache = Path(directory)
            (cache / 'vision.bin').write_bytes(archive)
            with patch.dict(spike.PINS, pins, clear=True), patch.object(tarfile, 'open', wraps=tarfile.open) as reader:
                routes, inputs = spike.resources(cache)
            self.assertEqual(routes[spike.PREFIX + '/wasm/vision_wasm_internal.wasm'], ('application/wasm', MEMBER_BYTES))
            self.assertEqual(inputs['vision.bin']['sha256'], digest)
            self.assertEqual(inputs['vision.bin']['bytes'], len(archive))
            snapshot = reader.call_args.kwargs.get('fileobj')
            self.assertIsInstance(snapshot, BytesIO, 'tar must open the verified bytes, not the cache path')
            self.assertEqual(snapshot.getvalue(), archive)
            self.assertEqual([item.name for item in cache.iterdir()], ['vision.bin'])

    def test_bad_archive_pin_stops_before_tar_reads_any_member(self):
        pins = {'vision.bin': ('https://example.invalid/vision.tgz', '0' * 64, None, None)}
        with TemporaryDirectory() as directory:
            cache = Path(directory)
            (cache / 'vision.bin').write_bytes(archive_fixture())
            with patch.dict(spike.PINS, pins, clear=True), patch.object(tarfile, 'open') as reader:
                with self.assertRaisesRegex(ValueError, 'vision.bin: pin check failed'):
                    spike.resources(cache)
                reader.assert_not_called()


class ReceiptTests(TestCase):
    def setUp(self):
        self.pw = Mock()
        self.browser = self.pw.chromium.launch.return_value
        self.browser.version = '123.0.0.0'
        self.context = self.browser.new_context.return_value
        self.page = self.context.new_page.return_value
        self.entry = b'local test HTML'

    def run_case(self):
        return spike.run(self.pw, Path('chrome.exe'), {spike.ENTRY: ('text/html', self.entry)}, 'cpu')

    def test_receipt_keeps_only_allowed_paths_codes_and_bounded_diagnostic_counts(self):
        handlers = {}
        self.page.on.side_effect = handlers.__setitem__
        denied = Mock(request=SimpleNamespace(method='GET', url=f'https://{SENTINEL}.invalid/not-allowed'))
        allowed = Mock(request=SimpleNamespace(method='GET', url=spike.ORIGIN + spike.ENTRY))

        def goto(*args, **kwargs):
            for _ in range(4):
                handlers['console'](SimpleNamespace(type='warning', text=SENTINEL))
            handlers['console'](SimpleNamespace(type='error', text=SENTINEL))
            handlers['pageerror'](RuntimeError(SENTINEL))
            intercept = self.context.route.call_args.args[1]
            intercept(denied)
            intercept(allowed)

        self.page.goto.side_effect = goto
        self.page.locator.return_value.text_content.return_value = json.dumps({
            'imports': 1, 'filesets': 1, 'sharedRuntime': True, 'cameraCalls': 0,
            'error': SENTINEL, 'errorCode': SENTINEL,
            'tasks': {'face': {'closed': False, 'attempts': [
                {'delegate': 'CPU', 'initialized': False, 'errorCode': SENTINEL, 'error': SENTINEL},
            ], 'perFrameResult': [SENTINEL]}},
        })
        self.page.evaluate.return_value = {
            'cameraPolicyAllowsAccess': False, 'deniedSdkLoggingAttempts': 99,
            'deniedUnexpectedFetches': 1, 'policyViolations': 1, 'blockedURI': SENTINEL,
        }
        with patch.object(spike, 'MAX_COUNT', 2, create=True):
            result = self.run_case()
        self.assertNotIn(SENTINEL, json.dumps(result))
        self.assertEqual(result['errorCode'], 'unexpected_page_error_code')
        self.assertEqual(result['tasks']['face']['attempts'][0]['errorCode'], 'unexpected_page_error_code')
        self.assertEqual(result['requestCounts'], {spike.ENTRY: 1})
        self.assertEqual(result['counts'], {
            'blockedRoutes': 1, 'consoleWarnings': 2, 'consoleErrors': 1, 'pageErrors': 1,
            'deniedSdkLoggingAttempts': 2, 'deniedUnexpectedFetches': 1, 'policyViolations': 1,
        })
        denied.abort.assert_called_once()
        self.assertIs(allowed.fulfill.call_args.kwargs['body'], self.entry)

    def test_harness_exception_yields_a_fixed_error_code_not_diagnostics(self):
        self.page.goto.side_effect = RuntimeError(SENTINEL)
        result = self.run_case()
        self.assertNotIn(SENTINEL, json.dumps(result))
        self.assertEqual(result['harnessErrorCode'], 'page_harness_failed')
        self.browser.close.assert_called_once()

    def test_browser_launch_exception_yields_a_fixed_error_code(self):
        self.pw.chromium.launch.side_effect = RuntimeError(SENTINEL)
        result = self.run_case()
        self.assertNotIn(SENTINEL, json.dumps(result))
        self.assertEqual(result['harnessErrorCode'], 'browser_launch_failed')
