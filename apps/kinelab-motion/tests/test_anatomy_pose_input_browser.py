"""Real Chromium pixel witness with generated canvas frames, not camera or SDK.

Run with installed Python Playwright and KINELAB_FIXTURE_CHROME pointing at a
local Chromium executable. Every request is served by a narrow in-process route.
"""
import sys
import os
from pathlib import Path
import unittest

from playwright.sync_api import sync_playwright
# The browser suites import their shared launch policy by module name.
# This directory must be importable however the suite is started.
# The browser suites import shared modules by name (the launch policy and
# the lifecycle fixtures). This directory must be importable however the
# suite is started.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from browser_launch import chromium_launch_args, chromium_sandbox_enabled

APP = Path(__file__).resolve().parents[1]
ORIGIN = 'http://127.0.0.1:45839'
MODULES = (
    '/src/tracking/mediapipe-runner.mjs',
    '/src/anatomy/pose-input-broker.mjs',
    '/src/anatomy/qualified-binding.mjs',
)
WITNESS = '''async () => {
  const { MediaPipeRunner } = await import('/src/tracking/mediapipe-runner.mjs');
  const { createPoseInputBroker, disposePoseInputFrame } = await import('/src/anatomy/pose-input-broker.mjs');
  const check = (condition, label) => { if (!condition) throw new Error(label); };
  const read = canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  const equal = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const tracks = [], videos = [], owned = [], draws = [];

  async function generated(colors) {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 540;
    const ctx = canvas.getContext('2d', { alpha: false });
    function paint() {
      ctx.fillStyle = colors[0]; ctx.fillRect(0, 0, 720, 540);
      ctx.fillStyle = colors[1]; ctx.fillRect(361, 0, 359, 540);
      ctx.fillStyle = '#ecd723'; ctx.fillRect(137, 214, 427, 37);
      ctx.fillStyle = '#1f364d'; ctx.fillRect(175, 281, 391, 27);
    }
    paint();
    const stream = canvas.captureStream(0);
    const [track] = stream.getVideoTracks();
    tracks.push(track);
    const video = document.createElement('video');
    video.muted = video.playsInline = true;
    video.width = video.height = 1;
    video.srcObject = stream;
    document.body.append(video);
    videos.push(video);
    const presented = new Promise(resolve => video.requestVideoFrameCallback(resolve));
    const playing = video.play();
    track.requestFrame();
    paint();
    await Promise.all([playing, presented]);
    return video;
  }

  const runner = new MediaPipeRunner({ inferencePreset: 'speed', loadVision() {
    throw new Error('this fixture must not load any SDK');
  } });
  const runnerResult = { landmarks: [[{ x: 0.25, y: 0.75, z: 0 }]], worldLandmarks: [] };
  runner.landmarker = {
    detectForVideo(source, timeMs) {
      draws.push({ source, timeMs, argc: arguments.length,
        width: source.width, height: source.height,
        bytes: source instanceof HTMLCanvasElement ? read(source) : null });
      return runnerResult;
    },
    close() {},
  };
  const sessionToken = 92;
  const brokers = [];
  function ownerFor(video) {
    const stream = video.srcObject;
    const [track] = stream.getVideoTracks();
    const broker = createPoseInputBroker({ runner, sessionToken,
      captureOwner: { video, stream, track, epoch: brokers.length } });
    brokers.push(broker);
    broker.setReady(true);
    return broker;
  }
  function capture(broker, video, timeMs, frameId, width, height) {
    const { result, lease } = broker.detectForVideo(video, timeMs, { sessionToken, frameId });
    check(lease, 'expected an independently owned scaled-input lease');
    const { frame, stamp } = lease;
    owned.push(frame);
    const pose = draws.at(-1);
    check(frame instanceof HTMLCanvasElement && frame !== pose.source && !frame.isConnected, 'independent detached canvas');
    check(pose.timeMs === timeMs && pose.argc === 2 && result.landmarks === runnerResult.landmarks[0], 'unchanged Pose call and result');
    check(stamp.timeMs === timeMs && stamp.frameId === frameId && stamp.sessionToken === sessionToken &&
      stamp.poseGeneration === runner.generation && stamp.width === width && stamp.height === height &&
      stamp.sourceWidth === 720 && stamp.sourceHeight === 540, 'exact capture stamp and both spaces');
    check(pose.width === width && pose.height === height && frame.width === width && frame.height === height,
      'actual stock and copy dimensions');
    check(equal(read(frame), pose.bytes), 'every RGBA8 byte matches Pose call entry');
    return { lease, pose };
  }

  try {
    const [videoA, videoB] = await Promise.all([generated(['#e52d16', '#12cf29']), generated(['#182acb', '#e036bd'])]);
    // Switching generated streams retires the old capture owner, as on Flip.
    const brokerA = ownerFor(videoA);
    const a = capture(brokerA, videoA, 12.75, 1, 360, 270);
    brokerA.close();
    const brokerB = ownerFor(videoB);
    const b = capture(brokerB, videoB, 29.5, 2, 360, 270);
    brokerB.close();
    check(a.pose.source === b.pose.source, 'stock actually reused the canvas');
    check(a.pose.bytes[0] > 180 && a.pose.bytes[2] < 60 && b.pose.bytes[0] < 60 && b.pose.bytes[2] > 150,
      'generated red and blue source patterns both entered the sink');
    check(equal(read(a.lease.frame), a.pose.bytes), 'first snapshot survived stock repaint');
    runner.setInferencePreset('balanced');
    const resumed = ownerFor(videoA);
    const c = capture(resumed, videoA, 47.125, 3, 480, 360);
    check(a.pose.source === c.pose.source, 'stock resized the same canvas');
    check(a.lease.frame.width === 360 && a.lease.frame.height === 270 && equal(read(a.lease.frame), a.pose.bytes),
      'first snapshot survived stock resize');
    check(equal(read(b.lease.frame), b.pose.bytes), 'second snapshot survived stock resize');
    c.lease.frame.getContext('2d').clearRect(0, 0, 480, 360);
    check(equal(read(c.pose.source), c.pose.bytes), 'mutating the owned copy cannot mutate stock');
    runner.setInferencePreset('direct');
    const direct = resumed.detectForVideo(videoA, 60.5, { sessionToken, frameId: 4 });
    check(!direct.lease && draws[3].source === videoA && draws.length === 4, 'direct denial does not force stock scaling');
    owned.forEach(disposePoseInputFrame);
    check(owned.every(frame => frame.width === 0 && frame.height === 0), 'dispose released all owned pixel backing');
    return { checks: 'pass', samples: [a, b, c].map(({ pose }) => [pose.width, pose.height, pose.timeMs, pose.bytes.length]),
      sdkCalls: draws.length };
  } finally {
    owned.forEach(disposePoseInputFrame);
    brokers.forEach(broker => broker.close());
    runner.close();
    for (const video of videos) { video.pause(); video.srcObject = null; video.remove(); }
    tracks.forEach(track => track.stop());
  }
}'''


