"""Content-based classification of worktree changes against origin/main (read-only).
For every path a branch changed since its merge-base with main, and every dirty/untracked path:
  integrated  = identical blob is in current main at that path
  superseded  = identical blob appears somewhere in main's history (main moved on)
  unique      = blob never reached main
Prints JSON. Usage: python classify_worktrees.py <repo-dir> <worktree>...
"""
import json, subprocess, sys, pathlib

def git(cwd, *a, check=True):
    r = subprocess.run(['git', *a], cwd=cwd, capture_output=True, check=check)
    return r.stdout.decode('utf-8', 'replace')

repo = sys.argv[1]
main = git(repo, 'rev-parse', 'origin/main').strip()
main_tree = {}
for line in git(repo, 'ls-tree', '-r', main).splitlines():
    meta, path = line.split('\t', 1); main_tree[path] = meta.split()[2]
history = set()
for line in git(repo, 'rev-list', '--objects', main).splitlines():
    history.add(line.split(' ', 1)[0])

def cls(path, blob):
    if blob is None: return 'deleted-here'
    if main_tree.get(path) == blob: return 'integrated'
    if blob in history: return 'superseded'
    return 'unique'

out = {'main': main, 'worktrees': {}}
for wt in sys.argv[2:]:
    head = git(wt, 'rev-parse', 'HEAD').strip()
    base = git(wt, 'merge-base', head, main).strip()
    ahead = int(git(wt, 'rev-list', '--count', f'{main}..{head}').strip())
    rows = {}
    for line in git(wt, 'diff', '--name-status', '--no-renames', base, head).splitlines():
        st, path = line.split('\t', 1)
        blob = None if st == 'D' else git(wt, 'rev-parse', f'{head}:{path}').strip()
        rows[path] = cls(path, blob)
    dirty = {}
    for line in git(wt, 'status', '--porcelain', '-uall').splitlines():
        st, path = line[:2], line[3:].strip().strip('"')
        if ' -> ' in path: path = path.split(' -> ')[1]
        p = pathlib.Path(wt) / path
        blob = git(wt, 'hash-object', str(p)).strip() if p.is_file() else None
        dirty[path] = (st.strip(), cls(path, blob))
    summ = lambda d: {k: sum(1 for v in d.values() if (v[1] if isinstance(v, tuple) else v) == k)
                      for k in ('integrated', 'superseded', 'unique', 'deleted-here')}
    out['worktrees'][pathlib.Path(wt).name] = {
        'head': head[:8], 'branch': git(wt, 'rev-parse', '--abbrev-ref', 'HEAD').strip(),
        'ahead_of_main': ahead, 'committed': summ(rows), 'dirty': summ(dirty),
        'unique_committed': sorted(p for p, v in rows.items() if v == 'unique'),
        'unique_dirty': sorted(f'{st} {p}' for p, (st, v) in dirty.items() if v == 'unique'),
    }
print(json.dumps(out, indent=1))
