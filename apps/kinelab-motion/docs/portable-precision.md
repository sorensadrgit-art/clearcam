# Single-camera measurement and review

Open **Joint tracking and starting angles** below the camera. Hold still for a moment in even light. Each side calibrates separately when its three landmarks are visible. A starting angle describes the first stable pose. It does not establish a clinical neutral position. The percent is the minimum landmark confidence for the chain. It does not predict angle error.

The session-local reference needs at least eight observations spanning one second, no sampling gap over 250 ms, at most six degrees of variation, and stable estimated 3D segment lengths. Poor lighting suspends reference collection. The existing lighting controls continue testing exposure and enhancement. The reference clears on camera, movement and source changes or sustained absence. In Maximum mode a segment-length deviation over 45% excludes that joint until a plausible observation returns. These tolerances are engineering heuristics and need external validation.

**Recovering** indicates a brief gap of up to 250 ms. **Hidden** indicates missing landmarks. **Check** indicates an unreliable measurement. A visual hold does not create a measured angle. Camera pose association does not verify identity. Use one person per camera.

## Saved sessions

Open **Movement review** in a saved session. Each side uses currently measurable three-point chains at confidence 0.70 or higher. The report excludes rejected observations before smoothing and omits gaps afterwards. Range covers the middle 90% of samples, excluding extremes, and is withheld below ten observations. Speed uses the median absolute change per second over adjacent accepted samples. The paired summaries describe the recording and do not prescribe treatment.

Stop the live camera before choosing **Check saved video**. The browser downloads a MediaPipe pose model and processes local video up to five times per second. The report compares 2D angles projected from stored landmarks with the new pose within 50 ms. It shows median absolute disagreement per joint with at least three matches. Lite captures use Full for review. Other captures use Lite. For mixed or unknown sources the review might reuse the capture model. Review never overwrites recordings, measured ROM, or rep counts. Same-family model agreement cannot validate anatomical accuracy. The first model load needs network access.

## Interfaces

- JointLocks.update accepts source time in milliseconds, raw image and world landmarks, angles, swap state, lighting level and excluded keys. Each joint returns state, confidence, baseline, value and inconsistency flag.
- movementReport returns per-side sample count, trimmed angular span in degrees and median speed in degrees per second. movementDetail returns the corresponding exercise summary.
- reviewRecording accepts a session, video Blob, AbortSignal and progress callback. It returns the loaded model, sampled and matched counts, and per-joint absolute differences in degrees. No video leaves the browser.

