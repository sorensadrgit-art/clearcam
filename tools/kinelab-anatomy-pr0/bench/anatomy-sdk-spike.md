# Anatomy Vision PR 0 — offline browser compatibility check

This bench lives in `tools/kinelab-anatomy-pr0/`, outside the `apps/kinelab-motion` static publish root. It does not start a server or camera, change the existing Pose SDK/model selection, load anatomy packs, or enable the optional feature. See [reference and fixture credits](../assets/anatomy/CREDITS.md).

## Run locally

From the repository root, with Python Playwright installed and standalone Chrome available:

```sh
export PYTHONDONTWRITEBYTECODE=1
node --test apps/kinelab-motion/tests/*.test.mjs
node --test tools/kinelab-anatomy-pr0/tests/*.test.mjs
python3 -X utf8 -m unittest discover -s tools/kinelab-anatomy-pr0/tests -p 'test_*.py'
python3 -X utf8 tools/kinelab-anatomy-pr0/bench/anatomy-sdk-spike.py \
  --chrome '<Chrome executable>' --cache '<existing private pinned-input cache>' \
  --out '<new JSON receipt path>'
```

Use `--mode cpu`, `--mode gpu`, or `--mode fallback` for an individual check. The runner only reads an existing cache; the `PINS` table specifies the required names, source URLs, and hashes. Missing or mismatched inputs stop the run before Chrome launches. WASM assets are read in memory from the verified npm archive bytes. The browser runs at an intercepted test origin with a local-only resource list and camera and microphone disabled. Do not copy third-party binaries, test photographs or adapted images into the repository.

## What passing means

- Face, Hand, and the Pose control share one lazy SDK/fileset lookup, run VIDEO-mode inference, return empty arrays on a blank image, and close. The positive Face check requires 478 landmarks, 52 blendshape scores and a finite 4×4 transform; the Hand check requires 21 image and 21 world landmarks and a handedness category. The receipt records check outcomes, not per-frame result data.
- CPU- and GPU-*requested* checks validate the API paths. CPU work inside a GPU-requested graph is possible; this is not a GPU residency or latency measurement.
- The fallback case gives the GPU constructor a canvas already bound to 2D. The bench classifies a real SDK `kGpuService` initialization error in JavaScript as `sdk_gpu_service`, then instantiates CPU tasks and repeats the checks. This is a controlled fault, not proof of target-device fallback behavior.
- The receipt reports bounded counts of denied SDK logging, unexpected fetches, blocked routes, CSP violations and warning/error events. It keeps only fixed error codes and allowlisted, fulfilled request paths; it never stores raw diagnostics, blocked URLs or hosts, or request payloads. A compatibility pass is not production network approval.

## Verify receipt identity

- `sources.firstPartyRoutes` and `sources.wasmRoutes` hash and count the exact in-memory bytes passed to the route fulfiller. `requestCounts` identifies which routes Chrome actually requested and the harness fulfilled. These paths are virtual, not production URLs.
- To check independently, append each first-party route to `tools/kinelab-anatomy-pr0` and compare `sha256sum` and `wc -c` of the file to the receipt. For a WASM route, compare the corresponding `package/wasm/` member bytes from the pinned `vision.bin` using an in-memory tar reader.
- `sources.runner` identifies a **pre-launch source snapshot** taken from the recorded repository-relative path. It is not a claim that Python executed from that snapshot. The receipt includes the actual launched Chrome version and installed Playwright version.

## Still gated

T01, T02 and T03 remain open: this is not a hardware run, rights clearance, or independent acceptance. Target-device performance and production egress remain unverified. `reset()` cancels unsettled runtime loads, not fulfilled values; callers still own task disposal and stale-render guards. No shipping or merge is implied.
