"""Capture the HTTP behaviour table of a KineLab Motion host (read-only GETs, no redirect following).

Usage: motion_table.py <base-url> <canonical-artifact-dir> > table.json

The JSON table goes to stdout; the summary and any non-redirect rows go to stderr. The probe set is every path of
the canonical build artifact, with /export.html replaced by the Motion deployment's extension-less /export-page
asset, plus the EXTRA edge cases below.
"""
import concurrent.futures as cf
import hashlib
import json
import pathlib
import sys
import urllib.error
import urllib.request
from collections import Counter

UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158.0 Safari/537.36', 'Cache-Control': 'no-cache'}
EXTRA = ['/', '/export', '/export.html', '/export-page', '/export/', '/index.html', '/sessions/x', '/a/b/c?q=1',
         '/src/sessions/nope.mjs', '/src/sessions/', '/src/', '/favicon.ico', '/robots.txt', '/_redirects', '/_headers',
         '/EXPORT.HTML', '/export.htm', '/export.html?x=1', '/src/sessions/session-storage.mjs?v=2', '/foo.mjs', '/x.js',
         '/x.css', '/x.html', '/x.json', '/assets/x', '/src/x.js', '/src/anatomy/x.mjs', '/deep/a.mjs', '/export-page/',
         '/export.html/', '/Export', '/index', '/styles', '/src/app', '/src/sessions/zip-store']
KEEP = ('content-type', 'location', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'x-robots-tag',
        'cache-control', 'access-control-allow-origin', 'content-security-policy', 'x-frame-options')
CANONICAL = 'https://kinelab-anatomy-preview.pages.dev'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def artifact_paths(arg):
    art = pathlib.Path(arg).resolve()
    if not (art / 'export.html').is_file() or not (art / 'index.html').is_file():
        sys.exit(f'{art} is not a KineLab build artifact (export.html and index.html required)')
    files = {'/' + p.relative_to(art).as_posix() for p in art.rglob('*') if p.is_file() and p.name != '_headers'}
    if len(files) < 100:
        sys.exit(f'{art} has only {len(files)} files; expected a full build (143)')
    return (files - {'/export.html'}) | {'/export-page'}


def main():
    base = sys.argv[1].rstrip('/')
    paths = sorted(artifact_paths(sys.argv[2]) | set(EXTRA))

    def get(p):
        try:
            with OPENER.open(urllib.request.Request(base + p, headers=UA), timeout=30) as r:
                s, b, h = r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            s, b, h = e.code, e.read(), e.headers
        hd = {k.lower(): v for k, v in h.items() if k.lower() in KEEP}
        if 'location' in hd:
            hd['location'] = hd['location'].replace(base, '<self>')
        return p, {'status': s, 'sha': hashlib.sha256(b).hexdigest()[:16] if s == 200 else None, 'headers': hd}

    with cf.ThreadPoolExecutor(12) as ex:
        out = dict(ex.map(get, paths))
    json.dump(out, sys.stdout, indent=1, sort_keys=True)
    print(len(out), Counter(v['status'] for v in out.values()), file=sys.stderr)
    for p, v in out.items():
        if v['status'] != 302 or not v['headers'].get('location', '').startswith(CANONICAL + p.split('?')[0]):
            print(p, v, file=sys.stderr)


if __name__ == '__main__':
    main()
