# T22 camera-free stock-output parity witness

Run from the repository root with Node 24.23.0 or 26.12.1:

```sh
node --unhandled-rejections=strict tools/kinelab-anatomy-offline/L04-budget/stock-output-parity.mjs
node --unhandled-rejections=strict --test --test-isolation=none --test-concurrency=1 "tools/kinelab-anatomy-offline/L04-budget/**/*.test.mjs"
```

The CLI runs the checked-in seeded clip recipe through the existing `generateSquatSequence` landmark generator, including two explicit no-pose frames. Both arms start with fresh state and independent copies of the same source. They use the stock `PoseFilter`, `WorldPoseFilter`, `KinematicBoneFilter`, `ViewOrientationEstimator`, `trackingStatus`, `computeFrameAngles` and `SquatExercise.update` with stock default tracking settings. The compared rep outputs are count, phase and status, not the UI rep log.

Both arms use `createAnatomyAppBridge` with in-memory handles. OFF does not acquire a sink. ON exercises the bridge/controller admission and teardown, and runs `solveBodyRig` on the admitted body observation through a synchronous sink. The sink counts frames with visible rig segments; it never paints or allocates a graphics context. This is the only optional work exercised.

The join uses the clip-scoped source-frame ID stamped before either pass; source time is checked against the fixed clip schedule, not used as a join key. `comparable` means exact angle (including nulls), tracking and rep output parity with full unique source coverage, at least one common usable measurement and a matched rep completion. Missing, duplicate, malformed or out-of-clip rows prevent a pass, as does an unexercised ON control. Confirmed output differences on known pairs report `mismatch` even when other rows are incomplete; absent that evidence, incomplete or vacuous pairs report `insufficient`. Each arm reports usable, lost, unusable and unknown against the full clip denominator. CLI exit 0 is reserved for `comparable`.

This is a bounded in-memory software check, separate from the [runtime timing and exposure comparator](paired-metrics/README.md). It does not run `app.mjs`, camera/media APIs, Pose inference, Head/Hand, a real renderer, or a device campaign. It establishes no latency, render FPS, heap, network/egress, or camera teardown result. `formalAcceptance` is false; T36 remains HOLD.
