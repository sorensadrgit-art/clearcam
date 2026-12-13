# KineLab exercise analysis for the next frontend

Import `createExerciseCoach` from `src/exercises/exercise-coach.mjs`. Create one instance per person and movement. This is an optional local adapter over the existing MediaPipe pose output, joint-angle calculations, precision gate and six exercise state machines. It requires no network inference, language model, video upload or new UI. Do not count the same frame again with the old counter.

```js
const coach = createExerciseCoach('squat', 'normal');
const result = coach.update({ landmarks, timestampMs, width, height, imageQuality });
```

Pass the original 33 normalized MediaPipe points with x, y, visibility and presence, or null on loss. Supply positive source dimensions in pixels and strictly increasing finite capture timestamps in milliseconds. The optional imageQuality uses the precision image-quality module's output. Never pass coordinates transformed for the mirrored or zoomed display. Call reset() before a new recording, timestamp rewind or camera change. Invalid IDs, presets, dimensions, landmark containers or clock order throw RangeError. Presets are forgiving, normal and strict. Hyphenated aliases are accepted.

| ID | Suggested camera | Measurement |
| --- | --- | --- |
| squat | side | Knee flexion and return with hip depth corroboration |
| sit_to_stand | side | Seated to upright and back using hip and knee |
| lunge | side | Lead knee descent and recovery |
| shoulder_abduction | front | Arm elevation and controlled return |
| shoulder_flexion | side | Forward elevation and return |
| single_leg_balance | front | Time on one leg after both feet were seen |

Each update returns id, camera, exercise status, measured (boolean), missing (landmark indices), reasons (gate codes), feedback (text), lighting (guidance or null), telemetry (label/value and optional highlight), unit (reps or seconds) and value (count or current hold). Bind text as plain text. A missing far limb can be compatible with a useful near-side measurement. On rejected frames show feedback and suppress completion cues. Brief holds retain the previous reading. Sustained rejection sends tracking loss to the exercise. These are descriptive estimates from a single camera. No diagnostic or accuracy claim is implied.

The analysis works on a selected exercise. It does not infer the user's intent or reliably distinguish forward from lateral raises without the specified view. The existing display remains unchanged.

## Preview verification

Build a clean commit with `bash tools/kinelab-cloud-preview/build.sh <new-directory>`. Run `node tools/kinelab-cloud-preview/verify-candidate.mjs <new-directory>-manifest.json` from the repository root. The optional second argument is an eight-character immutable preview ID. The test checks runtime bytes. Headers and deployment identity require separate checks.
