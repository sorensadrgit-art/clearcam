# KineLab continuity: export/import + origin transition

Status: implemented on `feat/kinelab-continuity-export-import` (based on
`feat/kinelab-anatomy-cloud-preview`). **Nothing in this document has been
deployed, and no redirect has been changed.** The 301→302 steps below are a
prepared runbook, gated on Soren's approval and a clean Cloudflare credential.

## Why

Settings (`kinelab_motion_settings_v2`), sessions (localStorage, max 20), and
session videos (IndexedDB `kinelab_motion_media_v1`) are origin-scoped.
`kinelab-motion-preview.pages.dev` 301-redirects (path-preserving wildcard,
edge/project-level config, not in this repo) to the temporary canonical
`kinelab-anatomy-preview.pages.dev`, so Motion-origin data is stranded in
browsers: not deleted, but unreachable. Export/import is the recovery path
and must ship to **both** origins before the redirect status changes.

## What shipped in code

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
- **Import** (Sessions panel): validates the whole bundle before any write;
  format/future-version failures abort with zero writes. Sessions merge by
  id — duplicates skipped (local copy wins, re-import is a no-op), invalid
  entries skipped and listed, checksum-tampered sessions rejected. Each
  imported session is read back and checksum-verified; a mismatch rolls that
  session back. A storage/quota failure stops the import, reports
  imported/failed/not-attempted, leaves prior data intact, and does not
  apply settings. Videos restore via `VideoStore.saveVideo` into
  `kinelab_motion_media_v1`; a duplicate session can still gain its video
  from a later zip import. `hasVideo` is only true when the bytes actually
  arrived. If local + new would exceed the 20-session cap, the UI warns with
  the eviction count and asks before writing; evicted sessions' videos are
  deleted. Zip entries are accepted only when declared in the bundle as
  `videos/<safe-session-id>.<ext>`; traversal/undeclared entries are ignored
  or rejected.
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

Deploy prerequisite: the export-capable build must be deployed to the
`kinelab-motion-preview` Pages project (manual `wrangler pages deploy`
today) — the project currently serves nothing itself. Same build to
`kinelab-anatomy-preview` (import side) and `cam-tracker.onrender.com`
(third origin, same stranded-data risk) before any retirement talk.

## 301 → 302 transition runbook (prepared only — do not execute yet)

Gates: export/import live on both Pages origins (+ cam-tracker), Soren
approval, clean Cloudflare credential (stored one is malformed; never reuse
chat-pasted or exposed tokens).

1. Identify the redirect mechanism in the Cloudflare dashboard; record the
   current rule verbatim in migration evidence before touching it.
2. Deploy the export-capable build to `kinelab-motion-preview`; add the path
   exception above; verify `curl -sI` on `/export.html` returns 200 there
   while `/` still redirects.
3. Change the wildcard status **301 → 302**, target unchanged. Verify `/`
   and a deep path return 302 with correct `Location`; canonical root 200.
4. Announce a continuity window (suggested 30 days; Soren sets it): export
   at `https://kinelab-motion-preview.pages.dev/export.html`, import in the
   Sessions panel on the canonical origin.
   **Cached-301 notice (required copy):** browsers that cached the permanent
   redirect will keep bouncing and will not see the 302 or the export page
   until they clear site data / cached redirects for
   `kinelab-motion-preview.pages.dev` or use a private window. The export
   page itself carries this notice for anyone who reaches it.
5. Mid-window reminder; Sessions-panel banner stays (dismissible per
   browser).
6. Close: restore **301**, remove the path exception, keep the
   `kinelab-motion-preview` project and redirect indefinitely for link
   preservation. Never 301-first again: any future canonical move (e.g. a
   custom domain) repeats 302-first + banner both sides + 301 last, and the
   preview-gate allowlist is **not** widened unless T01–T36 pass.

Rollback at any step: restore the recorded rule (302→301 / remove
exception) — one setting, immediate for non-cached browsers; cached-301
browsers are unaffected either way. If the motion-preview deploy misbehaves,
redeploy the previous staged output there; the canonical origin is untouched
throughout. No step touches user data; export/import is the data rollback.

## NO-GOs (unchanged)

No redirect change before export/import ships to both origins; no Anatomy
production enablement (T01/T02/T03 open, T36 HOLD, 0/36 acceptance, no
licensed GLB assets); no deleting the motion-preview project/redirect; no
server-side bundle collection; no cam-tracker retirement before its own
export/import + notice window.
