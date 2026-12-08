"""Camera-free Study browser checks; synthetic content is injected only by this harness."""
import os
import re
import unittest
from base64 import b64encode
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
                    manifest_factory = 'overlappingStudyManifest()' if variant == 'overlap' else 'syntheticStudyManifest()'
                    if variant in ('tiny', 'tall', 'sliver'):
                        manifest_factory = f'syntheticStudyManifest(challengeStudyText({variant!r}))'
                        tamper = '''
                            const [pin] = manifest.entries;
                            pin.byteLength = pin.bytes.byteLength;
                            const digest = await crypto.subtle.digest('SHA-256', pin.bytes);
                            pin.sha256 = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
                        '''
                    return route.fulfill(content_type='text/javascript', body=f'''
                        import {{ mountDevelopmentStudy as mount }} from '{PANEL}?actual';
                        import {{ createStudyReleaseInventory }} from './study-release.mjs';
                        import {{ syntheticStudyManifest, overlappingStudyManifest, challengeStudyText }} from '{FIXTURE}';
                        const manifest = {manifest_factory};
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

    def test_overlapping_practical_keeps_real_target_and_ring_visible_and_scores_both_modes(self):
        page, _ = self.open_app('overlap')
        opener = page.get_by_role('button', name='Open Study')
        opener.press('Enter')
        dialog = page.get_by_role('dialog')
        dialog.get_by_role('button', name='Start practical').press('Enter')
        form = dialog.locator('form')
        scene = form.get_by_role('img')
        expect(scene).to_be_visible()
        png = scene.screenshot(scale='css', animations='disabled')
        # Decode the actual browser compositor output, not SVG element counts.
        # The original solids give independent color oracles for the target,
        # the blue cover behind its ring, and the bright ring itself.
        pixels = scene.evaluate('''async (svg, png) => {
            const mark = svg.querySelector('circle');
            const transform = mark.getScreenCTM();
            const rect = svg.getBoundingClientRect();
            const center = new DOMPoint(mark.cx.baseVal.value, mark.cy.baseVal.value).matrixTransform(transform);
            const radius = mark.r.baseVal.value * Math.hypot(transform.a, transform.b);
            const image = new Image();
            image.src = 'data:image/png;base64,' + png;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0);
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const counts = { target: 0, targetWindow: 0, mark: 0, cover: 0 };
            for (let y = 0; y < canvas.height; y++) {
                for (let x = 0; x < canvas.width; x++) {
                    const distance = Math.hypot(x + rect.left - center.x, y + rect.top - center.y);
                    const i = (y * canvas.width + x) * 4;
                    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
                    if (distance < radius * .65) {
                        counts.targetWindow++;
                        if (r >= 120 && r - Math.max(g, b) > 45) counts.target++;
                    }
                    if (Math.abs(distance - radius) <= 3) {
                        if (Math.min(r, g, b) >= 220) counts.mark++;
                        if (b - Math.max(r, g) > 28) counts.cover++;
                    }
                }
            }
            return counts;
        }''', b64encode(png).decode('ascii'))
        print(f'Overlap compositor pixels: {pixels}', flush=True)
        self.assertGreater(pixels['cover'], 40, 'foreground solids must cover the mark neighborhood')
        self.assertGreater(pixels['targetWindow'], 60, 'the test cue interior must occupy a measurable area')
        # Use coverage rather than a fixed count: the same SVG is rasterized
        # smaller in the narrow dialog, but the target must remain substantial.
        self.assertGreater(pixels['target'] / pixels['targetWindow'], .20,
                           'the marked solid is buried after composition')
        self.assertGreater(pixels['mark'], 25, 'the ring is buried after composition')

        for text_only in (False, True):
            if text_only:
                dialog.get_by_role('button', name='Retry same questions').press('Enter')
                dialog.get_by_role('checkbox', name='Text-only cues').check()
                expect(scene).to_have_count(0)
            cue = form.get_by_text('Text cue: Which solid marks the end of the invented route?', exact=True)
            expect(cue).to_be_visible()
            expect(form.locator('fieldset')).to_have_attribute('aria-describedby', cue.get_attribute('id'))
            expect(form.get_by_text(re.compile('Correct answer:'))).to_have_count(0)
            form.get_by_role('radio', name='Indigo block').press('Space')
            form.get_by_role('button', name='Submit answer').press('Enter')
            expect(form.get_by_text(re.compile('Correct answer: Indigo block'))).to_be_focused()
            form.get_by_role('button', name='See results').press('Enter')
            expect(dialog.get_by_text('1 of 1 correct.', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Return to Motion').press('Enter')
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

    def start_identification(self, variant):
        page, _ = self.open_app(variant)
        page.get_by_role('button', name='Open Study').press('Enter')
        dialog = page.get_by_role('dialog', name='Camera-free Anatomy Study')
        expect(dialog.get_by_text('Invented solids atlas · version 1', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Start practical').press('Enter')
        expect(dialog.get_by_role('heading', name='Question 1 of 1')).to_be_focused()
        return page, dialog, dialog.locator('form')

    def grade_identification(self, dialog, form):
        expect(form.get_by_text(re.compile('Correct answer:'))).to_have_count(0)
        form.get_by_role('radio', name='Indigo block').press('Space')
        form.get_by_role('button', name='Submit answer').press('Enter')
        expect(form.get_by_text(re.compile('Correct answer: Indigo block'))).to_be_focused()
        form.get_by_role('button', name='See results').press('Enter')
        expect(dialog.get_by_text('1 of 1 correct.', exact=True)).to_be_visible()

    def witness_fitted_cue(self, variant):
        page, dialog, form = self.start_identification(variant)
        scene = form.get_by_role('img')
        expect(scene).to_be_visible()
        png = b64encode(scene.screenshot(scale='css', animations='disabled')).decode('ascii')
        pixels = scene.evaluate('''async (svg, png) => {
            const mark = svg.querySelector('circle');
            const transform = mark.getScreenCTM();
            const rect = svg.getBoundingClientRect();
            const center = new DOMPoint(mark.cx.baseVal.value, mark.cy.baseVal.value).matrixTransform(transform);
            const radius = mark.r.baseVal.value * Math.hypot(transform.a, transform.b);
            const image = new Image();
            image.src = 'data:image/png;base64,' + png;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(image, 0, 0);
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const ring = [0, 0, 0, 0];
            let red = 0, minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
            for (let y = 0; y < canvas.height; y++) {
                for (let x = 0; x < canvas.width; x++) {
                    const dx = x + rect.left - center.x;
                    const dy = y + rect.top - center.y;
                    const distance = Math.hypot(dx, dy);
                    const i = (y * canvas.width + x) * 4;
                    const [r, g, b] = [data[i], data[i+1], data[i+2]];
                    if (distance < radius - 3 && r >= 125 && r - g > 90 && b < 100) {
                        red++;
                        minX = Math.min(x, minX); maxX = Math.max(x, maxX);
                        minY = Math.min(y, minY); maxY = Math.max(y, maxY);
                    }
                    if (Math.abs(distance - radius) <= 3 && Math.min(r, g, b) >= 220) {
                        ring[Number(dx < 0) + 2 * Number(dy < 0)]++;
                    }
                }
            }
            return { red, redWidth: red ? maxX - minX + 1 : 0, redHeight: red ? maxY - minY + 1 : 0, ring,
                contained: Math.min(center.x - rect.left, rect.right - center.x,
                    center.y - rect.top, rect.bottom - center.y) > radius + 2 };
        }''', png)
        print(f'{variant} compositor pixels: {pixels}', flush=True)
        self.assertGreater(pixels['red'], 40, 'the marked solid needs painted fill, not just a stroke')
        self.assertGreater(pixels['redWidth'], 6, 'the silhouette must be discernible across both axes')
        self.assertGreater(pixels['redHeight'], 6)
        self.assertTrue(pixels['contained'], 'the entire stroked mark must be inside the viewport')
        self.assertTrue(all(count > 8 for count in pixels['ring']), 'paint all quadrants of the mark')
        self.grade_identification(dialog, form)
        dialog.get_by_role('button', name='Retry same questions').press('Enter')
        dialog.get_by_role('checkbox', name='Text-only cues').check()
        expect(scene).to_have_count(0)
        expect(form.get_by_role('group', name=re.compile('text cue', re.I))).to_be_visible()
        self.grade_identification(dialog, form)
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

    def test_tiny_target_gets_a_visibly_fitted_cue(self):
        self.witness_fitted_cue('tiny')

    def test_tall_target_keeps_a_visibly_fitted_cue(self):
        self.witness_fitted_cue('tall')

    def test_serialized_sliver_uses_approved_text_cue_without_an_empty_ring(self):
        page, dialog, form = self.start_identification('sliver')
        expect(form.get_by_role('img')).to_have_count(0)
        expect(form.get_by_role('group', name=re.compile('text cue', re.I))).to_be_visible()
        expect(form.get_by_text(re.compile('visual cue.*use the text cue', re.I))).to_be_visible()
        self.grade_identification(dialog, form)
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

    def test_cue_hides_in_a_too_narrow_surface_without_losing_the_answer(self):
        page, dialog, form = self.start_identification('overlap')
        scene = form.get_by_role('img')
        expect(scene).to_be_visible()
        choice = form.get_by_role('radio', name='Indigo block')
        choice.press('Space')
        page.set_viewport_size({'width': 245, 'height': 900})
        expect(scene).to_have_count(0)
        expect(form.get_by_text(re.compile('too narrow', re.I))).to_be_visible()
        expect(form.get_by_role('group', name=re.compile('text cue', re.I))).to_be_visible()
        expect(choice).to_be_checked()
        page.set_viewport_size({'width': self.width, 'height': 900})
        expect(scene).to_be_visible()
        expect(choice).to_be_checked()
        form.get_by_role('button', name='Submit answer').press('Enter')
        expect(form.get_by_text(re.compile('Correct answer: Indigo block'))).to_be_focused()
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
