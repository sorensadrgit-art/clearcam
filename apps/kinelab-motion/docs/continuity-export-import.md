# KineLab continuity: export/import + origin transition

Status: the Motion-origin export path is **live** (D-M1, 2026-12-12; see
below). Everything else in this runbook is **HOLD — do not execute**: no
further redirect change, no 301, no origin retirement, and no public migration
window until the owner pilot (D-M4) passes.

## Why

Settings (`kinelab_motion_settings_v2`), sessions (localStorage, max 20), and
session videos (IndexedDB `kinelab_motion_media_v1`) are origin-scoped.
`kinelab-motion-preview.pages.dev` serves `/export.html`, `/export`, `/export-page`
and the seven export modules on the original origin. Remaining paths use a path-preserving **302** to
`kinelab-anatomy-preview.pages.dev`. The redirect does not delete Motion-origin
recordings, but the canonical origin cannot read them. Use the same-origin
export route in the original browser profile; if it redirects, stop.

## Local code under review

- **Export all** (Sessions panel + standalone `export.html`): one versioned
  file — `kinelab-export-<YYYYMMDD-HHMM>.json`, or `.zip`
  (`bundle.json` + `videos/<sessionId>.<ext>`, STORE entries, no compression
  dependency) when videos are included.
  Bundle: `{format: "kinelab-continuity-bundle", bundleVersion: 1, exportedAt,
  sourceOrigin, app.settingsVersion, settings, sessionsIndex, sessions,
  videos[], integrity{algorithm, sessionCount, videoCount, checksums,
  bundleChecksum}}`. Checksums are FNV-1a-64 over canonical JSON (corruption
  detection, not a security MAC). Anatomy dev replay
  (`kinelab_motion_visual_replay_v1`) is excluded by design.
- **Import** (Sessions panel): checks bundle format and integrity before
  writing. Exact duplicate recordings keep their local copy; a same-ID
  recording with different or unreadable data is reported as a conflict and
  left untouched. Invalid entries are reported and skipped. New sessions are
  read back and checksum-verified; a mismatch triggers a rollback attempt
  for the new session only. At the 20-session cap, extra incoming sessions
  are skipped and reported. Import does not evict existing sessions or their
  videos to make room. A storage/quota failure stops further imports,
  reports what was imported, failed, or not attempted, and skips settings.
  Video restoration uses an insert-only native IndexedDB write and waits for
  it to commit. The video and session list do not share a transaction: a
  retry with the original ZIP can repair stale video flags only when both the
  local recording and the committed video match. ZIP video entries must be
  declared as `videos/<safe-session-id>.<ext>`; traversal and undeclared
  entries are ignored or rejected.
- **Settings**: opt-in checkbox (default on only when this origin has no
  saved settings). Imported settings pass through `validateSettings()`
  (old versions migrate) and **Anatomy is forced off**
  (`enabled:false, mode:"motion", replayConsent:false`) whatever the bundle
  carries — a bundle cannot smuggle an Anatomy enablement. The preview gate
  (`src/anatomy/preview-gate.mjs`) is untouched.
- **Shared navigation/settings**: one app, header module nav (Motion live;
  Anatomy locked/disabled unless the preview gate already authorizes this
  origin — the nav grants nothing), one settings model/dialog, with a
  back-up/restore pointer in Privacy settings and an export-before-clearing
  confirmation on Clear All Data.
- **Privacy**: export is a local download, import reads a user-picked file.
  No network, no cloud sync; camera/session data stays local.

## Open before a migration window

- **Fresh video export remains on hold.** The legacy ID-based export option
  is unchanged; it does not prove that stored media belongs to the current
  recording. Do not use this branch to authorize recovery of unverified video.
  Exact matching against a trusted original ZIP is an import retry, not proof
  for fresh export.
- **Sessions import UI needs separate approval.** The old cap prompt claimed
  existing recordings would be evicted. The non-evicting plan no longer
  triggers that warning; the import summary reports skipped items instead.
  Review a skip/continue confirmation and error copy for partial writes before
  enabling a migration window. This change does not edit the app shell.
- **Frameless duplicate recordings:** An exact committed video match can
  repair stale flags, but the import does not attach missing bytes to an
  already-present frameless record. Keep the original ZIP; restoring missing
  media in that case needs a separate recording-identity decision.

## Motion-origin export path (deployed 2026-12-12 under D-M1)

`export.html` is a standalone page with no camera and no Anatomy. It exports
**the origin it is served from**. Since 2026-12-12 the legacy origin
`kinelab-motion-preview.pages.dev` (deployment `09b452f0…`) serves it under the
owner-approved D-M1 decision, and every other path returns a **302** to the
canonical origin. The page's transitive module closure is exactly the set
below. `continuity-bundle.test.mjs` enforces equality in both directions,
against this list and against the deployed rules:

