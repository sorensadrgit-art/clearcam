"""Hosted, synthetic checks for the executable parts of T11 and T27 on the staging artifacts.

Usage: t11_t27_check.py <release-https-base> <anatomy-variant-https-base>
T11: with WebGL and 3D APIs disabled, the release artifact still opens the (fake) camera and runs Motion with no
     page error and a single live track.
T27: with the camera permission denied, the Anatomy variant reports the denial without crashing, Study opens and
     closes, and no camera track is left running.
Chrome and Edge. Physical devices and phones are not covered.
"""
import json, sys
from playwright.sync_api import expect, sync_playwright

RELEASE, VARIANT = (u.rstrip('/') for u in sys.argv[1:3])
BROWSERS = {'chrome': 'C:/Program Files/Google/Chrome/Application/chrome.exe',
            'edge': 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}
res: dict = {}
fail: list = []


def check(name, cond, detail=''):
    res[name] = bool(cond)
    if not cond:
        fail.append(f'{name}: {detail}')


TRACKS = '''() => { const s = document.querySelector('#camera-video')?.srcObject;
    return s ? s.getVideoTracks().map(t => t.readyState) : []; }'''

with sync_playwright() as pw:
    for label, exe in BROWSERS.items():
        # T11: WebGL unavailable.
        b = pw.chromium.launch(executable_path=exe, headless=True, args=[
            '--disable-webgl', '--disable-3d-apis', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
        tag = f'{label}{b.version.split(".")[0]}'
        ctx = b.new_context(service_workers='block')
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(RELEASE + '/', wait_until='networkidle')
        webgl = page.evaluate("() => !!document.createElement('canvas').getContext('webgl')")
        check(f'{tag} T11 WebGL really unavailable', webgl is False, webgl)
        page.locator('#start-button').click()
        expect(page.locator('#capture-label')).to_have_text('LIVE', timeout=30000)
        page.wait_for_timeout(6000)
        tracks = page.evaluate(TRACKS)
        res[f'{tag} T11 tracker status'] = page.locator('[role=status]:has-text("Tracker")').first.inner_text()
        check(f'{tag} T11 Motion live on one track without WebGL', tracks == ['live'], tracks)
        page.locator('#stop-button').click()
        page.wait_for_timeout(500)
        check(f'{tag} T11 stop releases the camera', page.evaluate(TRACKS) in ([], ['ended']), page.evaluate(TRACKS))
        check(f'{tag} T11 no page errors', not errors, errors[:3])
        ctx.close(); b.close()

        # T27: camera denied on the Anatomy variant.
        b = pw.chromium.launch(executable_path=exe, headless=True)
        ctx = b.new_context(service_workers='block', permissions=[])
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(VARIANT + '/', wait_until='networkidle')
        page.evaluate("() => navigator.permissions.query({name: 'camera'}).then(p => p.state)")
        page.locator('#module-nav-anatomy').click()
        region = page.locator('section.anatomy-development')
        expect(region).to_be_visible(timeout=15000)
        page.locator('#start-button').click()
        page.wait_for_timeout(3000)
        res[f'{tag} T27 capture label after denied start'] = page.locator('#capture-label').inner_text()
        check(f'{tag} T27 denied camera does not go live', 'LIVE' not in page.locator('#capture-label').inner_text())
        region.get_by_role('button', name='Open Study').click()
        study = page.get_by_role('dialog', name='Camera-free Anatomy Study')
        expect(study).to_be_visible(timeout=15000)
        check(f'{tag} T27 Study works with the camera denied', study.is_visible())
        page.get_by_role('button', name='Close Study', exact=True).click()
        expect(study).to_be_hidden()
        check(f'{tag} T27 no camera track left running', 'live' not in page.evaluate(TRACKS), page.evaluate(TRACKS))
        check(f'{tag} T27 no page errors', not errors, errors[:3])
        ctx.close(); b.close()

print(json.dumps(res, indent=1, ensure_ascii=False))
print('FAILURES:', fail or 'none')
sys.exit(1 if fail else 0)
