"""Hosted qualification of one KineLab staging URL (synthetic data only, no real camera, no outbound requests).

Usage: staging_check.py <https-base> <label> [--expect-hardened|--expect-baseline]
Checks raw response headers, then in Chrome and Edge: app load, gated Anatomy stays off on this host, synthetic camera
on the app origin, export-page permission policy, JSON export of telemetry-only sessions, cross-origin framing denial,
import into a fresh profile with settings unchecked, duplicate re-import, and source storage unchanged.
Oversized video exports are covered only by the Node continuity-bundle tests, not here (seeded sessions have no video).
"""
import json, pathlib, sys, tempfile, urllib.error, urllib.request
from urllib.parse import urljoin, urlsplit
from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip('/')
LABEL = sys.argv[2]
HARDENED = '--expect-hardened' in sys.argv
ORIGIN = '{0.scheme}://{0.netloc}'.format(urlsplit(BASE))
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158.0 Safari/537.36', 'Cache-Control': 'no-cache'}
BROWSERS = {'chrome': 'C:/Program Files/Google/Chrome/Application/chrome.exe',
            'edge': 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}
EXPORT_PP = 'camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=()'
EXPORT_CSP = ("default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; "
              "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
res, fail = {'base': BASE, 'label': LABEL, 'expect': 'hardened' if HARDENED else 'baseline'}, []


def check(name, cond, detail=''):
    res[name] = bool(cond)
    if not cond:
        fail.append(f'{name}: {detail}')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def raw(path):
    try:
        r = OPENER.open(urllib.request.Request(BASE + path, headers=UA), timeout=30)
        return r.status, r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.headers


headers = {}
for path in ('/', '/index.html', '/export', '/export.html'):
    status, h = raw(path)
    headers[path] = {'status': status, 'location': h.get('Location'),
                     'permissions-policy': h.get_all('Permissions-Policy'),
                     'content-security-policy': h.get_all('Content-Security-Policy'),
                     'x-frame-options': h.get_all('X-Frame-Options'), 'x-robots-tag': h.get_all('X-Robots-Tag')}
res['raw headers'] = headers
check('raw / 200 keeps camera=(self)', headers['/']['status'] == 200 and
      any('camera=(self)' in v for v in headers['/']['permissions-policy'] or []), headers['/'])
check('raw /export.html redirects to /export on the same origin', headers['/export.html']['status'] in (301, 308) and
      urljoin(BASE + '/export.html', headers['/export.html']['location'] or '') == BASE + '/export',
      headers['/export.html'])
exp = headers['/export']
check('raw /export 200', exp['status'] == 200, exp)
check('staging alias carries noindex', any('noindex' in v for v in headers['/']['x-robots-tag'] or []), headers['/'])
if HARDENED:
    check('/export exactly one hardened Permissions-Policy', exp['permissions-policy'] == [EXPORT_PP], exp)
    check('/export exact CSP', exp['content-security-policy'] == [EXPORT_CSP], exp)
    check('/export X-Frame-Options DENY', exp['x-frame-options'] == ['DENY'], exp)
else:
    check('/export baseline keeps the site-wide policy (no hardening yet)',
          not exp['x-frame-options'] and not exp['content-security-policy'], exp)

with sync_playwright() as pw:
    for label, exe in BROWSERS.items():
        b = pw.chromium.launch(executable_path=exe, headless=True, args=['--use-fake-device-for-media-stream'])
        tag = f'{label}{b.version.split(".")[0]}'
        outbound, errors = [], []

        def guard(ctx):
            ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(ORIGIN + '/')
                      else (outbound.append(r.request.url), r.abort()))
            return ctx

        # Source profile: app loads, Anatomy stays gated off, synthetic camera on the app origin.
        src = guard(b.new_context(accept_downloads=True, service_workers='block'))
        src.grant_permissions(['camera'], origin=ORIGIN)
        page = src.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        r = page.goto(BASE + '/', wait_until='networkidle')
        check(f'{tag} app 200', r is not None and r.ok, r and r.status)
        state = page.evaluate('''() => ({marker: document.head.querySelector('meta[name="kinelab-anatomy-preview"]')?.content ?? null,
            anatomyNavDisabled: document.getElementById('module-nav-anatomy')?.disabled ?? null,
            cameraPolicy: document.featurePolicy?.allowsFeature('camera') ?? null})''')
        res[f'{tag} app state'] = state
        check(f'{tag} unmodified artifact keeps Anatomy gated off on this host', state['anatomyNavDisabled'] is True, state)
        check(f'{tag} app origin camera policy allows self', state['cameraPolicy'] is True, state)
        cam = page.evaluate('''async () => { const s = await navigator.mediaDevices.getUserMedia({video: true, audio: false});
            try { return s.getVideoTracks().some(t => t.readyState === 'live'); } finally { s.getTracks().forEach(t => t.stop()); } }''')
        check(f'{tag} synthetic camera opens on the app origin', cam is True)
        page.evaluate('''async () => {
          const { defaultSessionStorage: s } = await import('/src/sessions/session-storage.mjs');
          for (const [i, id] of ['stage-a', 'stage-b'].entries()) {
            const r = s.insertSession({ id, exerciseId: 'squat', recordedAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
              frameCount: 2, frames: [{ timeMs: 0 }, { timeMs: 500 }], durationMs: 500, finalReps: 1, hasVideo: false });
            if (r !== 'saved') throw new Error(r);
          }
        }''')
        # A distinctive, valid setting so restore (and refusal) is observable in the destination.
        page.evaluate('''async () => { const { SettingsManager } = await import('/src/settings/settings-manager.mjs');
            new SettingsManager().update({ camera: { mirroring: 'off' } }); }''')
        before = page.evaluate('() => JSON.stringify(Object.fromEntries(Object.entries(localStorage).sort()))')

        # Export page on the same origin.
        r = page.goto(BASE + '/export', wait_until='networkidle')
        check(f'{tag} export 200', r is not None and r.ok, r and r.status)
        for feature in ('camera', 'accelerometer'):
            allowed = page.evaluate('f => document.featurePolicy?.allowsFeature(f)', feature)
            if HARDENED:
                check(f'{tag} export disallows {feature}', allowed is False, allowed)
            else:
                res[f'{tag} baseline export allows {feature}'] = allowed
        page.wait_for_function("document.querySelector('#export-summary').textContent.includes('2 saved sessions')", timeout=10000)
        page.locator('#export-include-videos').uncheck()
        with page.expect_download(timeout=15000) as dl:
            page.locator('#export-all-btn').click()
        tmp = pathlib.Path(tempfile.mkdtemp())
        backup = tmp / 'synthetic-backup.json'
        dl.value.save_as(backup)
        bundle = json.loads(backup.read_text(encoding='utf-8'))
        check(f'{tag} JSON export holds the 2 telemetry-only sessions',
              len(bundle['sessions']) == 2 and not any(v.get('file') for v in bundle.get('videos', [])), dl.value.suggested_filename)
        check(f'{tag} export carries the source settings and a whole-bundle checksum',
              (bundle.get('settings') or {}).get('camera', {}).get('mirroring') == 'off'
              and isinstance(bundle.get('integrity', {}).get('bundleChecksum'), str), bundle.get('integrity'))

        # Framing from an opaque origin.
        framer = src.new_page()
        if HARDENED:
            try:
                with framer.expect_console_message(predicate=lambda m: "frame-ancestors 'none'" in m.text
                                                   and 'blocked' in m.text.lower(), timeout=10000) as denial:
                    framer.set_content(f'<iframe src="{BASE}/export" width="400" height="300"></iframe>')
                denied = bool(denial.value.text)
            except Exception as e:  # A missing denial is a recorded failure, not an aborted run.
                denied = False
                res[f'{tag} framing error'] = f'{type(e).__name__}: {e}'[:200]
            check(f'{tag} framing blocked by explicit CSP denial', denied)
        framer.close()
        page.goto(BASE + '/', wait_until='networkidle')
        after = page.evaluate('() => JSON.stringify(Object.fromEntries(Object.entries(localStorage).sort()))')
        check(f'{tag} source storage unchanged by export', before == after)

        # Fresh destination profile on the same origin: import with settings unchecked, then a duplicate re-import.
        dst = guard(b.new_context(service_workers='block'))
        d = dst.new_page()
        d.on('pageerror', lambda e: errors.append(str(e)))
        d.goto(BASE + '/', wait_until='networkidle')
        d.locator('#open-recordings').click()
        d.locator('#import-bundle-settings').uncheck(force=True)
        check(f'{tag} restore-settings unchecked before import', d.locator('#import-bundle-settings').is_checked() is False)
        settings_before = d.evaluate("() => localStorage.getItem('kinelab_motion_settings_v2')")
        msgs = []
        for _ in range(2):
            d.locator('#import-bundle-file').set_input_files(str(backup))
            d.wait_for_function("document.getElementById('continuity-status').textContent.includes('imported')", timeout=10000)
            msgs.append(d.locator('#continuity-status').inner_text())
            d.evaluate("() => { document.getElementById('continuity-status').textContent = ''; }")
        res[f'{tag} import messages'] = msgs
        check(f'{tag} first import 2 imported', msgs[0].startswith('Import complete: 2 imported; 0 already present'), msgs[0])
        check(f'{tag} duplicate import adds nothing', msgs[1].startswith('Import complete: 0 imported; 2 already present'), msgs[1])
        stored = d.evaluate('''async () => { const { defaultSessionStorage: s } = await import('/src/sessions/session-storage.mjs');
            return s.getIndex().map(i => [i.id, s.getSession(i.id)?.frames?.length]); }''')
        check(f'{tag} imported telemetry readable', sorted(stored) == [['stage-a', 2], ['stage-b', 2]], stored)
        check(f'{tag} settings unchanged with opt-out',
              d.evaluate("() => localStorage.getItem('kinelab_motion_settings_v2')") == settings_before)

        # Settings integrity on the hosted artifact: a fresh profile each, "Also restore settings" checked.
        tampered = tmp / 'synthetic-backup-tampered.json'
        edited = json.loads(backup.read_text(encoding='utf-8'))
        edited['settings']['camera']['mirroring'] = 'on'  # checksum left as exported
        tampered.write_text(json.dumps(edited), encoding='utf-8')
        for label, path, want_prefix, want_mirroring in (
                ('tampered', tampered, 'Import partially complete', None),
                ('intact', backup, 'Import complete', 'off')):
            ctx = guard(b.new_context(service_workers='block'))
            p2 = ctx.new_page()
            p2.on('pageerror', lambda e: errors.append(str(e)))
            p2.goto(BASE + '/', wait_until='networkidle')
            prior = p2.evaluate("() => localStorage.getItem('kinelab_motion_settings_v2')")
            p2.locator('#open-recordings').click()
            p2.locator('#import-bundle-settings').check(force=True)
            p2.locator('#import-bundle-file').set_input_files(str(path))
            p2.wait_for_function("document.getElementById('continuity-status').textContent.includes('imported')", timeout=15000)
            msg = p2.locator('#continuity-status').inner_text()
            stored = p2.evaluate("() => localStorage.getItem('kinelab_motion_settings_v2')")
            res[f'{tag} settings-restore {label}'] = msg
            check(f'{tag} {label} backup: sessions import, status "{want_prefix}"',
                  msg.startswith(want_prefix + ': 2 imported'), msg)
            if want_mirroring is None:
                check(f'{tag} tampered backup: settings refused and unchanged',
                      'integrity could not be verified' in msg and stored == prior, (msg, stored))
            else:
                check(f'{tag} intact backup: settings restored',
                      json.loads(stored or '{}').get('camera', {}).get('mirroring') == want_mirroring, stored)
            ctx.close()
        check(f'{tag} no outbound requests', not outbound, outbound[:5])
        check(f'{tag} no page errors', not errors, errors[:5])
        src.close(); dst.close(); b.close()

print(json.dumps(res, indent=1, ensure_ascii=False))
print('FAILURES:', fail or 'none')
sys.exit(1 if fail else 0)
