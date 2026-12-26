# Gate 2 report: how close the trackers come to a lab system

2026-12-25. The gate is decided on uncorrected numbers.

This is a practice tool for physical-therapy students. It does not diagnose, and nothing here qualifies it as a medical device.

## Result

| Half | Limit | Best result | Range | Verdict |
| --- | --- | --- | --- | --- |
| Live, in the app | under 10° | 9.4° | ±35.4° | **Passes, narrowly** |
| PC check | 5° or less | 9.09° (PBL, paper settings) | ±24.4° | **Not met. "Feedback only"** |

Each number is the mean absolute error of the deepest knee bend in a squat, filmed from 70°, for the worst knee and camera. 9 people, two squat trials each.

All trackers tried:

| Tracker | Error | Bias | Range | Verdict |
| --- | --- | --- | --- | --- |
| Live engine (MediaPipe Full) | 9.4° | +6.0° | ±35.4° | Passes |
| PBL, paper settings | 9.09° | -9.0° | ±24.4° | Feedback only |
| PBL, demo settings | 10.04° | -10.0° | ±28.7° | Fails (the owner's decision; the protocol had no rule above 10°) |
| RTMPose, 2D angle | 15.9° | +15.8° | ±36.3° | Fails |
| Live engine with the Heavy model (tested after the gate) | 13.7° | +13.7° | ±25.6° | Fails the live limit |

A negative bias reads the knee as more bent than the lab does.

## What it means

- **The average is acceptable; one person's number is not reliable.** The live range says a single person's value, averaged over their squats, could be about 35° off. The range is this wide partly because only 9 people were tested.
- **No PC check is good enough to act as the reference for the live engine.** The most accurate one is about as far off as the live engine in its worst view.
- **The worst knee depends on the tracker.** For the live engine it is the left knee from `Cam4`. For PBL it is the left knee from `Cam0`.

## Recommendation, for the owner to decide

1. Show no live knee angle without its range beside it.
2. Do not use a PC check to correct or grade a student. Use it for feedback at most, and only PBL at the paper's settings.
3. Do not use the correction.
4. Keep every other number hidden: 45° views, sit-to-stands, RTMPose and PBL's demo settings.

`src/detective/knowledge/trust-data.json` holds these rules and all 36 rows. Since 2026-12-25 the app reads the live squat range from it, by the owner's decision (see below).

**Correction to this report.** An earlier version said that no student would see a change until the owner decided. That left out that the app was already showing live knee angles, without any range.

## The Heavy model

Tested on 2026-12-25 on the same 36 clips, after the gate was decided. The headline is still Full, and the gate does not change.

**It fails: 13.7° for the worst knee, against a limit of 10°.** It read the knee nearer the camera as too straight, by 8° and 14° on average for the two cameras. It rarely gave an angle for the far knee through a whole squat (13% and 22% of the reps, against 97% and 99% with Full). Heavy therefore keeps "Range unknown" in the app.

Nine people and one run are too few to call Full the better model in general. But Full passed on these clips, and Heavy did not.

## What was not tested

- A true side view against OpenCap. On REHAB24-6, with its different knee definition, the live engine was 5.7° off for the near knee, and it rarely saw the far one.
- A front view. The knee path, which the squat case is built on, is a front-view measure and has no accuracy result.
- Hip, ankle and trunk angles.
- A hand-held phone, everyday clothes, or people with pain or an injury. The clips come from a motion lab with fixed phones and markers on the legs.
- Whether a second run gives the same numbers on these clips. For the live engine, one REHAB24-6 clip was run twice and every number was identical.
- The PC checks on the other 108 clips (45° views and sit-to-stands).

## Correction for the live engine (task 2.8)

**It does not carry over, so it is not used.** One straight line was fitted on 28 squat clips of another dataset (REHAB24-6, 9 people) and takes about 9.6° off the deepest bend.

| Tested on | Worst error before | Worst error after | Rows that got worse |
| --- | --- | --- | --- |
| REHAB24-6, people left out of the fit | 11.9° | 6.9° | 0 of 3 |
| OpenCap, the gate clips | 9.4° | **14.0°** | **3 of 4** |

It passed the rule that was fixed in advance, which only looks at the first row of this table. On the second it would have taken the live engine over its 10° limit. The two datasets do not define the knee angle the same way, and that may be part of the reason.

The correction is therefore marked `held` in `trust-data.json`, without the line, so nothing can apply it by accident. That status was added after the result was known, and the owner can undo it.

## What students see

The owner decided on 2026-12-25 that students see the live knee angle, always with its range.

- **Squats on the Full model with the Auto angle setting, seen from nearly side-on:** `±35°`, the worst range of the 70° views, with a sentence saying where it comes from.
- **Everything else:** `±?` or "Range unknown". This includes every other movement, turning more than 35° away from side-on, and the Heavy model.
- **Which model starts:** phones and tablets start on Full, so a side-on squat shows `±35°` with default settings. Computers start on Heavy and show "Range unknown". The owner decided this on 2026-12-25. In the first release with the range (`8a6fba8`), phones also started on Heavy.
- PC-check, RTMPose and correction numbers stay hidden.
- Replays mark every knee angle `±?` on the picture and in the angle list, because a recording does not store the view and settings it was made with. Session results, charts and exports do not show a range yet. Live rep range of motion, change from the standing baseline and the left-right difference are knee differences that were not tested, so they show `±?`. In the releases of 2026-12-25 (`8a6fba8`, `6928309`) they showed nothing.

## Open for the owner

- Whether the correction stays held.
- Whether PBL also runs on the other 108 clips. It would not change this gate.
- Whether computers should start on Full, as phones do. Recommended: yes.
- The phone check, the screen choice, and any deletions on the PC.

Deploying `main` is no longer open: `babcb6f` is live on `cam-tracker.onrender.com` since 2026-12-25, after the owner's explicit go ([record](../../../../docs/engineering/DEPLOYMENT_LEDGER.md#render-deployment-of-babcb6f-2026-12-25)).

Methods, every row and every check are in `LOG.md` (tasks 2.5 to 2.9). The rules and their changes are in `PROTOCOL.md`.
