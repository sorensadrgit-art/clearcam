# Open review findings — 2026-12-13 (KineLab `main` `5fa6a8b7`, release artifact `81f78cce…`)

These are the reviewers' reproductions and acceptance criteria, condensed. Line numbers refer to `main` `5fa6a8b7`.
Fixes on the candidate branch (A1, A2, A3 and the A4 copy) are in the [receipt](README.md#4-changes-implemented-this-branch). Findings still apply to the earlier deployed code until a qualified successor is released.
Severity scale: P0 = broken core workflow or data loss; P1 = major defect; P2 = moderate; P3 = minor.

## Data integrity and privacy

| ID | Sev | Source | Reproduction (short) | Acceptance criterion |
| --- | --- | --- | --- | --- |
| A4 | P2 (owner decision) | `app.mjs:1246,1260`; `session-recorder.mjs:52-66` | Record always captures camera video when `MediaRecorder` exists. | If the owner chooses opt-in: video off by default, explicit opt-in per recording; telemetry-only recording never constructs a `MediaRecorder`. |
| A5 / KL-DI-02 | P2 | `video-store.mjs:50-58,73-83` | Fake IndexedDB whose `put` raises `QuotaExceededError`: `saveVideo` returns true, video lost on reload. | `saveVideo` returns false on put/transaction error (`tx.oncomplete`); the app announces the video was not saved and stores `hasVideo:false`. |
| KL-PRIV-02 | P3 | `video-store.mjs:192-207`; `app.mjs:1865-1872,2043-2047` | Fake IDB delete/clear failure: delete resolves true; UI says "Session deleted". | Delete resolves from `tx.oncomplete`/`onabort`, false on failure; UI reports an incomplete deletion. |
| KL-DI-01 / A12 | P2 | `app.mjs:1285-1295,1070-1071,2050-2051` | Reload during REC: index says `hasVideo:true`, IndexedDB has no video. | `hasVideo` set only after the IDB transaction completes (or reconciled at load); warn before unload while recording. |
| KL-PRIV-01 | P2 | `session-storage.mjs:14-21,217-228` | Corrupt index or orphan key: Clear All leaves `kinelab_session_data_*` keys. | `clearAll` removes every key with that prefix regardless of the index. |
| KL-DI-03 | P3 | `zip-store.mjs:105-111,153-170`; `continuity-bundle.mjs:220` | A bounded test showed decompression allocates beyond the declared entry size before rejecting (no writes). | Inflation aborts when output exceeds min(declared, `MAX_IMPORT_ENTRY_BYTES`); `file.size` checked before `arrayBuffer()`. |

## Measurement and architecture

| ID | Sev | Source | Reproduction (short) | Acceptance criterion |
| --- | --- | --- | --- | --- |
| A6 | P2 | `offline-analysis.mjs:45`; `zero-phase.mjs:187` | Nulls at indices 18–22 come back as 138–142 after offline smoothing. | Smoothing splits at missing samples; withheld samples stay null. |
| A7 | P2 | `angle-calculations.mjs:90,107,111,183,239`; `view-orientation.mjs:15,45`; `world-pose-filter.mjs:84` | `angle3DAt` with joint B missing z returns 90°. | `reliable3D` requires finite z; the live angle row shows the source used. |
| A8 | P2 | `tools/kinelab-cloud-preview/build.sh` | 59 of 135 shipped `src` modules are unreachable from `index.html`/`export.html`. | Ship the reachable graph or an allowlist; CI fails on unreachable or missing modules. |
| A9 | P2 | `app.mjs` (2,077 lines) | Lifecycle, measurement, recording and replay share mutable `appState`. | Extract a camera session and a measurement pipeline with unit tests. |
| A10 | P3 | `app.mjs:1226-1238` vs `frame-angles.mjs:45-70` | Angle-source merge implemented twice. | One implementation; test that raw and live selection agree. |
| A11 | P3 | `mediapipe-runner.mjs:96-100,145-150,210-219` | `close()` during a load still runs the model ladder; `isInitializing` stays set. | Generation check after each await; `close()` resets `isInitializing`. |

## User experience

| ID | Sev | Source | Reproduction (short) | Acceptance criterion |
| --- | --- | --- | --- | --- |
| UX-01 | P2 | `index.html:147`; `app.mjs:445-448,1201-1208` | 1440×900 and 1024×768, camera denied: Start and the error sit below the fold. | Start and camera errors visible in the first viewport at 1440×900, 1024×768 and 390×844, or shown on the stage. |
| UX-02 / A11Y-R08 | P2 | `app.mjs:1865-1872` | Delete Session deletes immediately. | Confirmation or undo, keyboard-operable and announced; cancel keeps session and video. |
| UX-03 | P2 | `index.html:293-333`; `app.mjs:1691-1736,1847-1872,1609-1618` | Fresh profile: Play, step, exports, Delete, Ghost, Reset count enabled and silent. | Disabled until a session is loaded, or explain why; no silent no-op. |
| UX-04 | P2 | `app.mjs:1011,1947,1968` | Settings model change while live: HUD and quick select disagree. | Both controls always agree; a live change restarts the tracker or is disabled. |
| UX-05 | P2 | `app.mjs:1497-1499`; `index.html:183,214` | No-pose session shows "Stable"; pre-start sidebar shows "BALANCED", "PARALLEL". | Show "—" or "No data" without data. |
| UX-06 | P3 | `app.mjs:1325-1335,1641-1651` | One session: Compare compares it with itself. | Disabled or guidance when fewer than two sessions; block A==B. |
| UX-07 | P3 | `app.mjs:1378-1400,1542` | After delete: stale results and a debug time format. | Drawer returns to the empty state with one time format. |
| UX-08 / A11Y-R10 | P3 | `app.mjs:1017-1025`; `styles.css:481,393` | HUD keeps stats after Stop; clipped at 390 and 320 px; Settings tab hidden at 320 px. | Stop resets the HUD; no clipping at 320/390 px; tabs wrap or show a scroll cue. |
| UX-09 | P3 | `index.html:322`; `chart-renderer.mjs:19-49` | Chart labels ~3 px on mobile. | Canvas backing size follows CSS size × DPR; labels ≥10 CSS px. |
| UX-11 | P3 | `index.html:29`; `app.mjs:1839-1844`; `dev-study-panel.mjs:238` | Anatomy variant only: lock icon on an enabled nav, two Study close buttons, stale "Tracker ready". | No lock when enabled; one exit; announce "Camera stopped". |
| UX-12 | P3 | `index.html:337-362` | Compare/Backup rows use native control styling. | Use the app's select and checkbox styles. |

## Accessibility (WCAG 2.2 AA)

| ID | Sev | WCAG | Source | Acceptance criterion |
| --- | --- | --- | --- | --- |
| A11Y-R01 | P2 | 2.4.3 | `app.mjs:1007,1685-1687,1312` | Focus never falls to `<body>` after Start, stop-recording, drawer close or Load & Inspect. |
| A11Y-R02 | P2 | 4.1.2 | `index.html:33`; `app.mjs:1676-1683` | `#open-recordings` has `aria-expanded`/`aria-controls`; opening moves focus into the drawer. |
| A11Y-R03 | P2 | 4.1.2, 1.3.1 | `index.html:382-392`; `app.mjs:1884-1896` | Settings tabs follow the ARIA tabs pattern (arrow keys, roving tabindex, `aria-controls`/`aria-labelledby`). |
| A11Y-R04 | P2 | 4.1.2, 1.4.1 | `index.html:158-164,299-301` | Speed buttons expose `aria-pressed`; the angle toggle name includes the current mode. |
| A11Y-R05 | P2 | 1.4.3 | `styles.css:70,187`; `app.mjs:1338` | 0 axe color-contrast violations (secondary text 4.25:1, `#dim-3d/2d` 3.66:1 today). |
| A11Y-R06 | P2 | 1.4.3 | `export.html:25` | Export button text ≥4.5:1 (3.71:1 today). |
| A11Y-R07 | P2 | 4.1.3 | `index.html:65,111`; `app.mjs:465,1013` | Framing guidance announced politely and throttled. |
| A11Y-R09 | P3 | 2.5.3 | `index.html:20` | Brand accessible name starts with the visible text. |
| A11Y-R12 | P3 | 2.4.6 | `app.mjs:1362` | "Load & Inspect" names include the session. |

## Accessibility (WCAG 2.2 AAA — beyond the AA baseline)

| ID | Sev | WCAG | Source | Acceptance criterion |
| --- | --- | --- | --- | --- |
| A11Y-R11 | P3 | 2.3.3 | `app.mjs:746-760,1531,1681,1844` | JS-drawn trails and smooth scrolling honor `prefers-reduced-motion`. |
