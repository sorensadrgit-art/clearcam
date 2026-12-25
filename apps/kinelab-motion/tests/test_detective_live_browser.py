"""The live app with a fake camera and a made-up person: what reaches the detective, and is the angle right?"""
import sys
import unittest
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

TESTS = Path(__file__).resolve().parent
APP = TESTS.parent
sys.path[:0] = [str(TESTS), str(APP)]
from browser_launch import chromium_launch_args, chromium_sandbox_enabled
from serve import NoCacheHandler

CONTROLLER = '/src/detective/detective-controller.mjs'


class QuietHandler(NoCacheHandler):
    def log_message(self, format, *args):
        pass


class PatientServer(ThreadingHTTPServer):
    # The app asks for about 80 modules at once. Windows refuses connections beyond the default queue of 5; Linux retries them.
    request_queue_size = 128


class DetectiveLiveBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = PatientServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(APP)))
        cls.addClassCleanup(server.server_close)
        cls.origin = f'http://127.0.0.1:{server.server_port}'
        Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.shutdown)
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(chromium_sandbox=chromium_sandbox_enabled(), headless=True, args=chromium_launch_args(
            ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-background-networking']))
        cls.addClassCleanup(cls.browser.close)

    def open_app(self, query):
        context = self.browser.new_context(viewport={'width': 412, 'height': 915}, permissions=['camera'], service_workers='block')
        self.addCleanup(context.close)
        self.requests, self.errors = [], []
        script = lambda route, name: route.fulfill(content_type='text/javascript', headers={'access-control-allow-origin': '*'},
                                                   body=(TESTS / 'fixtures' / name).read_text(encoding='utf-8'))

        def serve(route):
            url = route.request.url
            self.requests.append(url)
            if '/tasks-vision@' in url and url.endswith('/+esm'):
                script(route, 'detective-person.mjs')
            elif url.endswith('.task'):
                route.fulfill(headers={'access-control-allow-origin': '*'}, body=b'x')
            elif url == self.origin + CONTROLLER:
                script(route, 'detective-probe.mjs')
            elif url.startswith(self.origin + '/'):
                route.continue_()
            else:
                route.abort()

        context.route('**/*', serve)
        page = context.new_page()
        page.on('pageerror', lambda error: self.errors.append(str(error)))
        page.goto(f'{self.origin}/{query}', wait_until='load')
        page.click('#start-button')
        return page

    def test_off_loads_only_the_switch(self):
        page = self.open_app('')
        page.wait_for_timeout(2000)
        # No detective code but the switch. The data file is the accuracy range beside every live knee angle.
        self.assertEqual({u.split('/src/detective/')[1] for u in self.requests if '/src/detective/' in u},
                         {'switch.mjs', 'knowledge/trust-data.json'})
        self.assertTrue(any('/tasks-vision@' in u for u in self.requests), 'the app did not start, so this test proved nothing')
        self.assertEqual(self.errors, [])

    def test_live_frames_arrive_with_the_right_angle(self):
        page = self.open_app('?detective=on')
        page.wait_for_function('globalThis.__seen?.frames > 30 && globalThis.__seen.max > 15.9', timeout=60000)
        seen = page.evaluate('globalThis.__seen')
        self.assertLess(seen['worst'], 0.02)
        self.assertTrue(seen['video'])
        types = seen['types']
        self.assertEqual(set(types), {'nowMs', 'width', 'height', 'exerciseId', 'model', 'landmarks', 'worldLandmarks', 'yawDeg', 'tilt',
                                      'light', 'recording', 'angles', 'rejectedKeys', 'usable'})
        self.assertEqual((types['landmarks'], types['worldLandmarks'], types['model'], types['yawDeg']), ('array 33', 'array 33', 'string', 'number'))
        self.assertEqual(self.errors, [])

    def test_cases_and_a_long_capture_survive_a_reload_in_the_real_database(self):
        page = self.open_app('')
        report = """async save => {
          const { openCaseStore } = await import('/src/detective/case-store.mjs');
          const { createFrameRecorder } = await import('/src/detective/capture.mjs');
          const store = await openCaseStore();
          if (save) {
            for (let n = 1; n <= 30; n++) await store.saveCase({ id: 'case-' + n, personCode: 'P' + n, captures: {}, results: [], log: [] });
            const recorder = createFrameRecorder();
            for (let f = 0; f < 1200; f++) recorder.add({ nowMs: f * 1000 / 30, model: 'heavy',
              landmarks: Array.from({ length: 33 }, (_, i) => ({ x: Math.sin(f + i), y: Math.cos(f - i), z: i / 33, visibility: .5 })),
              worldLandmarks: f % 100 ? Array.from({ length: 33 }, (_, i) => ({ x: i / 7, y: f / 7, z: -i })) : null });
            await store.saveCapture({ id: 'cap-1', caseId: 'case-1', ...recorder.finish() });
          }
          const { frames } = await store.getCapture('cap-1');
          const sum = values => values.reduce((total, v, i) => total + (Number.isNaN(v) ? 1 : v * (i % 13 + 1)), 0);
          return { cases: (await store.listCases()).length, frames: frames.t.length, missing: frames.world.filter(Number.isNaN).length,
            kinds: [frames.t, frames.image, frames.world].map(a => a.constructor.name), sums: [frames.t, frames.image, frames.world].map(sum) };
        }"""
        saved = page.evaluate(report, True)
        page.reload(wait_until='load')
        kept = page.evaluate(report, False)
        self.assertEqual(kept, saved)
        self.assertEqual((kept['cases'], kept['frames'], kept['missing']), (30, 1200, 12 * 33 * 3))
        self.assertEqual(kept['kinds'], ['Float64Array', 'Float32Array', 'Float32Array'])
        self.assertEqual(self.errors, [])


if __name__ == '__main__':
    unittest.main()
