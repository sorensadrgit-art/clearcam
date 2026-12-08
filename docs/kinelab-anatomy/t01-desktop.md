# T01: desktop physical-camera baseline

T01 remains open. Android Chrome is not required for T01 and has not been verified. Later device requirements are unchanged.

## Camera-free check

From the repository root, run `node tools/kinelab-anatomy-offline/L01-desktop/run-t01-preflight.mjs`. It uses synthetic data only. See the [operator checklist](../../tools/kinelab-anatomy-offline/L01-desktop/operator-checklist.md) for what counts as evidence. The check doesn't accept a physical baseline.

## Separately authorized physical run

With the subject's consent, the operator runs the following from a Git checkout that contains the checkpoint's stock reference:

```sh
python tools/kinelab-anatomy-offline/L01-desktop/serve_t01.py --repo . --bind 127.0.0.1 --port 4174
```

1. Open the printed loopback address in **standalone desktop Chrome**. No phone, private-network binding, TLS setup, public tunnel, or deployment is needed. A different free loopback port can be used if `4174` is occupied.
2. Select **Squat**, **Tracker Model Auto**, **Joint angles AUTO**, and **720p**. Confirm the intended physical camera. Read and accept the probe's consent notice, click **Start camera** manually, and grant permission for this origin. Keep the whole subject in frame and the tab visible and focused.
3. Use **Measure 15 s & stop** after the probe is ready. Confirm the Stop state and the OS camera indicator separately. Do not use session Record, upload media, or use replay as evidence. Keep any optional metrics download local; share only permitted aggregates for review.
4. Independently review same-side hip and knee coverage and continuity, rep/phase evidence, effective camera/model settings, and stage timing. Partial landmarks can count as usable rows without a same-side pair. Render callbacks are not displayed FPS, and the timings aren't sensor-to-screen measurements. Timing and successful cleanup do not establish representative motion coverage.

Free Tracking is diagnostic only. Stop the launcher after the run. Neither the launcher nor its receipt grants formal acceptance.
