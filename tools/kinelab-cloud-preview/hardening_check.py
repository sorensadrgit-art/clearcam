"""Local check of the export-page hardening headers in real Chrome (no deployment).

Serves the built artifact on 127.0.0.1:8791 and applies its _headers the way Cloudflare Pages documents it: every
matching rule applies, and '! Name' detaches that header set by an earlier rule. A framing page is served from a
different origin (127.0.0.1:8792). Usage: hardening_check.py <artifact-dir> <chrome-exe>
"""
import http.server, json, pathlib, sys, threading, tempfile
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit

ART = pathlib.Path(sys.argv[1]).resolve()
CHROME = sys.argv[2]


def parse_headers():
    rules: list = []
    cur: tuple = ('', [])
    for line in (ART / '_headers').read_text(encoding='utf-8').splitlines():
        if not line.strip():
            continue
        if not line.startswith(' '):
            cur = (line.strip(), []); rules.append(cur)
        else:
            cur[1].append(line.strip())
    return rules


RULES = parse_headers()


def headers_for(path):
    out = {}
    for pattern, lines in RULES:
        if pattern == path or (pattern.endswith('/*') and path.startswith(pattern[:-1])):
            for l in lines:
                if l.startswith('! '):
                    out.pop(l[2:].strip().lower(), None)
                else:
                    k, v = l.split(':', 1)
                    out[k.strip().lower()] = (k.strip(), v.strip())
    return {k: v for k, v in out.values()}


class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ART), **k)

    def end_headers(self):
        path = self.path.split('?')[0]
        for k, v in headers_for(path).items():
            self.send_header(k, v)
        super().end_headers()

    def translate_path(self, path):
        # Serve the same export document at the Pages clean URL too.
        return super().translate_path('/export.html' if urlsplit(path).path == '/export' else path)

    def log_message(self, format, *args):
        pass

    def guess_type(self, path):
        return 'text/javascript' if str(path).endswith('.mjs') else super().guess_type(path)


class Framer(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b'<!doctype html><iframe id="f" src="http://127.0.0.1:8791/export.html" width="400" height="300"></iframe>'
        self.send_response(200); self.send_header('Content-Type', 'text/html'); self.end_headers(); self.wfile.write(body)

    def log_message(self, format, *args):
        pass


for port, cls in ((8791, H), (8792, Framer)):
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', port), cls)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

res, fail = {}, []


def check(name, cond, detail=''):
    res[name] = bool(cond)
    if not cond:
        fail.append(f'{name}: {detail}')


res['served headers /export.html'] = headers_for('/export.html')
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=CHROME, headless=True, args=['--use-fake-device-for-media-stream'])
    res['browser'] = b.version
    ctx = b.new_context(accept_downloads=True, service_workers='block')
    # Never contact external origins or request a physical camera in this check.
    ctx.route('**/*', lambda route: route.continue_() if
              route.request.url.startswith(('http://127.0.0.1:8791/', 'http://127.0.0.1:8792/')) else route.abort())
    ctx.grant_permissions(['camera'], origin='http://127.0.0.1:8791')
    app = ctx.new_page()
    for app_path in ('/', '/index.html'):
        response = app.goto('http://127.0.0.1:8791' + app_path, wait_until='domcontentloaded')
        policy = response.header_value('permissions-policy') if response else None
        check(f'{app_path} keeps camera=(self)', bool(policy and 'camera=(self)' in policy.split(', ')), policy)
        check(f'{app_path} runtime camera policy allows same origin',
              app.evaluate("document.featurePolicy?.allowsFeature('camera')") is True)
    camera = app.evaluate('''async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      try {
        return stream.getVideoTracks().some(track => track.readyState === 'live');
      } finally {
        stream.getTracks().forEach(track => track.stop());
      }
    }''')
    check('main app origin opens a synthetic camera under its policy', camera is True)
    app.close()
    page = ctx.new_page()
    console = []
    page.on('console', lambda m: console.append(m.text) if m.type in ('error', 'warning') else None)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    for export_path in ('/export', '/export.html'):
        r = page.goto('http://127.0.0.1:8791' + export_path, wait_until='networkidle')
        check(f'{export_path} returns 200', r is not None and r.ok, r and r.status)
        policy = r.header_value('permissions-policy') if r else None
        check(f'{export_path} denies magnetometer in response',
              bool(policy and 'magnetometer=()' in policy.split(', ')), policy)
        for feature in ('camera', 'accelerometer'):
            check(f'{export_path} disallows {feature} by policy', page.evaluate(
                'feature => document.featurePolicy?.allowsFeature(feature)', feature) is False)
    page.evaluate('''async () => {
      const { defaultSessionStorage: s } = await import('/src/sessions/session-storage.mjs');
      for (const id of ['h-a', 'h-b']) {
        const r = s.insertSession({ id, exerciseId: 'squat', recordedAt: new Date(Date.UTC(2026, 0, 1)).toISOString(),
          frameCount: 1, frames: [{ timeMs: 0 }], durationMs: 500, finalReps: 1, hasVideo: false });
        if (r !== 'saved') throw new Error(r);
      }
    }''')
    page.reload(wait_until='networkidle')
    page.wait_for_function("document.querySelector('#export-summary').textContent.includes('2')", timeout=10000)
    page.locator('#export-include-videos').uncheck()
    with page.expect_download(timeout=15000) as dl:
        page.locator('#export-all-btn').click()
    with tempfile.TemporaryDirectory() as tmp:
        path = pathlib.Path(tmp) / 'synthetic-backup.json'
        dl.value.save_as(path)
        bundle = json.loads(path.read_text(encoding='utf-8'))
    check('export download works under CSP', len(bundle.get('sessions', [])) == 2, dl.value.suggested_filename)
    csp_msgs = [m for m in console if 'Content Security Policy' in m or 'Refused' in m]
    check('no CSP violations', not csp_msgs, csp_msgs)
    check('no page errors', not errors, errors)

    framer = ctx.new_page()
    framer_console = []
    framer.on('console', lambda m: framer_console.append(m.text))
    framer.goto('http://127.0.0.1:8792/', wait_until='load')
    framer.wait_for_timeout(1500)
    child = [f for f in framer.frames if f != framer.main_frame]
    loaded = False
    for f in child:
        try:
            loaded = bool(f.evaluate("!!document.querySelector('#export-all-btn')"))
        except Exception:
            loaded = False
    check('cross-origin framing blocked', not loaded, [f.url for f in child])
    res['framing console'] = [m for m in framer_console if 'frame' in m.lower()][:2]
    b.close()

print(json.dumps(res, indent=1))
print('FAILURES:', fail or 'none')
sys.exit(1 if fail else 0)