class ExactPoseInputBrowser(unittest.TestCase):
    def test_generated_frames_match_every_scaled_pose_input_byte(self):
        blocked, requested, errors = [], [], []
        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
                chromium_sandbox=chromium_sandbox_enabled(), headless=True,
                args=['--disable-background-networking', '--proxy-server=http://127.0.0.1:9',
                      '--proxy-bypass-list=<-loopback>'],
            )
            context = browser.new_context(service_workers='block', permissions=[])

            def asset(route):
                url = route.request.url
                requested.append(url)
                if route.request.method == 'GET':
                    if url == ORIGIN + '/':
                        return route.fulfill(body='<!doctype html><title>Generated pixel witness</title>',
                                             content_type='text/html', headers={
                                                 'Permissions-Policy': 'camera=(), microphone=()',
                                             })
                    for path in MODULES:
                        if url == ORIGIN + path:
                            return route.fulfill(body=(APP / path[1:]).read_bytes(), content_type='text/javascript')
                blocked.append(url)
                return route.abort()

            try:
                context.route('**/*', asset)
                page = context.new_page()
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(ORIGIN + '/')
                result = page.evaluate('() => Promise.race([(' + WITNESS + ''')(), new Promise((_, reject) => {
                    setTimeout(() => reject(new Error('generated fixture deadline')), 8000);
                })])''')
                self.assertEqual(result, {'checks': 'pass', 'samples': [
                    [360, 270, 12.75, 388800], [360, 270, 29.5, 388800], [480, 360, 47.125, 691200],
                ], 'sdkCalls': 4})
                self.assertCountEqual(requested, [ORIGIN + path for path in ('/', *MODULES)])
                print(f'Chromium {browser.version}: {result}; {len(blocked)} unexpected requests', flush=True)
            finally:
                context.close()
                browser.close()
            self.assertEqual(blocked, [])
            self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
