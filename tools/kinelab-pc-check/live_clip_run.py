"""Lab only: run KineLab's clip runner on a local clip with the tracker files loaded from disk.

The app itself is not changed. This script opens bench/clip-runner.html in Chromium and answers
the tracker's requests from a folder OUTSIDE the repo. No model, clip or result belongs in the repo.

  save  DIR CLIP            fetch the tracker files the clip runner asks for, plus every model
                            listed in mediapipe-runner.mjs, into DIR with checksums. Needs the network.
  run   DIR CLIP OUT.json   run the clip with every outside request refused. Fails if anything
                            outside DIR was asked for (the tracker library's own usage log is
                            refused and counted, without failing the run), a saved file no longer matches its checksum,
                            or another model ran than the one asked for. OUT.json is only written for a run that
                            counts, and an earlier result is never replaced.

Options: --seconds N (default 10), --fps N (default 30), --exercise ID (default squat),
         --model full|heavy|lite (default full), --delegate GPU|CPU (default: either is accepted),
         --channel NAME (for example msedge, when the clip's codec needs it).
Needs Python with Playwright and a matching Chromium. A long folder path breaks the local file
server on Windows, so run this from a short path.
"""
import argparse
import hashlib
import json
import os
import re
import sys
import threading
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FORMAT = 'kinelab-detective.tracker-files/1'
MANIFEST = 'tracker-files.json'
TRACKER_HOSTS = ('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@', 'https://storage.googleapis.com/mediapipe-models/')
# The tracker library posts a usage log here on its own. It is never answered or saved, and it is reported.
USAGE_LOG = 'https://odml.pa.googleapis.com/'
TIMING_KEYS = {'createdAt', 'timing', 'inferenceMs', 'analysisMs', 'summaryMs'}
APP = Path(__file__).resolve().parents[2] / 'apps' / 'kinelab-motion'


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def numbers_digest(export):
    """Checksum of everything measured: dates and timings are left out, nothing else."""
    def strip(value):
        if isinstance(value, dict):
            return {k: strip(v) for k, v in value.items() if k not in TIMING_KEYS}
        return [strip(v) for v in value] if isinstance(value, list) else value
    return sha256(json.dumps(strip(export['passes']), sort_keys=True, separators=(',', ':')).encode())


def code_digest():
    """Checksum of this script and all code the page can load, so results of different versions are never mixed.
    Git for Windows may check the same version out with other line endings: those do not count."""
    files = [Path(__file__), APP / 'bench' / 'clip-runner.html', *sorted((APP / 'bench').glob('*.mjs')), *sorted((APP / 'src').rglob('*.mjs'))]
    digest = lambda f: sha256(f.read_bytes().replace(b'\r\n', b'\n'))
    return sha256(''.join(f'{f.name} {digest(f)}\n' for f in files).encode())


def run_problems(export, model, delegate=None):
    """Why a finished run does not count. The tracker falls back to a smaller model, or to the CPU, without stopping."""
    parts = [export.get('runtime', {}), *export['passes']]
    return [f'asked for {wanted}, but the run used {", ".join(str(p.get(key)) for p in parts)}'
            for key, wanted in (('model', model), ('delegate', delegate)) if wanted and any(p.get(key) != wanted for p in parts)]


def load_saved(folder):
    """{url: {body, contentType}}, after checking every file against its saved checksum."""
    folder = Path(folder)
    listing = json.loads((folder / MANIFEST).read_text())
    if listing.get('format') != FORMAT:
        sys.exit(f'{MANIFEST}: unknown format {listing.get("format")!r}')
    saved = {}
    for entry in listing['files']:
        body = (folder / entry['file']).read_bytes()
        if sha256(body) != entry['sha256']:
            sys.exit(f'{entry["file"]}: checksum does not match {MANIFEST}. Do not use these files')
        saved[entry['url']] = {'body': body, 'contentType': entry['contentType']}
    return saved


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class PatientServer(ThreadingHTTPServer):
    request_queue_size = 128  # the app asks for about 80 modules at once; Windows refuses beyond the queue


