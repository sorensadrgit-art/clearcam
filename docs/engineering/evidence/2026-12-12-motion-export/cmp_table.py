"""Compare a Motion probe against the committed d45ff824 baseline.

Usage: cmp_table.py <canonical-artifact-dir> < after.json

The baseline is a fixed sibling file; the new table is JSON on stdin.
Both tables must probe exactly the same paths. Compared per path: HTTP status, Location and the headers
motion_table.py keeps, except x-robots-tag (Pages adds it only on deployment-hash hosts). Body SHA may differ only
on the intended export paths, and every served export path, including the query-string variants, must equal the
given build artifact. Exit status 0 only if all of that holds.
"""
import hashlib
import json
import pathlib
import sys

# Paths whose bytes D-M1 intentionally replaced.
EXPECTED_CHANGE = {'/export', '/export-page', '/export.html', '/export.html?x=1',
                   '/src/sessions/continuity-bundle.mjs', '/src/sessions/session-storage.mjs',
                   '/src/sessions/session-storage.mjs?v=2', '/src/sessions/video-store.mjs'}
# Every path the Motion origin serves with 200, and the artifact file it must equal.
SERVED = {'/export': 'export.html', '/export-page': 'export.html', '/export.html': 'export.html',
          '/export.html?x=1': 'export.html',
          '/src/sessions/continuity-bundle.mjs': 'src/sessions/continuity-bundle.mjs',
          '/src/sessions/session-storage.mjs': 'src/sessions/session-storage.mjs',
          '/src/sessions/session-storage.mjs?v=2': 'src/sessions/session-storage.mjs',
          '/src/sessions/video-store.mjs': 'src/sessions/video-store.mjs',
          '/src/sessions/continuity-export-page.mjs': 'src/sessions/continuity-export-page.mjs',
          '/src/sessions/export-helpers.mjs': 'src/sessions/export-helpers.mjs',
          '/src/sessions/zip-store.mjs': 'src/sessions/zip-store.mjs',
          '/src/settings/settings-schema.mjs': 'src/settings/settings-schema.mjs'}


def artifact_dir(arg):
    art = pathlib.Path(arg).resolve()
    if not (art / 'export.html').is_file() or not (art / 'index.html').is_file():
        sys.exit(f'{art} is not a KineLab build artifact (export.html and index.html required)')
    return art


def artifact_sha(art, rel):
    target = (art / rel).resolve()
    if not target.is_relative_to(art) or not target.is_file():
        sys.exit(f'artifact file missing or outside the artifact: {rel}')
    return hashlib.sha256(target.read_bytes()).hexdigest()[:16]


def main():
    if len(sys.argv) != 2:
        sys.exit('usage: cmp_table.py <canonical-artifact-dir> < after.json')
    before_path = pathlib.Path(__file__).with_name('table-before-d45ff824.json')
    before = json.loads(before_path.read_text(encoding='utf-8'))
    after = json.load(sys.stdin)
    art = artifact_dir(sys.argv[1])
    bad = []
    if set(before) != set(after):
        bad.append('path set')
        print('PATH SET DIFFERS: only before', sorted(set(before) - set(after)),
              'only after', sorted(set(after) - set(before)))
    strip = lambda h: {k: v for k, v in h.items() if k != 'x-robots-tag'}
    for p in sorted(set(before) & set(after)):
        x, y = before[p], after[p]
        changed = x['sha'] != y['sha']
        if (x['status'] != y['status'] or strip(x['headers']) != strip(y['headers'])
                or (changed and p not in EXPECTED_CHANGE) or (p in EXPECTED_CHANGE and not changed)):
            bad.append(p)
            print('DIFF', p, '\n  before', x, '\n  after ', y)
    missing = [p for p in SERVED if p not in after]
    ok = sum(after[p]['status'] == 200 and after[p]['sha'] == artifact_sha(art, f)
             for p, f in SERVED.items() if p in after)
    print(f'{len(after)} paths; {len(bad)} unexpected differences; '
          f'served export paths matching the artifact: {ok} of {len(SERVED)}'
          + (f'; not probed: {missing}' if missing else ''))
    sys.exit(1 if bad or missing or ok != len(SERVED) else 0)


if __name__ == '__main__':
    main()
