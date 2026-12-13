"""Hosted Anatomy qualification of the staging-only Anatomy variant (synthetic fake camera, no real media).

Usage: anatomy_check.py <variant-https-base> <control-https-base>
The variant differs from the release artifact only in src/anatomy/preview-gate.mjs (host allowlist set to the
staging project). The control is the unmodified release artifact, on which Anatomy must stay gated off.
Checks in Chrome and Edge, at 1440 px and 320 px: gate on the variant and off on the control; the Anatomy surface
mounts with its illustrative-only notice; the body reference, muscle-group and joint-label controls toggle and,
with no body in the synthetic frame, the reference waits for tracking (NO POSE) instead of drawing;
the camera opens (fake device) and Study ends it and does not restart it; no session is saved; quarantined assets
stay unpublished (served asset manifest is empty); only GETs to the two documented MediaPipe CDNs leave the origin;
no request carries a body; no page error.
"""
import json, sys
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

VARIANT, CONTROL = (u.rstrip('/') for u in sys.argv[1:3])
ORIGIN = '{0.scheme}://{0.netloc}'.format(urlsplit(VARIANT))
CDN_HOSTS = {'cdn.jsdelivr.net', 'storage.googleapis.com'}  # MediaPipe SDK and pose models (mediapipe-runner.mjs)
BROWSERS = {'chrome': 'C:/Program Files/Google/Chrome/Application/chrome.exe',
            'edge': 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}
res: dict = {'variant': VARIANT, 'control': CONTROL}
fail: list = []


def check(name, cond, detail=''):
    res[name] = bool(cond)
    if not cond:
        fail.append(f'{name}: {detail}')


def stream_state(page):
    return page.evaluate('''() => { const s = document.querySelector('#camera-video')?.srcObject;
        return s ? s.getVideoTracks().map(t => t.readyState).join(',') || 'no-tracks' : 'none'; }''')


with sync_playwright() as pw:
    for label, exe in BROWSERS.items():
        b = pw.chromium.launch(executable_path=exe, headless=True,
                               args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
        major = b.version.split('.')[0]
        for width, height in ((1440, 900), (320, 640)):
            tag = f'{label}{major}@{width}'
            ctx = b.new_context(service_workers='block', viewport={'width': width, 'height': height})
            third_party, blocked, bodies, errors = [], [], [], []

            def route(r):
                req, host = r.request, urlsplit(r.request.url).hostname
                if req.post_data_buffer:
                    bodies.append(f'{req.method} {req.url}')
                if req.url.startswith(ORIGIN + '/') or req.url.startswith(CONTROL + '/'):
                    r.continue_()
                elif host in CDN_HOSTS and req.method == 'GET':
                    third_party.append(req.url)
                    r.continue_()
                else:
                    blocked.append(f'{req.method} {req.url}')
                    r.abort()

            ctx.route('**/*', route)
            ctx.grant_permissions(['camera'], origin=ORIGIN)
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))

            # Control: the unmodified release artifact keeps Anatomy gated off on this host.
            page.goto(CONTROL + '/', wait_until='networkidle')
            check(f'{tag} control keeps Anatomy gated off',
                  page.locator('#module-nav-anatomy').is_disabled() and page.locator('section.anatomy-development').count() == 0)

            # Variant.
            page.goto(VARIANT + '/', wait_until='networkidle')
            nav = page.locator('#module-nav-anatomy')
            check(f'{tag} variant enables the Anatomy entry', nav.is_enabled())
            nav.click()
            region = page.locator('section.anatomy-development')
            expect(region).to_be_visible(timeout=15000)
            note = region.locator('.anatomy-development__note').inner_text()
            check(f'{tag} illustrative-only notice', 'Illustrative reference only, not patient anatomy' in note
                  and 'Licensed head and hand models are not available in this build' in note, note)
            overflow = page.evaluate('() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)')
            check(f'{tag} no horizontal overflow', overflow <= width, overflow)

            page.locator('#start-button').click()
            expect(page.locator('#capture-label')).to_have_text('LIVE', timeout=30000)
            check(f'{tag} fake camera live', stream_state(page) == 'live', stream_state(page))
            for name in ('Show body reference', 'Show illustrative muscle groups', 'Show measured joint labels'):
                box = region.get_by_label(name)
                box.check()
                check(f'{tag} toggles "{name}"', box.is_checked())
            # The fake device carries no body: the tracker runs, reports NO POSE, and the reference waits.
            waiting = 'The reference appears when body tracking is available.'
            expect(region.get_by_role('status').filter(has_text=waiting)).to_be_visible(timeout=30000)
            res[f'{tag} tracker status'] = page.locator('#tracker-status, [role=status]:has-text("Tracker")').first.inner_text()
            check(f'{tag} no pose in synthetic frame, reference not drawn',
                  page.locator('#anatomy-canvas').is_hidden() and 'NO POSE' in page.locator('body').inner_text())

            region.get_by_role('button', name='Open Study').click()
            study = page.get_by_role('dialog', name='Camera-free Anatomy Study')
            expect(study).to_be_visible(timeout=15000)
            check(f'{tag} Study ends the camera', stream_state(page) in ('none', 'ended'), stream_state(page))
            page.get_by_role('button', name='Close Study', exact=True).click()
            expect(study).to_be_hidden()
            page.wait_for_timeout(1500)
            check(f'{tag} closing Study does not restart the camera', stream_state(page) in ('none', 'ended'),
                  stream_state(page))

            manifest = page.evaluate("async () => (await fetch('/assets/anatomy/manifest.json')).json()")
            check(f'{tag} quarantine: served asset manifest admits nothing', manifest == {'version': 1, 'assets': []}, manifest)
            saved = page.evaluate("() => localStorage.getItem('kinelab_sessions_index_v1')")
            check(f'{tag} no session saved', saved in (None, '[]'), saved)
            res[f'{tag} third-party GETs'] = sorted({'{0.scheme}://{0.netloc}{0.path}'.format(urlsplit(u)) for u in third_party})
            check(f'{tag} no request bodies', not bodies, bodies[:5])
            check(f'{tag} no other outbound requests', not blocked, blocked[:5])
            check(f'{tag} no page errors', not errors, errors[:5])
            ctx.close()
        b.close()

print(json.dumps(res, indent=1, ensure_ascii=False))
print('FAILURES:', fail or 'none')
sys.exit(1 if fail else 0)
