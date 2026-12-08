"""Camera-free Study browser checks; synthetic content is injected only by this harness."""
import os
import re
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from test_anatomy_development_lifecycle_browser import APP, MARKER, ORIGIN, SDK, SDK_MODULE

PANEL = '/src/anatomy/dev-study-panel.mjs'
FIXTURE = '/__study_fixture__.mjs'


class StudyReleaseBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=True, headless=True,
            args=['--disable-background-networking', '--proxy-server=http://127.0.0.1:9',
                  '--proxy-bypass-list=<-loopback>'],
        )
        cls.addClassCleanup(cls.browser.close)
        cls.width = int(os.environ.get('KINELAB_FIXTURE_VIEWPORT', '1440'))
        print(f'Chromium {cls.browser.version}; {cls.width}px', flush=True)

    def open_app(self, variant):
        ctx = self.browser.new_context(service_workers='block', permissions=[], has_touch=self.width < 480,
                                       viewport={'width': self.width, 'height': 900})
        self.addCleanup(ctx.close)
        blocked = []
        errors = []
        requests = []
        self.addCleanup(lambda: self.assertEqual(blocked, [], 'unexpected browser request'))
        self.addCleanup(lambda: self.assertEqual(errors, [], 'uncaught page error'))

        def intercept(route):
            req = route.request
            url = urlsplit(req.url)
            requests.append(req.url)
            if req.method == 'GET' and req.url == SDK:
                return route.fulfill(body=SDK_MODULE, content_type='text/javascript', headers={
                    'access-control-allow-origin': ORIGIN,
                })
            if req.method == 'GET' and f'{url.scheme}://{url.netloc}' == ORIGIN:
                if url.path == '/':
                    data = (APP / 'index.html').read_bytes().replace(b'</head>', MARKER + b'\n</head>', 1)
                    return route.fulfill(body=data, content_type='text/html; charset=utf-8')
                if url.path == PANEL and not url.query and variant != 'bundled':
                    # Substitute only the inventory input, not the panel, renderer, or grading code.
                    tamper = 'manifest.entries[0].bytes[0] ^= 1;' if variant == 'corrupted' else ''
                    return route.fulfill(content_type='text/javascript', body=f'''
                        import {{ mountDevelopmentStudy as mount }} from '{PANEL}?actual';
                        import {{ createStudyReleaseInventory }} from './study-release.mjs';
                        import {{ syntheticStudyManifest }} from '{FIXTURE}';
                        const manifest = syntheticStudyManifest();
                        {tamper}
                        const releaseInventory = createStudyReleaseInventory(manifest);
                        export const mountDevelopmentStudy = (params) => mount({{...params, releaseInventory}});
                    ''')
                if url.path == FIXTURE and variant != 'bundled':
                    return route.fulfill(body=(APP / 'tests/fixtures/study-release-fixture.mjs').read_bytes(),
                                         content_type='text/javascript')
                target = (APP / url.path.lstrip('/')).resolve()
                mime = {'.mjs': 'text/javascript', '.css': 'text/css'}.get(target.suffix)
                if mime and target.is_relative_to(APP) and target.is_file():
                    if url.path.startswith('/src/') or url.path == '/styles.css':
                        return route.fulfill(body=target.read_bytes(), content_type=mime)
            blocked.append(req.url)
            return route.abort()

        ctx.route('**/*', intercept)
        ctx.add_init_script('''
            window.cameraCalls = 0;
            navigator.mediaDevices.getUserMedia = async () => {
                window.cameraCalls++;
                throw new DOMException('Fixture denies the camera', 'NotAllowedError');
            };
        ''')
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(ORIGIN + '/?studyPack=https://example.invalid/never-read.json', wait_until='networkidle')
        expect(page.get_by_role('button', name='Open Study')).to_be_visible()
        self.assertFalse(any('/study-release.mjs' in url or url.endswith(FIXTURE) for url in requests))
        return page, requests

    def test_admitted_atlas_and_practical_are_operable_without_media(self):
        page, _ = self.open_app('synthetic')
        opener = page.get_by_role('button', name='Open Study')
        opener.press('Enter')
        dialog = page.get_by_role('dialog', name='Camera-free Anatomy Study')
        expect(dialog.get_by_text('Invented solids atlas · version 1', exact=True)).to_be_visible()
        study = dialog.locator('.dev-study')
        self.assertTrue(study.evaluate('(el) => el.scrollWidth <= el.clientWidth'))
        search = dialog.get_by_role('searchbox', name='Search structures')
        search.fill('sky pivot')
        selected = dialog.get_by_role('button', name='Indigo block')
        if self.width < 480:
            selected.tap()
        else:
            selected.press('Enter')
        expect(selected).to_have_attribute('aria-pressed', 'true')
        scene = dialog.get_by_role('img', name=re.compile('Invented solids atlas'))
        expect(scene.locator('g')).to_have_count(2)
        expect(scene.locator('circle')).to_have_count(1)
        dialog.get_by_label('Isolate structure or layer').select_option('selection')
        expect(scene.locator('g')).to_have_count(1)
        polygon = scene.locator('polygon').first
        before = polygon.get_attribute('points')
        search.press('ArrowRight')
        expect(polygon).to_have_attribute('points', before)
        scene.press('ArrowRight')
        expect(polygon).not_to_have_attribute('points', before)
        scene.press('Home')
        expect(polygon).to_have_attribute('points', before)

        dialog.get_by_role('button', name='Start practical').press('Enter')
        for index in range(2):
            form = dialog.locator('form')
            expect(form.get_by_text(re.compile('Text cue:'))).to_be_visible()
            name = 'Indigo block' if form.get_by_text('Which solid is marked?').count() else 'Copper spindle'
            if name == 'Indigo block':
                expect(form.get_by_role('img')).to_be_visible()
                expect(form.locator('svg circle')).to_have_count(1)
                dialog.get_by_role('checkbox', name='Text-only cues').check()
                expect(form.get_by_role('img')).to_have_count(0)
            else:
                expect(form.get_by_role('img')).to_have_count(0)
            form.get_by_role('radio', name=name).press('Space')
            expect(form.get_by_role('radio', name=name)).to_be_checked()
            expect(form.get_by_text(re.compile('Correct answer:'))).to_have_count(0)
            form.get_by_role('button', name='Submit answer').press('Enter')
            feedback = form.get_by_text(re.compile(f'Correct answer: {name}'))
            expect(feedback).to_be_visible()
            expect(feedback).to_be_focused()
            form.get_by_role('button', name='See results' if index else 'Next question').press('Enter')
        expect(dialog.get_by_text('2 of 2 correct.', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Return to Motion').press('Enter')
        expect(dialog).to_have_count(0)
        expect(opener).to_be_focused()
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

    def test_empty_inventory_preserves_only_the_fictional_demo(self):
        page, requests = self.open_app('bundled')
        page.get_by_role('button', name='Open Study').click()
        dialog = page.get_by_role('dialog')
        expect(dialog.get_by_text('Licensed anatomical references: unavailable in this candidate.')).to_be_visible()
        expect(dialog.get_by_role('button', name='Crown junction')).to_be_visible()
        expect(dialog.get_by_role('button', name='Indigo block')).to_have_count(0)
        self.assertFalse(any(url.endswith(FIXTURE) for url in requests))
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

    def test_corrupted_pin_does_not_render_or_keep_the_camera_lease(self):
        page, _ = self.open_app('corrupted')
        opener = page.get_by_role('button', name='Open Study')
        opener.click()
        expect(page.get_by_text(re.compile('Study did not open'))).to_be_visible()
        expect(page.get_by_role('dialog')).to_have_count(0)
        expect(opener).to_be_focused()
        expect(page.locator('#start-button')).to_be_enabled()
        expect(page.get_by_role('button', name='Start practical')).to_have_count(0)
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)


if __name__ == '__main__':
    unittest.main(verbosity=2)
