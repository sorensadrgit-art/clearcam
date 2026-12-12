"""Poll https://kinelab-motion-preview.pages.dev/export.html and log which deployment's bytes it serves."""
import hashlib, json, sys, time, urllib.request

UA = {'User-Agent': 'Mozilla/5.0 Chrome/158.0', 'Cache-Control': 'no-cache'}


def h(url):
    try:
        return hashlib.sha256(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=10).read()).hexdigest()
    except Exception as e:
        return f'ERR {type(e).__name__}: {e}'


ref = {h('https://d45ff824.kinelab-motion-preview.pages.dev/export.html'): 'old-d45ff824',
       h('https://09b452f0.kinelab-motion-preview.pages.dev/export.html'): 'new-09b452f0'}
assert len(ref) == 2 and not any(k.startswith('ERR') for k in ref), ref
log = open(sys.argv[1], 'w')
end = time.time() + float(sys.argv[2])
while time.time() < end:
    t = time.time()
    v = h('https://kinelab-motion-preview.pages.dev/export.html')
    log.write(json.dumps({'t': round(t, 3), 'serves': ref.get(v, v)}) + '\n'); log.flush()
    time.sleep(0.25)
