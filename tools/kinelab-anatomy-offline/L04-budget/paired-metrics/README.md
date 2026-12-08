# T22/T33 development timing

The actual Motion loop and optional Body surface have passive timing taps in the marked, loopback-only development entry. Nothing samples before a **Start timing sample** click, requests a second camera, or saves or transmits the results. **Finish timing sample** shows a local JSON receipt; an interrupted, invalid or capped window is not comparable. Stop of the timing sample does not stop Motion. Tab hide, camera retirement or Study interrupt a running window.

- An attempt is one stock Pose detect call, even on loss. Core usability here means non-lost tracking and at least one finite stock angle; it is **not** the T01 same-side hip/knee criterion. No angle values, landmarks, frame time origins or camera identifiers are included.
- Overlay rows are linked to the in-window attempt that supplied the target. The timing labels `capture`, `presentation` and `callback` are not interchangeable. A render callback is not a displayed frame. The preview does not observe display FPS or heap delta.
- Body requests are module/renderer acquisition starts, not necessarily network requests; allocation events count context acquisitions and backing-size changes. Draws count real new painting, not cached pixels. An enabled window includes the time the optional layer was requested; it does not promise uninterrupted eligibility or painting.
- Core settings or model/delegate changes invalidate a sample. Track/resource stop observations, build and core-settings hashes, and public case labels must come from a separate approved harness. Do not guess them or infer them from a hidden canvas, the version in a URL or a requested model. Keep `capture`, `presentation` and `callback` separate and reject inconsistent arms. No manual physical-camera collection is part of implementation verification.

`runtime-pair.mjs` takes one envelope per arm. Each envelope contains `trace` (the JSON from the preview), `pin` (`buildSha256`, `coreSettingsSha256`, `scenario`, `device`, `browser`, and `source`), `teardownAtMs` (relative to the sample start and at least its duration), and `teardown` (`cameraTracksOpened`, `cameraTracksEnded`, `anatomyLiveResourcesAfterStop`, `startAvailable`). `windowMetrics` is optional; unknown display/heap observations stay null. Use separate warmed, equally scoped OFF and ON windows with the same pinned configuration and source, then observe teardown. Source tags are `synthetic`, `pinned-replay`, or `operator-camera`; a tag is not a certification of the input.

```sh
node tools/kinelab-anatomy-offline/L04-budget/paired-metrics/compare-runtime-pair.mjs OFF.json ON.json
node --unhandled-rejections=strict --test "tools/kinelab-anatomy-offline/L04-budget/paired-metrics/*.test.mjs"
```

The adapter validates the browser trace before passing it to the pinned T22 comparator. That comparator reports labelled timing/coverage/exposure; it does not authenticate assertions, certify release thresholds, run the paired device campaign or qualify an Anatomy MVP. Keep any local receipts out of Git. The original concurrent p95/coverage and target display thresholds remain formal checks.
