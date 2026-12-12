"""Poll the Motion origin's /export.html and log which deployment's bytes it serves, as JSON lines on stdout.

Usage: poll_motion.py <seconds> > motion-rehearsal-poll.jsonl

Redirects are NOT followed: a 302 to the canonical origin is logged as its status and Location, never as a build,
because canonical serves the same export bytes as the new deployment. Each line records the request start and the
time the response was observed; errors are logged, never dropped.

The committed motion-rehearsal-poll.jsonl was captured by the earlier revision of this script, which followed
redirects and logged only {t, serves}; see DEPLOYMENT_LEDGER.md for what that log can and cannot show.
"""
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request

UA = {'User-Agent': 'Mozilla/5.0 Chrome/158.0', 'Cache-Control': 'no-cache'}
APEX = 'https://kinelab-motion-preview.pages.dev/export.html'
BUILDS = {'old-d45ff824': 'https://d45ff824.kinelab-motion-preview.pages.dev/export.html',
          'new-09b452f0': 'https://09b452f0.kinelab-motion-preview.pages.dev/export.html'}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def fetch(url):
    """Return (status, sha256 of a 200 body or None, Location or None, error or None)."""
    try:
        with OPENER.open(urllib.request.Request(url, headers=UA), timeout=10) as r:
            return r.status, hashlib.sha256(r.read()).hexdigest(), None, None
    except urllib.error.HTTPError as e:
        return e.code, None, e.headers.get('Location'), None
    except Exception as e:  # network failure: logged, not dropped
        return None, None, None, f'{type(e).__name__}: {e}'


def main():
    seconds = float(sys.argv[1])
    ref = {}
    for label, url in BUILDS.items():
        status, sha, _, err = fetch(url)
        if status != 200 or err:
            sys.exit(f'reference {label} not servable: status={status} error={err}')
        ref[sha] = label
    if len(ref) != 2:
        sys.exit('reference builds are byte-identical; the poll could not tell them apart')
    end = time.time() + seconds
    while time.time() < end:
        start = time.time()
        status, sha, location, err = fetch(APEX)
        entry = {'t_start': round(start, 3), 't_seen': round(time.time(), 3), 'status': status,
                 'serves': ref.get(sha, f'unknown-{sha[:16]}') if sha else None}
        if location:
            entry['location'] = location
        if err:
            entry['error'] = err
        sys.stdout.write(json.dumps(entry) + '\n')
        sys.stdout.flush()
        time.sleep(0.25)


if __name__ == '__main__':
    main()
