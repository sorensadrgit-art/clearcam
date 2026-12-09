# T22 camera-free stock-output parity witness

Run from the repository root with Node 24.23.0 or 26.12.1:

```sh
node --unhandled-rejections=strict tools/kinelab-anatomy-offline/L04-budget/stock-output-parity.mjs
node --unhandled-rejections=strict --test --test-isolation=none --test-concurrency=1 "tools/kinelab-anatomy-offline/L04-budget/**/*.test.mjs"
```

The CLI runs the checked-in seeded clip recipe through the existing `generateSquatSequence` landmark generator, including two explicit no-pose frames. Both arms start with fresh state and independent copies of the same source. They use the stock `PoseFilter`, `WorldPoseFilter`, `KinematicBoneFilter`, `ViewOrientationEstimator`, `trackingStatus`, `computeFrameAngles` and `SquatExercise.update` with stock default tracking settings. The compared rep outputs are count, phase and status, not the UI rep log.

Both arms use `createAnatomyAppBridge` with in-memory handles. OFF does not acquire a sink. ON exercises the bridge/controller admission and teardown, and runs `solveBodyRig` on the admitted body observation through a synchronous sink. The sink counts frames with visible rig segments; it never paints or allocates a graphics context. This is the only optional work exercised.

Source-frame IDs are stamped before either pass. Source time is checked against the fixed schedule, not used as a join key. Each arm is validated in canonical source order, regardless of receipt order. Finite joint angles must be in `[0, 180]`, and squat status and phase must agree with stock output. The two explicit no-pose frames must report lost tracking and all-null angles; ordinary tracking loss can still carry joint angles.

Rep counts start at zero. Only a measured `down → ready` completion with a finite knee angle, non-lost tracking, and exactly one added rep earns credit. An unknown predecessor breaks that proof. Later rows can still be compared where their outputs are consistent with the gap; the gap itself never earns rep credit. A CLI receipt's `repCompletionFrames` lists validated transitions; `finalReps` is the last raw stock count, not proof on a failed run.

`comparable` requires exact parity on angles (including nulls), tracking, count, phase and status, full unique source coverage, a common usable measurement, **exactly two** matched rep completions, and both bridge controls. Missing, duplicate, invalid and out-of-clip rows prevent a pass. Confirmed differences on valid pairs report `mismatch` even when other rows are unknown; otherwise incomplete or vacuous pairs report `insufficient`. Each arm accounts for usable, lost, unusable and unknown frames against the full denominator. CLI exit 0 is reserved for `comparable`.

This is a bounded in-memory software check, separate from the [runtime timing and exposure comparator](paired-metrics/README.md). It does not run `app.mjs`, camera/media APIs, Pose inference, Head/Hand, a real renderer, or a device campaign. It establishes no latency, render FPS, heap, network/egress, or camera teardown result. `formalAcceptance` is false; T36 remains HOLD.
