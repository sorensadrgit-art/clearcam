# KineLab / cam-tracker: project status and handover

**As of 2026-12-26, 9:20 AM EST.** Active work has paused here. This page says what the project is, what was done and why, what the tests showed, what is left, and what to do next. Times are US Eastern.

This is a practice tool for physical-therapy students. It is not a medical device and does not diagnose.

## At a glance

| | State |
| --- | --- |
| Live site | [cam-tracker.onrender.com](https://cam-tracker.onrender.com), on commit `1146f7d` since Dec 25, 10:01 PM |
| Automatic deploys | Off. Merging to `main` publishes nothing |
| Accuracy | In the squat test, the live knee angle was 9.4° off on average in its worst case. One person's reading could be about 35° off |
| Tested with a real camera and person | **Not yet.** This is the most important open item |
| Waiting for the owner | The real-camera check, then the redesign in [PR 160](https://github.com/sorensadrgit-art/clearcam/pull/160) |

## 1. What this project is

The repository holds two separate programs:

- **Clearcam**, the original project: software for security cameras. The work described here did not change it.
- **KineLab Motion**, in [`apps/kinelab-motion`](apps/kinelab-motion/README.md): the web app on the live site. The site's address is where the name "cam-tracker" comes from.

KineLab uses one phone camera or webcam to follow a person's movement. It draws a skeleton over the picture, shows joint angles, counts repetitions, gives short cues, and can record a session to replay later. Camera pictures are processed in the browser, and recordings stay there.

It is for physical-therapy students who want to see and practise judging movement such as squats. It should help them look more carefully, and be honest about how far its numbers can be trusted.

## 2. What was done, and why

### The tracking pipeline

1. The browser opens the camera.
2. Google's MediaPipe finds up to 33 body points in each picture it processes. It comes in three sizes: Lite, Full and Heavy.
3. Filters remove uncertain points and sudden jumps, and smooth the rest.
4. The app works out joint angles, then uses written rules to count repetitions and give cues.

**Why this design:** it needs no special equipment and no video upload.

### The accuracy test ("gate 2")

The app was showing knee angles that nobody had compared with a lab system. So trackers were scored on squat videos from the OpenCap lab dataset, which come with lab measurements of the same squats. The limits were set before scoring:

- **Live tracker:** under 10° average error.
- **PC check:** 5° or less. This is a slower program on a PC that could act as a reference for the live tracker.

**Why:** a number should not be shown to students without knowing how wrong it can be.

### The angle and its range

Every live knee angle now has its range beside it:

- **`±35°`** for a squat on the Full model, with the Auto angle setting, seen from nearly side-on. This is the only case the test supports.
- **`±?` or "Range unknown"** for everything else.

**Why:** the average error looks acceptable, but a single reading can be far off. An angle on its own would look more certain than it is.

The range is read from [`trust-data.json`](apps/kinelab-motion/src/detective/knowledge/trust-data.json), not typed into the app. Replays show `±?`. Session results, charts and exports do not show a range yet.

### Starting on the Full model

Phones and computers used to start on Heavy. Both now start on Full, so a side-on squat shows `±35°` without changing a setting. A model someone picked by hand is kept.

**Why:** Full passed the accuracy test. Heavy was tested later on the same videos and failed.

### Other fixes now live

- Angle labels are no longer cut off at the edge of the picture. `106°` could show as `06°`.
- A short camera pause no longer switches the app to a different model.
- Start errors, such as a refused camera, now appear on screen on phones.
- A usage log that MediaPipe tried to send to Google is now blocked in the browser.

### Removing the BodyParts3D anatomy files

The live site was serving 34 files from an anatomy pack: 32 bone and joint models, their credits and their data file. They were withdrawn on Dec 25.

**Why:** the live app could not display the models, showed no credit for them, and no licence reviewer or educator had approved them. The publisher says they are under the CC BY 4.0 licence, which allows sharing with credit. That is the publisher's statement, not a legal review.

**How:** deleting the files was not enough, because the host kept serving the old copies. Each old address now holds a short "Not available" note. **Keep those notes**, or the old files could come back. The models are kept unchanged in this public repository, with their credits.

### The live site now

`1146f7d` was checked again on Dec 26 at 9:20 AM:

- All 426 app files on the site match that commit, and all 34 old anatomy addresses return the note.
- With default settings, a phone and a computer both start on Full and show `±35°` for a side-on squat. This browser test uses a made-up camera and person.

## 3. Verified results

### Squat test against lab measurements

9 people, two squat trials each, two cameras 70° from the front: 36 clips. Each number is the average error (MAE) at the deepest knee bend, for the worst knee and camera. The range is how far off a single person's value could be.

| Tracker | Average error | Range | Limit | Result |
| --- | --- | --- | --- | --- |
| **Live, Full model** | **9.4°** | ±35.4° | under 10° | **Passes, narrowly** |
| Live, Heavy model | 13.7° | ±25.6° | under 10° | Fails |
| PBL, settings close to its paper | 9.09° | ±24.4° | 5° or less | Not met. "Feedback only" |
| PBL, demo settings | 10.04° | ±28.7° | 5° or less | Fails |
| RTMPose | 15.9° | ±36.3° | 5° or less | Fails |

PBL (Portable Biomechanics Laboratory) and RTMPose were the two PC checks. **No PC check is accurate enough to act as a reference for the live tracker.**

- PBL's paper settings barely helped. With 9 people, 9.09° and 10.04° are not measurably different.
- PBL's demo result was just over 10°, where the written rules had no verdict. The owner decided to count it as a fail.

### The correction (REHAB24-6)

A simple formula was fitted on 28 squat clips from a second dataset, REHAB24-6, to see whether it could make the live angle more accurate.

| Tested on | Worst error before | Worst error after | Results that got worse |
| --- | --- | --- | --- |
| REHAB24-6, people left out of the fit | 11.9° | 6.9° | 0 of 3 |
| OpenCap, the squat test above | 9.4° | **14.0°** | **3 of 4** |

**It is switched off.** It helped on the data it came from and made the lab results worse, so it does not carry over. It takes about 9.6° off every deepest bend, but on OpenCap the tracker is wrong in both directions. The rule that blocks it was added after this result was seen, and can only block a correction, never approve one.

### How far to trust these results

- Only 9 people were tested, in a lab, with fixed cameras.
- Not tested: a true side view against OpenCap, a front view, hip, ankle and trunk angles, hand-held phones, everyday clothes, and people with pain or an injury.

The full record is in the [gate 2 report](apps/kinelab-motion/docs/detective/GATE-2.md), the [test rules](apps/kinelab-motion/docs/detective/PROTOCOL.md) and the [log](apps/kinelab-motion/docs/detective/LOG.md).

## 4. What remains

### Waiting for the owner

1. **Real-camera check.** Open the live site, choose **Squat**, tap **Start ROM session**, stand side-on and do 5 slow squats. The knee should show `±35°`. If you ever picked a model on that device, set **Tracker model** to **Auto** first.
2. **The redesign, [PR 160](https://github.com/sorensadrgit-art/clearcam/pull/160).** It shows the angle and its range as one reading, keeps Stop and Record on screen on phones, and makes starting and errors clearer. Its description says tracking, counting and angle calculations do not change. The app would still open on Free Tracking, as it does now. On Dec 26 at 9:20 AM it was a draft with 12 of 12 checks passed. It needs the owner's review, then a decision to merge, then a separate decision to deploy.
3. **Anatomy reviews.** The models stay off the site until a licence reviewer and a qualified educator approve them and the app can show them with credit.
4. **Formal release approval ("T36").** Still on hold, even though the site is live. The [checklist](docs/engineering/owner-packet/T36_REMAINING_HUMAN_CHECKS.md) lists what a person must do.

### Staying off unless the owner decides otherwise

- **The correction.**
- **The other 108 OpenCap clips for PBL.** They cover 45° views and sit-to-stands, and would not change the result.

### Known faults, not fixed

- A 3-minute recording failed to save in testing. Keep recordings under about 2.5 minutes.
- When browser storage is full, or after 20 saved sessions, the app deletes the oldest session to make room. Export anything you want to keep.
- If someone picks Full by hand and the device is too slow, the app saves the faster model as their choice.
- The app does not stop a phone's screen from turning off.

### Things to know

- **Deploying:** it is done by hand in Render, from `main`. Compare the live files with the commit afterwards.
- **Removing a file from the site:** replace it with a note, then check the live address. Deleting it is not enough.
- **Going back:** the previous version is `11b1df8`. Switching back has not been rehearsed. **Do not go back to `8b9fa88` or earlier**, because those versions publish the anatomy files.
- **Dec 13 rollback:** an earlier release was withdrawn after 48 minutes, and no reason was found in the records. Its changes are live again.
- **On the owner's PC:** the datasets and raw results are in `C:\kinelab-data`, not in this repository. Nothing there should be deleted without the owner's decision.

## 5. The full goal

A student points one camera at a person, sees the movement clearly, and learns to reason about it, with every number showing how far it can be trusted.

The planned teaching part is the **movement detective**: practice cases, starting with the squat, where a student works out what might explain a movement. Its safe base and measuring tools exist, but no student can use it yet, and its first case is only a draft. That case depends on the knee's path seen from the front, which has not been tested for accuracy.

The project reaches its goal when:

- it works on real phones and computers with real people;
- each number shown has a tested range, or says that it has none;
- an educator has approved the teaching content;
- the formal release approval is signed.

## 6. Recommended next steps, in order

1. **Do the real-camera check on the current site.** It takes about 2 minutes, and every browser test so far used a made-up person. Fix anything it finds first.
2. **Review PR 160, then merge and deploy it as two separate decisions.** Repeat the real-camera check afterwards, because the screen changes.
3. **Fix the recording faults.** Losing a student's session is the worst known fault. Save long recordings reliably, and ask before deleting an old session.
4. **Keep the correction off, and leave the 108 clips alone.** Neither would make the current app more accurate.
5. **Test the front view before building the squat case.** The case rests on a measurement whose accuracy is unknown.
6. **Test more people in everyday conditions.** Nine people in a lab is the main limit on every result here. Write the rules first, as before.
7. **Arrange the educator and licence reviews** when the teaching content or anatomy models are needed. Nothing on the live site is waiting for them.
8. **Finish the formal release checks** before calling the site a release or inviting a class to use it.

---

More detail: [deployment record](docs/engineering/DEPLOYMENT_LEDGER.md) · [engineering status](docs/engineering/PROJECT_STATUS.md) · [app guide](apps/kinelab-motion/README.md)
