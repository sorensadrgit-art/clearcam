// Classic worker so MediaPipe's WASM loader can use importScripts.
let model;
self.onmessage = async ({data}) => {
  try {
    if (data.init) {
      const {CDN_BASE, MODEL_URLS, blockUsageLog} = await import('./mediapipe-runner.mjs');
      blockUsageLog(); // a worker has its own fetch
      const {FilesetResolver, PoseLandmarker} = await import(CDN_BASE + '/+esm');
      const files = await FilesetResolver.forVisionTasks(CDN_BASE + '/wasm');
      model = await PoseLandmarker.createFromOptions(files, {
        baseOptions:{modelAssetPath:MODEL_URLS[data.init], delegate:'CPU'},
        runningMode:'IMAGE', numPoses:1, minPoseDetectionConfidence:.55, minPosePresenceConfidence:.55,
      });
      // Pay the first WASM invocation cost before accepting a camera frame.
      model.detect(new OffscreenCanvas(256,256));
      self.postMessage({ready:true});
      return;
    }
    self.postMessage({points:model.detect(data.frame).landmarks[0] ?? null});
  } catch {
    self.postMessage({failed:true});
  } finally {
    data.frame?.close();
  }
};
