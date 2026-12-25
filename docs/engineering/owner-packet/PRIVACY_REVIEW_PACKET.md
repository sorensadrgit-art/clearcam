# KineLab privacy and security review packet (exact artifact)

**Status: T36 remains HOLD.** This packet is preparation for an independent reviewer. It grants no approval, claims no privacy, clinical or owner acceptance, and changes no deployment.

> **Note, 2026-12-25: this packet describes the 2026-12-12 Cloudflare build (`4261435f`), not the Render app (`6928309`).**
> Checked in the Render code, which differs in these ways:
> - MediaPipe does try to send a usage log to `odml.pa.googleapis.com` (this answers R5 and question 6). The Render app
>   blocks it (`src/tracking/mediapipe-runner.mjs:23-32`, `:145`; `src/tracking/recovery-worker.mjs:7`). The Cloudflare
>   build has no such block. The Privacy tab in `6928309` says the metrics are sent (`index.html:829`); corrected on `main` since.
> - It can connect two phones directly (WebRTC) and read Bluetooth motion sensors. No video is sent between the phones.
> - It runs a second pose model in a worker, and downloads that model when a leg joint is uncertain.
> - The camera defaults are now front camera and 1080p.

Prepared 2026-12-12 (America/New_York) by an engineering subagent. Doc citations are to committed HEAD `edceda65` (`git show HEAD:<path>`); the worktree had concurrent uncommitted edits to several docs during preparation, which this packet did not touch. Live headers were read at `2026-12-12T19:16:58Z` (UTC) with public HTTPS GETs. No Cloudflare API was called, and nothing was deployed, committed or pushed.

## 0. Scope and conventions

| Item | Value | How it was checked |
|---|---|---|
| Source | development `4261435f55977e422df7038bd3a42fba9f3593da` | `git diff --stat 4261435f HEAD` in the worktree lists no file under `apps/kinelab-motion/src`, `index.html` or `export.html`, so the runtime line numbers below are identical at `4261435f` and at the worktree HEAD `edceda65`. Doc citations (`docs/engineering/*`) are at the worktree HEAD `edceda65`. |
| Build | `tools/kinelab-cloud-preview/build.sh` (lines 21, 35–46, 75–76) | The manifest `kinelab-4261-verify/artifact-manifest.json` has SHA-256 `a91d912acb93cae44a9033bb1f9743b63fa83e6ae05da899b4ce66128fbc3e98` (from `sha256sum`). It has **144 entries: 143 served files plus `_headers`**. A local re-hash of all 144 files in `artifact/` gave 0 extra, 0 missing and 0 hash mismatches (`python privpkt_check.py`; see Appendix A). |
| Live canonical | `https://kinelab-anatomy-preview.pages.dev`, deployment `5043898d` (`docs/engineering/DEPLOYMENT_LEDGER.md:82`) | Byte checks on 2026-12-12 matched the local artifact for `/`, `/export`, `src/app.mjs`, `src/tracking/mediapipe-runner.mjs` and `src/sessions/continuity-bundle.mjs` (Appendix A). |
| Legacy origin | `https://kinelab-motion-preview.pages.dev`, deployment `09b452f0` (`DEPLOYMENT_LEDGER.md:97`) | `docs/engineering/evidence/2026-12-12-motion-export/_redirects.txt:1-11` serves the export page and 7 modules; `/*` returns a 302 to canonical. The live GETs agree (Appendix A). |

Path prefix: **`M/` = `apps/kinelab-motion/`**. `A/` = the local build `C:/Users/soren/AppData/Local/hermes/cache/scratch/kinelab-4261-verify/artifact`. Citations take the form `path:line`.

**Reachability.** The build copies **all** of `M/src` (`build.sh:21`). It does not copy only the modules the app imports. A static and literal-dynamic import closure from both HTML entries (`privpkt_closure.py`, Appendix A) reaches **76 of 135** shipped `.mjs` modules. The 59 unreachable modules include every T30/T32 module: `dev-recording-authority`, `dev-privacy-controls`, `dev-native-replay-view`, `dev-stock-visual-*`, `dev-visual-db`, `dev-replay-*`, `face-tracker`, `hand-tracker`, `qualified-resources` and `optional-vision-owner`. These modules are **served but not executed** by either entry page. This matches the commit note "Dormant, unwired, default OFF" (`git show 50f3177e`). The regex closure cannot see computed specifiers. The reviewer should confirm unreachability with a browser coverage trace (checklist R3).

---

## 1. Data inventory

### 1a. Reachable from the live entry pages

