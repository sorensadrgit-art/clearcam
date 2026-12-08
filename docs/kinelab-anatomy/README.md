# KineLab Anatomy review checkpoint

**Review branch only. Not a live Anatomy MVP, a release candidate, or a deployment.**

Stock reference: `4480b94da7a7dbcea053188f4d3674e4540b5989`.

## What this branch contains

- **T04–T21:** the reviewed local foundation and tests, including T21 revision R4. Anatomy is off by default. The app does not supply a live Anatomy renderer factory. Study is disabled, and the optional recording sidecar is not connected to Motion. Core biomechanics, session recorder/storage/replay files, and the ClearCam NVR are outside this change.
- **T01–T03:** a desktop baseline run kit, a synthetic receipt reviewer, asset-hold checks, and the [isolated PR0 SDK/manifest bench](../../tools/kinelab-anatomy-pr0/bench/anatomy-sdk-spike.md). PR0 checks are not production SDK, GPU, or egress clearance. The [PR0 manifest](../../tools/kinelab-anatomy-pr0/assets/anatomy/manifest.json) is empty: 23 asset candidates remain on hold, zero are admitted.
- **T22–T35:** reviewed offline test code and synthetic fixtures under [`tools/kinelab-anatomy-offline`](../../tools/kinelab-anatomy-offline). These cover the performance comparator and budget, articulated body overlay, fictional atlas and neuroanatomy schematic, Study/practical flow, optional replay and export boundaries, fake-camera lifecycle, and settings-only rollback. This directory is outside the app's publish root. The [T34 browser summary](t34-browser-summary.json) describes prior synthetic runs only. The T35 harness pins the settings snapshots and a public subset of the gate metadata; it cannot roll back a deployment.

## Reproduce the offline checks

From the repository root, using a fresh shell (Node `24.23.0` or `26.12.1`, Python 3):

```sh
node --unhandled-rejections=strict --test --test-isolation=none --test-concurrency=1 "apps/kinelab-motion/tests/*.test.mjs"
node --unhandled-rejections=strict --test --test-isolation=none --test-concurrency=1 "tools/kinelab-anatomy-pr0/tests/*.test.mjs"
node --unhandled-rejections=strict --test --test-isolation=none --test-concurrency=1 "tools/kinelab-anatomy-offline/**/*.test.mjs"
python -I -S -B -m unittest discover -s tools/kinelab-anatomy-pr0/tests -p "test_*.py"
python -I -S -B tools/kinelab-anatomy-offline/t02-holds/test_check_holds.py
node --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json
node --unhandled-rejections=strict --experimental-vm-modules tools/kinelab-anatomy-offline/L10-release-guard/rollback-witness.mjs --known-good-ref 4480b94da7a7dbcea053188f4d3674e4540b5989
```

Local checkpoint checks passed on both Node versions: **707 Motion tests, 18 PR0 tests, 147 offline tests, and 18 rollback checks** per version. The Python suites passed **5 PR0** and **3 asset-hold** tests. The frozen biomechanics JSON matched SHA-256 `145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e` on both Node versions. These commands don't require a camera, a model download, or participant data. They were not GitHub Actions runs.

## Gates before integration or release

- **T01 – open.** [Desktop operator procedure](t01-desktop.md). Standalone desktop Chrome with a physical camera is required; Android Chrome is not required **for T01 only**. Timing alone or a replay/fixture cannot qualify the baseline.
- **T02 – open.** Review source, license, exact source-to-output mapping, and output hashes before redistribution.
- **T03 – open.** Formal SDK/runtime, target-device, and egress checks are not complete. The isolated bench does not change Motion's production pose defaults.
- **T22–T35 – offline evidence only.** The live paired performance checks, approved assets, later target-device and assistive-technology reviews, and release rollback proof are still gated. The synthetic T30–T32 join maps a fixture-only key explicitly; it does not resolve production compatibility between `session_${Date.now()}` and the sidecar key grammar.
- **T36 – HOLD.** MVP stays disabled and the release is not authorized. See the [formal task-state snapshot](../../tools/kinelab-anatomy-offline/L10-release-guard/input/formal-ledger.json). `release_accepted` in that snapshot is separate from offline test or source review results.

No private receipts, participant measurements, unadmitted assets, credentials, or raw browser logs are included in this checkpoint.
