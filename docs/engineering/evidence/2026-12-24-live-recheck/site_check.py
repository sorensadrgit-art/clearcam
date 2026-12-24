"""Read-only: fetch every app path of a commit from a live host and find which commits serve the same bytes."""
import hashlib, json, subprocess, sys, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
host, paths_commit, first, last, out = sys.argv[1:6]
PRE = 'apps/kinelab-motion/'
def git(*a): return subprocess.run(['git', *a], capture_output=True, text=True, check=True).stdout
def tree(c): return {l.split('\t')[1][len(PRE):]: l.split()[2] for l in git('ls-tree', '-r', c, PRE).splitlines()}
paths = sorted(set(tree(paths_commit)) | set(tree(last)))
def get(path):
    req = urllib.request.Request(f'https://{host}/{path}', headers={'User-Agent': 'site-check'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = r.read(); return path, r.status, r.headers.get('content-type', ''), r.headers.get('last-modified', ''), body
    except urllib.error.HTTPError as e: return path, e.code, '', '', b''
    except Exception as e: return path, 0, type(e).__name__, '', b''
with ThreadPoolExecutor(6) as pool: got = list(pool.map(get, paths))
index = next(b for p, s, c, m, b in got if p == 'index.html')
live = {}
for p, s, c, m, b in got:
    fallback = p != 'index.html' and b == index
    if s == 200 and not fallback: live[p] = hashlib.sha1(b'blob %d\0' % len(b) + b).hexdigest()
mods = sorted({m for p, s, c, m, b in got if s == 200 and m})
rows = []
for c in git('rev-list', f'{first}^..{last}').split():
    t = tree(c)
    same = sum(1 for p, h in live.items() if t.get(p) == h)
    rows.append((same, len(live) - same, sum(1 for p in t if p not in live), c))
best = max(r[0] for r in rows)
top = [r for r in rows if r[0] == best]
report = {'host': host, 'pathsAsked': len(paths), 'served': len(live), 'statuses': {str(k): sum(1 for g in got if g[1] == k) for k in sorted({g[1] for g in got})},
          'lastModified': mods[:3] + (['...'] if len(mods) > 3 else []), 'bestMatch': {'sameFiles': best, 'liveFilesDiffering': top[0][1], 'commitFilesNotServed': top[0][2],
          'commitsNewestFirst': [git('log', '-1', '--format=%h %cI %s', r[3]).strip()[:110] for r in top][:6], 'count': len(top)}}
t = tree(top[0][3])
report['differing'] = sorted(p for p, h in live.items() if t.get(p) != h)[:12]
report['notServed'] = sorted(p for p in t if p not in live)[:12]
json.dump({'report': report, 'live': live}, open(out, 'w'), indent=1)
print(json.dumps(report, indent=1))
