"""Source-derived anatomy in an isolated Chromium context; no physical camera.

Runs real admitted GLBs through the pinned Three renderer. All HTTP requests are
fulfilled from the repository or rejected; no deployed service or user session is
accessed. Set KINELAB_FIXTURE_CHROME for an installed Chromium executable.
"""
import os
from pathlib import Path
import sys
import unittest
from urllib.parse import urlsplit, unquote

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from browser_launch import chromium_launch_args, chromium_sandbox_enabled

APP = Path(__file__).resolve().parents[1]
PACK = APP.parents[1] / 'tools/kinelab-anatomy-offline/reference-atlas/pack'
ORIGIN = 'http://127.0.0.1:45837'
DOCUMENT = '''<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>KineLab anatomical reference test</title>
<link rel="stylesheet" href="/src/anatomy/dev-study-panel.css">
<style>body{margin:0;padding:16px;background:#101522;color:#f1f5f9;font:16px system-ui}
*{box-sizing:border-box}button,select,input{font:inherit}main{max-width:1000px;margin:auto}</style>
</head><body><main id="atlas" class="dev-study"></main><script type="module" src="/fixture.mjs"></script></body></html>'''
FIXTURE = '''
import { mountReferenceAtlasPanel } from '/src/anatomy/reference-atlas-panel.mjs';
import { REFERENCE_ATLAS_RELEASE } from '/src/anatomy/reference-atlas-release.mjs';
window.panel = mountReferenceAtlasPanel({host:document.querySelector('#atlas'), release:REFERENCE_ATLAS_RELEASE});
window.initialResult = await window.panel.ready;
window.referenceReady = true;
'''
GUARDS = '''
window.sideEffects = {camera:0,storage:0,indexedDB:0};
if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => {
  window.sideEffects.camera++; return Promise.reject(new Error('Camera prohibited in reference Study'));
};
for (const name of ['setItem','removeItem','clear']) Storage.prototype[name] = function() {
  window.sideEffects.storage++; throw new Error('Storage write prohibited in reference Study');
};
IDBFactory.prototype.open = function() {
  window.sideEffects.indexedDB++; throw new Error('Database access prohibited in reference Study');
};
'''


class ReferenceAtlasBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.addClassCleanup(cls.pw.stop)
        cls.browser = cls.pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=chromium_sandbox_enabled(), headless=True,
            args=chromium_launch_args(['--disable-background-networking', '--disable-component-update',
                '--disable-sync', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
                '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>']))
        cls.addClassCleanup(cls.browser.close)

    def open(self, *, width=1000, tamper=False, no_webgl=False):
        context = self.browser.new_context(viewport={'width': width, 'height': 1000}, device_scale_factor=1)
        self.addCleanup(context.close)
        context.add_init_script(GUARDS)
        if no_webgl:
            context.add_init_script('''
              const get = HTMLCanvasElement.prototype.getContext;
              HTMLCanvasElement.prototype.getContext = function(kind,...args) {
                return /webgl/.test(kind) ? null : get.call(this,kind,...args);
              };
            ''')
        reads, external, errors = [], [], []

        def route(request):
            url = urlsplit(request.request.url)
            if f'{url.scheme}://{url.netloc}' != ORIGIN:
                external.append(request.request.url)
                request.abort()
                return
            path = unquote(url.path)
            reads.append(path)
            if path == '/':
                request.fulfill(status=200, content_type='text/html', body=DOCUMENT)
                return
            if path == '/fixture.mjs':
                request.fulfill(status=200, content_type='text/javascript', body=FIXTURE)
                return
            root = PACK if path.startswith('/assets/anatomy/bodyparts3d-4-0/') else APP
            file = (root / path.lstrip('/')).resolve()
            if not file.is_relative_to(root) or not file.is_file():
                request.fulfill(status=404, body='No fixture resource')
                return
            data = file.read_bytes()
            if tamper and file.suffix == '.glb':
                data = bytes([data[0] ^ 1]) + data[1:]
            content_type = {'.mjs': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary',
                '.json': 'application/json', '.txt': 'text/plain'}.get(file.suffix, 'application/octet-stream')
            request.fulfill(status=200, content_type=content_type, body=data)

        context.route('**/*', route)
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(ORIGIN)
        page.wait_for_function('window.referenceReady === true', timeout=25000)
        return page, reads, external, errors

    def assert_no_side_effects(self, page, external, errors):
        self.assertEqual(page.evaluate('window.sideEffects'), {'camera': 0, 'storage': 0, 'indexedDB': 0})
        self.assertEqual(external, [])
        self.assertEqual(errors, [])

    def save_evidence(self, page, name):
        directory = os.environ.get('KINELAB_REFERENCE_EVIDENCE_DIR')
        if not directory:
            return
        target = Path(directory).resolve()
        target.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(target / name), full_page=True)

    def assert_visible_model(self, page, minimum=800):
        # preserveDrawingBuffer is intentionally disabled. Render and copy to a
        # detached 2D canvas in the same JS task, before browser compositing can
        # clear WebGL's backing buffer. No image or graphics dependency is added.
        pixels = page.evaluate('''() => {
          if (!window.panel.resize()) throw new Error('Reference resize failed');
          const source = document.querySelector('.reference-atlas__canvas');
          const copy = document.createElement('canvas');
          copy.width = source.width; copy.height = source.height;
          const ctx = copy.getContext('2d');
          ctx.drawImage(source, 0, 0);
          const data = ctx.getImageData(0, 0, copy.width, copy.height).data;
          let bright = 0, firstRow = copy.height, lastRow = -1;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] <= 200) continue;
            const row = Math.floor(i / (copy.width * 4));
            firstRow = Math.min(firstRow, row); lastRow = Math.max(lastRow, row);
            if (Math.min(data[i], data[i + 1], data[i + 2]) > 85) bright++;
          }
          // Alpha measures the model only; the CSS gradient is not copied.
          // Convert buffer rows to displayed CSS pixels for a readable-size check.
          return {
            bright,
            geometryHeight: lastRow < firstRow ? 0 : (lastRow - firstRow + 1) * source.clientHeight / copy.height,
            canvasHeight: source.getBoundingClientRect().height,
            viewportHeight: source.parentElement.getBoundingClientRect().height
          };
        }''')
        self.assertGreater(pixels['bright'], minimum, 'actual bone geometry must occupy visible canvas pixels')
        return pixels

    def test_actual_anatomy_renders_and_controls_change_the_visible_geometry(self):
        page, reads, external, errors = self.open()
        self.assertTrue(page.evaluate('window.initialResult'))
        canvas = page.locator('.reference-atlas__canvas')
        self.assert_visible_model(page)
        before = canvas.screenshot()
        self.save_evidence(page, 'bodyparts3d-elbow-reference.png')
        page.get_by_role('button', name='Rotate right', exact=True).click()
        self.assert_visible_model(page)
        after = canvas.screenshot()
        self.assertNotEqual(before, after, 'rotating the source model must change the rendered image')
        canvas.focus()
        canvas.press('ArrowLeft')
        canvas.press('Home')
        page.get_by_label('Muscles', exact=True).check()
        page.locator('.reference-atlas__structures button').last.click()
        page.get_by_role('button', name='Show only selected', exact=True).click()
        self.assertEqual(page.get_by_role('button', name='Show selected layers').get_attribute('aria-pressed'), 'true')
        page.get_by_role('button', name='Show selected layers', exact=True).click()
        self.assertTrue(any(path.endswith('.glb') for path in reads))
        self.assertTrue(any('/vendor/three-r160/' in path for path in reads))
        self.assert_no_side_effects(page, external, errors)

    def test_region_side_resize_and_disposal_preserve_reference_only_behavior(self):
        page, _, external, errors = self.open(width=320)
        page.get_by_label('Joint', exact=True).select_option('knee')
        page.wait_for_function("window.panel.status === 'ready'")
        page.get_by_label('Side', exact=True).select_option('right')
        page.wait_for_function("window.panel.status === 'ready'")
        self.assertIn('right', page.locator('.reference-atlas__canvas').get_attribute('aria-label').lower())
        self.assertIn('knee', page.locator('.reference-atlas__canvas').get_attribute('aria-label').lower())
        self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 320)
        pixels = self.assert_visible_model(page)
        self.assertGreaterEqual(pixels['viewportHeight'], 280, 'mobile reference viewport needs readable height')
        self.assertGreaterEqual(pixels['canvasHeight'], 280, 'mobile reference canvas needs readable height')
        self.assertGreaterEqual(pixels['geometryHeight'], 220, 'actual mobile knee geometry must remain large enough to inspect')
        self.save_evidence(page, 'bodyparts3d-knee-reference-320.png')
        page.get_by_role('button', name='Reset view', exact=True).focus()
        page.keyboard.press('Enter')
        page.set_viewport_size({'width': 1100, 'height': 850})
        page.wait_for_function("document.querySelector('canvas').width > 500")
        self.assert_no_side_effects(page, external, errors)
        page.evaluate('window.panel.dispose()')
        self.assertEqual(page.locator('.reference-atlas').count(), 0)
        self.assertEqual(page.evaluate('window.panel.status'), 'disposed')

    def test_modified_asset_fails_closed_before_vendor_loading(self):
        page, reads, external, errors = self.open(tamper=True)
        self.assertFalse(page.evaluate('window.initialResult'))
        self.assertEqual(page.evaluate('window.panel.status'), 'failed')
        self.assertTrue(page.locator('.reference-atlas__fallback').is_visible())
        self.assertGreater(page.locator('.reference-atlas__structures button').count(), 0)
        self.assertFalse(any('/vendor/three-r160/' in path for path in reads))
        self.assert_no_side_effects(page, external, errors)

    def test_unavailable_webgl_keeps_attribution_and_structure_descriptions(self):
        page, _, external, errors = self.open(no_webgl=True)
        self.assertFalse(page.evaluate('window.initialResult'))
        self.assertTrue(page.locator('.reference-atlas__fallback').is_visible())
        self.assertGreater(len(page.locator('.reference-atlas__details').inner_text()), 20)
        page.get_by_text('Sources, licence and limitations', exact=True).click()
        self.assertIn('BodyParts3D', page.locator('.reference-atlas__sources').inner_text())
        self.assert_no_side_effects(page, external, errors)

    def test_graphics_loss_withdraws_and_recovers_current_reference(self):
        page, _, external, errors = self.open()
        supported = page.evaluate('''() => {
          const canvas = document.querySelector('canvas');
          const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
          window.contextLoss = gl.getExtension('WEBGL_lose_context');
          if (!window.contextLoss) return false;
          window.contextLoss.loseContext(); return true;
        }''')
        if not supported:
            self.skipTest('Software renderer does not expose WEBGL_lose_context')
        page.wait_for_function("window.panel.status === 'context-lost'")
        self.assertFalse(page.locator('.reference-atlas__canvas').is_visible())
        page.evaluate('window.contextLoss.restoreContext()')
        page.wait_for_function("window.panel.status === 'ready'", timeout=10000)
        self.assertTrue(page.locator('.reference-atlas__canvas').is_visible())
        self.assert_visible_model(page)
        self.assert_no_side_effects(page, external, errors)


if __name__ == '__main__':
    unittest.main()
