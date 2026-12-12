"""Exercise the real Sessions file input with synthetic backups and isolated storage."""
import os
from pathlib import Path
import re
import sys
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

# Match the shared browser launch import in the other CI-invoked fixtures.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from browser_launch import chromium_launch_args, chromium_sandbox_enabled

APP = Path(__file__).resolve().parents[1]
ORIGIN = 'http://127.0.0.1:45882'


class SessionsImportBrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=chromium_sandbox_enabled(),
            args=chromium_launch_args(['--disable-background-networking']),
        )
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        context = self.browser.new_context(service_workers='block', permissions=[])
        self.addCleanup(context.close)
        context.route('**/*', self.serve_fixture)
        self.page = context.new_page()
        self.page.goto(ORIGIN + '/')
        self.page.locator('#open-recordings').click()
        self.status = self.page.locator('#continuity-status')
        expect(self.page.get_by_role('button', name='Import backup…')).to_be_visible(timeout=3000)

    @staticmethod
    def serve_fixture(route):
        url = urlsplit(route.request.url)
        if f'{url.scheme}://{url.netloc}' == ORIGIN:
            if url.path == '/':
                return route.fulfill(path=APP / 'index.html', content_type='text/html',
                                     headers={'Permissions-Policy': 'camera=(), microphone=()'})
            if url.path == '/styles.css':
                return route.fulfill(path=APP / 'styles.css', content_type='text/css')
            target = (APP / url.path.lstrip('/')).resolve()
            if target.is_relative_to(APP / 'src') and target.suffix == '.mjs' and target.is_file():
                return route.fulfill(path=target, content_type='text/javascript')
        return route.abort()

    def backup(self, ids, *, local_count=0):
        data = self.page.evaluate('''async ({ ids, localCount }) => {
          const { defaultSessionStorage: storage } = await import('/src/sessions/session-storage.mjs');
          const { defaultVideoStore: videoStore } = await import('/src/sessions/video-store.mjs');
          const { buildBundle, bundleToBlob } = await import('/src/sessions/continuity-bundle.mjs');
          const recording = (id, i, hasVideo = false) => ({ id, exerciseId: 'squat',
            recordedAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(), frameCount: 1,
            frames: [{ timeMs: 0 }], durationMs: 500, finalReps: 0, hasVideo });
          for (let i = 0; i < localCount; i++) {
            if (storage.insertSession(recording(`local-${i}`, i, i === 0)) !== 'saved') {
              throw new Error('Could not seed synthetic local sessions');
            }
          }
          if (localCount && !await videoStore.saveImportedVideo('local-0', new Blob(['local-fixture']))) {
            throw new Error('Could not seed synthetic local video');
          }
          const source = ids.map((id, i) => recording(id, i, localCount > 0 && i === 0));
          const { bundle, videoBlobs } = await buildBundle({
            sessionStorage: { getIndex: () => source, getSession: id => source.find(s => s.id === id) },
            storage: { getItem: () => JSON.stringify({ camera: { facingMode: 'user' } }) },
            includeVideos: true,
            videoStore: { getVideo: async () => new Blob(['incoming-fixture'], { type: 'video/webm' }) },
          });
          const file = await bundleToBlob(bundle, videoBlobs);
          return { bytes: [...new Uint8Array(await file.arrayBuffer())], mime: file.type };
        }''', {'ids': ids, 'localCount': local_count})
        ext = 'zip' if data['mime'] == 'application/zip' else 'json'
        return {'name': f'fixture.{ext}', 'mimeType': data['mime'], 'buffer': bytes(data['bytes'])}

    def upload(self, file, *, accept=False):
        prompts = []

        def respond(dialog):
            prompts.append(dialog.message)
            dialog.accept() if accept else dialog.dismiss()

        self.page.on('dialog', respond)
        with self.page.expect_file_chooser() as chooser:
            self.page.get_by_role('button', name='Import backup…').click()
        chooser.value.set_files(file)
        expect(self.status).to_contain_text('Import', timeout=3000)
        expect(self.status).to_be_visible()
        return prompts

    def index_ids(self):
        return self.page.evaluate("JSON.parse(localStorage.getItem('kinelab_sessions_index_v1') || '[]').map(s => s.id)")

    def video(self, session_id):
        return self.page.evaluate('''async id => {
          const { defaultVideoStore } = await import('/src/sessions/video-store.mjs');
          return (await (await defaultVideoStore.getVideo(id))?.text()) ?? null;
        }''', session_id)

    def assert_capacity_prompt(self, prompts):
        self.assertEqual(len(prompts), 1)
        self.assertRegex(prompts[0], r'1 of 2 new sessions may be skipped')
        self.assertIn('20-session limit', prompts[0])
        self.assertRegex(prompts[0], r'[Ll]ocal sessions and videos will not be removed to make room')

    def test_capacity_cancel_does_not_write_sessions_settings_or_media(self):
        file = self.backup(['in-1', 'in-2'], local_count=19)
        self.page.get_by_label('Also restore settings').check()
        before = self.page.evaluate('({ ...localStorage })')
        self.page.evaluate('''() => {
          window.importWrites = [];
          for (const [proto, names] of [[Storage.prototype, ['setItem', 'removeItem', 'clear']],
            [IDBObjectStore.prototype, ['add', 'put', 'delete', 'clear']]]) {
            for (const name of names) {
              const method = proto[name];
              proto[name] = function (...args) {
                importWrites.push(name);
                return method.apply(this, args);
              };
            }
          }
        }''')
        prompts = self.upload(file)
        self.assert_capacity_prompt(prompts)
        expect(self.status).to_contain_text('Import cancelled')
        self.assertEqual(self.page.evaluate('importWrites'), [])
        self.assertEqual(self.page.evaluate('({ ...localStorage })'), before)
        self.assertEqual(self.video('local-0'), 'local-fixture')
        self.assertIsNone(self.video('in-1'))

    def test_confirmed_capacity_skip_reports_actual_result_and_keeps_local_media(self):
        file = self.backup(['in-1', 'in-2'], local_count=19)
        self.page.get_by_label('Also restore settings').uncheck()
        before = self.index_ids()
        self.assert_capacity_prompt(self.upload(file, accept=True))
        expect(self.status).to_contain_text(re.compile(r'1 imported.*1 skipped \(the 20-session limit'))
        self.assertCountEqual(self.index_ids(), before + ['in-1'])
        self.assertEqual(self.video('local-0'), 'local-fixture')
        self.assertEqual(self.video('in-1'), 'incoming-fixture')

    def test_quota_stop_reports_imported_failed_and_not_attempted(self):
        file = self.backup(['in-1', 'in-2', 'in-3'])
        self.page.get_by_label('Also restore settings').check()
        settings_before = self.page.evaluate("localStorage.getItem('kinelab_motion_settings_v2')")
        self.page.evaluate('''() => {
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key === 'kinelab_session_data_in-2') throw new DOMException('fixture quota', 'QuotaExceededError');
            return set.call(this, key, value);
          };
        }''')
        self.assertEqual(self.upload(file), [])
        expect(self.status).to_contain_text(re.compile(r'Import stopped: 1 imported.*1 failed: in-2.*1 not attempted'))
        expect(self.page.locator('#session-count-badge')).to_have_text('1')
        self.assertEqual(self.index_ids(), ['in-1'])
        self.assertEqual(self.page.evaluate("localStorage.getItem('kinelab_motion_settings_v2')"), settings_before)

    def test_settings_quota_reports_partial_result_and_keeps_the_saved_session(self):
        file = self.backup(['in-1'])
        self.page.get_by_label('Also restore settings').check()
        settings_before = self.page.evaluate('''async () => {
          const { defaultSettingsManager: settings } = await import('/src/settings/settings-manager.mjs');
          const { STORAGE_KEY: key } = await import('/src/settings/settings-schema.mjs');
          const prior = localStorage.getItem(key);
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function(k, value) {
            if (k === key) throw new DOMException('fixture settings quota', 'QuotaExceededError');
            return set.call(this, k, value);
          };
          return [prior, settings.get().camera.facingMode];
        }''')
        self.assertEqual(self.upload(file), [])
        expect(self.status).to_contain_text(re.compile(r'Import partially complete: 1 imported.*Settings could not be saved'))
        expect(self.page.locator('#session-count-badge')).to_have_text('1')
        self.assertEqual(self.index_ids(), ['in-1'])
        self.assertEqual(self.page.evaluate('''async () => {
          const { defaultSettingsManager: settings } = await import('/src/settings/settings-manager.mjs');
          const { STORAGE_KEY: key } = await import('/src/settings/settings-schema.mjs');
          return [localStorage.getItem(key), settings.get().camera.facingMode];
        }'''), settings_before)

    def test_unexpected_import_error_warns_about_already_saved_changes(self):
        file = self.backup(['in-1', 'in-2'])
        self.page.evaluate('''async () => {
          const { defaultVideoStore: store } = await import('/src/sessions/video-store.mjs');
          const hasVideo = store.hasVideo.bind(store);
          store.hasVideo = id => {
            if (id === 'in-2') throw new Error('fixture storage interruption');
            return hasVideo(id);
          };
        }''')
        self.assertEqual(self.upload(file), [])
        expect(self.status).to_contain_text(re.compile(r'Import interrupted.*may already have been saved.*check Sessions', re.I))
        self.assertEqual(self.index_ids(), ['in-1'])

    def test_refresh_error_preserves_the_completed_import_summary(self):
        file = self.backup(['in-1'])
        self.page.get_by_label('Also restore settings').uncheck()
        self.page.locator('#session-select-top').evaluate('''select => {
          select.replaceChildren = () => { throw new Error('fixture refresh failure'); };
        }''')
        self.assertEqual(self.upload(file), [])
        expect(self.status).to_contain_text(re.compile(r'Import complete: 1 imported.*could not refresh'))
        self.assertEqual(self.index_ids(), ['in-1'])

    def test_malformed_file_reports_that_import_did_not_start(self):
        before = self.page.evaluate('({ ...localStorage })')
        self.assertEqual(self.upload({'name': 'bad.json', 'mimeType': 'application/json', 'buffer': b'not JSON'}), [])
        expect(self.status).to_contain_text(re.compile(r'Import could not start.*nothing was changed.*not valid JSON'))
        self.assertEqual(self.page.evaluate('({ ...localStorage })'), before)
