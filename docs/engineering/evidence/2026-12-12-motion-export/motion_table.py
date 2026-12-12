"""Capture the HTTP behaviour table of a KineLab Motion host (read-only GETs, no redirect following).
Usage: motion_table.py <base> <out.json> <canonical-artifact-dir>"""
import concurrent.futures as cf, hashlib, json, sys, urllib.error, urllib.request

BASE = sys.argv[1].rstrip('/')
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158.0 Safari/537.36', 'Cache-Control': 'no-cache'}
# Probe set: every path of a canonical build artifact (argv[3]) with /export.html replaced by the Motion
# deployment's extension-less /export-page asset, plus the EXTRA edge cases below.
import pathlib
_ART = pathlib.Path(sys.argv[3])
FILES = sorted({'/' + p.relative_to(_ART).as_posix() for p in _ART.rglob('*') if p.is_file() and p.name != '_headers'}
               - {'/export.html'} | {'/export-page'})
EXTRA = ['/', '/export', '/export.html', '/export-page', '/export/', '/index.html', '/sessions/x', '/a/b/c?q=1',
         '/src/sessions/nope.mjs', '/src/sessions/', '/src/', '/favicon.ico', '/robots.txt', '/_redirects', '/_headers',
         '/EXPORT.HTML', '/export.htm', '/export.html?x=1', '/src/sessions/session-storage.mjs?v=2', '/foo.mjs', '/x.js', '/x.css', '/x.html', '/x.json', '/assets/x', '/src/x.js', '/src/anatomy/x.mjs', '/deep/a.mjs', '/export-page/', '/export.html/', '/Export', '/index', '/styles', '/src/app', '/src/sessions/zip-store']
PATHS = sorted(set(FILES) | set(EXTRA))
KEEP = ('content-type', 'location', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'x-robots-tag',
        'cache-control', 'access-control-allow-origin', 'content-security-policy', 'x-frame-options')


class N(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


OP = urllib.request.build_opener(N)


def get(p):
    try:
        r = OP.open(urllib.request.Request(BASE + p, headers=UA), timeout=30)
        s, b, h = r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        s, b, h = e.code, e.read(), e.headers
    hd = {k.lower(): v for k, v in h.items() if k.lower() in KEEP}
    if 'location' in hd:
        hd['location'] = hd['location'].replace(BASE, '<self>')
    return p, {'status': s, 'sha': hashlib.sha256(b).hexdigest()[:16] if s == 200 else None, 'headers': hd}


with cf.ThreadPoolExecutor(12) as ex:
    out = dict(ex.map(get, PATHS))
json.dump(out, open(sys.argv[2], 'w'), indent=1, sort_keys=True)
from collections import Counter
print(len(out), Counter(v['status'] for v in out.values()))
for p, v in out.items():
    if v['status'] != 302 or not v['headers'].get('location', '').startswith('https://kinelab-anatomy-preview.pages.dev' + p.split('?')[0]):
        print(p, v)
