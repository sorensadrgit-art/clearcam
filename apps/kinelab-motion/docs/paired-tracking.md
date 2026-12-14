# ClearCam experimental tracking

These live comparisons are separate from recorded angles, exercise feedback, ROM and rep counts. Do not use them for treatment decisions.

## Two cameras

1. Open the same HTTPS build on two trusted devices on one private Wi-Fi network. Keep both pages foregrounded. Start both cameras. Expand Two phones and wearable sensors.
2. Create an invitation on A. Scan it on B and scan B's answer on A. If QR detection is unavailable, copy each entire code privately and use Use pasted code on the receiving device. Codes contain network negotiation details. There is no relay. Isolated networks may prevent pairing.
3. Fix the cameras roughly 90 degrees apart, looking at a single person. Put a large measured box where movement will occur. Mark its faces using A's viewpoint. Enter identical dimensions in cm on each device. Capture the box separately on each device. Tap the requested physical corners in the unmirrored still, keeping A's labels even on B. Skip at most one invisible corner. Both views need three visible faces. A projective fit checks the taps. Remove the box without moving the cameras.
4. Select the same joint on both. Knee, trunk-relative hip and elbow show flexion. Shoulder shows elevation. A dash indicates insufficient evidence. Repeat calibration after a bump, zoom or camera change. Disconnect phones to end data sharing.

WebRTC carries synchronization messages, calibration and three normalized points for the selected joint. No audio or video track is added. The clock estimate rejects round trips over 100 ms. Frames must match within 50 ms and expire after 350 ms. Presentation or callback time can substitute for unavailable capture time. This is approximate synchronization. Fit residuals, ray separation and segment length checks cannot identify every calibration, lens distortion or subject mismatch.

## Optional wearable comparison

Use two separate Bluetooth LE devices advertising Nordic UART service 6e400001-b5a3-f393-e0a9-e50e24dcca9e. Each TX notification on 6e400003-b5a3-f393-e0a9-e50e24dcca9e must carry one ASCII signed pitch in degrees from -180 to 180. Generic watches and binary IMU packets require an adapter. Use a Web Bluetooth browser.

Align the sensor axes on the thigh and shin of the same leg. Connect each separately. Hold the starting pose, then choose Zero both. The reading is absolute change in relative pitch with wrap correction. It depends on mounting and movement plane. Arrival times must agree within 50 ms and be at most 200 ms old. Disconnecting resets zero.

## Independent label check

Download [COCO8-pose](https://github.com/ultralytics/assets/releases/download/v0.0.0/coco8-pose.zip), SHA-256 468e06839e06eaf317594386967d238af4bdfde670e33d9a2a287412b6a37de5, and unpack locally. From the engine directory run

    node tools/clearcam-validation/run.mjs /path/to/coco8-pose /path/to/node_modules/playwright /path/to/chrome report.json

The harness loads the app's MediaPipe Heavy model and evaluates all eight stills with CPU image inference. It compares pixel-space interior angles against the largest annotated person per image. All three reference points must be visible. Torso containment is a heuristic for person matching. Missing predictions remain in the denominator.

December 13 check yielded 11 of 26 angles (42.3%), MAE 5.50 degrees, signed bias +3.77 degrees and nearest-rank P95 absolute error 21.30 degrees. Only one of four eligible knees and one of four hips were measured. The sample is too small to estimate general performance. Independent labels do not guarantee model training-set separation.

Stereo regression uses synthetic projections. Before qualifying the feature, record synchronized multi-view trials with independently measured 3D angles and time-aligned sensor reference data. Include curtsy, Bulgarian and lateral lunges on both sides under occlusion and variable lighting. Report coverage, per-joint error, endpoint ROM error, tracking gaps and latency by device and participant. Physical phones, wearable hardware and clinical accuracy remain unverified.

## Extended label check on December 13

The [COCO 2017 validation mirror](https://huggingface.co/datasets/merve/coco) contains 316 images with exactly one annotated person and visible hips, knees and ankles on both sides. Selection uses only the annotations. This deliberately favors visible legs. It cannot establish performance during occlusion. The preparation script checks the label digest. Run from the engine directory with a new data folder outside the checkout.

    python tools/clearcam-validation/prepare_coco.py /data/coco316
    node tools/clearcam-validation/run.mjs /data/coco316 /path/to/node_modules/playwright /path/to/chrome heavy.json heavy

Repeat with full and lite as the last argument, changing the output path each time. The harness rejects incomplete sets. It evaluates still images without temporal filters or stereo. Errors below are absolute degrees for returned angles only. The common column uses the 1,146 matching image and joint pairs with readings from every model.

| Model | Measured of 2,327 | Mean | P95 | Common mean | Knees of 632 | Knee mean |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lite | 1,485 | 11.95 | 43.18 | 10.11 | 385 | 11.06 |
| Full | 1,500 | 10.51 | 35.03 | 9.16 | 388 | 9.49 |
| Heavy | 1,306 | 8.84 | 28.34 | 7.52 | 332 | 7.59 |

Heavy missed 1,021 eligible angles. The observation gate rejected 615 chains, pose detection missed 393 angles and 13 failed torso matching. Full returned the most measurements. Heavy had the lowest mean error on common observations. No live model selection or confidence thresholds were changed.
