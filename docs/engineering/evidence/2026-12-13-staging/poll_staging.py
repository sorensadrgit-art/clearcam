"""Poll the staging alias for one path for N seconds; log which deployment's bytes it serves.

Usage: poll_staging.py <seconds> <path> <labelA>=<deploymentA> <labelB>=<deploymentB>
Writes a new rehearsal-poll-<UTC timestamp>.jsonl next to this script; never overwrites an existing log.
"""
import hashlib, json, pathlib, re, sys, time, urllib.request

HOST = 'kinelab-qualification-staging.pages.dev'
LOG = pathlib.Path(__file__).resolve().parent / time.strftime('rehearsal-poll-%Y%m%dT%H%M%SZ.jsonl', time.gmtime())
UA = {'User-Agent': 'Mozilla/5.0 Chrome/158.0', 'Cache-Control': 'no-cache'}
secs, path = float(sys.argv[1]), sys.argv[2].lstrip('/')


def h(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=10) as r:
            return r.status, hashlib.sha256(r.read()).hexdigest()
    except Exception as e:
        return None, f'ERR {type(e).__name__}: {e}'


ref = {}
for arg in sys.argv[3:]:
    label, dep = arg.split('=')
    if not re.fullmatch(r'[0-9a-f]{8}', dep):
        sys.exit(f'deployment prefix must be 8 hex characters: {dep!r}')
    status, digest = h(f'https://{dep}.{HOST}/{path}')
    if status != 200:
        sys.exit(f'{label}: {digest}')
    ref[digest] = label
if len(ref) != 2:
    sys.exit(f'the two deployments must serve different bytes for {path}')
with LOG.open('x') as log:
    end = time.time() + secs
    while time.time() < end:
        t = time.time()
        status, v = h(f'https://{HOST}/{path}')
        log.write(json.dumps({'t': round(t, 3), 'ms': round((time.time() - t) * 1000), 'status': status,
                              'serves': ref.get(v, v)}) + '\n')
        log.flush()
        time.sleep(0.25)
