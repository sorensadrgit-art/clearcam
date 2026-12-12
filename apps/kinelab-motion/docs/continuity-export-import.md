# KineLab continuity: export/import + origin transition

Status: **HOLD — do not deploy, change redirects, or retire an origin under
this runbook.** Export/import is implemented in code; that does not verify
that a legacy recovery route is live. The steps below are planning only.

## Why

Settings (`kinelab_motion_settings_v2`), sessions (localStorage, max 20), and
session videos (IndexedDB `kinelab_motion_media_v1`) are origin-scoped.
`kinelab-motion-preview.pages.dev` 301-redirects (path-preserving wildcard,
edge/project-level config, not in this repo) to the temporary canonical
`kinelab-anatomy-preview.pages.dev`, so Motion-origin data is stranded in
browsers: not deleted by the redirect, but unreachable while it prevents
access to the original origin. Verify the export route on the original origin
and the import destination before changing the wildcard redirect status.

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

## Motion-origin export path (design; edge change NOT made)

`export.html` is a standalone page (no camera, no Anatomy) that exports
**the origin it is served from**. To make it reachable on
`kinelab-motion-preview.pages.dev` while the wildcard redirect is active,
the edge rule needs a **path exception** for exactly these paths (this list
is test-enforced against `export.html`'s transitive imports):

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

Why every module: if only `/export.html` were excepted, its module imports
would 301 to the canonical origin and fail (module scripts require CORS;
the canonical origin sends no `Access-Control-Allow-Origin`). Excepting the
exact files keeps the exception minimal — no wildcard over `/src/*`.

Depending on the (still unverified) redirect mechanism, the exception is:

- **Bulk Redirect / redirect rule**: add a higher-priority rule matching
  hostname `kinelab-motion-preview.pages.dev` AND path in the list above →
  no redirect (serve origin), above the wildcard rule.
- **Pages `_redirects`** (if that is the mechanism): exception lines must
  precede the wildcard, e.g. `/export.html /export.html 200` per path —
  verify against Pages static-asset precedence in a preview deploy first.
  Do **not** add a `_redirects` file to this repo as a side effect; it would
  change redirect behavior on deploy without the runbook below.
- **Pages domain redirect with no path exceptions**: temporarily remove the
  redirect for the window (302-first sequence below) instead.

Transition prerequisite, not a deploy instruction: the owner must verify
that export works on the exact Motion origin and that import works on the
destination. `cam-tracker.onrender.com` is a separate origin: verify its
own recovery path before considering retirement. An alternate hostname
cannot read recordings saved on the original origin.

## 301 → 302 transition runbook (HOLD — do not execute)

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
3. Change the wildcard status **301 → 302**, target unchanged. Verify `/`
   and a deep path return 302 with correct `Location`; canonical root 200.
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
