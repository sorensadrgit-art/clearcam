# Owner pilot: recover your Motion recordings without moving videos

D-M4 / Phase 3 only. Do not announce the window, change hosting, or collect anyone else's recordings. The tested pair is Motion `09b452f0` and Anatomy `5043898d`. The [approved migration request](../MIGRATION_REQUEST_2026-12-12.md) governs scope and stop conditions.

1. Open the **same device, browser and normal profile** where the records were saved. Go directly to [Motion export](https://kinelab-motion-preview.pages.dev/export.html). Confirm the address bar stays on `https://kinelab-motion-preview.pages.dev` and the page displays the expected count **S** of sessions and video-bearing count **V**. If redirected, counts differ from what you expect, or the page advises clearing storage, **stop**. Do not clear site data, use a private window, or substitute a deployment hostname.
2. In another tab, open [Anatomy](https://kinelab-anatomy-preview.pages.dev/) and choose **Sessions**. Record the existing count **D**. Do not delete anything to make space. Stop if `D + S > 20` or you know some source recordings already exist there; note the overlap/capacity and request a separate plan before writing. Treat zero source sessions as inconclusive, not a pass.
3. Back on Motion, **uncheck Include videos** (it may start checked). Select **Export all**. Keep the `.json` in a private local location outside synced or shared folders. If it is a ZIP, fails, or shows a different count, stop. JSON may still contain movement/session data and settings; never attach it to chat, GitHub, email, or a shared drive.
4. On Anatomy, open **Sessions**. **Before clicking Import backup…**, make sure **Also restore settings** is unchecked; it can be checked by default. If you cannot verify it is unchecked, stop. Then click **Import backup…** and select the JSON. **Selecting the file starts the import**; a normal import does not ask for confirmation. If a capacity warning appears, cancel. If the result reports invalid records, collisions, unexpected skips, or failures, stop and preserve everything. Record the redacted result.
5. Verify the result says **S imported**, zero invalid/failed/skipped, and Anatomy lists **D + S** with the original **D** intact. Open one known imported session and spot-check duration/reps/replay telemetry without expecting video. `V videos not restored` can be expected under D-M2(a); it does not justify a video retry. Reload the Motion export URL and verify source counts **S** and **V** still match. No repeat import is required on real data.
6. If anything fails, preserve both origins and the backup, stop, and report only redacted counts and status. Do not delete partial imports, retry with videos, clear storage, or make a redirect/rollback change yourself. A stop is not permission to move the live site back to the old exporter.

## Evidence to return (counts and redacted status only)

```text
D-M4 PASS / STOP / NOT RUN:
Date, time, time zone:
Device / OS / browser + version (original profile, yes/no):
Source origin confirmed / no redirect (yes/no):
Source before S sessions / V video-bearing; source after:
Destination before D / after:
Include videos unchecked, JSON kept locally, Also restore settings unchecked (yes/no):
Redacted final import counters (and warning, if any):
Existing destination entries intact and sampled imported replay consistent (yes/no):
Any unexpected integrity, count, permission, redirect, or write failure:
```

Only a clean pilot closes D-M4. D-M6 is separate: the owner names the notice channel and accountable responder before Phase 4. T36 stays HOLD regardless.
