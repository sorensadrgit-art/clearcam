"""A11Y-01/05/06: run with Python Playwright and KINELAB_FIXTURE_CHROME if needed."""

import os
import sys
import unittest
from contextlib import contextmanager
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

TESTS = Path(__file__).resolve().parent
APP = TESTS.parent
sys.path[:0] = [str(TESTS), str(APP)]
from browser_launch import chromium_launch_args, chromium_sandbox_enabled  # noqa: E402
from serve import AnatomyDevelopmentHandler  # noqa: E402

VIEWPORTS = ((320, 640), (360, 740), (390, 844), (430, 932), (768, 1024),
             (1024, 768), (1440, 900), (1920, 1080))
TABS = ('Camera', 'Tracking', 'Overlays', 'Exercise', 'Privacy')


class FixtureHandler(AnatomyDevelopmentHandler):
    def log_message(self, format, *args):
        pass

    def end_headers(self):
        self.send_header('Permissions-Policy', 'camera=(), microphone=()')
        super().end_headers()


class AccessibilityBasicsBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(FixtureHandler, directory=str(APP)))
        cls.addClassCleanup(server.server_close)
        cls.origin = f'http://127.0.0.1:{server.server_port}'
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        cls.addClassCleanup(worker.join)
        cls.addClassCleanup(server.shutdown)
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=chromium_sandbox_enabled(), headless=True,
            args=chromium_launch_args(['--disable-background-networking']),
        )
        cls.addClassCleanup(cls.browser.close)
        print(f'Chromium {cls.browser.version}; isolated loopback fixture', flush=True)

    @contextmanager
    def open_app(self, width, height):
        context = self.browser.new_context(service_workers='block', permissions=[],
                                           viewport={'width': width, 'height': height})
        try:
            blocked, errors = [], []

            def local_only(route):
                if route.request.url.startswith(self.origin + '/'):
                    route.continue_()
                else:
                    blocked.append(route.request.url)
                    route.abort()

            context.route('**/*', local_only)
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            response = page.goto(self.origin + '/', wait_until='networkidle')
            self.assertTrue(response and response.ok)
            expect(page.locator('#angle-list .angle-value').first).to_be_attached()
            self.assertEqual(page.evaluate("async () => (await navigator.permissions.query({name:'camera'})).state"),
                             'denied')
            yield page
            self.assertEqual(blocked, [], 'unexpected outbound requests')
            self.assertEqual(errors, [], 'uncaught app errors')
        finally:
            context.close()

    def test_home_label_and_caption_contrast(self):
        for width in (390, 1366):
            with self.subTest(width=width), self.open_app(width, 844) as page:
                brand = page.locator('.brand')
                label = ' '.join(brand.inner_text().lower().split())
                with self.subTest(check='link name'):
                    self.assertIn(label, brand.get_attribute('aria-label').lower())
                ratio = page.locator('.heading-with-icon > .subtle-text').evaluate("""
                    el => {
                      function luminance(rgb) {
                        const channels = rgb.match(/[0-9.]+/g).slice(0, 3).map(v => v / 255)
                          .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
                        return channels.reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
                      }
                      const fg = luminance(getComputedStyle(el).color);
                      const bg = luminance('rgb(15, 21, 34)');
                      return (fg + 0.05) / (bg + 0.05);
                    }
                """)
                self.assertGreaterEqual(ratio, 4.5)

    def tab_to(self, page, target, *, backwards=False):
        for _ in range(40):
            if target.evaluate('el => el === document.activeElement'):
                return
            page.keyboard.press('Shift+Tab' if backwards else 'Tab')
        expect(target).to_be_focused(timeout=250)

    def test_rec_badge_tracks_hidden_state(self):
        with self.open_app(320, 640) as page:
            badge = page.locator('#recording-indicator')
            for state, hidden in (('idle', True), ('explicitly shown', False), ('hidden again', True)):
                with self.subTest(state=state):
                    if state != 'idle':
                        # Exercise the same DOM state used by the app, not the recorder.
                        badge.evaluate('(el, hidden) => { el.hidden = hidden; }', hidden)
                    self.assertEqual(badge.evaluate('el => el.hidden'), hidden)
                    display = badge.evaluate('el => getComputedStyle(el).display')
                    print(f'REC {state}: hidden={hidden}, display={display}', flush=True)
                    if hidden:
                        expect(badge).to_be_hidden(timeout=250)
                    else:
                        expect(badge).to_be_visible(timeout=250)
                        expect(badge).to_contain_text('REC')
                        expect(badge).to_contain_text('00:00')

    def test_workspace_fits_viewport(self):
        for width, height in VIEWPORTS:
            with self.subTest(width=width), self.open_app(width, height) as page:
                dimensions = page.evaluate('''() => {
                    const root = document.documentElement;
                    const workspace = document.querySelector('.workspace');
                    return {client: root.clientWidth, scroll: root.scrollWidth,
                        bodyScroll: document.body.scrollWidth,
                        workspace: workspace.getBoundingClientRect().right,
                        column: getComputedStyle(workspace).gridTemplateColumns,
                        headerControls: [...document.querySelectorAll('.topbar a, .topbar button, .local-pill')]
                            .map(el => ({left: el.getBoundingClientRect().left,
                                right: el.getBoundingClientRect().right})),
                        panels: [...workspace.querySelectorAll('.capture-panel, .telemetry-panel')]
                            .map(el => ({left: el.getBoundingClientRect().left,
                                right: el.getBoundingClientRect().right,
                                scroll: el.scrollWidth, client: el.clientWidth}))};
                }''')
                print(f'{width}px workspace: {dimensions}', flush=True)
                self.assertEqual(dimensions['client'], width)
                self.assertLessEqual(max(dimensions['scroll'], dimensions['bodyScroll']), width, dimensions)
                self.assertGreaterEqual(len(dimensions['headerControls']), 6)
                for control in dimensions['headerControls']:
                    self.assertGreaterEqual(control['left'], 0, dimensions)
                    self.assertLessEqual(control['right'], width, dimensions)
                self.assertEqual(len(dimensions['panels']), 2)
                for panel in dimensions['panels']:
                    self.assertGreaterEqual(panel['left'], 0)
                    self.assertLessEqual(panel['right'], dimensions['workspace'], dimensions)
                    self.assertLessEqual(panel['scroll'], panel['client'], dimensions)

    def test_settings_controls_fit_and_work_with_keyboard(self):
        for width, height in VIEWPORTS:
            with self.subTest(width=width), self.open_app(width, height) as page:
                opener = page.locator('#open-settings')
                self.tab_to(page, opener)
                page.keyboard.press('Enter')
                dialog = page.get_by_role('dialog', name='Studio Settings')
                expect(dialog).to_be_visible()
                for name in TABS:
                    with self.subTest(width=width, tab=name):
                        self.check_settings_tab(page, dialog, name, width)
                page.keyboard.press('Escape')
                expect(dialog).to_be_hidden()
                expect(opener).to_be_focused()

    def test_tracking_select_fits_with_larger_native_control_text(self):
        with self.open_app(320, 640) as page:
            # Native select intrinsic sizes vary across platforms and fonts.
            page.add_style_tag(content='.setting-row #cfg-track-model { font: 16px monospace; }')
            opener = page.locator('#open-settings')
            self.tab_to(page, opener)
            page.keyboard.press('Enter')
            dialog = page.get_by_role('dialog', name='Studio Settings')
            expect(dialog).to_be_visible()
            self.check_settings_tab(page, dialog, 'Tracking', 320)

    def check_settings_tab(self, page, dialog, name, width):
        tab = dialog.get_by_role('tab', name=name, exact=True)
        self.tab_to(page, tab, backwards=True)
        page.keyboard.press('Enter')
        expect(tab).to_have_attribute('aria-selected', 'true')
        panel = dialog.get_by_role('tabpanel')
        expect(panel).to_be_visible()
        # The tab strip intentionally scrolls; the settings pane and its controls must fit.
        layout = panel.evaluate('''panel => {
            const body = panel.parentElement;
            body.scrollLeft = 0;
            const box = body.getBoundingClientRect();
            const clipLeft = box.left + body.clientLeft;
            const clipRight = clipLeft + body.clientWidth;
            const controls = [...panel.querySelectorAll('select, input, button')];
            return {client: body.clientWidth, scroll: body.scrollWidth, count: controls.length,
                offscreen: controls.flatMap(el => {
                    const {left, right, width} = el.getBoundingClientRect();
                    return width > 0 && left >= clipLeft && right <= clipRight + 0.5
                        ? [] : [{id: el.id, left, right, clipLeft, clipRight}];
                })};
        }''')
        print(f'{width}px Settings/{name}: {layout}', flush=True)
        with self.subTest(check='unclipped'):
            self.assertEqual(layout['offscreen'], [], layout)
            self.assertLessEqual(layout['scroll'], layout['client'], layout)
        controls = panel.locator('select:enabled, input:enabled, button:enabled').all()
        self.assertTrue(controls, f'no interactive controls in {name}')
        for control in controls:
            # Do not activate session deletion, reset, or capture actions.
            self.tab_to(page, control)
            focus = control.evaluate('''el => {
                const {top, bottom} = el.getBoundingClientRect();
                const css = getComputedStyle(el);
                return {visible: el.matches(':focus-visible') && css.outlineStyle !== 'none',
                    inView: top >= 0 && bottom <= innerHeight};
            }''')
            self.assertTrue(all(focus.values()), f'{control.get_attribute("id")}: {focus}')
            if control.get_attribute('type') == 'checkbox':
                checked = control.is_checked()
                page.keyboard.press('Space')
                self.assertNotEqual(control.is_checked(), checked)
                page.keyboard.press('Space')
                self.assertEqual(control.is_checked(), checked)
            elif control.evaluate('el => el.tagName') == 'SELECT':
                index = control.evaluate('el => el.selectedIndex')
                key, restore = ('ArrowUp', 'ArrowDown') if index else ('ArrowDown', 'ArrowUp')
                page.keyboard.press(key)
                self.assertNotEqual(control.evaluate('el => el.selectedIndex'), index)
                page.keyboard.press(restore)
                self.assertEqual(control.evaluate('el => el.selectedIndex'), index)


if __name__ == '__main__':
    unittest.main(verbosity=2)
