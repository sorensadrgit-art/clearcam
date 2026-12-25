"""Focused browser regressions using generated frames and an isolated context.

Run with Python Playwright and an installed Chromium browser. All documents and
modules are furnished in-process; never grant a physical camera permission.
"""
import sys
import json
import os
from pathlib import Path
import unittest
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
# The browser suites import their shared launch policy by module name.
# This directory must be importable however the suite is started.
# The browser suites import shared modules by name (the launch policy and
# the lifecycle fixtures). This directory must be importable however the
# suite is started.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from browser_launch import chromium_launch_args, chromium_sandbox_enabled

APP = Path(os.environ.get('KINELAB_FIXTURE_APP_DIR', Path(__file__).resolve().parents[1])).resolve()
ORIGIN = 'http://127.0.0.1:45831'
TRUST_DATA = '/src/detective/knowledge/trust-data.json'
SDK = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/+esm'
MARKER = b'<meta name="kinelab-anatomy-dev" content="local-preview-v1">'
# Frontal wire figure with bent knees/arms, not a recorded pose.
POINTS = [[.5, .18, 0, 1] for _ in range(33)]
for i, x, y in [
    (11, .37, .28), (12, .63, .28), (13, .29, .44), (14, .71, .44),
    (15, .32, .57), (16, .68, .57), (23, .42, .52), (24, .58, .52),
    (25, .36, .68), (26, .64, .68), (27, .45, .85), (28, .55, .85),
    (29, .43, .87), (30, .57, .87), (31, .37, .88), (32, .63, .88),
]:
    POINTS[i] = [x, y, 0, 1]

POSE_MODELS = {
    f'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_{model}/float16/1/pose_landmarker_{model}.task'
    for model in ('heavy', 'full', 'lite')
}

SDK_MODULE = '''
export const FilesetResolver = { forVisionTasks: async () => ({}) };
export const PoseLandmarker = { createFromOptions: async () => ({
  detectForVideo() {
    window.fixture.detections++;
    return { landmarks: window.fixture.poseLost ? [] : [window.fixture.points],
      worldLandmarks: window.fixture.teaching && !window.fixture.poseLost ? [window.fixture.points] : [] };
  },
  close() {},
}) };
'''
INIT = '''
const points = POINTS.map(([x,y,z,visibility]) => ({x,y,z,visibility,presence:1}));
window.fixture = { points, detections: 0, streams: [], pendingStop: null, drawerScrolls: 0, annotations: [] };
const clock = performance.now.bind(performance);
const requestVideoFrame = HTMLVideoElement.prototype.requestVideoFrameCallback;
let frozenCallbackClock = null;
performance.now = () => frozenCallbackClock ?? clock();
HTMLVideoElement.prototype.requestVideoFrameCallback = function (cb) {
  return requestVideoFrame.call(this, (now, data) => {
    // Default synthetic fixtures use the unambiguous callback clock. The
    // future-clock case exercises a valid sub-ms source stamp ahead of readback.
    const { captureTime, presentationTime, ...metadata } = data;
    if (!window.fixture.futureClock) return cb(now, metadata);
    frozenCallbackClock = clock();
    try { cb(now, { ...metadata, captureTime: frozenCallbackClock + .75 }); }
    finally { frozenCallbackClock = null; }
  });
};
const fillText = CanvasRenderingContext2D.prototype.fillText;
const canvasInk = new WeakMap();
window.fixture.annotationVisible = text => Array.from(document.querySelectorAll('.follow-layer canvas')).some(
  canvas => !canvas.hidden && canvasInk.get(canvas)?.has(text));
CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
  if (this.canvas.id !== 'pose-canvas' && this.canvas.parentElement?.classList.contains('follow-layer')) {
    if (window.fixture.annotations.length < 256) window.fixture.annotations.push(text);
    if (!canvasInk.has(this.canvas)) canvasInk.set(this.canvas, new Set());
    canvasInk.get(this.canvas).add(text);
  }
  return fillText.call(this, text, ...args);
};
const clearRect = CanvasRenderingContext2D.prototype.clearRect;
CanvasRenderingContext2D.prototype.clearRect = function (x, y, w, h) {
  if (x === 0 && y === 0 && w === this.canvas.width && h === this.canvas.height) canvasInk.delete(this.canvas);
  return clearRect.call(this, x, y, w, h);
};
const scroll = Element.prototype.scrollIntoView;
Element.prototype.scrollIntoView = function (...args) {
  if (this.id === 'analytics-drawer') window.fixture.drawerScrolls++;
  return scroll.apply(this, args);
};
navigator.mediaDevices.getUserMedia = async () => {
  const source = document.createElement('canvas');
  source.width = 640;
  source.height = 480;
  const ctx = source.getContext('2d');
  const stream = source.captureStream(30);
  const [track] = stream.getVideoTracks();
  let tick = 0;
  const timer = setInterval(() => {
    ctx.fillStyle = ++tick % 2 ? '#354057' : '#374259';
    ctx.fillRect(0, 0, source.width, source.height);
  }, 32);
  const stop = track.stop.bind(track);
  track.stop = () => { clearInterval(timer); stop(); };
  window.fixture.streams.push(track);
  return stream;
};
class DeferredMediaRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive';
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    window.fixture.pendingStop = () => { window.fixture.pendingStop = null; this.onstop(); };
  }
}
window.MediaRecorder = DeferredMediaRecorder;
'''
PAINTED = '''selector => {
  const canvas = document.querySelector(selector);
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    .some((v, i) => i % 4 === 3 && v !== 0);
}'''