| Store | Key / DB → store | Contents | Written when | Retention | User deletion |
|---|---|---|---|---|---|
| localStorage | `kinelab_motion_settings_v2` (`M/src/settings/settings-schema.mjs:6`) | All settings (`:15-62`), including camera facing and resolution, exercise, **`exercise.baseline` = the user's standing knee/hip angles** (`:48`), `privacy` (`:50-53`), and `anatomy.enabled=false` / `replayConsent=false` by default (`:55,:60`) | On a settings change or Capture Baseline (`M/index.html:625`) | No TTL. Kept until removed. | **Reset Defaults** overwrites the key with defaults; it does not remove it (`M/src/app.mjs:2030-2031`, `M/src/settings/settings-manager.mjs:79-81`). **Clear All Data does not touch it** (see below). Full removal needs the browser's site-data controls. |
| localStorage | `kinelab_sessions_index_v1` (`M/src/sessions/session-storage.mjs:5`) | List of sessions (id, metadata, `hasVideo`) | On manual REC stop (`M/src/app.mjs:1285`) | FIFO cap of **20** sessions (`session-storage.mjs:7`). A new recording **evicts the oldest session and deletes its video** (`session-storage.mjs:136-137`; `app.mjs:1286` `onEvict → videoStore.deleteVideo`). Import never evicts (`M/src/sessions/continuity-bundle.mjs:20`). | Delete one: `app.mjs:1865-1872`. Clear all: `app.mjs:2038-2048` → `session-storage.mjs:215-226`. |
| localStorage | `kinelab_session_data_<id>` (`session-storage.mjs:6`) | Per frame: `timeMs`, **33 pose landmarks `[x,y,z,confidence]`**, joint angles, optional raw angles, phase, status and reps (`M/src/sessions/session-recorder.mjs:78-128`). Per session: id, `recordedAt` ISO time, exercise, counts and `videoMimeType` (`:130-146`) | Manual REC | As above | As above |
| localStorage | `kinelab_continuity_notice_dismissed_v1` (`continuity-bundle.mjs:35`) | `'1'` | When the continuity banner is dismissed (`app.mjs:1746-1750`) | No TTL | Only through browser site-data controls. Not removed by Clear All. |
| IndexedDB | `kinelab_motion_media_v1` → `session_videos`, keyPath `sessionId` (`M/src/sessions/video-store.mjs:7-9,24-29`) | **Camera video blob** (WebM/MP4) of each recording. The camera is requested with `audio:false` (`app.mjs:1139`). | REC with a live stream (`app.mjs:1246` passes `mediaStream`; `session-recorder.mjs:52-65` MediaRecorder; `app.mjs:1293-1295` save) | Tied to the session (eviction deletes it) | `video-store.mjs:192-230` (`deleteVideo`, `clearAll`) |
| In memory only | Live frames, landmarks, filters, device-motion samples, dev timing taps (`M/src/anatomy/dev-runtime-timing.mjs:1-6`, "in-memory … contain no frames or angles") | Not persisted | — | Cleared on Stop (`app.mjs:1590-1591`) | — |
| Cache Storage / service worker / cookies | **None.** A grep for `caches.`, `serviceWorker` and `document.cookie` in `M/src`, `M/index.html` and `M/export.html` at `4261435f` returned 0 hits. T30 removed the earlier Cache Storage witness (`git show 50f3177e`: "The Cache Storage witness and the `caches` port are removed"). | — | — | — | — |

### 1b. Shipped but unreachable (dormant development stores)

These modules are in `A/src` but not imported from either entry (section 0). If a future change wires them in, they would create the following:

| Store | Name | Cited at |
|---|---|---|
| localStorage | `kinelab_motion_dev_recordings_v1` (≤8 rows, ≤1800 frames, ≤1 Mi UTF-16 units) | `M/src/anatomy/dev-recording-authority.mjs:8-15` |
| IndexedDB | `kinelab_motion_visual_replay_v1` → `sidecars`, `contested_keys` | `M/src/anatomy/dev-visual-db.mjs:6-10` |
| IndexedDB | `kinelab_motion_stock_visual_replay_v1` → `sidecars` (cap 20, never evicts) | `M/src/anatomy/dev-stock-visual-db.mjs:4,216-218` |
| IndexedDB | `kinelab_motion_stock_visual_authority_v1` → `authority` | `M/src/anatomy/dev-stock-visual-authority.mjs:67-70` |
| localStorage prefix (legacy marker, read/removed) | `kinelab_motion_stock_visual_binding_v1_` | `M/src/anatomy/dev-stock-visual-base.mjs:7` |
| Web Locks names | `kinelab-motion-dev-recordings-v1`, `kinelab-motion-stock-visual-v1`, `…-retirement-v2` | `dev-recording-authority.mjs:9`, `dev-stock-visual-replay.mjs:12-13` |

The hosted smoke records the IndexedDB names present after load (`kinelab-4261-verify/hosted_smoke.py:64-65`). The ledger reports "no IndexedDB created at startup" (`DEPLOYMENT_LEDGER.md:46,63`).

### 1c. Retention and deletion gaps

- **No time-based retention.** No code sets a TTL. The only bounds are the 20-session FIFO and browser eviction. The app never calls `navigator.storage.persist()` (grep returned 0 hits), so the browser may evict this storage under pressure. **[unverified per browser]**
- **"Clear All Data" is not complete.** It removes only the session keys and the video store (`app.mjs:2043-2044`). The settings key (including the personal baseline angles) and the notice key survive. The button sits under the "Privacy" tab and says "Clear All Data" (`M/index.html:647`).
- **Legacy-origin data has no in-app deletion route.** Every path on `kinelab-motion-preview.pages.dev` except the export page and its modules returns a 302 (`_redirects.txt:11`). So the Clear All UI is unreachable there. Users can delete legacy data only through browser site-data settings, yet the export page tells them "Do not clear site data" (`M/export.html:50-54`).
- **The `privacy.recordingMode` setting is a dead control.** The schema stores `'off' | 'manual'` (`settings-schema.mjs:52,175-177`), but no other module reads it (grep: only `settings-schema.mjs` matches) and `index.html` exposes no control for it. Recording is gated only by the REC button (section 3).

---

## 2. Camera and pose processing: what leaves the device

### 2a. Network call inventory (artifact, reachable modules)

