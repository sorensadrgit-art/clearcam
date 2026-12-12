# Owner request: start real-recording migration to the new importer

**Status:** APPROVED as recommended on 2026-12-12. The owner (repository account `sorensadrgit-art`) wrote "Approve the request as recommended (D-M1 to D-M7)" in Hermes session `local-510025fc7003bbba28ddeb134194575366609417fa6e9758ad8b626fe1ff6bdc`. Phases 0–2 are done. **Phase 3, the owner pilot, is next. No public window may be announced before it passes; see §7.**
**Prepared:** 2026-12-12 · development `9b81104c` · canonical `kinelab-anatomy-preview.pages.dev` = `5043898d` (build of `07eccea9`)

## 1. What this request is for

Users have recordings stored in their browsers on older KineLab origins. Browser storage is tied to the exact origin, so a recording saved on `kinelab-motion-preview.pages.dev` cannot be read from `kinelab-anatomy-preview.pages.dev`. Migration means each user does two things:

1. Exports from the origin where the recordings were saved, as one JSON or ZIP file downloaded locally.
2. Imports that file in the Sessions panel on the canonical origin.

No data passes through a server. This request asks the owner to open that window, in stages.

## 2. What is ready (verified 2026-12-12)

| Item | Evidence |
| --- | --- |
| Canonical serves the reviewed **non-evicting importer** | `5043898d`: 143/143 served files byte-identical to the `07eccea9` rebuild; hosted smoke checks passed on Chrome and Edge; rollback to `bc240c7d` rehearsed. See the promotion records in `DEPLOYMENT_LEDGER.md`. |
| Importer behaviour | Validates format and integrity before writing, and never evicts existing sessions or videos. Duplicates keep the local copy. Conflicts are reported and left untouched. At the 20-session cap, extra sessions are skipped and reported. On a quota failure, it stops and reports what was imported, what failed and what was not attempted. Imported settings always come in with Anatomy off. |
| Canonical export page | Shows the "Preserve site data / do not use a private window" warning. |
| Motion origin routing | `/` and deep paths return **302** to canonical, not 301. `/export.html`, `/export` and the seven export modules return 200 on the Motion origin itself, so the same-origin export route exists. |

## 3. What is NOT ready (blocking a public window)

| # | Gap | Evidence | Proposed resolution |
| --- | --- | --- | --- |
| G-1 | **The Motion origin serves the old export page with unsafe advice.** It tells users to clear site data or try a private window, which would destroy or hide the recordings being recovered. | Live check today: the Motion `/export.html` differs from canonical; it contains the clear-site-data advice and not the preserve warning. | Deploy the reviewed export page and modules to the Motion origin only, keeping the 302 rules (D-M1). |
| G-2 | 4 of 8 export-path files on the Motion origin are older versions: `export.html`, `session-storage.mjs`, `video-store.mjs`, `continuity-bundle.mjs`. | Same live check. | Covered by D-M1. Before that, prove an old-export → new-import round trip with synthetic data (§5 Phase 0). |
| G-3 | **The Motion project's exact `_redirects`/`_headers` are unrecorded.** Its current deployment `d45ff824` came from an ad hoc upload with no provenance. A new deployment that omitted the same rules would break the redirect. | Provenance reconciliation in `DEPLOYMENT_LEDGER.md`. | Capture the current behaviour as a path-by-path status/Location table first. Only deploy if the new deployment reproduces it exactly; otherwise abort. |
| G-4 | **Video ownership is unproven.** Exported videos are matched to sessions by ID, which does not prove a stored video belongs to that recording. | `continuity-export-import.md` §"Open before a migration window". | Owner decides whether videos are included (D-M2). |
| G-5 | A frameless duplicate record keeps its missing media even if the ZIP has it. | Same doc. | Accept as a known limit. The user must keep the original ZIP. |
| G-6 | `cam-tracker.onrender.com` has no export route (`/export.html` returns 404). | Live check today. | Exclude it from this window; it gets its own plan later (D-M5). |
| G-7 | There is no staging project. The last rehearsal on production briefly served the superseded importer to live visitors (about 29 s). | Promotion record and G9 "met with deviation". | Use a preview branch on the Motion project for D-M1 verification. Any rehearsal on Motion production is owner-approved. |
| G-8 | 20-session cap per origin. | Importer design. | The window notice must say that extra sessions are skipped, not lost, and that the ZIP is kept. |

## 4. Decisions requested from the owner

All approved as recommended. Where the request offered options, the recommended one is recorded.

- [x] **D-M1 — Motion export-path deployment.** Allow one deployment to `kinelab-motion-preview` that changes only `/export.html` and the seven export modules to the reviewed `07eccea9` bytes, and keeps the 302 rules. Required verification:
  - first on a preview branch, then production;
  - byte check of the 8 paths;
  - status/Location table identical to today's for every other sampled path;
  - rollback reference `d45ff824` (do not delete it).
- [x] **D-M2 — Videos.** Approved: (a).
  - (a) Sessions and settings only, with videos left in place and kept on the source origin (recommended for the first window); or
  - (b) Include videos under the legacy ID association, with the ownership risk accepted in writing.
- [x] **D-M3 — Import copy.** Approve the shipped Sessions import confirmation and summary wording (skip and partial-write reporting) as the user-facing text for the window.
- [x] **D-M4 — Pilot first.** The owner migrates their own real recordings first:
  - in the original browser profile, on the exact origin, keeping the export file;
  - success means every exported session is listed on canonical with an unchanged count, and the source origin still lists them afterwards;
  - only then may a public window be announced.
