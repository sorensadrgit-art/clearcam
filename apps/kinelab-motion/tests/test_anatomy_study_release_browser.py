"""Camera-free Study browser checks; synthetic content is injected only by this harness."""
from pathlib import Path
import sys
import os
import re
import unittest
from base64 import b64encode
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
# The browser suites import shared modules by name (the launch policy and
# the lifecycle fixtures). This directory must be importable however the
# suite is started.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_anatomy_development_lifecycle_browser import APP, MARKER, ORIGIN, SDK, SDK_MODULE, POSE_MODELS
# The browser suites import their shared launch policy by module name.
# This directory must be importable however the suite is started.
from browser_launch import chromium_launch_args, chromium_sandbox_enabled

PACK = APP.parents[1] / 'tools/kinelab-anatomy-offline/reference-atlas/pack'
PANEL = '/src/anatomy/dev-study-panel.mjs'
FIXTURE = '/__study_fixture__.mjs'
TRUST_DATA = '/src/detective/knowledge/trust-data.json'


class StudyReleaseBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=chromium_sandbox_enabled(), headless=True,
            args=chromium_launch_args(['--disable-background-networking', '--proxy-server=http://127.0.0.1:9',
                  '--proxy-bypass-list=<-loopback>', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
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
        failed_load = False
        self.addCleanup(lambda: self.assertEqual(blocked, [], 'unexpected browser request'))
        self.addCleanup(lambda: self.assertEqual(errors, [], 'uncaught page error'))

        def intercept(route):
            nonlocal failed_load
            req = route.request
            url = urlsplit(req.url)
            requests.append(req.url)
            if route.request.method == 'GET' and route.request.url in POSE_MODELS:
                return route.fulfill(body=b'fixture-model', content_type='application/octet-stream',
                                     headers={'access-control-allow-origin': ORIGIN})
            if req.method == 'GET' and req.url == SDK:
                return route.fulfill(body=SDK_MODULE, content_type='text/javascript', headers={
                    'access-control-allow-origin': ORIGIN,
                })
            if req.method == 'GET' and f'{url.scheme}://{url.netloc}' == ORIGIN:
                if url.path == '/':
                    data = (APP / 'index.html').read_bytes().replace(b'</head>', MARKER + b'\n</head>', 1)
                    return route.fulfill(body=data, content_type='text/html; charset=utf-8')
                if url.path == '/src/anatomy/dev-study-panel.css' and variant == 'style-failed':
                    return route.fulfill(status=503, body='Fixture stylesheet unavailable')
                if url.path == PANEL and variant == 'load-failed' and not failed_load:
                    failed_load = True
                    return route.fulfill(status=503, body='Private Study module load failure')
                if url.path == PANEL and not url.query and variant not in ('bundled', 'load-failed'):
                    # Substitute only the inventory input, not the panel, renderer, or grading code.
                    tamper = 'manifest.entries[0].bytes[0] ^= 1;' if variant == 'corrupted' else ''
                    manifest_factory = ('overlappingStudyManifest()' if variant in ('overlap', 'style-failed')
                                        else 'syntheticStudyManifest()')
                    edits = {
                        'invalid': "pack.schema = 'invalid-study-fixture';",
                        'geometry': "pack.structures[0].meshId = 'study-missing-copper';",
                        'attribution': "delete pack.geometry.meshes[1].sourceRefs;",
                        'unapproved': "pack.review.rights.status = 'pending';",
                    }
                    if variant in edits:
                        manifest_factory = '''(() => {
                            const pack = JSON.parse(STUDY_SAMPLE_TEXT);
                            pack.title = 'Private rejected title';
                            ''' + edits[variant] + '''
                            return syntheticStudyManifest(JSON.stringify(pack));
                        })()'''
                    elif variant == 'item-credits':
                        manifest_factory = 'syntheticStudyManifest(attributionStudyText())'
                    elif variant in ('tiny', 'tall', 'sliver'):
                        manifest_factory = f'syntheticStudyManifest(challengeStudyText({variant!r}))'
                    if variant in edits or variant in ('tiny', 'tall', 'sliver', 'item-credits'):
                        tamper += '''
                            const [pin] = manifest.entries;
                            pin.byteLength = pin.bytes.byteLength;
                            const digest = await crypto.subtle.digest('SHA-256', pin.bytes);
                            pin.sha256 = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
                        '''
                    if variant == 'item-credits':
                        tamper += "pin.classification = 'educational-reference';"
                    return route.fulfill(content_type='text/javascript', body=f'''
                        import {{ mountDevelopmentStudy as mount }} from '{PANEL}?actual';
                        import {{ createStudyReleaseInventory }} from './study-release.mjs';
                        import {{ syntheticStudyManifest, overlappingStudyManifest, challengeStudyText,
                            attributionStudyText, STUDY_SAMPLE_TEXT }} from '{FIXTURE}';
                        const manifest = {manifest_factory};
                        {tamper}
                        const releaseInventory = createStudyReleaseInventory(manifest);
                        export const mountDevelopmentStudy = (params) => mount({{...params, releaseInventory}});
                    ''')
                if url.path == FIXTURE and variant != 'bundled':
                    return route.fulfill(body=(APP / 'tests/fixtures/study-release-fixture.mjs').read_bytes(),
                                         content_type='text/javascript')
                if url.path == TRUST_DATA:  # the accuracy range shown beside every live knee angle
                    return route.fulfill(body=(APP / TRUST_DATA.lstrip('/')).read_bytes(), content_type='application/json')
                root = PACK if url.path.startswith('/assets/anatomy/bodyparts3d-4-0/') else APP
                target = (root / url.path.lstrip('/')).resolve()
                mime = {'.mjs': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary'}.get(target.suffix)
                if mime and target.is_relative_to(root) and target.is_file():
                    if (url.path.startswith('/src/') or url.path == '/styles.css'
                            or url.path.startswith('/assets/anatomy/bodyparts3d-4-0/')):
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
        if variant == 'unsupported-svg':
            ctx.add_init_script('''
                const create = Document.prototype.createElementNS;
                Document.prototype.createElementNS = function(ns, name) {
                    if (ns === 'http://www.w3.org/2000/svg' && name === 'polygon') throw new Error('Private paint failure');
                    return create.call(this, ns, name);
                };
            ''')
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(ORIGIN + '/?studyPack=https://example.invalid/never-read.json', wait_until='networkidle')
        # Exercise the disclosed navigation; opening Anatomy must not load Study content.
        page.locator('#module-nav-anatomy').click()
        expect(page.get_by_role('button', name='Open Study')).to_be_visible()
        self.assertFalse(any('/study-release.mjs' in url or url.endswith(FIXTURE) for url in requests))
        return page, requests

    def test_bundled_source_atlas_opens_from_study_and_returns_without_camera_restart(self):
        page, requests = self.open_app('bundled')
        opener = page.get_by_role('button', name='Open Study')
        opener.click()
        dialog = page.get_by_role('dialog', name='Camera-free Anatomy Study')
        expect(dialog.get_by_role('button', name='Open reference anatomy')).to_be_visible()
        self.assertFalse(any(url.endswith('.glb') or '/vendor/' in url for url in requests))
        dialog.get_by_role('button', name='Open reference anatomy').click()
        expect(dialog.locator('.reference-atlas__status')).to_have_text(
            'Left elbow. Generic reference, camera paused.', timeout=25000)
        expect(dialog.locator('.reference-atlas__canvas')).to_be_visible()
        expect(dialog.get_by_role('button', name='Start practical')).to_be_visible()
        self.assertEqual(len([url for url in requests if url.endswith('.glb')]), 8)
        dialog.get_by_role('button', name='Return to Motion').click()
        expect(dialog).to_have_count(0)
        expect(opener).to_be_focused()
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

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

    def test_empty_lesson_inventory_keeps_source_atlas_separate_from_fictional_practice(self):
        page, requests = self.open_app('bundled')
        page.get_by_role('button', name='Open Study').click()
        dialog = page.get_by_role('dialog')
        expect(dialog.get_by_role('button', name='Open reference anatomy')).to_be_visible()
        expect(dialog.get_by_text('Source anatomy is available separately below. Educator-approved lessons and clinical interpretation are not included.')).to_be_visible()
        expect(dialog.get_by_role('button', name='Crown junction')).to_be_visible()
        expect(dialog.get_by_role('button', name='Indigo block')).to_have_count(0)
        self.assertFalse(any(url.endswith(FIXTURE) for url in requests))
        self.assertFalse(any(url.endswith('.glb') or '/vendor/' in url for url in requests))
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

    def test_missing_cue_styles_do_not_show_an_unverifiable_visual(self):
        page, dialog, form = self.start_identification('style-failed')
        expect(form.get_by_role('img')).to_have_count(0)
        expect(form.get_by_role('group', name=re.compile('text cue', re.I))).to_be_visible()
        expect(form.get_by_text(re.compile('use the text cue', re.I))).to_be_visible()
        self.grade_identification(dialog, form)
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

    def expect_study_recovery(self, page, reason):
        opener = page.get_by_role('button', name='Open Study')
        opener.press('Enter')
        message = page.get_by_text(re.compile(f'Study did not open.*{reason}', re.I))
        expect(message).to_be_visible()
        self.assertNotRegex(message.inner_text(), re.compile('camera prompt|camera permission', re.I))
        expect(page.get_by_role('dialog')).to_have_count(0)
        expect(opener).to_be_focused()
        expect(opener).to_have_accessible_description(re.compile(reason, re.I))
        expect(page.locator('#start-button')).to_be_enabled()
        expect(page.get_by_role('button', name='Start practical')).to_have_count(0)
        self.assertNotIn('Private rejected title', page.locator('body').inner_text())
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

    def test_corrupted_pin_does_not_render_or_keep_the_camera_lease(self):
        page, _ = self.open_app('corrupted')
        self.expect_study_recovery(page, r'could not verify the bundled reference.*approved')

    def test_malformed_or_unapproved_content_has_specific_recovery(self):
        for variant, reason in (
            ('invalid', r'invalid.*approved'), ('geometry', r'required geometry.*bundle'),
            ('attribution', r'attribution.*maintainer'), ('unapproved', r'educator and rights approval'),
        ):
            with self.subTest(variant=variant):
                page, _ = self.open_app(variant)
                self.expect_study_recovery(page, reason)

    def test_failed_study_module_load_announces_reload_and_can_recover_without_media(self):
        page, _ = self.open_app('load-failed')
        # The Study panel runs on the loopback entry and on the authorized HTTPS
        # preview, so the recovery copy says 'the preview' and not 'the local preview'.
        self.expect_study_recovery(page, r'could not load.*reload the preview')
        self.assertNotIn('Private Study module load failure', page.locator('body').inner_text())
        page.reload(wait_until='networkidle')
        page.locator('#module-nav-anatomy').click()
        page.get_by_role('button', name='Open Study').press('Enter')
        expect(page.get_by_role('dialog').get_by_role('button', name='Crown junction')).to_be_visible()
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

    def test_unsupported_scene_has_keyboard_text_recovery_and_a_gradable_practical(self):
        page, _ = self.open_app('unsupported-svg')
        opener = page.get_by_role('button', name='Open Study')
        opener.press('Enter')
        dialog = page.get_by_role('dialog')
        expect(dialog.get_by_text(re.compile('this browser.*render.*text map', re.I))).to_be_visible()
        expect(dialog.get_by_role('img')).to_have_count(0)
        dialog.get_by_role('button', name='Go to structure search').press('Enter')
        expect(dialog.get_by_role('searchbox', name='Search structures')).to_be_focused()
        dialog.get_by_role('button', name='Indigo block').press('Enter')
        expect(dialog.get_by_text(re.compile('upper right of the invented workbench'))).to_be_visible()
        dialog.get_by_role('button', name='Start practical').press('Enter')
        expect(dialog.locator('form').get_by_text(re.compile('cannot render.*use the text cue', re.I))).to_be_visible()
        dialog.get_by_role('radio', name='Indigo block').press('Space')
        dialog.get_by_role('button', name='Submit answer').press('Enter')
        expect(dialog.get_by_text(re.compile('Correct answer: Indigo block'))).to_be_focused()
        dialog.get_by_role('button', name='Return to Motion').press('Enter')
        expect(opener).to_be_focused()
        expect(page.locator('#start-button')).to_be_enabled()
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)

    def test_credits_follow_the_visible_item_and_practical_credits_wait_for_submission(self):
        page, requests = self.open_app('item-credits')
        page.get_by_role('button', name='Open Study').press('Enter')
        dialog = page.get_by_role('dialog')
        expect(dialog.get_by_text('Invented solids atlas · version 1', exact=True)).to_be_visible()
        terms = 'https://creativecommons.org/licenses/by/4.0/'

        def credit(scope, label, *parts):
            details = scope.locator('details').filter(has=page.get_by_text(label, exact=True))
            summary = details.get_by_text(label, exact=True)
            expect(summary).to_be_visible()
            summary.press('Enter')
            for part in (*parts, 'CC-BY-4.0', 'Fixture reuse terms', terms):
                expect(details.get_by_text(part)).to_be_visible()
            expect(details.get_by_role('link')).to_have_count(0)

        dialog.get_by_role('button', name='Indigo block').press('Enter')
        credit(dialog, 'Description sources and license', 'Stop text author', 'Description §2', 'https://example.invalid/indigo/')
        credit(dialog, 'Geometry sources and license', 'Stop mesh author', 'Mesh revision B')
        expect(dialog.get_by_text('Connector mesh author')).to_have_count(0)
        dialog.get_by_role('button', name='Paper marker').press('Enter')
        credit(dialog, 'Description sources and license', 'Margin text author', 'Description §3')
        expect(dialog.get_by_text('Geometry sources and license')).to_have_count(0)
        dialog.get_by_text('Text map and routes', exact=True).press('Enter')
        route = dialog.get_by_role('listitem').filter(has_text='Invented bench route:')
        credit(route, 'Route sources and license', 'Route author', 'Route drawing 7')

        dialog.get_by_role('button', name='Start practical').press('Enter')
        form = dialog.locator('form')
        for name, author, section, next_label in (
            ('Indigo block', 'Marked-solid exam author', 'Practical item 14', 'Next question'),
            ('Copper spindle', 'Connector exam author', 'Practical item 18', 'See results'),
        ):
            self.assertNotIn('The answer is', dialog.text_content(), 'no answer-bearing source in the DOM before submission')
            form.get_by_role('radio', name=name).press('Space')
            expect(form.get_by_text('Practical item sources and license')).to_have_count(0)
            form.get_by_role('button', name='Submit answer').press('Enter')
            expect(form.get_by_text(re.compile(f'Correct answer: {name}'))).to_be_focused()
            credit(form, 'Practical item sources and license', author, section)
            if name == 'Indigo block':
                credit(form, 'Visual cue geometry sources and license', 'Stop mesh author', 'Mesh revision B')
                expect(form.get_by_text('Connector exam author')).to_have_count(0)
            else:
                credit(form, 'Learning note sources and license', 'Connector text author', 'Description §1')
                expect(form.get_by_text('Marked-solid exam author')).to_have_count(0)
            form.get_by_role('button', name=next_label).press('Enter')
        expect(dialog.get_by_text('2 of 2 correct.', exact=True)).to_be_visible()
        dialog.get_by_role('button', name='Retry same questions').press('Enter')
        self.assertNotIn('The answer is', dialog.text_content())
        self.assertFalse(any('example.invalid' in urlsplit(url).netloc or 'creativecommons.org' in url for url in requests))
        self.assertEqual(page.evaluate('window.cameraCalls'), 0)


if __name__ == '__main__':
    unittest.main(verbosity=2)
