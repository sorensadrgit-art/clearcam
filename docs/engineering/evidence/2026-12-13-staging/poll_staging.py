"""Poll the staging alias for one path; log which deployment's bytes it serves.
Usage: poll_staging.py <log> <seconds> <path> <labelA>=<idA> <labelB>=<idB>"""
import hashlib, json, sys, time, urllib.request

HOST = 'kinelab-qualification-staging.pages.dev'
UA = {'User-Agent': 'Mozilla/5.0 Chrome/158.0', 'Cache-Control': 'no-cache'}
log_path, secs, path = sys.argv[1], float(sys.argv[2]), sys.argv[3].lstrip('/')


def h(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=10) as r:
            return r.status, hashlib.sha256(r.read()).hexdigest()
    except Exception as e:
        return None, f'ERR {type(e).__name__}: {e}'


ref = {}
for arg in sys.argv[4:]:
    label, dep = arg.split('=')
    status, digest = h(f'https://{dep}.{HOST}/{path}')
    assert status == 200, (label, digest)
    ref[digest] = label
assert len(ref) == 2, ref
with open(log_path, 'w') as log:
    end = time.time() + secs
    while time.time() < end:
        t = time.time()
        status, v = h(f'https://{HOST}/{path}')
        log.write(json.dumps({'t': round(t, 3), 'ms': round((time.time() - t) * 1000), 'status': status,
                              'serves': ref.get(v, v)}) + '\n')
        log.flush()
        time.sleep(0.25)