- [x] **D-M5 — Scope.** Migrate from `kinelab-motion-preview.pages.dev` only. `cam-tracker.onrender.com` and historic `6b8b07e7` are out of scope.
- [x] **D-M6 — Window.** 30 days. **Still open:** the announcement channel and who answers user reports were not named; both must be set before Phase 4.
- [x] **D-M7 — Abort criteria.** Stop the window and restore the recorded Motion state if any of these happens:
  - any report of a recording missing on the source after export;
  - an import that writes nothing yet reports success;
  - an integrity failure on a fresh export;
  - a redirect or byte-check regression.

## 5. Plan once approved

| Phase | Action | User impact |
| --- | --- | --- |
| 0 | Synthetic old-export → new-import round trip in a fresh headless profile: Motion origin export, canonical import. Record the Motion status/Location table. | None |
| 1 | D-M1 on a preview branch: verify the 8-path bytes and the redirect table. | None |
| 2 | D-M1 on Motion production: verify again, and rehearse the rollback to `d45ff824` (owner-approved). | Export page text changes |
| 3 | D-M4 owner pilot with real recordings. | Owner only |
| 4 | Announce the window (D-M6) with the required recovery notice: preserve site data, use the original browser profile and exact origin, no private window, stop if redirected. | Users |
| 5 | Close only after the owner verifies continuity. Keep the Motion project and its redirect indefinitely. | — |

**Rollback:** redeploy `d45ff824` on the Motion project. The canonical origin is untouched throughout. Export and import never delete source data, and the user's export file is the data rollback.

## 6. Still on HOLD regardless

- T36 formal release.
- Anatomy production enablement.
- Retiring or deleting any origin or project.
- `main` and DNS changes.
- Changing the redirect to 301.
- Server-side collection of bundles.

## 7. Progress (2026-12-12)

| Phase | Result |
| --- | --- |
| 0 | **Old export → new import, evidenced 2026-12-12:** an export made with the **old** `d45ff824` export page ([output](evidence/2026-12-12-motion-export/synthetic-roundtrip-legacy-source.txt), `roundtrip.py --legacy-source`) imported 3/3 on canonical; re-import added nothing; the source session index and synthetic video bytes were unchanged; no outbound requests or page errors. The old page's unsafe advice is recorded as expected. The earlier pre-deployment run against preview `d31868ad` used the new page and its output was not saved; the [new-page output](evidence/2026-12-12-motion-export/synthetic-roundtrip.txt) is a re-run against production. 3 sessions were exported with videos unchecked, giving a JSON bundle with video metadata only and no bytes. All 3 imported on canonical, re-import added nothing, the source still holds all 3, and there were no outbound requests and no page errors. The importer reports "1 videos not restored", which is expected under D-M2(a). |
| 1 | Motion preview `d31868ad` matched `d45ff824` on all 176 probed paths (status, Location and headers). Only the intended export bytes differ, and 10/10 export paths are byte-identical to the `07eccea9` artifact. |
| 2 | Motion production `09b452f0` is live, with the same 176-path match. A rollback rehearsal to `d45ff824` and back gave 0 errors in 253 polls over 75 s; the old export page was live for 11.6 s. The synthetic round trip passed again on the real origins. See the [ledger record](DEPLOYMENT_LEDGER.md#motion-export-path-deployment-d-m1-2026-12-12). |
| 3 | **Next — owner action.** See the pilot steps below. |
| 4 | Blocked until Phase 3 passes and D-M6's channel and responder are named. |

### Phase 3 pilot steps (owner, real recordings)

Follow the [real-recording pilot and redacted evidence checklist](owner-packet/REAL_RECORDING_PILOT.md). Do not send the backup or a recording.

**Copy gap for Phase 4:** the export page ticks "Include videos" by default. Until the default changes, the window notice must tell users to untick it.

### Phase 4 notice — draft only; do not publish

**Subject: Move your saved KineLab Motion sessions to KineLab**

From **[start date and time zone]** through **[end date and time zone; 30 days]**, use the original device, browser and
regular profile where you recorded. Open [Motion Export](https://kinelab-motion-preview.pages.dev/export.html). Make
sure you are still on `kinelab-motion-preview.pages.dev` and see your expected sessions. If redirected or anything is
missing, stop. Do not clear browser data, use a private window, or try a deployment-link hostname.

Uncheck **Include videos**, select **Export all**, and keep the JSON backup in a private local folder outside shared or
cloud-synced locations. This process does not move video files or delete the original recordings. In
[KineLab](https://kinelab-anatomy-preview.pages.dev/), open **Recordings**. Stop before importing if your existing count
plus the exported count exceeds 20. Do not delete anything to make room. Uncheck **Also restore settings** before
clicking **Import backup…**. File selection starts import. Cancel any capacity prompt: continuing skips excess sessions,
which remain at the source and in the backup. If counts are unexpected, stop and keep the backup and both origins'
browser storage intact. Confirm the original Motion list is unchanged before you finish.

For help, contact **[responsible responder / private support channel]**. Send counts and redacted error text only; do not
send the backup, photos, videos, or movement data. The original Motion origin remains available for recovery; the notice
window ending is not authorization to clear storage or retire the recovery origin.

**Publication gate:** D-M4 PASS with redacted receipt, owner-confirmed dates, approved channel and named responder with
a private contact path. Use D-M7 abort criteria; no automated publication or redirect change.