The grep covered `fetch(`, `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `EventSource`, `import(`, `new Worker`, `importScripts`, `https?://`, `.wasm`, `.task`, `<script`, `<link`, `createObjectURL`, `.download`, `BroadcastChannel`, `navigator.share` and `clipboard` in `M/src`, `M/index.html` and `M/export.html`.

| Call | Origin | Trigger | Cited at |
|---|---|---|---|
| `<script type=module src=./src/app.mjs?v=2.6>`, `<link stylesheet ./styles.css?v=2.6>`, icon `data:,` | same origin | Page load | `A/index.html:10-12` |
| `<script type=module src=./src/sessions/continuity-export-page.mjs>` | same origin | Export page load | `M/export.html:17` |
| Relative dynamic `import()` of `./anatomy/app-bridge.mjs`, `./anatomy/dev-preview.mjs`, `./dev-study-panel.mjs`, `./dev-runtime-timing.mjs`, `./dev-body-surface.mjs` | same origin | Anatomy preview surface (gated, see below) | `app.mjs:417,2062`; `dev-preview.mjs:9,183`; `dev-live-bridge.mjs:6` |
| **`import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/+esm')`** | **third party: jsDelivr** | `runner.initialize()` after camera permission is granted | `M/src/tracking/mediapipe-runner.mjs:8-9,36,101`; `app.mjs:1150,1176` |
| **`FilesetResolver.forVisionTasks('…tasks-vision@1.2.3/wasm')`** (WASM loader and binary) | **third party: jsDelivr** | Same | `mediapipe-runner.mjs:102` |
| **`modelAssetPath: https://storage.googleapis.com/mediapipe-models/pose_landmarker/…/float16/1/pose_landmarker_{heavy,full,lite}.task`** | **third party: Google Cloud Storage** | Same, and again on the automatic model fallback | `mediapipe-runner.mjs:11-15,112-116`; `app.mjs:984` |
| `fetch(url, {mode:'same-origin', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'})` with a SHA-256 pin | same origin, `assets/anatomy/*` only | Qualified face/hand resources. **Unreachable**, and the served manifest is empty (`A/assets/anatomy/manifest.json` = `{"version":1,"assets":[]}`) | `M/src/anatomy/qualified-resources.mjs:1-5,120-160` |
| `URL.createObjectURL` + `a.download` | local download, no network | Export and replay | `M/src/sessions/export-helpers.mjs:72-75`; `app.mjs:1507` |
| `speechSynthesis.speak()` | Browser TTS. Some platforms use remote voices; the code sets no voice, so the browser default is used. **[unverified]** | Voice Coach, **default OFF** (`settings-schema.mjs:47`) | `M/src/integrations/audio-cues.mjs:179-201` |
| Static `https://` strings that are not fetched | creativecommons.org licence URLs, SVG namespace | Display only | `M/src/anatomy/study-release.mjs:16-18`; `study-view.mjs:141` |
| Cloudflare NEL | `https://a.nel.cloudflare.com/report/v4` | **Injected by Cloudflare**, not by the app: every live response carries `Report-To` and `Nel: {"success_fraction":0.0,…}`. The browser may send *failure* reports to Cloudflare. | Live headers (Appendix A) |

No `XMLHttpRequest`, `sendBeacon`, `WebSocket`, `EventSource`, worker URL or cookie use appears in the reachable code. `M/src/tracking/worker-bridge.mjs` is only a capability probe and is unreachable.

### 2b. What this means

- **Frames stay local in the code paths read here.** Frames go to `PoseLandmarker.detectForVideo` in the page (`mediapipe-runner.mjs`). No app code sends frames, landmarks, angles or sessions anywhere. Export is a local download (`continuity-bundle.mjs:7-8`; `continuity-export-page.mjs:9-10`).
- **The pose SDK, WASM and model are *not* self-hosted.** They load from jsDelivr and Google Cloud Storage the first time the user presses Start (`app.mjs:1588` → `startCamera` → `:1176`). These parties receive the user's IP address, User-Agent and request timing. Because these are CORS module/fetch requests, an `Origin` header is expected; the Referer is suppressed by `Referrer-Policy: no-referrer` (header and `A/index.html:7`). **[Origin header: expected per the Fetch spec, not traced]**
- **The third-party code runs with the page's full privileges** (camera stream, localStorage, IndexedDB). It is version-pinned (`@1.2.3`) but **not integrity-pinned**: there is no SRI on the dynamic `import()`, no hash check on the `.task` model and no CSP (section 5). By contrast, the dormant qualified path does SHA-256-pin same-origin bytes (`qualified-resources.mjs:154-160`).
- **The app's own privacy copy says MediaPipe "does send anonymous performance and usage metrics to Google"** (`M/index.html:637`). Elsewhere the app says "Nothing uploaded" (`M/index.html:81`) and "PRIVATE BY DESIGN … No recording or video upload" (`M/index.html:672`). This packet did **not** verify whether tasks-vision 1.2.3 sends such metrics (checklist R5). **NEEDS-INFO.**
- **The "no outbound requests" evidence does not cover tracking.** `hosted_smoke.py` is described as "synthetic, no camera" (`:1`). It aborts any non-origin request (`:30-35`) and asserts that none occurred (`:73`), but it never presses Start, so `runner.initialize()` never runs. `docs/engineering/evidence/2026-12-12-motion-export/roundtrip.py:25-30,109` exercises export and import only. The jsDelivr WASM load was observed on the older candidate `c735aa63` (`DEPLOYMENT_LEDGER.md:178,198`; `FINAL-RELEASE-REPORT.md:94`), not traced on `5043898d`.
- **Traced 2026-12-13 on the staging candidate (`3c4c1e30`, tracker code byte-identical to live `07eccea9`).** Pressing Start loads the SDK, WASM and model from jsDelivr and Google Cloud Storage as listed above, and **also sends `POST https://odml.pa.googleapis.com/v1/log`** (MediaPipe usage logging, `application/x-protobuf`, 139 bytes, `Origin` = app origin). The decoded payload holds the SDK version, task type, lifecycle events and model/performance integers; no frames, landmarks or angles. Blocking it does not break tracking. Finding **P-ODML**: disclose this recipient, or approve a `connect-src` policy that blocks it (see item 13). [Evidence](../evidence/2026-12-13-final-qualification/README.md#privacy-finding-p-odml-pre-existing-ownerprivacy-decision).
- **Anatomy surface gate.** The dev surface mounts only over HTTPS on `kinelab-anatomy-preview.pages.dev` **or any subdomain of it**, in a top-level window, with the build-stamped marker (`M/src/anatomy/preview-gate.mjs:19-44,55-60`; the marker is inserted by `build.sh:49,64-70`). Every per-deployment host (for example `5043898d.…`, and older ones) therefore passes the gate. Each is a separate origin with separate storage.

---

## 3. Consent and recording

| Control | Default | Evidence |
|---|---|---|
| Camera | Off until the user clicks Start. Requires a secure context. | `app.mjs:1107-1116,1588`. Camera constraints: `audio:false` (`:1139`). The hosted smoke asserts the camera is not granted at load (`hosted_smoke.py:45-46`). |
| Recording | **Manual REC only.** The only callers are the REC button toggle (`app.mjs:1601-1607`) and auto-*stop* on camera stop (`:1070-1072`). A REC indicator and timer are shown (`:1247-1258`). Video and telemetry are captured together whenever a stream exists (`:1246`, `:1260` "Video and joint telemetry storing locally"). | No option records telemetry only, because `privacy.recordingMode` is not enforced (section 1c). |
| Anatomy surface / replay consent | `anatomy.enabled:false`, `replayConsent:false` (`settings-schema.mjs:55,60`). `replayConsent` is accepted only when `enabled` is true (`:82`). Import forces both off (`continuity-bundle.mjs:315-322`). | — |
| Audio cues / Voice Coach | Audio cues ON, Voice Coach OFF (`settings-schema.mjs:46-47`) | — |
| Device motion (level guidance) | ON (`settings-schema.mjs:28`). Started from the Start gesture (`app.mjs:1121-1122`). Not persisted (no storage hits in `M/src/tracking/device-level.mjs`). | Permissions-Policy allows `accelerometer=(self), gyroscope=(self)` |
| **T30 B1 fail-closed probe** | Dormant (section 0) | `50f3177e` (ancestor of `4261435f`, checked with `git merge-base --is-ancestor`): when `indexedDB.databases()` is missing, rejected or malformed, `run()` makes one non-creating open. An aborted v0 upgrade proves absence; blocked, failed or wrong-version results stay fail-closed. A create is allowed only after a proven miss (`M/src/anatomy/dev-stock-visual-db.mjs:181-209`, connect `:75-139`, 5 s discovery bound `:9`). **PR #73 (`87cdde16`, merged as `56e30c45`)** treats a listing with holes or invalid entries as `'probe'`, not as empty (`:56-69`). Writes require the grant `{consent:true, manualRecording:true}` (`M/src/anatomy/visual-frame.mjs:30-32`; `dev-stock-visual-replay.mjs:14`). Commit text: "Not yet independently reviewed." Tests: `M/tests/test_anatomy_t30_enumeration_availability_browser.py` (CI: `.github/workflows/ci.yml:123`). |
| **T32 privacy controls** | Dormant, in memory only | `M/src/anatomy/dev-privacy-controls.mjs:1-65` is a capture-scoped consent ledger (WeakMap/Map; `setConsent`, `markErased`; it fails closed to `unbound`/`unavailable`). Only the unreachable `dev-recording-authority.mjs:4,125` uses it. Introduced dormant in `f192ba6a` ("apply dormant T13 placement and T32 privacy without wiring"). **It provides no protection on the live site today, and it creates no storage there.** |

---

## 4. Export and import

**Bundle contents** (`continuity-bundle.mjs:76-152`): `format`, `bundleVersion`, `exportedAt`, **`sourceOrigin`**, `app.settingsVersion`, the **raw settings** (including the baseline), `sessionsIndex` and **full `sessions` (landmarks and angles per frame)**. `videos[]` holds either metadata only (`file:null`) or a `videos/<id>.<ext>` entry in a STORE-method ZIP (`:155-164`). It also carries an `integrity` block using **FNV-1a 64, "Corruption check, not a MAC"** (`:50-61`). The data is not encrypted. File name: `kinelab-export-YYYYMMDD-HHMM.{json,zip}` (`:166-170`).

**Video default: correction to the brief.**
- The library default is `includeVideos = false` (`continuity-bundle.mjs:82`).
- **Both UIs override that with a pre-ticked checkbox.** The export page has `<input … id="export-include-videos" checked>` (`M/export.html:42`), passed through at `continuity-export-page.mjs:56`. The in-app Export all has `<input … id="export-all-videos" checked>` (`M/index.html:356`; `app.mjs:1768`).
- **In the shipped artifact, videos are therefore included by default.** The approved migration choice D-M2(a) is "sessions and settings only" (`docs/engineering/MIGRATION_REQUEST_2026-12-12.md:46-47`). That document records the gap ("the export page ticks 'Include videos' by default", `:106`) and tells users to untick the box (`:98`). The synthetic round trip unticks it explicitly (`roundtrip.py:62`) and confirmed "no video bytes" (`synthetic-roundtrip.txt:9-10`).

**Import is non-evicting and validated** (`continuity-bundle.mjs:10-24`):
- Size limits: JSON ≤ 50 MB (`:34,180-181,194`). ZIP entries are checked for name safety, per-entry and total size caps, CRC, and method 0 or 8 only (`M/src/sessions/zip-store.mjs:31,110-162`).
- A capacity result skips the entry and never evicts (`continuity-bundle.mjs:389-391`). The user confirms before an over-capacity import (`app.mjs:1801-1807`).
- On read-back failure the rollback deletes only the new telemetry key, never video (`continuity-bundle.mjs:401`).
- Settings are applied only if the user ticks "Also restore settings". That box is pre-ticked when no local settings exist (`app.mjs:1756,1815`). Applied settings are validated, and Anatomy and `replayConsent` are forced off (`:315-322,450-461`).
- Session ids are restricted to `^[A-Za-z0-9][A-Za-z0-9._-]*$`, ≤128 characters, with no `..` (`:38-41`).

**Cross-origin migration risks:**

1. **Stranded data.** Storage is origin-scoped (`continuity-bundle.mjs:4-6`; `docs/engineering/UNIFIED_KINELAB_DEPLOYMENT.md:21`). Legacy data stays on `kinelab-motion-preview.pages.dev` indefinitely, under D-M2(a) videos stay there by design (`MIGRATION_REQUEST_2026-12-12.md:47`), and that origin has no in-app deletion (section 1c).
2. **Plaintext file in the user's Downloads.** The file holds body-movement data and possibly video of the user. The export page warns about this (`M/export.html:47-49`). Nothing in it is encrypted or authenticated (FNV is not a MAC).
3. **A hostile or edited bundle.** A tampered bundle cannot enable Anatomy, cannot overwrite existing ids ("conflicts … never replaced", `:13-14`), and cannot evict data. It *can* add up to the free capacity of arbitrary session records.
4. **Other origins.** Historical `6b8b07e7.kinelab-motion-preview.pages.dev` serves an older studio with separate storage and no real exporter (`DEPLOYMENT_LEDGER.md:11`). It is out of scope per D-M5 (`MIGRATION_REQUEST…md:54`). Per-deployment hosts on canonical are separate origins too (section 2b).
5. **No named operator for the window.** D-M6 states that "the announcement channel and who answers user reports were not named" (`MIGRATION_REQUEST…md:55`).
6. **Legacy origin headers.** `Access-Control-Allow-Origin: *` is set on the legacy origin (`_headers.txt:5`) and is also observed on canonical. The D-M1 review judged it harmless for these public modules (`DEPLOYMENT_LEDGER.md:100`).

---

## 5. Headers: configured vs. live

The canonical `_headers` is generated by `build.sh:75` and equals `A/_headers`. It sets only three headers on `/*`: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self), microphone=(), geolocation=(), accelerometer=(self), gyroscope=(self)`. The legacy origin uses `evidence/2026-12-12-motion-export/_headers.txt:1-24`.

| Header | Canonical `/` and `/export` (live) | Legacy `/export.html`, `/export-page` (live) | Legacy `/index.html` (302, live) | Configured source |
|---|---|---|---|---|
| Content-Security-Policy | **absent** | **absent** | `frame-ancestors 'none'` | `build.sh:75` (none); `_headers.txt:10-12` |
| frame-ancestors / X-Frame-Options | **absent** | **absent** (export-header hardening) | present (CSP) | same |
| Permissions-Policy | `camera=(self), microphone=(), geolocation=(), accelerometer=(self), gyroscope=(self)` | same: the **export page inherits `camera=(self)`** (export-header hardening) | same | `build.sh:75`; `_headers.txt:4` |
| Referrer-Policy | `no-referrer` (also as `<meta>`, `A/index.html:7`, `M/export.html:6`) | `no-referrer` | `no-referrer` | match |
| X-Content-Type-Options | `nosniff` | `nosniff` | `nosniff` | match |
| Access-Control-Allow-Origin | `*` (Pages default; not in `_headers`) | `*` (`_headers.txt:5`) | `*` | — |
| X-Robots-Tag | absent on the apex; `noindex` on `5043898d.…` | — | — | Cloudflare behaviour (`DEPLOYMENT_LEDGER.md:45` lists it for a preview host) |
| HSTS | Not sent. `http://` returns a 301 to `https://` (observed). The `.dev` TLD is HSTS-preloaded. **[general knowledge, not checked here]** | — | — | — |
| Report-To / NEL | Cloudflare `cf-nel`, `success_fraction 0.0` | same | same | Cloudflare-injected |

**Known export-header gap** ([next-release hardening](../COMPLETION_CHECKLIST.md#b-engineering-actionable-items), E3): the export page lacks `frame-ancestors 'none'` and inherits `camera=(self)`. It is tracked as a reviewer nit, and the fix waits for the next owner-approved Motion deployment. **The gap is wider than the planned export-only fix:** the **canonical app itself, including the camera UI, sends no CSP and no frame-ancestors.** The only framing defence is in `preview-gate.mjs`, which requires `top === self` (`:13,57-58`), and it guards only the Anatomy dev surface. The Motion camera UI, REC, Clear All and Import can be framed by any site, which makes clickjacking of those buttons possible. Whether a framed page can obtain camera access depends on the embedder delegating `allow="camera"` and on browser prompt behaviour. **[unverified]**

---

## 6. Third parties and operator visibility

| Party | What it receives | Evidence |
|---|---|---|
| Cloudflare (Pages host) | Every request's IP, User-Agent, URL, TLS details and timing, as the HTTP host. Also NEL failure reports (headers above). | `Server: cloudflare` and `CF-RAY` on every live response (Appendix A) |
| jsDelivr | IP, UA and timing on first Start; the SDK and WASM fetch | `mediapipe-runner.mjs:9,36,102` |
| Google Cloud Storage | IP, UA and timing on first Start and on model fallback | `mediapipe-runner.mjs:11-15,114`; `app.mjs:984` |
| Google (MediaPipe metrics) | **As claimed by the app's own copy:** "anonymous performance and usage metrics". **Not verified.** | `M/index.html:637` |
| Browser TTS vendor | Spoken cue text, only if Voice Coach is on and the platform voice is remote. **[unverified]** | `audio-cues.mjs:196-200` |

**Analytics:** none found. A grep of `A/` for `gtag|google-analytics|googletagmanager|plausible|segment|sentry|posthog|mixpanel|umami|cloudflareinsights|beacon|hotjar|clarity|matomo|datadog|newrelic` matched only UI words such as "telemetry" for joint angles. The live `/` HTML contains 0 matches for `cloudflareinsights|beacon`, so Cloudflare Web Analytics is not injected.

**What the operator can see in Cloudflare** (dashboard analytics, Logpush, log retention): **NEEDS-INFO.** No Cloudflare API or dashboard was consulted under this packet's rules.

---

## 7. Threats (STRIDE-lite) and current mitigations

| # | STRIDE | Threat | Current mitigation (cited) | Residual |
|---|---|---|---|---|
| T1 | Tampering / Elevation | A compromised or changed jsDelivr `+esm` bundle, WASM or GCS `.task` runs in the page and can read the camera stream, localStorage and IndexedDB, and exfiltrate them | Exact version pin `@1.2.3` (`mediapipe-runner.mjs:8`); loaded only after the user presses Start | **High.** No SRI, no hash check, no CSP `script-src`/`connect-src`. The tracking path was never network-traced on `5043898d`. |
| T2 | Info disclosure | IP, UA and usage timing go to jsDelivr and Google, plus the claimed MediaPipe metrics | `no-referrer` | **Medium.** Not named in any privacy notice (no notice exists, section 9). The in-app copy is contradictory (`index.html:81,637,672`). |
| T3 | Tampering (UI redress) | Clickjacking the camera, REC, Clear All or Import controls in a hostile frame | `camera=(self)`; `confirm()` on Clear All (`app.mjs:2040`) and over-capacity Import (`:1801`); Anatomy gate `top===self` | **Medium.** No frame-ancestors anywhere on canonical; export-header hardening covers only `/export*` on legacy. |
| T4 | Info disclosure | An export file holding landmarks, baseline angles and, by default, **video** leaks from Downloads or cloud sync | Warning copy (`export.html:47-49`) | **Medium.** Videos are pre-ticked (`export.html:42`, `index.html:356`). No encryption. |
| T5 | Repudiation / Tampering | An edited bundle injects fabricated sessions | Full validation, id regex, size caps, no overwrite and no evict, Anatomy forced off (`continuity-bundle.mjs:10-24,38-41,315-322`; `zip-store.mjs:110-162`) | **Low.** FNV is not a MAC, so authenticity is not provable. |
| T6 | Info disclosure / retention | A user believes "Clear All Data" erased everything | Confirm dialog text says "sessions and their videos" (`app.mjs:2041-2042`) | **Medium.** Settings, baseline and the notice key survive. The legacy origin has no in-app delete. |
| T7 | Denial of service (data loss) | A 21st recording silently evicts the oldest session and its video | The cap is documented (`session-storage.mjs:24-35`) | **Low/Med.** The UI notice on eviction is not verified. **[unverified]** |
| T8 | Spoofing | A per-deployment or old subdomain serves older code with its own storage; users bookmark it | The gate pins the host suffix (`preview-gate.mjs:26-29`) | **Low/Med.** Old deployments stay reachable (`5043898d.…` returned 200 live). |
| T9 | Info disclosure | Dormant stores get wired in without consent UI | Unreachable today (closure); grant check `{consent, manualRecording}` (`visual-frame.mjs:30-32`); T30 fail-closed probe | **Low** for this artifact. Needs review when wired. |
| T10 | Info disclosure | Cloudflare NEL reports and host logs | Platform default | **Low.** Disclose in the notice. Operator access is NEEDS-INFO. |

---

## 8. Reviewer checklist

The Preparer column records what this packet observed. Put your own result in the Reviewer column.

| # | Check | Command / step | Preparer | Reviewer (pass/fail/needs-info) |
|---|---|---|---|---|
| R1 | The artifact matches the manifest | `bash tools/kinelab-cloud-preview/build.sh <new-dir>` at `4261435f`, then `sha256sum <new-dir>-manifest.json` → `a91d912a…3e98` | PASS (`artifact-manifest.json` hash; 144/144 files re-hashed) | |
| R2 | Live equals artifact | For each served path: `curl -s https://kinelab-anatomy-preview.pages.dev/<p> \| sha256sum`, compared with the manifest (`/index.html`→`/` and `/export.html`→`/export` return 308) | PASS on 5 sampled paths; a full 143-path check is in `DEPLOYMENT_LEDGER.md:82` | |
| R3 | Dormant modules are never fetched | Chrome DevTools → Network on the apex (and Start camera with Anatomy enabled) → confirm no request for `dev-recording-authority.mjs`, `dev-stock-visual-*.mjs` or `dev-visual-db.mjs`; `indexedDB.databases()` lists only `kinelab_motion_media_v1` after REC | NEEDS-INFO (static closure only) | |
| R4 | **Outbound requests with the camera on** | Fresh profile, DevTools Network "All", load the apex, click Start, allow the camera, record 5 s, stop. Export a HAR and list hosts: `jq -r '.log.entries[].request.url' x.har \| awk -F/ '{print $3}' \| sort -u` | NEEDS-INFO (expected: `cdn.jsdelivr.net`, `storage.googleapis.com`; anything else = FAIL) | |
| R5 | MediaPipe "usage metrics to Google" (`index.html:637`) | Same HAR as R4: look for requests to any Google host other than `storage.googleapis.com`. Also `curl -s https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/+esm \| grep -o -E 'https?://[a-z0-9.-]+' \| sort -u` | NEEDS-INFO | |
| R6 | Frames and sessions are never uploaded | In R4, confirm no POST/PUT and no request body larger than 0 bytes to any host | NEEDS-INFO (code review: no upload call found, section 2a) | |
| R7 | Camera only on a user gesture | Load the apex; `navigator.permissions.query({name:'camera'})` ≠ granted and no prompt appears; see `app.mjs:1588` | PASS (code; `hosted_smoke.py:45-46`) | |
| R8 | REC is manual only | `grep -n "startRecording(" apps/kinelab-motion/src/app.mjs` → definition (1240) and the button handler (1605) only | PASS | |
| R9 | `recordingMode:'off'` is enforced | `git grep -n recordingMode 4261435f -- apps/kinelab-motion` | **FAIL** (only `settings-schema.mjs`; dead setting with no UI) | |
| R10 | Export excludes videos by default | Open `/export` and Sessions → Export all; check the checkbox state (`export.html:42`, `index.html:356`) | **FAIL** (pre-ticked; conflicts with D-M2(a)) | |
| R11 | Import never evicts or overwrites | `node --test apps/kinelab-motion/tests/continuity-bundle.test.mjs`; `python -m unittest apps/kinelab-motion/tests/test_sessions_import_browser.py -v` | NEEDS-INFO (not re-run here; note `continuity-bundle.test.mjs` has uncommitted edits in the worktree) | |
| R12 | Imported settings cannot enable Anatomy | Read `continuity-bundle.mjs:315-322`; import a bundle with `anatomy.enabled:true` → setting stays false | PASS (code) | |
| R13 | Clear All Data removes all app storage | After Clear All, in the DevTools console: `Object.keys(localStorage).filter(k=>k.startsWith('kinelab'))` | **FAIL** (expected to leave `kinelab_motion_settings_v2` and `kinelab_continuity_notice_dismissed_v1`; see `app.mjs:2043-2044`) | |
| R14 | Live headers vs `_headers` | `curl -s -o /dev/null -D - https://kinelab-anatomy-preview.pages.dev/` and `/export`; legacy `/export.html`, `/export-page`, `/index.html` | PASS for match; **FAIL for the policy gap**: no CSP or frame-ancestors on canonical | |
| R15 | export-header hardening export framing | `curl -sD - -o /dev/null https://kinelab-motion-preview.pages.dev/export-page \| grep -i -E 'content-security\|permissions'` | FAIL (known; tracked under E3) | |
| R16 | Framing of canonical | Local HTML `<iframe src="https://kinelab-anatomy-preview.pages.dev/" allow="camera">`, then try Start | NEEDS-INFO | |
| R17 | No analytics | `grep -rn -i -E "gtag\|googletagmanager\|plausible\|sentry\|posthog\|cloudflareinsights\|sendBeacon" <artifact>` and view the live HTML source | PASS | |
| R18 | Legacy redirect scope | `curl -sI https://kinelab-motion-preview.pages.dev/<path>` for `/`, `/export-page`, the 7 modules and a random path; compare with `_redirects.txt:1-11` | PASS (sampled 5 paths) | |
| R19 | T30 probe review | `python -m unittest apps/kinelab-motion/tests/test_anatomy_t30_enumeration_availability_browser.py -v`; read `dev-stock-visual-db.mjs:56-71,181-209` | NEEDS-INFO (the commit says "Not yet independently reviewed") | |
| R20 | Privacy copy accuracy | Compare `index.html:32,81,637,672` and `export.html:47-54` with the actual behaviour (REC stores video locally; third-party loads) | **FAIL** ("No recording" at `:672`; "Nothing uploaded" vs `:637`) | |
| R21 | Cloudflare operator access and log retention | Owner: dashboard → account → Logs, Analytics, Logpush for `kinelab-*` | NEEDS-INFO | |

---

## 9. Open questions for the owner

Each item is **OWNER TO SUPPLY**.

1. **OWNER TO SUPPLY:** The privacy notice text and where it will be shown. No notice page exists in the artifact; only in-app snippets exist (`index.html:637,672`; `export.html:47-54`).
2. **OWNER TO SUPPLY:** The data-controller identity: legal name, address and contact for privacy matters.
3. **OWNER TO SUPPLY:** Who handles user requests (access, deletion, migration help), with the response route and SLA. This is also D-M6's unnamed responder (`MIGRATION_REQUEST_2026-12-12.md:55`).
4. **OWNER TO SUPPLY:** The announcement channel for the 30-day migration window (D-M6).
5. **OWNER TO SUPPLY:** Whether loading the pose SDK, WASM and model from jsDelivr and Google Cloud Storage is accepted and disclosed, or must be self-hosted with hash pinning before any release.
6. **OWNER TO SUPPLY:** Whether the statement "MediaPipe … send[s] anonymous performance and usage metrics to Google" (`index.html:637`) is accurate. If it is, provide the disclosure wording and any opt-out.
7. **OWNER TO SUPPLY:** The intended default for "Include videos" on both export surfaces (currently ticked; D-M2(a) says sessions only).
8. **OWNER TO SUPPLY:** The retention policy, including how long data on the legacy origin is expected to remain, and whether "Clear All Data" must also remove settings and baseline data.
9. **OWNER TO SUPPLY:** The jurisdictions and audiences in scope (e.g. GDPR or UK GDPR, US states, minors). State whether body-landmark data and baseline joint angles are treated as health or biometric data.
10. **OWNER TO SUPPLY:** The Cloudflare account settings: NEL, analytics, Logpush, log retention, and who in the operator team can view request logs.
11. **OWNER TO SUPPLY:** Whether per-deployment and historical hosts (`*.kinelab-anatomy-preview.pages.dev`, `6b8b07e7.kinelab-motion-preview.pages.dev`) should remain publicly reachable.
12. **OWNER TO SUPPLY:** The security contact and disclosure route for vulnerability reports.
13. **OWNER TO SUPPLY:** Approval scope for hardening: a CSP (`frame-ancestors 'none'`, `script-src`/`connect-src` allowlist) on canonical as well as export-header hardening, which needs a new deployment.

---

## 10. Sign-off

```
Artifact reviewed:  development 4261435f55977e422df7038bd3a42fba9f3593da
Manifest SHA-256:   a91d912acb93cae44a9033bb1f9743b63fa83e6ae05da899b4ce66128fbc3e98 (144 entries = 143 served + _headers)
Live deployments:   anatomy 5043898d (canonical), motion 09b452f0 (legacy export + 302)

Reviewer name:            ______________________
Affiliation / independence statement: ______________________
Date (UTC):               ______________________
Checklist R1–R21 completed:  [ ] yes  [ ] partially (list gaps): ____________
Verdict:  [ ] No blocking privacy/security findings
          [ ] Findings must be fixed before release (list ids): ____________
          [ ] Cannot assess (missing OWNER TO SUPPLY items): ____________
Signature: ______________________

Owner acknowledgement (OWNER TO SUPPLY items answered):  [ ] yes  [ ] no
Owner name / date: ______________________

T36 remains HOLD regardless of this sign-off until the owner records a separate decision.
```

---

## Appendix A: commands run for this packet (2026-12-12)

| Command (abridged) | Result |
|---|---|
| `git diff --stat 4261435f HEAD` | 12 files changed, none under `apps/kinelab-motion/src`, `index.html` or `export.html` |
| `git merge-base --is-ancestor 50f3177e 4261435f` / `87cdde16` | both are ancestors |
| `sha256sum kinelab-4261-verify/artifact-manifest.json` | `a91d912a…66128fbc3e98` (144 entries) |
| `python privpkt_check.py <artifact>` (scratch) | `manifest entries 144 on disk 144`, extra `[]`, missing `[]`, mismatches `[]` |
| `python privpkt_closure.py <artifact>` (scratch) | `reachable modules 76 of 135`; the only external specifier is `mediapipe-runner.mjs → ${CDN_BASE}/+esm`; the 59 unreachable modules are listed in section 0 |
| `grep -rln -E "cdn.jsdelivr\|storage.googleapis" <artifact>` | only `src/tracking/mediapipe-runner.mjs` |
| `cat <artifact>/_headers` | the 3 headers from `build.sh:75` |
| `curl -s -o /dev/null -D - <url>` for canonical `/`, `/export.html` (308→`/export`), `/export`, `/src/app.mjs`; legacy `/` (302), `/index.html` (302 + `frame-ancestors 'none'`), `/export.html` (200), `/export-page` (200), `/src/sessions/continuity-export-page.mjs` (200), `/src/app.mjs` (302) | As tabulated in section 5. There is no CSP on any canonical response. Every response has `Access-Control-Allow-Origin: *`, Cloudflare `Report-To`/`Nel`, `Server: cloudflare`. |
| `curl … https://5043898d.kinelab-anatomy-preview.pages.dev/` | 200, `x-robots-tag: noindex`, same Permissions-Policy |
| `curl -s https://kinelab-anatomy-preview.pages.dev/<p> \| sha256sum` | `/` = `d647d7b5…`, `/export` = `6832aab3…`, `src/app.mjs` = `1852f72a…`, `mediapipe-runner.mjs` = `14a05820…`, `continuity-bundle.mjs` = `887564b1…`: each equals the artifact |
| `curl -s https://kinelab-anatomy-preview.pages.dev/ \| grep -ci "cloudflareinsights\|beacon"` | `0` |

The scratch helper scripts live in `C:/Users/soren/AppData/Local/hermes/cache/scratch/` (`privpkt_check.py`, `privpkt_closure.py`). They are not part of the repository.