def drive(page, origin, clip, args):
    """Load the clip, run the paired trial, return the exported JSON."""
    page.goto(f'{origin}/bench/clip-runner.html')
    page.set_input_files('#clip-file', str(clip))
    try:
        page.wait_for_function('!document.getElementById("run-btn").disabled', timeout=30000)
    except Exception:
        sys.exit('The browser could not load the clip: ' + page.inner_text('#bench-status')
                 + '. Playwright\'s Chromium has no H.264; convert to WebM or pass --channel msedge')
    length = page.evaluate('document.getElementById("clip-video").duration')
    page.fill('#clip-duration', str(min(args.seconds, int(length * 10) / 10)))
    page.fill('#sample-fps', str(args.fps))
    page.select_option('#exercise-select', args.exercise)
    page.select_option('#model-select', args.model)
    page.click('#run-btn')
    page.wait_for_function('document.getElementById("run-btn").disabled === false', timeout=args.seconds * args.fps * 4000 + 300000)
    status = page.inner_text('#bench-status')
    if not status.startswith('Trial complete'):
        sys.exit('The clip runner stopped: ' + status)
    with page.expect_download() as download:
        page.click('#export-btn')
    return json.loads(Path(download.value.path()).read_text(encoding='utf-8'))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('mode', choices=['save', 'run'])
    parser.add_argument('folder', type=Path)
    parser.add_argument('clip', type=Path)
    parser.add_argument('out', type=Path, nargs='?')
    parser.add_argument('--seconds', type=float, default=10)
    parser.add_argument('--fps', type=int, default=30)
    parser.add_argument('--exercise', default='squat')
    parser.add_argument('--model', choices=['full', 'heavy', 'lite'], default='full')
    parser.add_argument('--delegate', choices=['GPU', 'CPU'])
    parser.add_argument('--channel')
    args = parser.parse_args(argv)
    folder = args.folder.resolve()
    if APP in folder.parents or folder == APP or APP.parents[1] in [folder, *folder.parents]:
        sys.exit('The tracker folder must be outside the repo')
    if args.mode == 'run' and not args.out:
        sys.exit('run needs OUT.json')
    if not args.clip.is_file():
        sys.exit(f'no such clip: {args.clip}')
    if args.mode == 'run' and args.out.exists() and args.out.stat().st_size:
        sys.exit(f'{args.out} already holds a result. Nothing was run')

    from playwright.sync_api import sync_playwright
    saved = load_saved(folder) if args.mode == 'run' else {}
    fetched, refused, usage_logs, models = {}, [], [], set()
    server = PatientServer(('127.0.0.1', 0), partial(QuietHandler, directory=str(APP)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_address[1]}'

    def answer(route):
        url = route.request.url
        if url.startswith(origin) or url.startswith('blob:') or url.startswith('data:'):
            return route.continue_()
        if url in saved:
            if url.endswith('.task'):
                models.add(sha256(saved[url]['body']))
            return route.fulfill(body=saved[url]['body'], content_type=saved[url]['contentType'], headers={'access-control-allow-origin': '*'})
        if args.mode == 'save' and url.startswith(TRACKER_HOSTS):
            response = route.fetch()
            if response.ok:
                fetched[url] = {'body': response.body(), 'contentType': response.headers.get('content-type', 'application/octet-stream')}
            return route.fulfill(response=response)
        (usage_logs if url.startswith(USAGE_LOG) else refused).append(url)
        return route.abort()

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel=args.channel)
            context = browser.new_context(accept_downloads=True)
            context.route('**/*', answer)
            export = drive(context.new_page(), origin, args.clip.resolve(), args)
            if args.mode == 'save':
                source = (APP / 'src' / 'tracking' / 'mediapipe-runner.mjs').read_text(encoding='utf-8')
                for url in re.findall(r"'(https://storage\.googleapis\.com/mediapipe-models/[^']+\.task)'", source):
                    if url not in fetched:
                        response = context.request.get(url)
                        if not response.ok:
                            sys.exit(f'{url}: HTTP {response.status}')
                        fetched[url] = {'body': response.body(), 'contentType': response.headers.get('content-type', 'application/octet-stream')}
            browser.close()
    finally:
        server.shutdown()

    runtime = export.get('runtime', {})
    report = {'mode': args.mode, 'model': runtime.get('model'), 'delegate': runtime.get('delegate'),
              'frames': len(export['passes'][0]['frames']), 'numbersSha256': numbers_digest(export), 'refused': refused,
              'usageLogsRefused': len(usage_logs)}
    if args.mode == 'save':
        folder.mkdir(parents=True, exist_ok=True)
        files = []
        for url, item in sorted(fetched.items()):
            digest = sha256(item['body'])
            name = f'{digest[:12]}-{re.sub(r"[^A-Za-z0-9._-]", "_", url.rstrip("/").split("/")[-1])}'
            (folder / name).write_bytes(item['body'])
            files.append({'url': url, 'file': name, 'bytes': len(item['body']), 'sha256': digest, 'contentType': item['contentType']})
        (folder / MANIFEST).write_text(json.dumps({'format': FORMAT, 'savedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'files': files}, indent=2))
        report['saved'] = [{k: f[k] for k in ('file', 'bytes', 'sha256')} for f in files]
    print(json.dumps(report, indent=2))
    if refused:
        sys.exit('Requests outside the saved tracker files were refused (listed above). The run does not count')
    problems = run_problems(export, args.model, args.delegate)
    if problems:
        sys.exit('; '.join(problems) + '. The run does not count')
    if args.mode == 'run':
        export['lab'] = {'requestedModel': args.model, 'exercise': args.exercise, 'clipSha256': sha256(args.clip.read_bytes()),
                         'modelSha256': sorted(models), 'codeSha256': code_digest()}
        part = args.out.with_name(args.out.name + '.part')  # a run stopped while saving leaves no half result
        part.write_text(json.dumps(export), encoding='utf-8')
        if args.out.exists() and args.out.stat().st_size:
            part.unlink()
            sys.exit(f'{args.out} already holds a result, saved by another run meanwhile. It is kept')
        os.replace(part, args.out)


if __name__ == '__main__':
    main()
