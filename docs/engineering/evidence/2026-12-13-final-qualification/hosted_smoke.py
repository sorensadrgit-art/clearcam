"""Hosted smoke checks for the isolated KineLab candidate deployment (read-only, synthetic, no camera)."""
import json
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

BASE = sys.argv[1].rstrip('/')
ORIGIN = '{0.scheme}://{0.netloc}'.format(urlsplit(BASE))
BROWSERS = {'chrome': 'C:/Program Files/Google/Chrome/Application/chrome.exe',
            'edge': 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}
results, failures = {}, []


def check(name, cond, detail=''):
    results[name] = bool(cond)
    if not cond:
        failures.append(f'{name}: {detail}')


with sync_playwright() as pw:
    for label, exe in BROWSERS.items():
        browser = pw.chromium.launch(executable_path=exe, headless=True)
        version = browser.version
        for width, height in ((320, 640), (1440, 900)):
            ctx = browser.new_context(service_workers='block', permissions=[],
                                      viewport={'width': width, 'height': height})
            outbound, errors, console_errors = [], [], []

            def route(r):
                if r.request.url.startswith(ORIGIN + '/'):
                    r.continue_()
                else:
                    outbound.append(r.request.url)
                    r.abort()

            ctx.route('**/*', route)
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: m.type == 'error' and console_errors.append(m.text))
            tag = f'{label}{version.split(".")[0]}@{width}'
            resp = page.goto(BASE + '/', wait_until='networkidle')
            check(f'{tag} load 200', resp and resp.ok, resp and resp.status)
            expect(page.locator('#angle-list .angle-value').first).to_be_attached()
            check(f'{tag} camera not granted',
                  page.evaluate("async () => (await navigator.permissions.query({name:'camera'})).state") != 'granted')
            dims = page.evaluate('''() => ({client: document.documentElement.clientWidth,
                scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
                controls: [...document.querySelectorAll('.topbar a, .topbar button, .local-pill')]
                  .map(e => [e.getBoundingClientRect().left, e.getBoundingClientRect().right]),
                marker: document.head.querySelector('meta[name="kinelab-anatomy-preview"]')?.content ?? null,
                anatomyNav: !!document.getElementById('module-nav-anatomy'),
                importBtn: !!document.getElementById('import-bundle-btn')})''')
            check(f'{tag} no horizontal overflow', dims['scroll'] <= width, dims)
            check(f'{tag} header controls in viewport',
                  len(dims['controls']) >= 6 and all(l >= 0 and r <= width for l, r in dims['controls']), dims['controls'])
            check(f'{tag} cloud marker served', dims['marker'] == 'cloud-preview-v1', dims['marker'])
            check(f'{tag} anatomy nav + import present', dims['anatomyNav'] and dims['importBtn'], dims)
            page.locator('#open-settings').click()
            dialog = page.get_by_role('dialog', name='Studio Settings')
            expect(dialog).to_be_visible()
            page.keyboard.press('Escape')
            expect(dialog).to_be_hidden()
            dbs = page.evaluate('async () => (await indexedDB.databases()).map(d => d.name)')
            results[f'{tag} indexedDB after load'] = dbs
            # Export page (export.html 308 -> /export) on the same origin.
            r2 = page.goto(BASE + '/export.html', wait_until='networkidle')
            check(f'{tag} export page 200', r2 and r2.ok and page.url.startswith(ORIGIN), (r2 and r2.status, page.url))
            expect(page.locator('h1')).to_have_text('Export your KineLab sessions')
            expect(page.locator('#export-summary')).not_to_have_text('Checking this browser for saved sessions…', timeout=10000)
            results[f'{tag} export summary'] = page.locator('#export-summary').inner_text()
            check(f'{tag} preserve-site-data warning', 'Do not clear site data' in page.content())
            check(f'{tag} no outbound requests', not outbound, outbound)
            check(f'{tag} no page errors', not errors, errors)
            results[f'{tag} console errors'] = console_errors
            ctx.close()
        browser.close()

print(json.dumps(results, indent=1, ensure_ascii=False))
print('FAILURES:', failures if failures else 'none')
sys.exit(1 if failures else 0)
