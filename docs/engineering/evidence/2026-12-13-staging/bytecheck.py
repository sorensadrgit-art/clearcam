"""Byte-check every artifact path served by one or more Pages hosts.

Usage: bytecheck.py <baseline|candidate> <https-base> [<https-base> ...]
Reads the build output for that label from a fixed directory next to this script (no arbitrary paths); build it
there first with tools/kinelab-cloud-preview/build.sh. A missing or empty artifact fails the check.
"""
import concurrent.futures as cf, hashlib, pathlib, sys, urllib.error, urllib.request
from urllib.parse import urljoin, urlsplit

HERE = pathlib.Path(__file__).resolve().parent
ARTIFACTS = {'baseline': HERE / 'baseline', 'candidate': HERE / 'candidate'}
A = ARTIFACTS[sys.argv[1]]  # KeyError for anything outside the allowlist
PATHS = sorted(p.relative_to(A).as_posix() for p in A.rglob('*') if p.is_file() and p.name != '_headers')
if not PATHS:
    sys.exit(f'no artifact files in {A}; build the {sys.argv[1]} artifact there first')
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158.0 Safari/537.36', 'Cache-Control': 'no-cache'}


class NoRedir(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


OP = urllib.request.build_opener(NoRedir)


def get(url):
    try:
        r = OP.open(urllib.request.Request(url, headers=UA), timeout=30)
        return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers
    except (urllib.error.URLError, OSError) as e:  # DNS, connection and read timeouts count as errors
        return f'ERR {type(e).__name__}', b'', {}


def served(base, p):
    s, b, h = get(f'{base}/{p}')
    if s in (301, 302, 307, 308):  # Pages clean URLs: follow one hop, same origin only
        target = urljoin(f'{base}/{p}', h.get('Location') or '')
        if urlsplit(target).netloc != urlsplit(base).netloc:
            return f'off-origin redirect {target!r}', ''
        s, b, _ = get(target)
    return s, hashlib.sha256(b).hexdigest()


want = {p: hashlib.sha256((A / p).read_bytes()).hexdigest() for p in PATHS}
rc = 0
for base in sys.argv[2:]:
    base = base.rstrip('/')
    with cf.ThreadPoolExecutor(12) as ex:
        got = dict(zip(PATHS, ex.map(lambda p: served(base, p), PATHS)))
    same = {p for p in PATHS if got[p][0] == 200 and got[p][1] == want[p]}
    diff = [p for p in PATHS if got[p][0] == 200 and p not in same]
    err = [(p, got[p][0]) for p in PATHS if got[p][0] != 200]
    print(f'{base}: {len(same)} of {len(PATHS)} byte-identical, {len(diff)} differing, {len(err)} errors'
          + (f'; differing={diff[:12]}' if diff else '') + (f'; errors={err[:12]}' if err else ''))
    rc |= bool(diff or err)
sys.exit(rc)
