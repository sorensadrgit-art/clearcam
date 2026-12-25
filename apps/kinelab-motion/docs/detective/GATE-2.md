# Gate 2 report: how close the trackers come to a lab system

Draft of 2026-12-25. The gate results are final. The correction (task 2.8) is not scored yet, and it cannot change them: the gate is decided on uncorrected numbers.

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

A negative bias reads the knee as more bent than the lab does.

## What it means

- **The average is acceptable; one person's number is not reliable.** The live range says a single person's value, averaged over their squats, could be about 35° off. The range is this wide partly because only 9 people were tested.
- **No PC check is good enough to act as the reference for the live engine.** The most accurate one is about as far off as the live engine in its worst view.
- **The worst knee depends on the tracker.** For the live engine it is the left knee from `Cam4`. For PBL it is the left knee from `Cam0`.

## Recommendation, for the owner to decide

1. Show no live knee angle without its range beside it.
2. Do not use a PC check to correct or grade a student. Use it for feedback at most, and only PBL at the paper's settings.
3. Keep every other number hidden: 45° views, sit-to-stands, RTMPose and PBL's demo settings.

`src/detective/knowledge/trust-data.json` holds these rules and all 36 rows. Nothing in the app reads it, so no student sees a change until the owner says so.

## What was not tested

- A true side view or a front view. The knee path, which the squat case is built on, is a front-view measure and has no accuracy result.
- Hip, ankle and trunk angles.
- A hand-held phone, everyday clothes, or people with pain or an injury. The clips come from a motion lab with fixed phones and markers on the legs.
- Whether a second run gives the same numbers on these clips.
- The PC checks on the other 108 clips (45° views and sit-to-stands).

## Correction for the live engine (task 2.8)

Not scored yet. The live engine is running on 28 squat clips of REHAB24-6. The rules were fixed before any error was computed and are in `PROTOCOL.md`. If the correction does not help on people it was not fitted on, it is not used.

## Open for the owner

- Whether any of these numbers are shown to students, and how.
- Whether PBL also runs on the other 108 clips. It would not change this gate.
- The phone check, the screen choice, and deploying `main`.

Methods, every row and every check are in `LOG.md` (tasks 2.5 to 2.9). The rules and their changes are in `PROTOCOL.md`.