```
/export.html
/src/sessions/continuity-export-page.mjs
/src/sessions/session-storage.mjs
/src/sessions/video-store.mjs
/src/sessions/continuity-bundle.mjs
/src/sessions/export-helpers.mjs
/src/sessions/zip-store.mjs
/src/settings/settings-schema.mjs
```

The deployed rules are committed as
[`_redirects.txt`](../../../docs/engineering/evidence/2026-12-12-motion-export/_redirects.txt)
and [`_headers.txt`](../../../docs/engineering/evidence/2026-12-12-motion-export/_headers.txt).
The page itself is an extension-less asset, `/export-page`. It is served at
`/export.html`, `/export` and `/export-page`, the same three paths the earlier
`d45ff824` deployment answered. Each module is served from its own path.

Every module must be listed, and the reason is version skew rather than
breakage. The canonical origin sends `Access-Control-Allow-Origin: *`, so a
module missing from the list would 302 and then load **canonical's** bytes
into the Motion document. It would still run against Motion's storage, but
the code could differ from the page that imported it. The test therefore
requires exact equality, and it rejects dynamic `import()`, workers and any
import form it cannot parse.

See the [D-M1 deployment record](../../../docs/engineering/DEPLOYMENT_LEDGER.md#motion-export-path-deployment-d-m1-2026-12-12)
for the path-by-path behaviour check, the rollback reference `d45ff824…` and
the rehearsal.

## Motion continuity runbook (D-M1 export update deployed; steps 4–6 HOLD)

Steps 2 and 3 were carried out on 2026-12-12 between 03:09Z and 03:12Z by
eight production uploads to `kinelab-motion-preview`. They were made with the
same owner-account API credential through `wrangler`, and their deployment
messages record each step: export exception, then 301 → 302 at `22d1050b…`,
then content-type headers at `d45ff824…`
([audit-log evidence](../../../docs/engineering/evidence/2026-12-12-completion/h3-cloudflare-audit-provenance.json)). Step 1 was not done as
written: the uploaded rule text was never recorded, so it was reconstructed
from behaviour. D-M1 (`09b452f0…`) then replaced only the export page and
three modules with the reviewed bytes; it did not change the redirect status.

Soren must explicitly lift the hold before deployment or edge changes.
Verify same-origin export and destination import before changing the redirect
status or announcing the window. Any approved Cloudflare work requires a
valid credential; never reuse chat-pasted or exposed tokens.

1. Identify the redirect mechanism in the Cloudflare dashboard; record the
   current rule verbatim in migration evidence before touching it.
2. Deploy the export-capable build to `kinelab-motion-preview`; add the path
   exception above; verify `curl -sI` on `/export.html` returns 200 there
   while `/` still redirects. A 200 response alone does not verify access to
   recordings in the original browser profile.
3. D-M1 preserved the **302** wildcard and its canonical target. The
   prior deployment already returned 302; D-M1 did not change the redirect
   status. See the before-and-after probes in the D-M1 deployment record.
4. Announce a continuity window (suggested 30 days; Soren sets it): export
   at `https://kinelab-motion-preview.pages.dev/export.html`, import in the
   Sessions panel on the canonical origin.
   **Recovery notice (required copy):** Preserve site data. Do not clear site
   data or browser storage. Use the original browser profile and the exact
   origin (scheme, hostname, and port) where the recordings were saved. Do not
   use a private window for recovery. Another hostname cannot read those
   recordings. If you are redirected, stop. Continue only with an
   owner-verified same-origin export route in your original browser profile.
5. Mid-window reminder; Sessions-panel banner stays (dismissible per
   browser).
6. Close only after the owner verifies continuity and approves closure:
   restore **301**, remove the path exception, keep the
   `kinelab-motion-preview` project and redirect indefinitely for link
   preservation. Never 301-first again: any future canonical move (e.g. a
   custom domain) repeats 302-first + banner both sides + 301 last, and the
   preview-gate allowlist is **not** widened unless T01–T36 pass.

Rollback at any step: restore the recorded rule (302→301 / remove
exception) — one setting, immediate for non-cached browsers; cached-301
browsers are unaffected either way. If the motion-preview deploy misbehaves,
redeploy the previous staged output there; the canonical origin is untouched
throughout. No step touches user data; export/import is the data rollback.

## NO-GOs

No redirect status change before the owner verifies same-origin export and
destination import; no Anatomy production enablement (T01/T02/T03 open,
T36 HOLD, 0/36 acceptance, no licensed GLB assets); no deleting the
motion-preview project/redirect; no server-side bundle collection; no
cam-tracker retirement before its own export/import + notice window.
