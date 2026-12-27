"""Guided-ROM UI checks with deterministic measurement input, not camera qualification."""
import os
import re
import sys
import unittest
from contextlib import contextmanager
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

TESTS = Path(__file__).resolve().parent
APP = TESTS.parent
sys.path[:0] = [str(TESTS), str(APP)]
from browser_launch import chromium_launch_args, chromium_sandbox_enabled
from serve import AnatomyDevelopmentHandler


class FixtureHandler(AnatomyDevelopmentHandler):
    def log_message(self, format, *args):
        pass

    def end_headers(self):
        self.send_header('Permissions-Policy', 'camera=(), microphone=()')
        super().end_headers()


class GuidedRomBrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = ThreadingHTTPServer(('127.0.0.1', 0), partial(FixtureHandler, directory=str(APP)))
        cls.addClassCleanup(server.server_close)
        cls.origin = f'http://127.0.0.1:{server.server_port}'
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        cls.addClassCleanup(worker.join)
        cls.addClassCleanup(server.shutdown)
        pw = sync_playwright().start()
        cls.addClassCleanup(pw.stop)
        cls.browser = pw.chromium.launch(
            executable_path=os.environ.get('KINELAB_FIXTURE_CHROME') or None,
            chromium_sandbox=chromium_sandbox_enabled(), headless=True,
            args=chromium_launch_args(['--disable-background-networking']),
        )
        cls.addClassCleanup(cls.browser.close)

    @contextmanager
    def open_app(self, width=390, height=844):
        context = self.browser.new_context(service_workers='block', permissions=[],
                                          viewport={'width': width, 'height': height})
        try:
            errors, blocked = [], []

            def local_only(route):
                if route.request.url.startswith(self.origin + '/'):
                    route.continue_()
                else:
                    blocked.append(route.request.url)
                    route.abort()

            context.route('**/*', local_only)
            page = context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            response = page.goto(self.origin + '/', wait_until='networkidle')
            self.assertTrue(response and response.ok)
            expect(page.locator('#angle-list .angle-value').first).to_be_attached()
            yield page
            self.assertEqual(errors, [], 'uncaught app errors')
            self.assertEqual(blocked, [], 'unexpected outbound requests')
        finally:
            context.close()

    def test_camera_zoom_widest_and_preview_fallback(self):
        with self.open_app(width=360) as page:
            result = page.evaluate("""async () => {
                const {mountZoom}=await import('/src/tracking/camera-zoom.mjs');
                const original=document.querySelector('#camera-zoom');
                const panel=original.cloneNode(true);
                original.replaceWith(panel);
                const layer=document.querySelector('#follow-layer');
                let value=1, resets=0;
                const zoom=mountZoom(layer,()=>resets++,{busy:false});
                const click=async action=>{
                    panel.querySelector('[data-zoom='+action+']').click();
                    await new Promise(r=>setTimeout(r,100));
                };
                const t={getCapabilities:()=>({zoom:{min:.5,max:4,step:.1}}),
                    getSettings:()=>({zoom:value}),
                    applyConstraints:async request=>{setTimeout(()=>value=request.advanced.at(-1).zoom,25);}};
                zoom.start(t);
                await click('wide');
                const wide=[value,zoom.manual];
                await click('auto');
                const auto=[value,zoom.manual];
                zoom.stop();
                zoom.start({});
                layer.style.transform='scale(2)';
                await click('wide');
                const fit=layer.style.transform;
                await click('in');
                layer.style.transform='';
                zoom.restore();
                const enlarged=layer.style.transform;
                await click('out');
                const restored=layer.style.transform;
                const fits=document.documentElement.scrollWidth<=360;
                zoom.stop();
                return [wide,auto,resets,fit,enlarged,restored,fits,panel.hidden];
            }""")
            self.assertEqual(result, [[.5, True], [1, False], 2, '', 'scale(1.3)', '', True, True])

    def test_leg_recovery_is_optional_and_clears_on_loss(self):
        with self.open_app() as page:
            self.assertTrue(page.locator('#leg-recovery').is_checked())
            page.locator('details.advanced-telemetry > summary').click()
            page.locator('#leg-recovery').uncheck()
            result = page.evaluate("""async () => {
                const {mountRecovery}=await import('/src/tracking/leg-recovery.mjs');
                let runs=0, closed=0;
                const strong=[];
                for(const [i,x,y] of [[23,.4,.2],[25,.4,.5],[27,.65,.5]])
                    strong[i]={x,y,visibility:.95,presence:.99};
                const weak=structuredClone(strong);
                weak[25].visibility=.5;
                const worker={
                    postMessage({init,frame}){
                        if(init)this.onmessage({data:{ready:true}});
                        else {runs++;frame.close();}
                    },
                    terminate(){closed++;}
                };
                const video=document.createElement('canvas');
                video.width=video.videoWidth=640;
                video.height=video.videoHeight=480;
                const recovery=mountRecovery({activeModel:'heavy'},video,()=>worker);
                const toggle=document.querySelector('#leg-recovery');
                const reading=()=>document.querySelector('#leg-reading').textContent;
                const update=(p,b=[])=>recovery.update(p,performance.now(),b);
                update(weak);
                toggle.checked=true;
                update(weak);
                await new Promise(r=>setTimeout(r,0));
                update(strong);
                update(weak,['leftKnee']);
                update(weak);
                update(weak);
                await new Promise(r=>setTimeout(r,30));
                update(null);
                worker.onmessage({data:{points:strong}});
                if(reading())throw Error("late result revived a lost joint");
                await new Promise(r=>setTimeout(r,110));
                update(weak);
                await new Promise(r=>setTimeout(r,30));
                worker.onmessage({data:{points:strong}});
                const value=reading();
                const timing=document.querySelector('#leg-timing');
                if(!timing.textContent.includes('callback'))throw Error('missing clock');
                const moved=structuredClone(weak);
                moved[25].x+=.15;
                update(moved);
                if(reading())throw Error('old angle remained visible after motion');
                update(null);
                const lost=reading();
                toggle.checked=false;
                toggle.dispatchEvent(new Event('change'));
                return [value.includes('90'),lost,runs,closed];
            }""")
            self.assertEqual(result, [True, '', 2, 1])

    def test_two_phone_data_channel(self):
        with self.open_app() as page:
            result = page.evaluate("""async () => {
                const {PhoneLink,showQR}=await import('/src/paired/link.mjs');
                let received;
                const a=new PhoneLink(()=>{},()=>{});
                const b=new PhoneLink(data=>received=data,()=>{});
                try {
                    const code=await a.signal('');
                    const canvas=document.createElement('canvas');
                    await showQR(canvas,code);
                    await a.signal(await b.signal(code));
                    for(let i=0;i<100 && !received;i++){
                        a.send({kind:'ping',t:42});
                        await new Promise(resolve=>setTimeout(resolve,100));
                    }
                    return [canvas.width>300,received?.t,a.pc.getSenders().length];
                } finally {a.close();b.close();}
            }""")
            self.assertEqual(result, [True, 42, 0])

    def test_export_decodes_with_video_and_joint_labels(self):
        with self.open_app() as page:
            result = page.evaluate("""async () => {
              const {annotatedVideo} = await import('/src/sessions/annotated-export.mjs');
              const canvas = document.createElement('canvas');
              canvas.width = 400; canvas.height = 400;
              const ctx = canvas.getContext('2d');
              const stream = canvas.captureStream(20);
              const rec = new MediaRecorder(stream, {mimeType:'video/webm'});
              const chunks = [];
              rec.ondataavailable = event => chunks.push(event.data);
              const done = new Promise(resolve => rec.onstop = resolve);
              ctx.fillStyle = 'rgb(10,20,160)'; ctx.fillRect(0,0,400,400);
              rec.start();
              const landmarks = Array(33).fill(null);
              landmarks[23]=[.5,.2,0,1]; landmarks[25]=[.5,.5,0,1]; landmarks[27]=[.8,.5,0,1];
              const frames = [];
              for (let i=0;i<18;i++) {
                ctx.fillStyle = 'rgb(10,20,160)';
                ctx.fillRect(0,0,400,400);
                ctx.fillStyle="white"; ctx.fillRect(i,120,12,12);
                frames.push({timeMs:i*60,landmarks,angles:{leftKnee:90},reps:2});
                await new Promise(resolve => setTimeout(resolve,60));
              }
              rec.stop(); await done;
              stream.getTracks().forEach(t=>t.stop());
              const out = await annotatedVideo({frames},new Blob(chunks,{type:rec.mimeType}),
                new AbortController().signal,()=>{});
              const video = document.createElement('video');
              video.muted=true; video.src=URL.createObjectURL(out);
              await video.play();
              await new Promise(resolve=>setTimeout(resolve,200));
              ctx.drawImage(video,0,0);
              video.pause(); URL.revokeObjectURL(video.src);
              const pixels = ctx.getImageData(140,185,48,30).data;
              return [ctx.getImageData(30,350,1,1).data[2],
                pixels.filter((v,i)=>i%4===1 && v>150).length,video.videoWidth];
            }""")
            self.assertGreater(result[0], 110)
            self.assertGreater(result[1], 8)
            self.assertEqual(result[2], 400)


    def install_observation_fixture(self, page, stale_ms=10000):
        page.evaluate('''async staleMs => {
          const { GuidedRomController } = await import('./src/ui/guided-rom.mjs');
          window.guidedFixture = new GuidedRomController({document, staleAfterMs: staleMs});
          window.guidedObservation = {live:true, usable:true, exerciseId:'squat',
            angles:{leftKnee:120}, landmarks:Array.from({length:33},()=>({x:.5,y:.5,visibility:.95,presence:.95})),
            repCount:2, framing:{status:'optimal'}};
          guidedFixture.update(guidedObservation);
        }''', stale_ms)

    def test_start_action_and_movement_are_discoverable_at_phone_sizes(self):
        for width, height in ((320, 640), (390, 844), (768, 1024), (1440, 900)):
            with self.subTest(width=width), self.open_app(width, height) as page:
                start = page.get_by_role('button', name='Start ROM session')
                expect(start).to_be_visible()
                box = start.bounding_box()
                self.assertLessEqual(box['y'] + box['height'], height, 'primary action below initial viewport')
                expect(page.locator('#analysis-mode')).to_be_visible()
                expect(page.locator('.advanced-controls')).not_to_have_attribute('open', '')
                expect(page.locator('#guided-current')).to_have_text('—')
                if width <= 900:
                    strip = page.locator('.camera-angle-strip').bounding_box()
                    stage = page.locator('#video-stage').bounding_box()
                    self.assertLessEqual(strip['y'] - (stage['y'] + stage['height']), 12)
                # Anatomy stays available without pushing expert controls ahead of the camera.
                stage = page.locator('#video-stage').bounding_box()
                controls = page.locator('.stage-controls').bounding_box()
                self.assertLessEqual(stage['y'] - (controls['y'] + controls['height']), 2)
                expect(page.locator('#anatomy-tools')).to_be_visible()
                self.assertFalse(page.locator('#anatomy-tools').evaluate('el => el.open'))
                self.assertEqual(page.evaluate('document.documentElement.scrollWidth > innerWidth'), False)

    def test_anatomy_navigation_opens_existing_authorized_controls(self):
        with self.open_app() as page:
            page.locator('#module-nav-anatomy').click()
            self.assertTrue(page.locator('#anatomy-tools').evaluate('el => el.open'))
            expect(page.locator('#anatomy-dev-body')).to_be_visible()
            expect(page.get_by_role('button', name='Open Study', exact=True)).to_be_visible()

    def test_target_current_and_occlusion_states_are_readable(self):
        with self.open_app() as page:
            self.install_observation_fixture(page)
            expect(page.locator('#guided-current')).to_have_text('60')
            expect(page.locator('#guided-target')).to_have_value('')
            target = page.get_by_label('Your practice target', exact=True)
            target.fill('60')
            expect(page.locator('#guided-progress-text')).to_have_text('Practice target reached')
            expect(page.locator('#guided-progress')).to_have_attribute('aria-valuenow', '60')
            expect(page.locator('#guided-camera-angle')).to_have_text('60°')
            page.evaluate('guidedFixture.update({...guidedObservation, held:true, angles:{leftKnee:20}})')
            expect(page.locator('#guided-current')).to_have_text('—')
            expect(page.locator('#guided-status')).to_have_text('Tracking paused')
            expect(page.locator('#guided-progress')).not_to_have_attribute('aria-valuenow', '60')
            expect(page.locator('#guided-best')).to_have_text('60°')
            expect(page.locator('#guided-camera-angle')).to_have_text('—')
            expect(page.locator('#guided-cue')).to_contain_text('paused')

    def test_fresh_observations_expire_without_new_camera_frames(self):
        with self.open_app() as page:
            self.install_observation_fixture(page, stale_ms=150)
            expect(page.locator('#guided-current')).to_have_text('60')
            expect(page.locator('#guided-current')).to_have_text('—', timeout=1000)
            expect(page.locator('#guided-status')).to_have_text('Tracking paused')

    def test_disclosure_controls_and_target_are_keyboard_accessible(self):
        with self.open_app(320, 640) as page:
            summary = page.locator('.advanced-controls > summary')
            summary.focus()
            page.keyboard.press('Enter')
            expect(page.locator('#precision-mode')).to_be_visible()
            expect(page.locator('#precision-mode')).to_have_value('maximum')
            target = page.locator('#guided-target')
            target.focus()
            expect(target).to_be_focused()
            self.assertTrue(target.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'"))
            page.keyboard.type('80')
            expect(target).to_have_value('80')
            page.keyboard.press('Tab')
            expect(page.locator('#guided-side')).to_be_focused()
            page.locator('.advanced-telemetry > summary').focus()
            page.keyboard.press('Enter')
            expect(page.locator('#angle-list')).to_be_visible()

    def test_denied_camera_keeps_session_retryable(self):
        with self.open_app() as page:
            page.get_by_role('button', name='Start ROM session').click()
            expect(page.locator('#app-message')).to_contain_text('camera', ignore_case=True)
            expect(page.get_by_role('button', name='Start ROM session')).to_be_enabled()
            expect(page.locator('#guided-current')).to_have_text('—')
            expect(page.locator('#record-button')).to_be_disabled()

    def test_polling_browser_draws_pose_in_same_animation_frame(self):
        self.run_synthetic_session(polling=True)

    def test_full_app_with_synthetic_stream_and_stub_estimator(self):
        self.run_synthetic_session(polling=False)

    def install_synthetic_camera(self, page):
        # Both estimators must stay local in this synthetic camera fixture.
        page.route('**/src/tracking/recovery-worker.mjs', lambda route: route.fulfill(
            content_type='application/javascript',
            body='self.onmessage=({data})=>{data.frame?.close();self.postMessage(data.init?{ready:true}:{points:null});};'))
        expect(page.locator('#analysis-mode')).to_have_value('free')
        page.locator('#analysis-mode').select_option('squat')
        page.evaluate('''async () => {
          const { MediaPipeRunner } = await import('./src/tracking/mediapipe-runner.mjs');
          const { generateSquatSequence } = await import('./bench/synthetic-pose.mjs');
          const sample = generateSquatSequence({reps:1,seed:3}).frames[81];
          window.syntheticPoseMode = 'valid';
          window.syntheticPoseCalls = 0;
          MediaPipeRunner.prototype.initialize = async function(model) {
            this.activeModel = model; this.activeDelegate = 'CPU'; this.isInitializing = false;
            this.landmarker = {close(){}};
            return {success:true,model,delegate:'CPU'};
          };
          MediaPipeRunner.prototype.detectForVideo = function() {
            syntheticPoseCalls++;
            const hide = (p,i) => ({...p,
              visibility: syntheticPoseMode === 'occluded' && [23,24,25,26,27,28].includes(i) ? 0 : p.visibility,
              presence: syntheticPoseMode === 'occluded' && [23,24,25,26,27,28].includes(i) ? 0 : p.presence});
            return {landmarks:sample.landmarks.map(hide),worldLandmarks:sample.worldLandmarks.map(hide)};
          };
          const canvas = document.createElement('canvas'); canvas.width=1280; canvas.height=720;
          const ctx=canvas.getContext('2d'); let tick=0;
          const draw=()=>{for(let x=0;x<1280;x+=32){ctx.fillStyle=(x/32)%2?'#bebebe':'#3c3c3c';ctx.fillRect(x,0,32,720);}
            ctx.fillStyle=++tick%2?'#808080':'#909090';ctx.fillRect(0,0,3,3);};
          draw(); window.syntheticDrawTimer=setInterval(draw,33);
          window.syntheticCamera=canvas; window.syntheticStream=canvas.captureStream(30);
          navigator.mediaDevices.getUserMedia=async()=>syntheticStream;
        }''')

    def test_live_knee_angle_always_has_its_range(self):
        """The range was tested for squats on the Full model only. Everything else must say so."""
        for model, exercise, short, long in (
            ('full', 'squat', '\u00b135\u00b0', '\u00b135\u00b0'),
            ('heavy', 'squat', '\u00b1?', 'Range unknown'),
            ('full', 'free', '\u00b1?', 'Range unknown'),
        ):
            for width, height in ((390, 844), (1440, 900)):
                with self.subTest(model=model, exercise=exercise, width=width), self.open_app(width, height) as page:
                    self.install_synthetic_camera(page)
                    page.evaluate("""() => {
                      window.canvasLabels = [];
                      const fillText = CanvasRenderingContext2D.prototype.fillText;
                      CanvasRenderingContext2D.prototype.fillText = function(text, ...rest) {
                        if (this.canvas.id === 'pose-canvas') canvasLabels.push(String(text));
                        return fillText.call(this, text, ...rest);
                      };
                    }""")
                    page.locator('#analysis-mode').select_option(exercise)
                    page.locator('.advanced-controls').evaluate('el => { el.open = true; }')
                    page.locator('#model-choice').select_option(model)
                    page.get_by_role('button', name='Start ROM session').click()
                    expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=10000)
                    expect(page.locator('#guided-range')).to_have_text(long)
                    expect(page.locator('#guided-camera-range')).to_have_text(long)
                    expect(page.locator('#guided-best-label')).to_have_text(f'Best observed angle ({short})')
                    expect(page.locator('#guided-range-note')).to_be_visible()
                    page.locator('.advanced-telemetry').evaluate('el => { el.open = true; }')
                    rows = page.locator('#angle-list .angle-row')
                    knees = rows.filter(has_text='KNEE').filter(has_text='\u00b0')
                    self.assertGreater(knees.count(), 0)
                    for text in knees.all_inner_texts():
                        self.assertIn(short, text)
                    for text in rows.filter(has_not_text='KNEE').all_inner_texts():
                        self.assertNotIn('\u00b1', text)
                    page.wait_for_function("short => canvasLabels.some(text => text.endsWith('\u00b0 ' + short))", arg=short)
                    self.assertFalse(page.evaluate('document.documentElement.scrollWidth > innerWidth'))
                    shots = os.environ.get('KINELAB_SHOTS')
                    if shots:
                        page.screenshot(path=f'{shots}/{model}-{exercise}-{width}.png', full_page=True)
                    page.locator('#stop-button').click()
                    for selector in ('#guided-range', '#guided-camera-range', '#angle-list .knee-range'):
                        for node in page.locator(selector).all():
                            expect(node).to_have_text('')

    def test_angle_labels_are_never_cut_by_the_zoomed_camera_picture(self):
        """Auto framing and preview zoom crop the canvas. A label that loses a digit is a wrong reading."""
        shots = os.environ.get('KINELAB_SHOTS')
        for width, height in ((344, 882), (360, 800), (412, 915), (1440, 900)):
            with self.open_app(width, height) as page:
                self.install_synthetic_camera(page)
                page.evaluate("""async () => {
                  // A deep squat far from the camera: the whole body is seen, so auto framing enlarges the picture.
                  const { MediaPipeRunner } = await import('./src/tracking/mediapipe-runner.mjs');
                  const { generateSquatSequence } = await import('./bench/synthetic-pose.mjs');
                  const { landmarks, worldLandmarks } = generateSquatSequence({reps: 1, seed: 3, maxFlexDeg: 115}).frames[81];
                  const small = landmarks.map(p => ({...p, x: .5 + (p.x - .5) * .45, y: .5 + (p.y - .5) * .45}));
                  MediaPipeRunner.prototype.detectForVideo = () => ({landmarks: small.map(p => ({...p})), worldLandmarks: worldLandmarks.map(p => ({...p}))});
                  navigator.mediaDevices.getUserMedia = async () => syntheticCamera.captureStream(30);
                  const proto = CanvasRenderingContext2D.prototype, {clearRect, roundRect, fillText} = proto;
                  const pose = context => context.canvas.id === 'pose-canvas';
                  let box;
                  window.drawn = [];
                  proto.clearRect = function(...args) { if (pose(this)) drawn = []; return clearRect.apply(this, args); };
                  proto.roundRect = function(...args) { if (pose(this)) box = args; return roundRect.apply(this, args); };
                  proto.fillText = function(text, ...rest) {
                    if (pose(this) && text.includes('\u00b0')) drawn.push({text, box});
                    return fillText.call(this, text, ...rest);
                  };
                  const layer = document.querySelector('#follow-layer'), stage = document.querySelector('#video-stage');
                  window.labelsOnScreen = () => {
                    const canvas = document.querySelector('#pose-canvas'), r = canvas.getBoundingClientRect(), s = stage.getBoundingClientRect();
                    const fit = Math.min(r.width / canvas.width, r.height / canvas.height);
                    const left = r.left + (r.width - fit * canvas.width) / 2, top = r.top + (r.height - fit * canvas.height) / 2;
                    return drawn.map(({text, box: [x, y, w, h]}) => ({text, left: left + x * fit - s.left, right: s.right - left - (x + w) * fit,
                      top: top + y * fit - s.top, bottom: s.bottom - top - (y + h) * fit, width: w * fit, height: h * fit}));
                  };
                  window.settled = scale => {
                    const m = new DOMMatrix(getComputedStyle(layer).transform);
                    return Math.abs(m.a - scale) < .001 && !layer.getAnimations().length;
                  };
                }""")
                page.locator('.advanced-controls').evaluate('el => { el.open = true; }')
                page.locator('#model-choice').select_option('full')
                for mirroring in ('off', 'on'):
                    page.evaluate("""value => {
                      document.querySelector('#open-settings').click();
                      const control = document.querySelector('#cfg-camera-mirror');
                      control.value = value; control.dispatchEvent(new Event('change', {bubbles: true}));
                      document.querySelector('#close-settings').click();
                    }""", mirroring)
                    page.get_by_role('button', name='Start ROM session').click()
                    expect(page.locator('#guided-range')).to_have_text('\u00b135\u00b0', timeout=10000)
                    self.assertEqual(page.locator('#camera-video').evaluate('el => el.style.transform'),
                                     'scaleX(-1)' if mirroring == 'on' else 'none')
                    for action, scale in (('auto', 1.12), ('wide', 1), ('in', 3)):
                        button = page.locator(f'[data-zoom="{action}"]')
                        for _ in range(10):
                            button.evaluate('el => el.click()')
                            if action != 'in' or button.is_disabled():
                                break
                        page.wait_for_function('scale => settled(scale)', arg=scale, timeout=5000)
                        for size in ('compact', 'large', 'xl'):
                            page.locator('#angle-size').select_option(size)
                            page.evaluate('() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))')
                            # On a loaded machine the made-up pose can expire for a frame; read a frame that has labels.
                            labels = page.wait_for_function('() => drawn.length && labelsOnScreen()', timeout=5000).json_value()
                            name = f'{width}-{mirroring}-{scale}-{size}'
                            if shots:
                                page.locator('#video-stage').screenshot(path=f'{shots}/{name}.png')
                            with self.subTest(name):
                                if scale < 3:
                                    self.assertTrue([label for label in labels if label['text'].endswith('\u00b0 \u00b135\u00b0')], labels)
                                for label in labels:
                                    self.assertGreaterEqual(min(label[side] for side in ('left', 'right', 'top', 'bottom')), 0, label)
                                for i, a in enumerate(labels):
                                    for b in labels[:i]:
                                        self.assertTrue(abs(a['top'] - b['top']) >= a['height'] - .01 or a['left'] >= b['left'] + b['width'] - .01
                                                        or b['left'] >= a['left'] + a['width'] - .01, (a, b))
                    page.locator('#stop-button').click()
                    expect(page.get_by_role('button', name='Start ROM session')).to_be_enabled()

    def test_default_model_is_full_on_phones_and_computers(self):
        """With no setting changed, a side-on squat must show the tested range. A model the user chose is kept."""
        android = 'Mozilla/5.0 (Linux; Android 14; SM-S928U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
        for user_agent, chosen, model, shown in ((android, None, 'FULL', '±35°'), (None, None, 'FULL', '±35°'), (None, 'heavy', 'HEAVY', 'Range unknown')):
            context = self.browser.new_context(user_agent=user_agent, viewport={'width': 412, 'height': 915}, service_workers='block')
            try:
                context.route('**/*', lambda route: route.continue_() if route.request.url.startswith(self.origin + '/') else route.abort())
                page = context.new_page()
                page.goto(self.origin + '/', wait_until='networkidle')
                self.install_synthetic_camera(page)
                page.locator('#analysis-mode').select_option('squat')
                if chosen:
                    page.locator('.advanced-controls').evaluate('el => { el.open = true; }')
                    page.locator('#model-choice').select_option(chosen)
                page.get_by_role('button', name='Start ROM session').click()
                expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=10000)
                expect(page.locator('#model-name')).to_have_text(model)
                expect(page.locator('#guided-range')).to_have_text(shown)
            finally:
                context.close()

    def test_start_error_and_live_messages_are_on_a_phone_screen(self):
        with self.open_app(412, 915) as page:
            on_screen = """() => { const r = document.querySelector('#app-message').getBoundingClientRect();
              return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }"""
            page.evaluate("() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; }")
            page.get_by_role('button', name='Start ROM session').click()
            expect(page.locator('#app-message')).to_contain_text('Camera permission denied')
            page.wait_for_function(on_screen, timeout=3000)
            self.install_synthetic_camera(page)
            page.get_by_role('button', name='Start ROM session').click()
            expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=10000)
            page.wait_for_function(on_screen, timeout=3000)

    def test_live_angle_range_and_controls_share_one_screen(self):
        """The angle is never shown without its range beside it, and Stop and Record never scroll away."""
        for width, height in ((320, 640), (390, 844), (844, 390), (932, 430), (820, 1180), (1440, 900)):
            with self.subTest(width=width, height=height), self.open_app(width, height) as page:
                page.emulate_media(reduced_motion='reduce')
                self.install_synthetic_camera(page)
                page.locator('#analysis-mode').select_option('squat')
                page.get_by_role('button', name='Start ROM session').click()
                expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=10000)
                strip = page.locator('#camera-readout').is_visible()
                self.assertEqual(strip, width <= 900 or height <= 500)
                self.assertNotEqual(strip, page.locator('#guided-progress').is_visible())
                figure, spread = ('#guided-camera-angle', '#guided-camera-range') if strip else ('.angle-figure', '#guided-range')
                for exercise, shown in (('squat', '±35°'), ('sit_to_stand', 'Range unknown')):
                    page.locator('#analysis-mode').evaluate(
                        "(el, value) => { el.value = value; el.dispatchEvent(new Event('change', {bubbles: true})); }", exercise)
                    expect(page.locator(spread)).to_have_text(shown, timeout=5000)
                    expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=5000)
                    for size in ('compact', 'large', 'xl'):
                        page.locator('#angle-size').evaluate(
                            "(el, value) => { el.value = value; el.dispatchEvent(new Event('change', {bubbles: true})); }", size)
                        with self.subTest(width=width, height=height, exercise=exercise, size=size):
                            layout = page.evaluate("""([figure, spread]) => {
                              const box = q => { const el = document.querySelector(q), r = el.getBoundingClientRect();
                                return {left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, font:parseFloat(getComputedStyle(el).fontSize)}; };
                              return {figure:box(figure), spread:box(spread), stop:box('#stop-button'), record:box('#record-button'),
                                live:box('#capture-label'), stage:box('#video-stage'), strip:box('#camera-readout'),
                                scroll:document.documentElement.scrollWidth, screen:[innerWidth, innerHeight]};
                            }""", [figure, spread])
                            for name in ('figure', 'spread', 'stop', 'record', 'live'):
                                box = layout[name]
                                self.assertTrue(box['width'] > 0 and box['left'] >= 0 and box['top'] >= 0
                                                and box['right'] <= width and box['bottom'] <= height, (name, layout))
                            number, spread_box = layout['figure'], layout['spread']
                            if strip:
                                self.assertLess(spread_box['top'], number['bottom'], layout)
                                self.assertLess(spread_box['left'] - number['right'], 32, layout)
                                dock = layout['stop']['top'] if height > 500 else height
                                self.assertLessEqual(max(number['bottom'], spread_box['bottom']), dock, layout)
                            else:
                                self.assertLess(spread_box['top'] - number['bottom'], 16, layout)
                            self.assertGreaterEqual(spread_box['font'], number['font'] * .45 if shown == '±35°' else 14, layout)
                            self.assertLessEqual(layout['scroll'], width, layout)
                            if strip and height > 500:
                                self.assertAlmostEqual(layout['stage']['width'], layout['strip']['width'], delta=1)
                page.locator('#stop-button').click()
                expect(page.get_by_role('button', name='Start ROM session')).to_be_enabled()

    def test_camera_area_says_starting_blocked_and_ready(self):
        with self.open_app(412, 915) as page:
            stage, title = page.locator('#stage-empty'), page.locator('#stage-title')
            expect(stage).to_have_attribute('data-state', 'idle')
            page.evaluate("""() => { navigator.mediaDevices.getUserMedia = () => new Promise((_, reject) => { window.refuse = reject; }); }""")
            page.get_by_role('button', name='Start ROM session').click()
            expect(stage).to_have_attribute('data-state', 'starting')
            expect(title).to_have_text('Starting your camera')
            expect(page.locator('#stop-button')).to_be_visible()
            page.evaluate("() => refuse(new DOMException('no', 'NotAllowedError'))")
            expect(stage).to_have_attribute('data-state', 'error')
            expect(title).to_have_text('Camera access is blocked')
            expect(page.locator('#stage-caption')).to_contain_text('Enable camera access in browser settings')
            self.install_synthetic_camera(page)
            page.get_by_role('button', name='Start ROM session').click()
            expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=10000)
            expect(stage).to_be_hidden()
            page.locator('#stop-button').click()
            expect(stage).to_be_visible()
            expect(stage).to_have_attribute('data-state', 'idle')

    def test_sessions_panel_shows_only_what_exists(self):
        with self.open_app(412, 915) as page:
            page.locator('#open-recordings').click()
            expect(page.locator('#sessions-empty')).to_be_visible()
            for hidden in ('#play-pause-btn', '#replay-stage', '#compare-btn', '#session-select-top'):
                expect(page.locator(hidden)).to_be_hidden()
            expect(page.locator('#import-bundle-btn')).to_be_visible()
            self.install_synthetic_camera(page)
            page.evaluate('scrollTo(0, 0)')
            page.get_by_role('button', name='Start ROM session').click()
            expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=10000)
            page.locator('#record-button').click()
            page.wait_for_timeout(700)
            page.locator('#stop-button').click()
            expect(page.locator('#play-pause-btn')).to_be_visible(timeout=5000)
            expect(page.locator('#sessions-empty')).to_be_hidden()
            expect(page.locator('#compare-btn')).to_be_hidden()

    def test_a_recording_shown_after_stopping_marks_its_knee_angles(self):
        with self.open_app(412, 915) as page:
            self.install_synthetic_camera(page)
            page.get_by_role('button', name='Start ROM session').click()
            expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=10000)
            page.locator('#record-button').click()
            page.wait_for_timeout(700)
            page.evaluate("""() => {
              const fill = CanvasRenderingContext2D.prototype.fillText;
              window.replayLabels = [];
              CanvasRenderingContext2D.prototype.fillText = function(text, ...rest) {
                if (/^\\d+°/.test(text) && /^(700|bold) /.test(this.font)) replayLabels.push(text);
                return fill.call(this, text, ...rest);
              };
            }""")
            page.locator('#stop-button').click()
            page.wait_for_function("Number(document.querySelector('#timeline-scrubber').max) > 3")
            page.evaluate('() => { replayLabels.length = 0; }')
            page.locator('#timeline-scrubber').evaluate("el => { el.value = '3'; el.dispatchEvent(new Event('input', {bubbles: true})); }")
            page.wait_for_function('replayLabels.length > 0', timeout=5000)
            labels = page.evaluate('replayLabels')
            self.assertTrue([label for label in labels if label.endswith('° ±?')], labels)
            knees = page.locator('#angle-list .angle-row').filter(has_text='knee')
            for i in range(knees.count()):
                if '°' in knees.nth(i).locator('.angle-value').text_content():
                    expect(knees.nth(i).locator('.knee-range')).to_contain_text('±?')

    def test_rep_range_baseline_and_side_difference_are_marked_as_untested(self):
        with self.open_app(412, 915) as page:
            page.evaluate("""async () => {
              const { defaultSettingsManager } = await import('./src/settings/settings-manager.mjs');
              defaultSettingsManager.update({ exercise: { baseline: { standingKneeDeg: 175, standingHipDeg: 172 } } });
            }""")
            self.install_synthetic_camera(page)
            page.evaluate("""async () => {
              const { MediaPipeRunner } = await import('./src/tracking/mediapipe-runner.mjs');
              const { generateSquatSequence } = await import('./bench/synthetic-pose.mjs');
              const frames = generateSquatSequence({reps:4,seed:3}).frames, start = performance.now();
              MediaPipeRunner.prototype.detectForVideo = () => {
                const { landmarks, worldLandmarks } = frames[Math.floor((performance.now() - start) / 33.4) % frames.length];
                return { landmarks, worldLandmarks };
              };
            }""")
            page.get_by_role('button', name='Start ROM session').click()
            expect(page.locator('#rep-log-last')).to_contain_text(re.compile(r'Rep \d+ · ROM \d+° ±\? ·'), timeout=20000)
            expect(page.locator('#rep-log-summary')).to_contain_text(re.compile(r'Avg ROM \d+° ±\?'), timeout=20000)
            self.assertNotRegex(page.locator('#rep-log-summary').inner_text(), r'±\d')
            expect(page.locator('#baseline-deviation')).to_contain_text(re.compile(r'knee [+-]?[\d.]+° ±\? · hip [+-]?[\d.]+°$'))
            knee = page.locator('#symmetry-grid .sym-row').filter(has_text='Knee')
            expect(knee.locator('.sym-diff')).to_have_text(re.compile(r'^Δ[\d.]+° ±\?$'))
            expect(page.locator('#overall-sym-badge')).not_to_contain_text('±')

    def run_synthetic_session(self, polling):
        """Exercises app wiring, not the MediaPipe model or physical-camera accuracy."""
        with self.open_app(1440, 900) as page:
            self.install_synthetic_camera(page)
            if polling:
                page.evaluate('''async () => {
                  const video = document.querySelector('#camera-video');
                  Object.defineProperty(video, 'requestVideoFrameCallback', {value:undefined});
                  const { PerformanceMonitor } = await import('./src/tracking/performance-monitor.mjs');
                  const proto = PerformanceMonitor.prototype;
                  const record = proto.recordPipelineLatency;
                  window.paintGaps = [];
                  let tick = 0, inferred = -1;
                  const raf = window.requestAnimationFrame.bind(window);
                  const count = () => { tick++; raf(count); };
                  raf(count);
                  proto.recordPipelineLatency = function(stage, ms, clock) {
                    if (stage === 'landmarks') inferred = tick;
                    if (stage === 'overlay') paintGaps.push(tick - inferred);
                    return record.call(this, stage, ms, clock);
                  };
                }''')
            page.locator('#guided-target').fill('30')
            page.get_by_role('button', name='Start ROM session').click()
            expect(page.locator('#stop-button')).to_be_enabled()
            expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=10000)
            page.wait_for_function('syntheticPoseCalls > 3')
            knee = page.locator('#joint-locks tbody tr').first.locator('td').first
            expect(knee).to_have_attribute('data-lock', 'locked')
            expect(knee).to_contain_text('%')
            if polling:
                page.wait_for_function('paintGaps.length >= 3')
                self.assertEqual(page.evaluate('Math.max(...paintGaps)'), 0)
            self.assertNotEqual(page.locator('#guided-current').inner_text(), '—')
            self.assertGreater(float(page.locator('#guided-current').inner_text()), 30)
            expect(page.locator('#guided-progress-text')).to_have_text('Practice target reached')
            expect(page.locator('#precision-mode')).to_have_value('maximum')
            best = page.locator('#guided-best').inner_text()
            page.evaluate("window.syntheticPoseMode='occluded'")
            expect(page.locator('#guided-current')).to_have_text('—', timeout=2000)
            expect(page.locator('#guided-status')).to_have_text('Show knees and feet')
            expect(page.locator('#guided-camera-status')).to_have_text('Show knees and feet')
            expect(page.locator('#hud-state')).to_have_text('UPPER BODY')
            expect(knee).to_have_attribute('data-lock', 'hidden', timeout=2000)
            expect(knee).to_have_text('Hidden')
            expect(page.locator('#guided-camera-angle')).to_have_text('—')
            expect(page.locator('#guided-best')).to_have_text(best)
            self.assertIsNone(page.locator('#guided-progress').get_attribute('aria-valuenow'))
            page.evaluate("window.syntheticPoseMode='valid'")
            expect(knee).to_have_attribute('data-lock', 'locked')
            expect(page.locator('#guided-status')).to_have_text('Live observed angle', timeout=5000)
            # A mobile camera can renegotiate dimensions without restarting the track.
            page.set_viewport_size({'width': 390, 'height': 844})
            for width, height in [(720, 1280), (1280, 720)]:
                page.evaluate('([w,h]) => { syntheticCamera.width=w; syntheticCamera.height=h; }', [width, height])
                page.wait_for_function('''([w,h]) => {
                  const video = document.querySelector('#camera-video');
                  return video.videoWidth === w && video.videoHeight === h;
                }''', arg=[width, height], timeout=5000)
                expect(page.locator('#pose-canvas')).to_have_attribute('width', str(width), timeout=2000)
                expect(page.locator('#pose-canvas')).to_have_attribute('height', str(height))
                self.assertEqual(page.locator('#video-stage').evaluate('el => el.style.aspectRatio'), f'{width} / {height}')
            page.locator('#stop-button').click()
            expect(page.get_by_role('button', name='Start ROM session')).to_be_enabled()
            expect(page.locator('#guided-current')).to_have_text('—')
            self.assertTrue(page.evaluate("syntheticStream.getTracks().every(t=>t.readyState==='ended')"))
            expect(knee).not_to_have_attribute('data-lock', 'locked')
            page.evaluate('clearInterval(syntheticDrawTimer)')


if __name__ == '__main__':
    unittest.main(verbosity=2)