class DevelopmentLifecycle(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=chromium_sandbox_enabled(), headless=True,
            args=['--disable-background-networking', '--proxy-server=http://127.0.0.1:9',
                  '--proxy-bypass-list=<-loopback>'],
        )
        cls.addClassCleanup(cls.browser.close)
        print(f'Chromium {cls.browser.version}; {os.environ.get("KINELAB_FIXTURE_VIEWPORT", "1440")}px', flush=True)

    def open_app(self, *, marked=True, seed=False):
        ctx = self.browser.new_context(service_workers='block', permissions=[], viewport={
            'width': int(os.environ.get('KINELAB_FIXTURE_VIEWPORT', '1440')), 'height': 900,
        })
        self.addCleanup(ctx.close)
        blocked = []
        errors = []
        self.addCleanup(lambda: self.assertEqual(blocked, [], 'unexpected request'))
        self.addCleanup(lambda: self.assertEqual(errors, [], 'uncaught page error'))

        def route_asset(route):
            url = urlsplit(route.request.url)
            if route.request.method == 'GET' and route.request.url in POSE_MODELS:
                return route.fulfill(body=b'fixture-model', content_type='application/octet-stream',
                                     headers={'access-control-allow-origin': ORIGIN})
            if route.request.method == 'GET' and route.request.url == SDK:
                return route.fulfill(body=SDK_MODULE, content_type='text/javascript', headers={
                    'access-control-allow-origin': ORIGIN,
                })
            if route.request.method == 'GET' and f'{url.scheme}://{url.netloc}' == ORIGIN:
                if url.path == '/':
                    data = (APP / 'index.html').read_bytes()
                    if marked:
                        data = data.replace(b'</head>', MARKER + b'\n</head>', 1)
                    return route.fulfill(body=data, content_type='text/html; charset=utf-8')
                if url.path == TRUST_DATA:  # the accuracy range shown beside every live knee angle
                    return route.fulfill(body=(APP / TRUST_DATA.lstrip('/')).read_bytes(), content_type='application/json')
                target = (APP / url.path.lstrip('/')).resolve()
                mime = {'.mjs': 'text/javascript', '.css': 'text/css'}.get(target.suffix)
                if mime and target.is_relative_to(APP) and target.is_file():
                    if url.path.startswith('/src/') or url.path == '/styles.css':
                        return route.fulfill(body=target.read_bytes(), content_type=mime)
            blocked.append(route.request.url)
            return route.abort()

        ctx.route('**/*', route_asset)
        script = INIT.replace('POINTS.map', json.dumps(POINTS) + '.map', 1)
        if seed:
            session = {
                'id': 'session_123', 'exerciseId': 'squat', 'recordedAt': '2000-01-01T00:00:00Z',
                'durationMs': 20_000, 'frameCount': 201, 'finalReps': 0, 'hasVideo': False,
                'videoMimeType': None,
            }
            script += f'''
const saved = {json.dumps(session)};
localStorage.setItem('kinelab_sessions_index_v1', JSON.stringify([saved]));
saved.frames = Array.from({{length:saved.frameCount}}, (_, i) => ({{
  timeMs:i*100, landmarks:{json.dumps(POINTS)}, angles:{{leftKnee:115,rightKnee:125}},
  phase:'tracking', status:'active', reps:0,
}}));
localStorage.setItem('kinelab_session_data_' + saved.id, JSON.stringify(saved));
'''
        ctx.add_init_script(script)
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(ORIGIN + ('/' if marked else '/?anatomy-dev=1'), wait_until='networkidle')
        expect(page.locator('#angle-list .angle-value').first).to_be_attached()
        if marked:
            # The guided entry keeps expert Anatomy controls behind its real navigation.
            page.locator('#module-nav-anatomy').click()
            expect(page.get_by_role('button', name='Open Study')).to_be_visible()
        return page

    def start_live(self, page):
        page.locator('#start-button').click()
        expect(page.locator('#capture-label')).to_have_text('LIVE')
        page.wait_for_function(PAINTED, arg='#pose-canvas')

    def enter_study(self, page):
        page.get_by_role('button', name='Open Study').click()
        expect(page.get_by_role('dialog', name='Camera-free Anatomy Study')).to_be_visible()

    def leave_study(self, page):
        page.get_by_role('button', name='Close Study', exact=True).click()
        expect(page.get_by_role('dialog', name='Camera-free Anatomy Study')).to_be_hidden()

    def open_saved(self, page):
        page.locator('#open-recordings').click()
        page.locator('#session-select-top').select_option('session_123')
        page.wait_for_function(PAINTED, arg='#replay-canvas')

    def assert_live_stage_clear(self, page):
        self.assertFalse(page.evaluate(PAINTED, '#pose-canvas'), 'replay repainted the live canvas')
        self.assertTrue(all(text == '—' for text in page.locator('#angle-list .angle-value').all_text_contents()))

    def start_recording(self, page):
        page.locator('#record-button').click()
        after = page.evaluate('fixture.detections + 2')
        page.wait_for_function('count => fixture.detections >= count', arg=after)

    def assert_saved_without_autoload(self, page):
        page.evaluate('fixture.pendingStop()')
        expect(page.locator('#session-count-badge')).to_have_text('1')
        self.assertTrue(page.evaluate('''() => {
          const [record] = JSON.parse(localStorage.getItem('kinelab_sessions_index_v1'));
          const stored = JSON.parse(localStorage.getItem('kinelab_session_data_' + record.id));
          return stored.frames.length > 0 && !('rigTransforms' in stored);
        }'''), 'the ordinary recording must still commit')
        self.assert_live_stage_clear(page)
        expect(page.locator('#analytics-drawer')).to_be_hidden()
        self.assertEqual(page.evaluate('fixture.drawerScrolls'), 0)

    def end_source(self, page):
        page.evaluate('''() => {
          const track = fixture.streams.at(-1);
          track.stop();
          track.dispatchEvent(new Event('ended'));
        }''')

    def test_late_recording_saves_without_replay_or_scroll_after_study(self):
        page = self.open_app()
        self.start_live(page)
        self.start_recording(page)
        self.enter_study(page)
        self.assertEqual(page.evaluate('fixture.streams[0].readyState'), 'ended')
        self.leave_study(page)
        self.assert_saved_without_autoload(page)
        self.assertEqual(page.evaluate('fixture.streams.length'), 1, 'Study return must not start a camera')

    def test_camera_loss_keeps_recording_but_does_not_autoload_it(self):
        page = self.open_app()
        self.start_live(page)
        self.start_recording(page)
        self.end_source(page)
        expect(page.locator('#capture-label')).to_have_text('OFFLINE')
        self.assert_saved_without_autoload(page)

    def test_playing_replay_stays_off_live_stage_across_study_return(self):
        page = self.open_app(seed=True)
        self.open_saved(page)
        self.assertTrue(page.evaluate(PAINTED, '#pose-canvas'), 'explicit playback works before Study')
        page.locator('#play-pause-btn').click()
        self.enter_study(page)
        self.assert_live_stage_clear(page)
        self.leave_study(page)
        frame = page.locator('#timeline-scrubber').input_value()
        page.wait_for_function("idx => document.querySelector('#timeline-scrubber').value !== idx", arg=frame)
        self.assert_live_stage_clear(page)
        self.assertTrue(page.evaluate(PAINTED, '#replay-canvas'), 'replay has its own canvas')
        self.assertEqual(page.evaluate('fixture.streams.length'), 0)
        page.get_by_role('button', name='Load & Inspect').click()
        page.wait_for_function(PAINTED, arg='#pose-canvas')

    def test_delayed_video_lookup_does_not_reopen_drawer_after_study(self):
        page = self.open_app(seed=True)
        # Delay only the video lookup, not the real timeline/load/subscription.
        page.evaluate('''async () => {
          const { VideoStore } = await import('/src/sessions/video-store.mjs');
          VideoStore.prototype.getVideo = () => new Promise(resolve => {
            fixture.finishLookup = () => resolve(null);
          });
        }''')
        page.locator('#open-recordings').click()
        page.locator('#session-select-top').select_option('session_123')
        page.wait_for_function('Boolean(fixture.finishLookup)')
        page.locator('#close-analytics').click()
        self.enter_study(page)
        self.leave_study(page)
        page.evaluate('''async () => {
          fixture.finishLookup();
          await new Promise(requestAnimationFrame);
        }''')
        expect(page.locator('#analytics-drawer')).to_be_hidden()
        self.assertEqual(page.evaluate('fixture.drawerScrolls'), 1, 'only the explicit drawer open may scroll')

    def test_ended_camera_clears_the_preview_and_old_track_cannot_stop_restart(self):
        page = self.open_app()
        page.get_by_label('Show body reference').check()
        self.start_live(page)
        expect(page.locator('#anatomy-canvas')).to_be_visible()
        self.end_source(page)
        expect(page.locator('#capture-label')).to_have_text('OFFLINE')
        expect(page.locator('#anatomy-canvas')).to_be_hidden()
        self.assertTrue(page.evaluate("document.querySelector('#camera-video').srcObject === null"))
        self.assert_live_stage_clear(page)
        self.assertEqual(page.evaluate('fixture.streams.length'), 1)
        self.start_live(page)
        page.evaluate("fixture.streams[0].dispatchEvent(new Event('ended'))")
        expect(page.locator('#capture-label')).to_have_text('LIVE')
        self.assertEqual(page.evaluate('fixture.streams.length'), 2)
        page.locator('#stop-button').click()
        self.assertEqual(page.evaluate('fixture.streams[1].readyState'), 'ended')

    def test_explicit_development_timing_measures_actual_motion_taps_only(self):
        page = self.open_app()
        begin = page.get_by_role('button', name='Start timing sample')
        result = page.get_by_label('Local timing sample')
        expect(begin).to_be_disabled()
        self.start_live(page)
        expect(begin).to_be_enabled()
        expect(result).to_be_hidden()

        def take_sample():
            begin.click()
            finish = page.get_by_role('button', name='Finish timing sample')
            expect(finish).to_be_enabled()
            after = page.evaluate('fixture.detections + 7')
            page.wait_for_function('count => fixture.detections >= count', arg=after)
            finish.click()
            expect(result).to_be_visible()
            return json.loads(result.input_value())

        off = take_sample()
        self.assertIs(off['initialOptionalEnabled'], False)
        self.assertFalse(off['formalAcceptance'])
        self.assertEqual(off['identity']['width'], 640)
        attempts = [e for e in off['events'] if e['kind'] == 'attempt']
        self.assertGreaterEqual(len(attempts), 4)
        self.assertTrue(all(set(e['data']) == {'attemptId', 'clock', 'detectMs', 'landmarksMs',
                         'poseDetected', 'coreFrame', 'usableCore', 'tracking'} for e in attempts))
        overlays = [e['data'] for e in off['events'] if e['kind'] == 'overlay']
        self.assertGreater(len(overlays), 0)
        self.assertEqual(len(overlays), len({row['attemptId'] for row in overlays}))
        clocks = {e['data']['attemptId']: e['data']['clock'] for e in attempts}
        self.assertTrue(all(clocks.get(row['attemptId']) == row['clock'] for row in overlays))
        self.assertFalse(any(e['kind'].startswith('anatomy-') for e in off['events']))

        page.get_by_label('Show body reference').check()
        expect(page.locator('#anatomy-canvas')).to_be_visible()
        on = take_sample()
        self.assertIs(on['initialOptionalEnabled'], True)
        self.assertIn('anatomy-draw', {e['kind'] for e in on['events']}, on['issues'])
        self.assertEqual(page.evaluate('fixture.streams.length'), 1)
        expect(page.locator('#capture-label')).to_have_text('LIVE')
        self.assertEqual(page.evaluate("localStorage.getItem('kinelab_sessions_index_v1')"), None)

    def test_timing_preserves_missed_pose_attempts_and_releases_on_stop(self):
        page = self.open_app()
        self.start_live(page)
        begin = page.get_by_role('button', name='Start timing sample')
        finish = page.get_by_role('button', name='Finish timing sample')
        result = page.get_by_label('Local timing sample')
        begin.click()
        expect(finish).to_be_enabled()
        after = page.evaluate('fixture.poseLost = true; fixture.detections + 4')
        page.wait_for_function('count => fixture.detections >= count', arg=after)
        page.locator('#stop-button').click()
        expect(begin).to_be_disabled()
        expect(result).to_be_visible()
        sample = json.loads(result.input_value())
        self.assertIn('INTERRUPTED', sample['issues'])
        lost = [e['data'] for e in sample['events'] if e['kind'] == 'attempt' and not e['data']['poseDetected']]
        self.assertGreaterEqual(len(lost), 3)
        self.assertTrue(all(row['coreFrame'] and not row['usableCore'] and not row['tracking'] for row in lost))
        page.evaluate('fixture.poseLost = false')
        self.start_live(page)
        begin.click()
        expect(finish).to_be_enabled()
        after = page.evaluate('fixture.detections + 4')
        page.wait_for_function('count => fixture.detections >= count', arg=after)
        finish.click()
        fresh = json.loads(result.input_value())
        self.assertEqual(fresh['issues'], [])
        self.assertEqual(next(e['data']['attemptId'] for e in fresh['events'] if e['kind'] == 'attempt'), 1)

    def test_timing_retains_attempt_when_frame_clock_is_ahead_of_the_stage(self):
        page = self.open_app()
        page.evaluate('fixture.futureClock = true')
        self.start_live(page)
        page.get_by_role('button', name='Start timing sample').click()
        finish = page.get_by_role('button', name='Finish timing sample')
        expect(finish).to_be_enabled()
        after = page.evaluate('fixture.detections + 4')
        page.wait_for_function('count => fixture.detections >= count', arg=after)
        finish.click()
        sample = json.loads(page.get_by_label('Local timing sample').input_value())
        attempts = [e['data'] for e in sample['events'] if e['kind'] == 'attempt']
        self.assertGreaterEqual(len(attempts), 3, sample['issues'])
        self.assertTrue(all(x['clock'] == 'capture' and x['landmarksMs'] is None and x['coreFrame'] for x in attempts))
        self.assertIn('UNOBSERVED_STAGE', sample['issues'])
        expect(page.locator('#capture-label')).to_have_text('LIVE')

    def test_timing_rejects_same_size_camera_rate_change_inside_the_window(self):
        page = self.open_app()
        self.start_live(page)
        page.evaluate('''() => {
          fixture.trackRate = 30;
          fixture.streams[0].getSettings = () => ({ width: 640, height: 480, frameRate: fixture.trackRate });
        }''')
        page.get_by_role('button', name='Start timing sample').click()
        finish = page.get_by_role('button', name='Finish timing sample')
        expect(finish).to_be_enabled()
        after = page.evaluate('fixture.detections + 4')
        page.wait_for_function('count => fixture.detections >= count', arg=after)
        after = page.evaluate('fixture.trackRate = 24; fixture.detections + 4')
        page.wait_for_function('count => fixture.detections >= count', arg=after)
        page.evaluate('fixture.trackRate = 30')  # Returning to the starting rate cannot undo the invalidation.
        finish.click()

        sample = json.loads(page.get_by_label('Local timing sample').input_value())
        self.assertEqual([sample['identity'][key] for key in ('width', 'height', 'cameraHz')], [640, 480, 30])
        self.assertEqual(sample['issues'], ['IDENTITY_CHANGED'])
        kinds = [event['kind'] for event in sample['events']]
        self.assertEqual(kinds.count('identity-changed'), 1)
        change = kinds.index('identity-changed')
        self.assertIn('attempt', kinds[:change])
        self.assertIn('attempt', kinds[change + 1:])
        expect(page.locator('#capture-label')).to_have_text('LIVE')
        self.assertEqual(page.evaluate('fixture.streams.length'), 1)

    def test_timing_checks_rate_at_finish_and_leaves_unobserved_rate_null(self):
        page = self.open_app()
        self.start_live(page)
        page.evaluate('''() => {
          fixture.streams[0].getSettings = () => ({ frameRate: fixture.trackRate });
        }''')
        begin = page.get_by_role('button', name='Start timing sample')
        finish = page.get_by_role('button', name='Finish timing sample')
        output = page.get_by_label('Local timing sample')

        begin.click()
        expect(finish).to_be_enabled()
        after = page.evaluate('fixture.detections + 4')
        page.wait_for_function('count => fixture.detections >= count', arg=after)
        finish.click()
        unknown = json.loads(output.input_value())
        self.assertIsNone(unknown['identity']['cameraHz'])
        self.assertEqual(unknown['issues'], [])

        page.evaluate('fixture.trackRate = 30')
        begin.click()
        expect(finish).to_be_enabled()
        after = page.evaluate('fixture.detections + 4')
        page.wait_for_function('count => fixture.detections >= count', arg=after)
        finish.evaluate('(button) => { fixture.trackRate = 24; button.click(); }')
        changed = json.loads(output.input_value())
        self.assertEqual(changed['issues'], ['IDENTITY_CHANGED'])
        self.assertEqual(changed['events'][-1]['kind'], 'identity-changed')
        expect(page.locator('#capture-label')).to_have_text('LIVE')

    def test_joint_teaching_uses_stock_readings_and_hides_on_loss(self):
        page = self.open_app()
        page.evaluate('fixture.teaching = true')
        self.start_live(page)
        page.locator('.advanced-telemetry > summary').click()
        body = page.get_by_label('Show body reference')
        labels = page.get_by_label('Show measured joint labels')
        muscles = page.get_by_label('Show illustrative muscle groups')
        expect(labels).not_to_be_checked()
        expect(muscles).not_to_be_checked()
        knee = page.locator('#angle-list .angle-row').filter(has_text='LEFT KNEE').locator('.angle-value')
        stock = knee.inner_text()
        self.assertRegex(stock, r'^\d+°$')
        reps = page.locator('#rep-count').inner_text()
        body.check()
        expect(page.locator('#anatomy-canvas')).to_be_visible()
        self.assertEqual(page.evaluate('fixture.annotations'), [])
        labels.check()
        muscles.check()
        page.wait_for_function('text => fixture.annotations.includes(text)', arg='L knee ' + stock + ' ±?')
        page.wait_for_function("() => fixture.annotations.some(x => x === 'L deltoid group') && "
                               "fixture.annotations.some(x => x === 'Trunk wall group')")
        expect(knee).to_have_text(stock)
        expect(page.locator('#rep-count')).to_have_text(reps)
        page.evaluate('fixture.poseLost = true')
        expect(page.locator('#anatomy-canvas')).to_be_hidden()
        expect(page.locator('#capture-label')).to_have_text('LIVE')

    def test_joint_convention_switch_retires_old_label_before_another_inference(self):
        page = self.open_app()
        self.start_live(page)
        page.locator('.advanced-telemetry > summary').click()
        knee = page.locator('#angle-list .angle-row').filter(has_text='LEFT KNEE').locator('.angle-value')
        clinical = knee.inner_text()
        self.assertRegex(clinical, r'^\d+°$')
        interior = f'{180 - int(clinical[:-1])}°'
        self.assertNotEqual(clinical, interior)
        reps = page.locator('#rep-count').inner_text()
        body_canvas = page.locator('#anatomy-canvas')
        page.get_by_label('Show body reference').check()
        self.assertEqual(page.locator('.follow-layer canvas').count(), 2, 'Body alone does not allocate a label canvas')
        page.get_by_label('Show measured joint labels').check()
        old_label = 'L knee ' + clinical + ' ±?'
        page.wait_for_function('text => fixture.annotationVisible(text)', arg=old_label)
        state = page.evaluate('''old => {
          const canvas = document.querySelector('#anatomy-canvas');
          const before = canvas.toDataURL();
          const detections = fixture.detections;
          const convention = document.querySelector('#cfg-overlay-convention');
          convention.value = 'interior';
          convention.dispatchEvent(new Event('change', { bubbles: true }));
          return { oldVisible: fixture.annotationVisible(old), bodyVisible: !canvas.hidden,
            bodyUnchanged: canvas.toDataURL() === before, sameInference: fixture.detections === detections };
        }''', old_label)
        self.assertEqual(state, {'oldVisible': False, 'bodyVisible': True, 'bodyUnchanged': True, 'sameInference': True})
        self.assertTrue(page.evaluate(PAINTED, '#anatomy-canvas'))
        expect(knee).to_have_text(interior)
        page.wait_for_function('text => fixture.annotationVisible(text)', arg='L knee ' + interior + ' ±?')
        self.assertFalse(page.evaluate('text => fixture.annotationVisible(text)', old_label))
        expect(page.locator('#rep-count')).to_have_text(reps)
        page.locator('#stop-button').click()
        expect(body_canvas).to_be_hidden()
        self.assertEqual(page.locator('.follow-layer canvas').count(), 2, 'Stop releases the separate label canvas')

    def test_unmarked_motion_stops_cleanly_when_the_camera_disconnects(self):
        # Reviewed finding A1: the ordinary page must notice device loss too, not only the preview.
        page = self.open_app(marked=False)
        self.start_live(page)
        self.start_recording(page)
        self.end_source(page)
        expect(page.locator('#capture-label')).to_have_text('OFFLINE')
        expect(page.locator('#start-button')).to_be_enabled()
        expect(page.locator('#app-message')).to_contain_text('Camera disconnected')
        self.assertTrue(page.evaluate("document.querySelector('#camera-video').srcObject === null"))
        self.assertTrue(all(text == '\u2014' for text in page.locator('#angle-list .angle-value').all_text_contents()))
        page.evaluate('fixture.pendingStop()')
        expect(page.locator('#session-count-badge')).to_have_text('1')
        self.start_live(page)
        page.evaluate("fixture.streams[0].dispatchEvent(new Event('ended'))")
        expect(page.locator('#capture-label')).to_have_text('LIVE')

    def test_unmarked_motion_keeps_ordinary_replay(self):
        page = self.open_app(marked=False, seed=True)
        self.open_saved(page)
        expect(page.get_by_role('button', name='Open Study')).to_have_count(0)
        expect(page.get_by_role('button', name='Start timing sample')).to_have_count(0)
        self.assertTrue(page.evaluate(PAINTED, '#pose-canvas'))
        self.assertEqual(page.evaluate('fixture.streams.length'), 0)


if __name__ == '__main__':
    unittest.main(verbosity=2)
