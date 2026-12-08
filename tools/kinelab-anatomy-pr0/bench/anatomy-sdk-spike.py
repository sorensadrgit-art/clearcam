"""Run the pinned, webcam-free PR 0 Anatomy Vision compatibility bench in Chrome."""
from argparse import ArgumentParser
from hashlib import sha256
from importlib.metadata import version
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit
import json
import re
import tarfile

BENCH_ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'https://kinelab-anatomy-bench.invalid'
ENTRY = '/bench/anatomy-sdk-spike.html'
PREFIX = '/__anatomy_sdk_test__'
SDK = '1.2.3'
MODELS = 'https://storage.googleapis.com/mediapipe-models'
COMMONS = 'https://upload.wikimedia.org/wikipedia/commons'
CAP = 20_000_000
MAX_COUNT = 65_535
MAX_SUMMARY_CHARS = 4_096
TASKS = ('face', 'hand', 'pose')
FIRST_PARTY = {
    ENTRY: 'text/html; charset=utf-8',
    '/bench/anatomy-sdk-spike.mjs': 'text/javascript',
    '/src/anatomy/vision-runtime.mjs': 'text/javascript',
}
PAGE_COUNTS = ('deniedSdkLoggingAttempts', 'deniedUnexpectedFetches', 'policyViolations')
PINS = {
    'vision-cdn.src': (f'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{SDK}/+esm',
        '34b0433c30a4d141b23c38e525b4d4414b4c8c3332f852eea260d3a6b0ac00e3', '/vision.mjs', 'text/javascript'),
    'vision.bin': (f'https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-{SDK}.tgz',
        '469602650dab70256df387983ea44e85fa66020335bae85a54fa8fda062ca0a0', None, None),
    'face.bin': (MODELS + '/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff', '/models/face.task', 'application/octet-stream'),
    'hand.bin': (MODELS + '/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
        'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1', '/models/hand.task', 'application/octet-stream'),
    'pose.bin': (MODELS + '/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task',
        '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1', '/models/pose.task', 'application/octet-stream'),
    'face.jpg': (COMMONS + '/f/fe/Ellen_Ochoa%2C_official_portrait.jpg',
        '7f8a4d485ca5f7dfb09f40684fb309fbc0a4bcc65cb06e33e2bb0363ee22884a', '/fixtures/face.jpg', 'image/jpeg'),
    'hand.jpg': (COMMONS + '/2/24/Open_Palm_of_the_Left_Hand%2C_Fingers.jpg',
        '63a836d188b30341e6db0b751dcf64a9cc8129c1409b99df1ee843e45cc7a976', '/fixtures/hand.jpg', 'image/jpeg'),
}
HEADERS = {
    'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "
        "connect-src 'self'; img-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}


def bounded_bytes(path):
    with path.open('rb') as stream:
        data = stream.read(CAP + 1)
    if not 0 < len(data) <= CAP:
        raise ValueError('Empty or oversized bench input')
    return data


def identity(data):
    return {'bytes': len(data), 'sha256': sha256(data).hexdigest()}


def resources(cache):
    routes = {entry: (mime, bounded_bytes(BENCH_ROOT / entry.lstrip('/')))
              for entry, mime in FIRST_PARTY.items()}
    pins = {}
    archive = None
    for name, (url, expected, route, mime) in PINS.items():
        data = bounded_bytes(cache / name)
        fingerprint = identity(data)
        if fingerprint['sha256'] != expected:
            raise ValueError(f'{name}: pin check failed; do not run this input')
        pins[name] = {'url': url, **fingerprint}
        if route:
            routes[PREFIX + route] = (mime, data)
        if name == 'vision.bin':
            archive = data
    if archive is None:
        raise ValueError('Missing pinned SDK archive')
    # Parse the checked snapshot, never the cache path again.
    with tarfile.open(fileobj=BytesIO(archive), mode='r:gz') as package:
        for member in package:
            if not member.isfile() or not re.fullmatch(r'package/wasm/vision_wasm_[a-z_]+\.(?:js|wasm)', member.name):
                continue
            if not 0 < member.size <= CAP:
                raise ValueError('Unexpected WASM asset size')
            path = PREFIX + member.name.removeprefix('package')
            if path in routes:
                raise ValueError('Duplicate WASM asset path')
            mime = 'application/wasm' if path.endswith('.wasm') else 'text/javascript'
            with package.extractfile(member) as stream:
                data = stream.read(member.size + 1)
            if len(data) != member.size:
                raise ValueError('Unexpected WASM member length')
            routes[path] = (mime, data)
    return routes, pins


def source_identities(routes):
    return {
        'firstPartyRoutes': {path: identity(routes[path][1]) for path in FIRST_PARTY},
        'wasmRoutes': {path: identity(data) for path, (_, data) in routes.items()
                       if path.startswith(PREFIX + '/wasm/')},
        'runner': {'path': 'tools/kinelab-anatomy-pr0/bench/anatomy-sdk-spike.py',
                   'kind': 'pre-launch-source-snapshot', **identity(bounded_bytes(Path(__file__)))},
    }


def bounded_count(value):
    return min(value, MAX_COUNT) if type(value) is int and value >= 0 else None


def copy_code(target, source, key, *allowed):
    if key in source:
        code = source[key]
        target[key] = code if code in allowed else 'unexpected_page_error_code'


def page_summary(raw):
    # Only fixed task names, typed summaries and known error codes cross into the receipt.
    tasks = {}
    summary = {'imports': bounded_count(raw.get('imports')), 'filesets': bounded_count(raw.get('filesets')),
               'cameraCalls': bounded_count(raw.get('cameraCalls')), 'sharedRuntime': raw.get('sharedRuntime') is True,
               'tasks': tasks}
    copy_code(summary, raw, 'errorCode', 'bootstrap_failed')
    for kind in TASKS:
        task = raw.get('tasks', {}).get(kind)
        if not isinstance(task, dict):
            continue
        attempts = []
        state = tasks[kind] = {'closed': task.get('closed') is True, 'blankCheck': task.get('blankCheck') is True,
                               'attempts': attempts}
        if kind != 'pose':
            state['positiveCheck'] = task.get('positiveCheck') is True
        copy_code(state, task, 'errorCode', 'blank_inference_failed', 'positive_inference_failed')
        copy_code(state, task, 'closeErrorCode', 'task_close_failed')
        raw_attempts = task.get('attempts')
        if isinstance(raw_attempts, list) and len(raw_attempts) <= 2:
            for attempt in raw_attempts:
                delegate, initialized = attempt.get('delegate'), attempt.get('initialized')
                safe = {'delegate': delegate if delegate in ('CPU', 'GPU') else None,
                        'initialized': initialized if type(initialized) is bool else None}
                copy_code(safe, attempt, 'errorCode', 'sdk_gpu_service', 'gpu_fixture_failed', 'task_init_failed')
                attempts.append(safe)
    return summary


def run(pw, chrome, routes, mode):
    requests = {}
    counts = {'blockedRoutes': 0, 'consoleWarnings': 0, 'consoleErrors': 0, 'pageErrors': 0,
              **dict.fromkeys(PAGE_COUNTS)}
    observed = {'mode': mode, 'browser': None, 'requestCounts': requests, 'counts': counts}

    def bump(mapping, key):
        mapping[key] = min(MAX_COUNT, mapping.get(key, 0) + 1)

    try:
        browser = pw.chromium.launch(executable_path=chrome, chromium_sandbox=True, headless=True,
                                     args=['--disable-background-networking'])
    except Exception:
        observed['harnessErrorCode'] = 'browser_launch_failed'
        return observed
    try:
        browser_version = browser.version
        if re.fullmatch(r'[0-9]{1,5}(?:\.[0-9]{1,5}){3}', browser_version):
            observed['browser'] = browser_version
        context = browser.new_context(service_workers='block', permissions=[])
        context.add_init_script('''(() => {
          window.__anatomyBenchMode = ''' + json.dumps(mode) + ''';
          const cap = ''' + str(MAX_COUNT) + ''';
          window.__anatomyCameraCalls = 0;
          const counts = window.__anatomyCounts = {
            deniedSdkLoggingAttempts: 0, deniedUnexpectedFetches: 0, policyViolations: 0,
          };
          const bump = key => { counts[key] = Math.min(cap, counts[key] + 1); };
          addEventListener('securitypolicyviolation', () => bump('policyViolations'));
          const originalFetch = window.fetch.bind(window);
          window.fetch = (resource, init) => {
            const target = new URL(resource instanceof Request ? resource.url : resource, location.href);
            const method = (init?.method ?? (resource instanceof Request ? resource.method : 'GET')).toUpperCase();
            if (target.origin === location.origin && method === 'GET') return originalFetch(resource, init);
            const sdkLog = target.href === 'https://odml.pa.googleapis.com/v1/log' && method === 'POST';
            bump(sdkLog ? 'deniedSdkLoggingAttempts' : 'deniedUnexpectedFetches');
            return Promise.reject(new TypeError('Anatomy bench blocks outbound fetches'));
          };
          navigator.mediaDevices.getUserMedia = async () => {
            window.__anatomyCameraCalls = Math.min(cap, window.__anatomyCameraCalls + 1);
            throw new Error('This bench has no camera access');
          };
        })();''')

        def intercept(route):
            request = route.request
            try:
                target = urlsplit(request.url)
                allowed = (request.method == 'GET' and f'{target.scheme}://{target.netloc}' == ORIGIN
                           and not target.query and target.path in routes)
            except ValueError:
                allowed = False
            if not allowed:
                bump(counts, 'blockedRoutes')
                return route.abort()
            mime, data = routes[target.path]
            route.fulfill(status=200, body=data, content_type=mime, headers=HEADERS)
            bump(requests, target.path)

        context.route('**/*', intercept)
        page = context.new_page()
        page.on('pageerror', lambda _: bump(counts, 'pageErrors'))
        console_fields = {'error': 'consoleErrors', 'warning': 'consoleWarnings'}
        page.on('console', lambda msg: bump(counts, console_fields[msg.type]) if msg.type in console_fields else None)
        page.goto(ORIGIN + ENTRY, wait_until='domcontentloaded', timeout=15_000)
        ready = page.locator('#receipt[data-ready="true"]')
        ready.wait_for(state='attached', timeout=60_000)
        raw = ready.text_content()
        if raw is None or len(raw) > MAX_SUMMARY_CHARS:
            raise ValueError('Invalid page summary size')
        observed.update(page_summary(json.loads(raw)))
        signals = page.evaluate('''() => {
          const {deniedSdkLoggingAttempts, deniedUnexpectedFetches, policyViolations} = window.__anatomyCounts;
          return {deniedSdkLoggingAttempts, deniedUnexpectedFetches, policyViolations,
            cameraPolicyAllowsAccess: document.featurePolicy.allowsFeature('camera')};
        }''')
        allowed = signals.get('cameraPolicyAllowsAccess')
        observed['cameraPolicyAllowsAccess'] = allowed if type(allowed) is bool else None
        counts.update({key: bounded_count(signals.get(key)) for key in PAGE_COUNTS})
    except Exception:
        observed['harnessErrorCode'] = 'page_harness_failed'
    finally:
        try:
            browser.close()
        except Exception:
            observed.setdefault('harnessErrorCode', 'browser_close_failed')
    return observed


def checks(run_result):
    mode = run_result['mode']
    tasks = run_result.get('tasks', {})
    counts = run_result['counts']
    problems = []

    def require(condition, code):
        if not condition:
            problems.append(code)

    require(run_result['browser'] is not None, 'browser_version_missing')
    require(not run_result.get('errorCode') and not run_result.get('harnessErrorCode') and counts['pageErrors'] == 0,
            'harness_or_page_failed')
    require(run_result.get('cameraCalls') == 0 and run_result.get('cameraPolicyAllowsAccess') is False,
            'camera_guard_failed')
    require(run_result.get('sharedRuntime') is True and run_result.get('imports') == run_result.get('filesets') == 1,
            'runtime_not_shared')
    require(set(tasks) == set(TASKS), 'tasks_incomplete')
    require(all(run_result['requestCounts'].get(path, 0) > 0 for path in FIRST_PARTY), 'first_party_routes_missing')
    require(counts['deniedSdkLoggingAttempts'] is not None, 'sdk_logging_count_unavailable')
    require(all(counts[key] == 0 for key in ('blockedRoutes', 'policyViolations', 'deniedUnexpectedFetches')),
            'unexpected_egress')
    for kind, task in tasks.items():
        require(task['blankCheck'] and not task.get('errorCode'), f'{kind}_inference_check_failed')
        require(task['closed'] and not task.get('closeErrorCode'), f'{kind}_close_failed')
        attempts = [(attempt['delegate'], attempt['initialized']) for attempt in task['attempts']]
        wanted = [('GPU', False), ('CPU', True)] if mode == 'fallback' else [(mode.upper(), True)]
        require(attempts == wanted, f'{kind}_delegate_path_failed')
        codes = [attempt.get('errorCode') for attempt in task['attempts']]
        require(codes == (['sdk_gpu_service', None] if mode == 'fallback' else [None]),
                f'{kind}_delegate_error_code_mismatch')
    for kind in ('face', 'hand'):
        require(tasks.get(kind, {}).get('positiveCheck') is True, f'{kind}_positive_check_failed')
    return problems


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', type=Path, required=True, help='Standalone Chrome executable')
    parser.add_argument('--cache', type=Path, required=True, help='Private scratch directory for hash-checked public inputs')
    parser.add_argument('--out', type=Path, help='New JSON receipt path; never overwrites an earlier receipt')
    parser.add_argument('--mode', choices=('cpu', 'gpu', 'fallback'), action='append')
    args = parser.parse_args()
    if args.out and args.out.exists():
        parser.error('Receipt path already exists')
    try:
        routes, pins = resources(args.cache)
        sources = source_identities(routes)
    except (OSError, ValueError, tarfile.TarError):
        parser.error('bench_input_verification_failed')
    modes = dict.fromkeys(args.mode or ['cpu', 'gpu', 'fallback'])
    result = {'scope': 'isolated desktop SDK compatibility; not an integration or hardware release gate',
              'sdkVersion': SDK, 'playwright': version('playwright'), 'pins': pins, 'sources': sources, 'runs': []}
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        for mode in modes:
            observed = run(pw, args.chrome.resolve(), routes, mode)
            observed['failures'] = checks(observed)
            result['runs'].append(observed)
    result['passed'] = all(not run['failures'] for run in result['runs'])
    denied = [run['counts']['deniedSdkLoggingAttempts'] for run in result['runs']]
    result['deniedSdkLoggingAttempts'] = None if None in denied else sum(denied)
    if args.out:
        with args.out.open('x', encoding='utf-8') as file:
            json.dump(result, file, indent=2)
            file.write('\n')
    for run_result in result['runs']:
        print(run_result['mode'], 'PASS' if not run_result['failures'] else 'FAIL', run_result['failures'])
    if not args.out:
        print(json.dumps(result, indent=2))
    return 0 if result['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
