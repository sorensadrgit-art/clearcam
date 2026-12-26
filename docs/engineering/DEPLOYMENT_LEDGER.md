# Deployment ledger — ClearCam / KineLab Motion

Single authoritative record of what is deployed, from which source, and how to reproduce it. This file exists because the previous release had no deployment record: the anatomy preview was live with no recoverable commit, branch or ledger entry.

## Current continuity deployment checkpoint (2026-12-12, read-only)

| Origin | Observed artifact | Continuity evidence and limitation |
| --- | --- | --- |
| `kinelab-anatomy-preview.pages.dev` | **Superseded 2026-12-12T15:49Z by `bc240c7d…`, then at 17:04Z by `5043898d…`** (see the [promotion records](#production-promotion-of-07eccea9-2026-12-12)). Previously: Cloudflare `8545762b-2793-4167-9553-a0ccb32b90ba`, reported revision `24f1455`, resolved Git commit `24f1455be37219daaddf9a36553a13c2a660dbe2` | *Before 2026-12-12T15:49Z:* 143/143 served files matched the reconstructed artifact on the alias and immutable hostname: raw Git bytes except `index.html`, which is LF-normalized and stamped with the documented cloud marker. `/export.html` redirects to `/export` on the same origin. It is the previous importer, which can evict existing recordings. |
| `kinelab-motion-preview.pages.dev` | **Superseded 2026-12-12T17:34Z by `09b452f0…`** (reviewed export page; see [D-M1](#motion-export-path-deployment-d-m1-2026-12-12)). Previously: Cloudflare `d45ff824-ffb7-4fb7-ab9e-340b23fa6ba2`, reported revision `24f1455` | Root and sampled deep paths use 302 to Anatomy. `/export.html` and its seven direct/transitive modules respond on Motion itself with the expected bytes. The behavior is consistent with deployment-scoped redirects/rewrites; exact rule text and what a profile with a cached 301 experiences are not verified. |
| `6b8b07e7.kinelab-motion-preview.pages.dev` | Historical Cloudflare `6b8b07e7-ee9e-4514-b3b2-ec957998e2ab` | Serves the older studio; the export route resolves to root HTML, not a real exporter. Its storage is separate from the Motion apex. Preserve it. |
| `cam-tracker.onrender.com` | Render static site `cam-tracker`, Blueprint `render.yaml` (`apps/kinelab-motion`); billing not verified | **Superseded 2026-12-25T19:04:49Z by `8a6fba8`** ([record](#render-deployment-of-8a6fba8-2026-12-25)), **then at 21:19:24Z by `6928309`** ([record](#render-deployment-of-6928309-2026-12-25)), **then at 22:35:35Z by `babcb6f`** ([record](#render-deployment-of-babcb6f-2026-12-25)), **then on 2026-12-26 at 01:19:54Z by `8b9fa88`** ([record](#render-deployment-of-8b9fa88-2026-12-26)), **then at 02:37:39Z by `11b1df8` and at 03:01:55Z by `1146f7d`** ([record](#render-deployment-of-1146f7d-2026-12-26)). **Observed 2026-12-24 (read-only, [live re-check](#live-re-check-2026-12-24-read-only)):** serves every file of `main` `bf8dda8` (PR #98 merge, 2026-12-13 15:54:59 UTC; files last modified 15:55:14 UTC), 358 of 358 byte-identical, plus the 10 files PR #99 added (`2ba8025`, last modified 22:01:48 UTC). The 27 files PR #99 changed are still served in their `bf8dda8` version. It does not serve `7262a974`. The PR #98 merge published within 16 s, so auto-deploy was still on at that time; nothing merged after PR #99 is live. **Recorded 2026-12-13, superseded:** `main` `7262a974`, auto-deployed at 03:59:54 UTC after the docs-only PR #90 merge; app bytes identical to `d0fae6c3`. **Rollback target:** the previous Render deploy, `main` `d0fae6c3` (03:19:50 UTC, the qualified artifact); earlier `4e56b3e7` (02:53:28 UTC), `00ee9e27` (2026-12-12 22:58:16 UTC) and `96a22f87` (export 404). Raw directory publish: site-wide policy only, no export hardening headers. Auto-deploy off is authorized (O-R) and in the Blueprint on `main`; the dashboard setting is not yet verified. The PR #89 and #90 merges auto-deployed; the PR #91 merge (04:09:54 UTC) did not (Last-Modified still 03:59:54 at 04:42 UTC), so Auto-Deploy appears off. *2026-12-25: confirmed off since 2026-12-13T22:49:23Z.* Not reverted. Preserve the origin and its stored data. |

*Update 2026-12-12:* the Anatomy origin now serves the reviewed export page and non-evicting importer; the legacy Motion origin served the old export page with unsafe advice until 2026-12-12T17:34Z, and now serves the reviewed export page (`09b452f0…`). **Still in force: do not clear site data, use a private window, substitute a hostname, or start a real migration; real-recording migration stays on HOLD.** Retain the original browser profile and any trusted existing ZIP. If redirected, stop without modifying storage. No provider changes, real recordings, or credential handling were part of this audit.

The approved historical Pages deployment `112f6cc7-3c32-4ec2-aea5-12b296d680a6` still matched two independently built manifests (139/139 served files) from `d22b424ff68cb5b097bbc618e8f776f472bed8ed`. It is not the current alias and is not automatic rollback authorization. The 2026-12-11 [rollback drill](#rollback-drill-2026-12-11-executed-and-measured) is historical evidence only; the current rehearsals are in the [promotion records](#production-promotion-of-07eccea9-2026-12-12). No legacy origin is approved for retirement.

## Render deployment of 1146f7d (2026-12-26)

Withdraws the BodyParts3D mesh files from the live site. It took two deployments, both approved by the owner. Times are UTC; it was the evening of 2026-12-25 for the owner.

| Field | Value |
| --- | --- |
| Origin | `cam-tracker.onrender.com`, Render static site `srv-dc2drijrjlhs73cdu2n0` |
| First deployment | `main` `11b1df8e82175d81a8e150ca16af259c09f57fad` (PR #157), `dep-dcnigq6k1f9s73930d50`, live 02:37:39Z. It removed the 34 files from the published folder. **Render still served all 34**: at 02:47Z, after its cache had expired, and mesh data again at 02:59Z |
| Second deployment | `main` `1146f7df3cca584d100c1382c3468f9773fb7718` (PR #158), `dep-dcnirv6c6qcc73di5jmg`, started 03:01:16Z, live 03:01:55Z. It publishes a 125-byte "Not available" note at each old address |
| CI | The PR #158 head `3c9df9b`, identical to `1146f7d`, passed 12 of 12. CI on the merge commit itself was still running at the deployment |
| Mesh addresses | All 34 return exactly the note, checked at 03:02Z. None returns mesh data |
| Bytes | All 426 files under `apps/kinelab-motion` are byte-identical to the commit |
| App code | Unchanged since `8b9fa88` |
| Behaviour | Android phone profile and computer with default settings: both start on Full, a squat shows `±35°`. The label, `±?`, start error, camera pause and Privacy text checks pass. All 83 loaded files came from the live origin |
| Correction | `held` in the live `trust-data.json`, no formula |
| Rollback target | `dep-dcnigq6k1f9s73930d50`, `11b1df8`. Not rehearsed. `8b9fa88` and earlier publish the meshes |

**For later removals:** deleting a file from the published folder did not remove it from Render. Overwrite it instead, and check the live address.

**Not verified:** a real phone, a real computer camera and a real person. The camera and pose were made up. The meshes stay in this public repository with their credits. The Cloudflare origins were not changed, and T36 stays on HOLD.

## Render deployment of 8b9fa88 (2026-12-26)

*Superseded at 02:37:39Z by `11b1df8`, then at 03:01:55Z by `1146f7d`, above.*

Computers start on the Full model too, after Heavy failed the lab comparison. The owner approved the change and its deployment. Times are UTC; it was the evening of 2026-12-25 for the owner.

| Field | Value |
| --- | --- |
| Origin | `cam-tracker.onrender.com`, Render static site `srv-dc2drijrjlhs73cdu2n0` |
| Source | `main` `8b9fa8826ea81f456b21b72d1dbca2c842ce4716` (PR #155 merge), identical to `1fec8c6`, which passed CI 12 of 12. CI on the merge commit itself was still running at the deployment |
| Deploy | `dep-dcnhcc3tqb8s73d3fkl0`, trigger `api`, started 01:19:44Z, live 01:19:54Z |
| Bytes | All 425 files under `apps/kinelab-motion` are byte-identical to the commit |
| What changed in the app | `index.html`, `src/app.mjs`, `src/precision/precision-modes.mjs`, `src/settings/settings-schema.mjs`, `src/tracking/device-profile.mjs`. The rest is the scoring script, tests and docs |
| Behaviour, default settings | Android phone profile and computer: both start on Full, a squat shows `±35°`. No page errors. The computer check failed on `babcb6f` |
| Behaviour, Heavy chosen by hand | Kept. "Range unknown" |
| Behaviour that still passes | Labels, `±?` marks, start errors, camera pause and Privacy text. All 83 loaded files came from the live origin |
| Correction | `held` in the live `trust-data.json`, no formula |
| Rollback target | `dep-dcnev9t9fdbs73dpq7p0`, `babcb6f`. Not rehearsed |

**Not verified:** a real phone, a real computer camera and a real person. The camera and pose were made up. The Cloudflare origins were not changed, and T36 stays on HOLD.

## Render deployment of babcb6f (2026-12-25)

*Superseded at 2026-12-26 01:19:54Z by `8b9fa88`, above.*

Fixes from the second audit round (PR #152). The owner named this exact commit after the hold of 22:19Z.

| Field | Value |
| --- | --- |
| Origin | `cam-tracker.onrender.com`, Render static site `srv-dc2drijrjlhs73cdu2n0` |
| Source | `main` `babcb6f7619127059c06b3913f2477ad20ec5570` (PR #152 merge), CI 6 of 6 green |
| Deploy | `dep-dcnev9t9fdbs73dpq7p0`, trigger `api`, started 22:35:19Z, live 22:35:35Z |
| Bytes | All 425 files under `apps/kinelab-motion` are byte-identical to the commit |
| What changed in the app | Seven files: `index.html`, `src/app.mjs`, and one each for labels, video saving, model loading, frame-rate measurement and knee ranges |
| Behaviour that failed on `6928309` and passes now | Angle labels whole in 72 of 72 combinations (26 were cut); rep range, baseline change and left-right difference at the knee show `±?`; replayed knee angles show `±?`; start errors are on the phone screen; a camera pause keeps the model; Privacy text |
| Behaviour that still passes | Android phone profile starts on Full and a squat shows `±35°`. Computer starts on Heavy, "Range unknown". No page errors. All 83 loaded files came from the live origin |
| Correction | `held` in the live `trust-data.json`, no formula |
| Rollback target | `dep-dcndrkmi0phs73fhpg5g`, `6928309`. Not rehearsed |

**Not verified:** a real phone and a real person. The camera and pose were made up. The warning for a video that could not be stored was tested only with a made-up database. The Cloudflare origins were not changed, and T36 stays on HOLD.

## Render deployment of 6928309 (2026-12-25)

*Superseded at 22:35:35Z by `babcb6f`, above.*

Phones now start on the Full model. The owner's go for this exact commit was confirmed after two holds. The first deploy request, at about 20:48Z, was declined and nothing was published by it.

| Field | Value |
| --- | --- |
| Origin | `cam-tracker.onrender.com`, Render static site `srv-dc2drijrjlhs73cdu2n0` |
| Source | `main` `6928309ac4fd5fbeb0edd8966b833387b1699e8c` (PR #150 merge), CI 6 of 6 green |
| Deploy | `dep-dcndrkmi0phs73fhpg5g`, trigger `api`, started 21:19:14Z, live 21:19:24Z |
| Bytes | All 425 files under `apps/kinelab-motion` are byte-identical to the commit |
| What changed in the app | One file, `src/precision/precision-modes.mjs`. The rest is the bench page, tests and docs |
| Behaviour, default settings | Android phone profile: starts on Full, a squat shows `±35°`. Computer: starts on Heavy, "Range unknown". No page errors. The same check failed for the phone on the version before |
| Behaviour, chosen models | The knee-range browser test passed again, with all 83 loaded files coming from the live origin |
| Correction | `held` in the live `trust-data.json`, no formula |
| Rollback target | `dep-dcnbshuc6qcc73ctfirg`, `8a6fba8`. Not rehearsed |

**Not verified:** a real phone and a real person. The camera and pose were made up. The Cloudflare origins were not changed, and T36 stays on HOLD.

## Render deployment of 8a6fba8 (2026-12-25)

*Superseded at 21:19:24Z by `6928309`, above.*

The owner gave an explicit go for this exact commit. An earlier relayed go was held until the owner confirmed it directly.

| Field | Value |
| --- | --- |
| Origin | `cam-tracker.onrender.com`, Render static site `srv-dc2drijrjlhs73cdu2n0` |
| Source | `main` `8a6fba8f38c0cc37f2bc4708ec879a70421796bb` (PR #147 merge), CI 6 of 6 green |
| Deploy | `dep-dcnbshuc6qcc73ctfirg`, trigger `api`, started 19:04:39Z, live 19:04:49Z |
| Bytes | All 424 files under `apps/kinelab-motion` are byte-identical to the commit |
| Behaviour | The knee-range browser test passed with all 83 loaded files coming from the live origin: `±35°` for a squat on the Full model, "Range unknown" for Heavy and for free movement, at 390 and 1440 px. The camera and pose were made up |
| Correction | `held` in the live `trust-data.json`, no formula |
| Rollback target | `dep-dcfi1sq9lscs7390ahk0`, `bf8dda8`. Not rehearsed for this release |

**Auto-Deploy is off.** Render's API reports `autoDeployTrigger: off`, last changed 2026-12-13T22:49:23Z. This closes the open question about the dashboard setting.

**The mixed state found on 2026-12-24 is explained.** PR #99 (`2ba8025`) auto-deployed at 22:01:47Z on 2026-12-13 and was rolled back to `bf8dda8` at 22:49:23Z. The reason was not recorded. PR #99 and #100 both described release checks as still outstanding, which fits a rollback of an unapproved publish, but that is an inference. This deployment includes PR #99 and everything merged after it.

**Stored data, checked after the deployment.** In Chromium, one browser profile ran `bf8dda8`, `8a6fba8`, `bf8dda8` and `8a6fba8` in turn on one local origin, recording a session in each. Every earlier session opened, its video played, and the stored data did not change. A rollback to `bf8dda8` therefore keeps recordings made with `8a6fba8`. The camera and pose were made up.

**Known difference for returning users:** the app now opens in Free Tracking every time (intended by PR #117) and overwrites the saved exercise. A rollback does not bring that choice back.

**Not verified:** a real phone, a real person, Safari and Firefox, backups moved between versions, and the rollback on Render itself. The Cloudflare origins were not changed, and T36 stays on HOLD.

## Live re-check (2026-12-24, read-only)

*2026-12-25: superseded for Render by the [deployment of `8a6fba8`](#render-deployment-of-8a6fba8-2026-12-25). Render is no longer in a mixed state, and what is listed below as not live is now live there. The Cloudflare rows still hold.*

Requested by the owner. Every path under `apps/kinelab-motion` was fetched from the two app origins in the hour before 01:57 UTC and hashed as a Git blob, then compared with every commit since 2026-12-10 on every branch and pull request. Nothing was deployed, changed or signed in to; the Render and Cloudflare dashboards were not read. Hashes and the script are in [`evidence/2026-12-24-live-recheck/`](evidence/2026-12-24-live-recheck/).

| Origin | Served now | Against this ledger |
| --- | --- | --- |
| `cam-tracker.onrender.com` | 368 files. All 358 files of `main` `bf8dda8` (PR #98 merge), byte-identical, plus 10 files that exist only from PR #99 (`2ba8025`) onward, byte-identical to `2ba8025`. No single commit matches all 368. | **Differed.** The row said `7262a974`; corrected above. |
| `kinelab-anatomy-preview.pages.dev` | 141 app files; 140 byte-identical to `07eccea9`, and `index.html` differs, as expected for the stamped cloud marker. Paths outside the artifact return the root page. | Consistent with the [promotion of `07eccea9`](#production-promotion-of-07eccea9-2026-12-12). The deployment ID was not read. |
| `kinelab-motion-preview.pages.dev` | `/` answers 302 to the Anatomy origin; `/export.html` answers 200. Status only, bytes not compared. | Consistent. |
| `6b8b07e7.kinelab-motion-preview.pages.dev` | `/` answers 200. Status only. | Consistent. |

**The Render origin is in a mixed state.** PR #99 was merged at 22:01:06 UTC on 2026-12-13 and its 10 new files appeared 42 s later, but none of the 27 existing files it changed is served in its new version (`src/app.mjs` is still the `bf8dda8` blob `e92c5a71`, last modified 15:55:15 UTC). The edge cache does not explain it: the response carried `s-maxage=300` and `Age: 133`. The cause is not known. The 10 files are bench and test files, not application code.

**What is not live on any origin.** `main` is at `b42f531`. 21 merges that touch the app have landed since PR #99 and none is served, including the movement detective (off by default), the 1x main-lens start (PR #119) and the guard that stops MediaPipe's usage log (PR #123). The live Render app therefore still sends that usage log.

**Not established.** Who or what triggered the 15:55 and 22:01 publishes, the Render deploy IDs, the current state of the dashboard's Auto-Deploy toggle, and the Cloudflare deployment IDs. Service workers and stored data were not examined.

## Isolated staging, final qualification (2026-12-13)

Project `kinelab-qualification-staging` (`e4d62ad7-bde1-4f68-9d04-6b5c9d401579`), pages.dev only, `noindex`, no Git integration or bindings. Canonical `ae2afb9e-0f62-4267-a4a9-e41e6ad82e2c` = candidate `3c4c1e30` = `main` `d0fae6c3` by tree (manifest `81f78cce…`); `a6cc6550-8645-4f44-aaf7-ce711f675f70` = `main` `4e56b3e7` (manifest `9982a166…`); preview `fa32bfd0-f4df-41cd-87e8-a88219dd8b95` (branch `anatomy-variant`) = staging-only Anatomy variant; rollback baseline `77bd675e-8708-4c91-a453-cc0ba7b85d3c` = `07eccea9`. All 143/143 byte-identical. Rehearsal: rollback pointer 1,271 ms (+0.71 s bytes), roll-forward 550 ms (+0.55 s), 504 polls, 0 errors. Live `5043898d` and `09b452f0` unchanged. [Receipt](evidence/2026-12-13-final-qualification/README.md).

## Provenance reconciliation (2026-12-12, read-only)

Sources: Cloudflare Pages API `GET` requests for both projects and their deployment lists, public `GET` requests without following redirects, and two local builds. No provider setting, deployment, alias or stored data was changed.

| Item | Observed | Missing evidence |
| --- | --- | --- |
| Pages Git integration | Neither `kinelab-anatomy-preview` nor `kinelab-motion-preview` has a Git source configured. Branch pushes and merges do not deploy. | None for this item. |
| `kinelab-anatomy-preview` canonical | `8545762b-2793-4167-9553-a0ccb32b90ba` is canonical and latest. Production, trigger `ad_hoc`, created 2026-12-12T03:09:08Z, metadata `commit_hash` `24f1455` (abbreviated), message "KineLab continuity export/import deploy (24f1455)", `commit_dirty=false`. The project lists 6 deployments. | **Partly resolved 2026-12-12 (H3):** the account audit log shows it was created at 03:09:07.867Z by the owner-account user API credential, via `wrangler/4.172.1` ([evidence](evidence/2026-12-12-completion/h3-cloudflare-audit-provenance.json)). Still missing: the approval, the person or agent holding the token, the full SHA and the artifact digest. |
| Recorded source `24f1455` | Resolves uniquely to `24f1455be37219daaddf9a36553a13c2a660dbe2`, an ancestor of development. That commit contains no `tools/kinelab-cloud-preview/build.sh`. The 143/143 match in the checkpoint above was against a hand-reconstructed artifact. | A committed, rerunnable build for that commit, or a replacement through an approved, recorded deployment. |
| `kinelab-motion-preview` canonical | Eight ad hoc production uploads between 03:09:31Z and 03:12:11Z, all reporting `24f1455`: `70dd0d89-32a7-46b4-9c5d-1682f921350d`, `6669085d-ba3b-4e83-8963-df6e8a36926b`, `e296cf2d-839e-4c3b-8351-a1c70d55dd41`, `b7f688a2-19c8-4107-a1bc-09d76569e402`, `22d1050b-aa62-42e8-a6b5-deae84218129`, `1486e768-53f7-4d12-911e-17e73bb8d7e7`, `b70f91d4-eaac-451d-86b0-e8f8212ac57d`, then canonical `d45ff824-ffb7-4fb7-ab9e-340b23fa6ba2`. The unified decision below says D2 must not receive new app deployments; these uploads replaced the 2026-12-11 redirect deployment `a3274ac9…` with the 302 redirects and same-origin export page recorded in the checkpoint above. | **Partly resolved 2026-12-12 (H3):** all eight were created by the same owner-account user API credential via `wrangler/4.172.1` between 03:09:31Z and 03:12:11Z. Their deployment messages give the reason for each step: export exception, clean URL, directory index, export-page asset, wildcard 301 → 302 at `22d1050b…`, and content-type headers at `d45ff824…` ([evidence](evidence/2026-12-12-completion/h3-cloudflare-audit-provenance.json)). The 2026-12-11 301 deployment `a3274ac9…` used the owner-account OAuth identity through `cloudflare-mcp` (not proof of who operated it). Still missing: the approval, who held the credential, and the exact uploaded rule text (reconstructed only). |
| Merged candidate | `300b3f129c153b11d2aba166cbfe8a352f35c300` (PR #76), tree `ccc9a96ba44c0ebe50cd7a425f23e39c27345706`, identical to reviewed `b4b06a3121db01101f7ad76b2386f2bef1739202`. Two `build.sh` runs produced identical manifests: 144 files including `_headers`, SHA-256 `582a8d8502a9dd05d0230782bd61ec595ac398566d6ae374e5e4d08c5fdfebd8`, exactly one cloud marker in the artifact index. Not deployed. | An approved isolated candidate deployment and its byte comparison (G7), plus candidate rollback operator, target and rehearsal (G9). |
| Live vs candidate | On the canonical alias and the `8545762b` host, 134 of 143 served candidate paths are byte-identical. Eight differ: `index.html`, `styles.css`, `src/app.mjs`, `src/anatomy/dev-stock-visual-db.mjs`, `src/sessions/continuity-bundle.mjs`, `src/sessions/session-storage.mjs`, `src/sessions/video-store.mjs` and `src/settings/settings-manager.mjs`. `export.html` returns 308 to `/export`, whose bytes also differ. The live importer is therefore not the reviewed non-evicting importer. | None for the comparison; it does not authorize a deployment. |

T36, real-recording migration, production promotion and every approval gate remain on HOLD. This reconciliation records evidence only.

## Isolated candidate deployment (2026-12-12)

The owner authorized an isolated preview deployment of `e112c662` for hosted checks. It is not a production promotion.

| Field | Value |
| --- | --- |
| Source | `e112c662e6c3c2593e53fa284a2c7cfeb1b4a9c4` (development; merge of #78), clean checkout, `commit_dirty=false` |
| Build | `tools/kinelab-cloud-preview/build.sh`, run twice: identical 144-file manifests, SHA-256 `582a8d8502a9dd05d0230782bd61ec595ac398566d6ae374e5e4d08c5fdfebd8`. The artifact index carries exactly one cloud marker. |
| Upload | Project-scoped upload token and `wrangler pages project upload` (143 assets, 9 new). The deployment was created through the Cloudflare API with the generated asset manifest and the artifact `_headers`. |
| Deployment | `1a879512-4af8-4081-8e0a-6ecc08a7520a`, environment `preview`, branch `kinelab-unified-candidate`, status success. |
| URLs | https://1a879512.kinelab-anatomy-preview.pages.dev and https://kinelab-unified-candidate.kinelab-anatomy-preview.pages.dev |
| G7 byte check | 143 of 143 served paths byte-identical on both hosts, 0 differing, 0 errors. `index.html` and `export.html` return 308 to `/` and `/export`, and the targets match. |
| Headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, the artifact `Permissions-Policy` and `X-Robots-Tag: noindex`. |
| Hosted smoke | Chrome 158 and Edge 158 at 320 px and 1440 px: page and export page load, served cloud marker, no horizontal overflow, header controls in the viewport, Settings dialog opens and closes, no IndexedDB database created at startup, no outbound requests, no page or console errors. Synthetic only; no camera or real data. |
| Canonical | Unchanged: `8545762b-2793-4167-9553-a0ccb32b90ba` before and after. The canonical alias still differs from the candidate on the same 9 paths. |
| Rollback | Not applicable. A preview deployment does not move the canonical pointer, and preview deployments are not production rollback targets. |

Production promotion, real-recording migration, T36 and the remaining approval gates stay on HOLD.

## Production promotion and rollback rehearsal (2026-12-12)

The owner (repository account `sorensadrgit-art`) authorized each step in Hermes session `local-510025fc7003bbba28ddeb134194575366609417fa6e9758ad8b626fe1ff6bdc` on 2026-12-12, in order: "Authorize an isolated preview deployment of e112c662 for hosted checks"; "Authorize promoting 1a879512's build to the live site, with a rehearsed rollback to 8545762b"; "Redeploy development 07eccea9 (adds the #79 CSS fix) through preview, then promote". Operator: the Hermes agent executing under those authorizations; accountable human: the owner. This build was superseded by the [promotion of `07eccea9`](#production-promotion-of-07eccea9-2026-12-12).

| Field | Value |
| --- | --- |
| Operator | Hermes agent acting for the owner through the Cloudflare API session. No API token was stored. |
| Source | `e112c662e6c3c2593e53fa284a2c7cfeb1b4a9c4`, the same build as preview `1a879512…` (manifest SHA-256 `582a8d8502a9dd05d0230782bd61ec595ac398566d6ae374e5e4d08c5fdfebd8`). Development has since advanced to `07eccea9…`; its only post-`e112c662` change to app code is the duplicate `.topbar` removal from #79, so it is not deployed. |
| Method | `POST /pages/projects/kinelab-anatomy-preview/deployments` on the production branch `anatomy-cloud-preview`. It used the asset map read from the `1a879512` deployment API record (143 entries, not retyped) and the artifact `_headers`. |
| Deployment | `bc240c7d-139e-4b22-b8a9-1018c6f44457`, production, success. The file map is identical to `1a879512`. The canonical pointer moved from `8545762b-2793-4167-9553-a0ccb32b90ba` to `bc240c7d…` at 2026-12-12T15:49Z. |
| Byte check | Apex and https://bc240c7d.kinelab-anatomy-preview.pages.dev: 143 of 143 byte-identical to the rebuild, 0 errors. |
| Hosted smoke | Chrome 158 and Edge 158 at 320 px and 1440 px on the apex: no outbound requests, no page or console errors, and no IndexedDB created at startup. The export page warns users to preserve site data. |
| Rollback safety | All IndexedDB names and versions match between `8545762b` and `bc240c7d`; the stock visual database is version 1 in both. Rolling back therefore never meets a newer schema. |
| Rollback rehearsal | `POST …/deployments/8545762b…/rollback`: the API returned in 403 ms and the pointer was confirmed at 621 ms. The apex first served `8545762b` at +1.2 s; two later polls still saw the new build during edge propagation, and it was stable from +2.1 s. Afterwards the apex matched the `8545762b` host on 143 of 143 paths. |
| Roll-forward | `POST …/deployments/bc240c7d…/rollback`: the pointer was confirmed at 789 ms. The apex served `bc240c7d` at +1.5 s with 0 reversions in the 328 polls to the end of the log, and 143/143 paths matched the rebuild. Across the whole 150 s rehearsal there were 0 HTTP errors in 494 apex root polls (about 0.3 s apart). |
| Superseded-importer window | During the rehearsal the apex served `8545762b` (the previous, potentially evicting importer) from 15:50:10.9Z to 15:50:39.9Z, about 29 s. This is the cost of rehearsing on the production project; no user report covers that window. |
| Evidence | [`bc240c7d-rehearsal-apex-poll.jsonl`](evidence/2026-12-12-promotion/bc240c7d-rehearsal-apex-poll.jsonl) (SHA-256 `ce789e57761d1b4c79f140991a07392abe1c65670f1b79df9d2d5e1f1b6eb359`) and [`api-and-checks.json`](evidence/2026-12-12-promotion/api-and-checks.json). API timings and post-switch byte checks are transcribed from the operator session's tool output; the apex has since moved, so they cannot be re-run. |
| Rollback reference | `8545762b-2793-4167-9553-a0ccb32b90ba`, a successful production deployment, using the same endpoint. Do not delete it. |
| Abort criteria | Roll back to `8545762b…` if the apex byte check reports any differing or erroring path, if a hosted smoke check fails, or if any report shows a saved session or recording no longer listed after loading the new build. |

Unchanged: `main`, DNS and the legacy `kinelab-motion-preview` project (`d45ff824…` still redirects to this origin and serves its old export page). No operation targeted stored user data, which lives in visitors' browsers; see the superseded-importer window above. Real-recording migration, T36 formal release and the remaining human qualification gates stay on HOLD.

## Production promotion of 07eccea9 (2026-12-12)

The owner (repository account `sorensadrgit-art`) authorized each step in Hermes session `local-510025fc7003bbba28ddeb134194575366609417fa6e9758ad8b626fe1ff6bdc` on 2026-12-12, in order: "Authorize an isolated preview deployment of e112c662 for hosted checks"; "Authorize promoting 1a879512's build to the live site, with a rehearsed rollback to 8545762b"; "Redeploy development 07eccea9 (adds the #79 CSS fix) through preview, then promote". Operator: the Hermes agent executing under those authorizations; accountable human: the owner.

| Field | Value |
| --- | --- |
| Source | `07eccea919bef9d1ee9ba29c1db811fc2cc4c7d2`, which is `e112c662` plus the #79 `.topbar` deduplication. Two clean `build.sh` runs gave identical manifests, SHA-256 `a91d912acb93cae44a9033bb1f9743b63fa83e6ae05da899b4ce66128fbc3e98` (144 files). Only `styles.css` differs from the `e112c662` artifact. |
| Preview | `ce0a7732-5498-48d1-a9d4-af1ee8c7080a`, branch `kinelab-unified-candidate`: 143/143 served paths byte-identical on the deployment host and alias. Hosted smoke passed on Chrome and Edge at 320 px and 1440 px. |
| Deployment | `5043898d-3096-4c23-9963-da2ed846ae03`, production, created from the `ce0a7732` API files map. Canonical moved from `bc240c7d…` to `5043898d…` at 2026-12-12T17:04Z. Apex and deployment host: 143/143 byte-identical; hosted smoke passed. |
| Rollback rehearsal | Rolled back to `bc240c7d…` (pointer confirmed at 671 ms; apex first served it at +1.3 s) and forward to `5043898d…` (873 ms; +1.2 s, 0 reversions in the 116 polls that followed). There were 0 HTTP errors in 301 polls of `styles.css`, the only differing path, over 90 s. A full apex byte check passed after the roll-forward; none ran during the rollback window. Both builds carry the same non-evicting importer, so no superseded importer was served. |
| Rollback reference | `bc240c7d-139e-4b22-b8a9-1018c6f44457`; then `8545762b…`. Do not delete either. |
| Abort criteria | As for `bc240c7d` above. |
| Evidence | [`5043898d-rehearsal-apex-poll.jsonl`](evidence/2026-12-12-promotion/5043898d-rehearsal-apex-poll.jsonl) (SHA-256 `2b56abafe2fdca76117c938e6bc7d23ab3ea9766c0a2ea50f490636a81e7d821`) and [`api-and-checks.json`](evidence/2026-12-12-promotion/api-and-checks.json) (SHA-256 `83df192a69e6ff799562a491d1fdf85920073f5cd9480e37d3fd23b42e80368f`). API timings and byte-check results are transcribed from the operator session's tool output. |

## Motion export-path deployment (D-M1, 2026-12-12)

Approved as D-M1 in the [migration request](MIGRATION_REQUEST_2026-12-12.md). The `kinelab-motion-preview` project's production branch is `preview`.

| Field | Value |
| --- | --- |
| Change | On top of `d45ff824…`'s files map, only `/export-page` and three modules (`session-storage.mjs`, `video-store.mjs`, `continuity-bundle.mjs`) were replaced, with the `07eccea9` bytes. The other 139 entries are unchanged. |
| Control files | The original `_redirects` and `_headers` were never recorded, so they were reconstructed from observed behaviour. They are committed as [`_redirects.txt`](evidence/2026-12-12-motion-export/_redirects.txt) (SHA-256 `ded4bb86370eb61aec509cd303b723a4736adf551a3bf41826e6fe35dd38d767`) and [`_headers.txt`](evidence/2026-12-12-motion-export/_headers.txt) (SHA-256 `41143c935cabe0254b2aa1c79e3fcaf4c588d12d4412f6bb02f54f5117fca5a4`). Both are byte-identical to the strings uploaded to `d31868ad` and `09b452f0`. `continuity-bundle.test.mjs` checks that `_redirects.txt` serves exactly the export page's module closure and keeps the 302 wildcard last. |
| Preview | `d47d7d22…` (first reconstruction) differed on 4 paths. `d31868ad-b0cd-4d68-8633-7d3e87747321` (branch `export-candidate`) matched `d45ff824` on 176/176 probed paths for status, Location and these headers: Content-Type, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, Cache-Control, Access-Control-Allow-Origin, Content-Security-Policy and X-Frame-Options. `X-Robots-Tag` is captured in the tables but not compared, because Pages adds it only on deployment-hash hosts. An independent adversarial check (`deleg_b60d293e`) covered 114 raw paths with GET and HEAD, including case variants, trailing slashes, `%2e%2e`, `%2F`, `%00`, `//` and unlisted `/src` modules, and found 0 differences from `d45ff824`. Only the intended export bytes differ, and 10/10 export paths match the `07eccea9` artifact. |
| Production | `09b452f0-ec57-4a50-bf3b-a0358bc16946`, created from the `d31868ad` files map at 2026-12-12T17:34Z. Same 176-path result before and after the rehearsal ([before](evidence/2026-12-12-motion-export/table-before-d45ff824.json), [after](evidence/2026-12-12-motion-export/table-after-09b452f0.json), compared with [`cmp_table.py`](evidence/2026-12-12-motion-export/cmp_table.py)). |
| Rollback rehearsal | Rollback to `d45ff824…`: pointer confirmed in 535 ms, apex `/export.html` switched at +1.6 s. Roll-forward: 505 ms, +0.5 s, 0 reversions in the 131 polls to the end of the log. 0 errors in 253 polls over 75 s ([log](evidence/2026-12-12-motion-export/motion-rehearsal-poll.jsonl)). The log records only which build each poll served. In the historical revision, terminal HTTP errors or network failures were logged as `ERR …`, and unexpected bodies as their raw hashes. All 253 entries are one of the two known builds (213 new, 40 old). **Limitation:** that revision of the poller followed redirects, and the canonical origin serves the same export bytes as `09b452f0`, so a 302 to canonical would also have been logged as `new`. The `new` entries therefore show the reviewed page was reachable, not that it came from the Motion origin. The no-redirect post-rehearsal table (176 paths, `/export.html` 200 on the Motion origin) is the evidence for that. The poller now refuses redirects and records status and response time. Pointer timings are transcribed from the Cloudflare API responses in the operator session. The old export page, with its unsafe advice, was live for 11.6 s. |
| Synthetic round trip | Motion origin export (videos unchecked) to canonical import passed in a throwaway headless profile ([script](evidence/2026-12-12-motion-export/roundtrip.py), [output](evidence/2026-12-12-motion-export/synthetic-roundtrip.txt)). The run also asserts that the page and its 7 modules all loaded as same-origin 200s with no redirect. No real data was used. |
| Independent review | `deleg_b60d293e`: **APPROVE**. It found no security regression relative to `d45ff824` or canonical; `Access-Control-Allow-Origin: *` on these public modules leaks nothing. Three should-fix findings (bidirectional enforcement of the module list, the out-of-date transition doc, and control-file digests) were applied on `completion/kinelab-final`. Hardening the export page with `frame-ancestors` and `camera=()` is out of D-M1's scope and is tracked in the [completion checklist](COMPLETION_CHECKLIST.md). |
| Rollback reference | `d45ff824-ffb7-4fb7-ab9e-340b23fa6ba2`. Do not delete it. |
| Operator | Hermes agent under the owner's D-M1 approval. |

Unchanged: the 302 wildcard and every non-export path on the Motion origin, the canonical project, `main`, DNS and all user data. Real-recording migration is limited to the owner pilot (D-M4) until it passes.

## D1 — KineLab Anatomy Cloud Preview (recovered)

| Field | Value |
| --- | --- |
| Pages project | `kinelab-anatomy-preview` |
| URL | https://kinelab-anatomy-preview.pages.dev |
| Status | Live, HTTP 200, HTTPS only, camera permission header `camera=(self)` |
| Canonical deployment | **Historical:** superseded on 2026-12-12T03:09Z by the ad hoc `8545762b…`; see the [provenance reconciliation](#provenance-reconciliation-2026-12-12-read-only). Recorded 2026-12-11: `112f6cc7-3c32-4ec2-aea5-12b296d680a6` (production, branch `anatomy-cloud-preview`), commit `d22b424ff68cb5b097bbc618e8f776f472bed8ed`, `commit_dirty=false` — promoted 2026-12-11 |
| Previous canonical deployment (rollback target) | `97bab679-95aa-4505-817c-69bce1f9ffbf` — still served at https://97bab679.kinelab-anatomy-preview.pages.dev, **not deleted** |
| Verified candidate deployment | `c735aa63-a5b6-4c28-bee6-3ec5b67dc99b` (preview, branch `kinelab-unified-candidate`), commit `51f2078a368987a1bbda586f244736167805f258`, `commit_dirty=false` |
| Candidate URL | https://c735aa63.kinelab-anatomy-preview.pages.dev |
| Base source commit | `02f2a38c28114f166806e0fded3f577ed08af54b` (`feat/kinelab-anatomy-development`) |
| Base tree | `e6c7ae8adf36e8542075e7ed787be74a5b42ee08` |
| Patch applied to base | 4 files modified, 1 file added (uncommitted patch, recovered from the deployment) |
| Recovered on branch | `recovery/kinelab-anatomy-cloud-preview-provenance` |
| Cloudflare deployment ID | `97bab679-95aa-4505-817c-69bce1f9ffbf` — confirmed by account inventory on 2026-12-11 |
| Reported deployment commit `c463d75e` | **Does not exist** in `sorensadrgit-art/clearcam` (HTTP 422 on the API) |
| Reported deployment branch `anatomy-cloud-preview` | **Does not exist** in the repository (HTTP 404) |

### Recovered patch

| File | Change | SHA-256 of deployed bytes |
| --- | --- | --- |
| `apps/kinelab-motion/index.html` | Added `<meta name="kinelab-anatomy-preview" content="cloud-preview-v1" />`; file rewritten with LF endings | `3db77bcdc4dee154fa9a41eeebe3c8fa2f4e3c27d677bbb3a6e488d7fc3f79e6` |
| `apps/kinelab-motion/src/app.mjs` | Replaced the inline loopback marker check with `readAnatomySurfaceAuthorization()` from the new gate module; import added | `8e61251f7e095b280955536ac1eb9c18138add1cf04a266d92cf795609a04ca3` |
| `apps/kinelab-motion/src/anatomy/dev-preview.mjs` | Copy updated: "local preview" wording removed from Study error and fallback messages | `0e3d4da01228f460932c50bf753197827b18eb4906b4487975f29bc985b3478e` |
| `apps/kinelab-motion/src/anatomy/dev-study-panel.mjs` | Copy updated: "local preview" wording removed from Study error messages | `392e800d5061b8efe7f9a59b0807286631ca832adc3aaca780d30ec2370ad87a` |
| `apps/kinelab-motion/src/anatomy/preview-gate.mjs` | **New file.** Authorization gate for the Anatomy development surface: local loopback marker OR the allowlisted HTTPS cloud-preview host, top-level window only | `a5cfc1476a13783f8e7b6b5e326937c9a6af741cbad797b5fc0cd95c05dd9cbd` |

### Reproduction check

Every file served by the live deployment was fetched and hashed against the reconstructed tree: **137 of 137 deployed files byte-identical, 0 differing, 0 missing.** Two further repository paths (`serve.py`, `docs/*`) are not deployed and correctly fall back to the Pages SPA index.

The gate authorizes exactly two origins: `http://127.0.0.1` with the `local-preview-v1` marker, and `https://kinelab-anatomy-preview.pages.dev` (plus its subdomains) with the `cloud-preview-v1` marker. Neither persisted settings nor query strings can satisfy it.

### Hosted runtime verification (2026-12-11)

Real browser against the live deployment, not a build response:

| Check | Result |
| --- | --- |
| HTTPS load | HTTP 200, `permissions-policy: camera=(self)`, `Cache-Control: no-cache` |
| Build marker | `kinelab-anatomy-preview` = `cloud-preview-v1` present in the served document |
| Console | **0 errors, 0 warnings, 0 unhandled rejections** across load, Study open, and reference toggles |
| Network | 61 resources loaded, **0 failed responses** |
| Anatomy surface | Mounts with 4 canvases; reference, muscle-group and joint-label controls present |
| Study view | Opens as a `<dialog>`, camera-free, states "Illustrative fictional model… not for clinical use" and "Licensed anatomical references: unavailable in this candidate" |
| Reference toggles | Body reference and muscle-group checkboxes toggle; with no camera the surface reports "Body reference is paused" rather than failing |

The "paused" state with no camera attached is the designed behaviour, not a fault: the preview deliberately requires a
consented camera before it draws a body. That is why physical-device qualification remains open.

### Release promotion (2026-12-11, deployment `112f6cc7`)

After PR #62 merged (commit `d22b424ff68cb5b097bbc618e8f776f472bed8ed`) and CI passed on that exact commit
(run `48847351684`, all jobs `success`), the release was built from the merged commit's committed Git blob bytes and
promoted to the canonical production branch `anatomy-cloud-preview`.

| Check | Result |
| --- | --- |
| Release build | `bash tools/kinelab-cloud-preview/build.sh` -> 140 files (139 served + `_headers`), manifest written |
| Asset upload | "Uploaded 0 files (139 already uploaded)" — every released asset was already in the project store with an identical hash |
| Deployment ID | `112f6cc7-3c32-4ec2-aea5-12b296d680a6` (production, branch `anatomy-cloud-preview`) |
| Recorded commit | `d22b424ff68cb5b097bbc618e8f776f472bed8ed`, `commit_dirty=false` |
| New deployment vs release artifact | **139 of 139 served paths byte-identical**, 0 differing, 0 errors |
| Canonical apex vs release artifact | **139 of 139 served paths byte-identical**, 0 differing, 0 errors |
| Previous deployment `97bab679` | still served, still **139 of 139 byte-identical**, **not deleted** — this is the rollback target |
| Hosted verification of the promoted apex | 4 canvases (`anatomy-canvas`, `pose-canvas`, `replay-canvas`, `analytics-chart`), all three anatomy overlay controls present, Study and camera controls present, "Illustrative reference only" provenance shown, 61 resources with 0 failed requests, 0 error banners |

The manifest was taken verbatim from the verified candidate deployment's own file map through the API. The earlier
hand-transcribed manifest is what produced the six HTTP 500 paths; see the build and deployment method section below.

### Candidate deployment verification (2026-12-11, deployment `c735aa63`)

The candidate deployment was verified against the live production deployment and against the local build.

| Check | Result |
| --- | --- |
| Deployment ID | `c735aa63-a5b6-4c28-bee6-3ec5b67dc99b` |
| URL | https://c735aa63.kinelab-anatomy-preview.pages.dev |
| Environment / branch | `preview` / `kinelab-unified-candidate` — the live production deployment `97bab679…` was **not** replaced |
| Recorded commit | `51f2078a368987a1bbda586f244736167805f258`, `commit_dirty=false` |
| Served files vs live deployment | **139 of 139 byte-identical**, 0 differing, 0 missing, 0 errors |
| Served files vs local build | **137 of 137 byte-identical** for the 137 runtime paths (`_headers` is a control file, not a served asset) |
| HTTPS load | HTTP 200, marker `cloud-preview-v1` present, `permissions-policy: camera=(self)` |

Real-browser functional verification against the candidate deployment, not a build response:

| Capability | Result |
| --- | --- |
| Anatomy surface mount | Mounts with 4 canvases (`anatomy-canvas` 300x150, `pose-canvas` 300x150, `replay-canvas` 640x480, `analytics-chart` 900x180) |
| Camera initialisation | Real webcam (`Integrated Webcam`, 1280x720) opens: `getUserMedia` returns a live track, video element `readyState 4`, `currentTime` advancing |
| Tracking pipeline | MediaPipe tasks vision WASM loads from `cdn.jsdelivr.net` (`vision_wasm_internal.js` / `.wasm`); pose, face, hand and holistic landmarkers are all instantiated |
| Live tracking result | HUD reports `NO POSE` / "No body detected" — correct for an empty scene, and the designed guidance ("Knee landmarks unavailable. Keep whole body and legs inside camera view.") is shown rather than a failure |
| Skeleton / muscle / joint overlays | All three checkboxes present and toggle state on change (`anatomy-dev-body`, muscle-group, joint-label); `angle-dim-toggle` cycles `AUTO → 2D → 3D → 2D` with the active badge following |
| Anatomical overlays | Body-reference control enables; the panel states "Illustrative reference only, not patient anatomy. Licensed head and hand models are not available in this build." |
| Study view | Opens camera-free, states "Illustrative fictional model… not for clinical use" and "Licensed anatomical references: unavailable in this candidate" |
| Error recovery | With camera permission denied the surface reports "Camera permission denied. Enable camera access in browser settings and retry." — a specific, recoverable instruction |
| Network | 61 resources loaded, **0 failed responses** |
| Console | **0 errors, 0 warnings, 0 unhandled rejections** |
| Performance | TTFB 46 ms, DOMContentLoaded 187 ms, load 189 ms |
| Responsive layout | At 360 / 390 / 430 / 768 / 1024 / 1440 / 1920 px: **horizontal overflow 0, 0 clipped controls**. The only elements extending past the viewport are the decorative `aria-hidden` ambient gradients and the HUD separator, both intentionally contained by `overflow-x: hidden` and `pointer-events: none` |

## D2 — KineLab Motion Preview

| Field | Value |
| --- | --- |
| Pages project | `kinelab-motion-preview` (legacy) |
| URL | https://kinelab-motion-preview.pages.dev |
| Status | **Resolved 2026-12-11.** Root URL returned HTTP 404 ("Deployment Not Found") because the project had no production deployment. It now serves an HTTP 301 redirect to the canonical unified preview, verified: root -> 301, following the redirect -> HTTP 200 at https://kinelab-anatomy-preview.pages.dev/ |
| Redirect deployment | `a3274ac9-515e-46d6-ba59-ce4277f3e838` (production, branch `preview`), commit `51f2078a368987a1bbda586f244736167805f258` |
| Redirect mechanism | A Pages `_redirects` rule `/* https://kinelab-anatomy-preview.pages.dev/:splat 301` plus a 513-byte `index.html` carrying a meta-refresh and canonical link, so the redirect survives if `_redirects` is ever ignored. The stub contains no application code. |
| Historical deployment | https://6b8b07e7.kinelab-motion-preview.pages.dev still returns HTTP 200 and is **not** deleted — retained for recording recovery and export, as required by the unification contract. |
| Reported deployment commit `be8bdaaa` | **Does not exist** in `sorensadrgit-art/clearcam` (HTTP 422) |

## D3 — Related previews on this account (not ClearCam)

`ironvane-preview` (https://ironvane-preview.sorensadr.workers.dev, HTTP 200) belongs to the IronVane release and is out of scope for this repository. It is listed only to keep the deployment inventory complete.

## Build and deployment method

The anatomy preview is a **static Pages upload of `apps/kinelab-motion/`** — no build step, no framework bundle, no `wrangler.toml` in the repository. The upload path is `wrangler pages project upload <dir>` driven by a scoped upload JWT, restricted by the helper at `%TEMP%/soren-cloudflare-preview-20261209/upload-preview.mjs`, which allowlists the target project names and accepts a one-shot upload credential on stdin.

### Method used on 2026-12-11 (reproducible, no API token required)

Two credentials are needed and neither is a general-purpose API token:

1. **A project-scoped upload JWT**, obtained from `GET /accounts/{account}/pages/projects/{project}/upload-token`.
   It authorizes only `/pages/assets/*` for that one project. It is the credential the repository's own
   `tools/kinelab-cloud-preview/build.sh` + `wrangler pages project upload` path uses, so the artifact bytes and
   the recorded asset hashes come from the same tool that produced the deployment.
2. **The session authorization** used to create the deployment itself (`POST /pages/projects/{project}/deployments`),
   which is the account-scoped operation and is not available to the upload JWT.

Sequence actually executed:

| Step | Command / call | Result |
| --- | --- | --- |
| Build from committed Git blob bytes | `bash tools/kinelab-cloud-preview/build.sh <dir>` | 138 files (137 runtime + `_headers`), SHA-256 manifest written, refuses to overwrite an existing output |
| Upload assets (anatomy) | `wrangler pages project upload <dir> --output-manifest-path <m>` | **"Uploaded 0 files (137 already uploaded)"** — the candidate bytes were already present in the project asset store |
| Upload assets (legacy redirect) | same, with the legacy project's own upload JWT | 1 file uploaded |
| Create deployment | `POST /pages/projects/{project}/deployments` with `manifest`, `branch`, `commit_hash`, `commit_message`, `commit_dirty`, `_headers` | deployment `c735aa63…` (candidate) and `a3274ac9…` (legacy redirect) |

**Lesson recorded from this deployment:** the `manifest` field must carry the Pages asset hashes that
`wrangler pages project upload` computed. Hand-transcribing that map is unsafe — a first attempt introduced 6
hash transcription errors, and those 6 paths returned **HTTP 500** at runtime while the other 131 served
byte-identical content. The manifest was then taken verbatim from the live deployment's own `files` map through the
API, which removed transcription from the path entirely. The corrected deployment was verified byte-for-byte
afterwards. **Do not hand-type the manifest.**

**The repository's `tools/kinelab-cloud-preview/deploy.sh` was not run as a single command.** It requires
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; `wrangler login` cannot complete in this environment
("Timed out waiting for authorization code"), and no general-purpose Pages token was available. The deployments above
were made by the same two steps the script performs — `wrangler pages project upload` for the assets, then the
deployment-creation API call with the exact commit metadata — so the path is proven, but the script itself is not
exercised end to end. Its policy is covered by three passing `deploy-policy` tests: it rejects the legacy Motion
project, rejects replacing the canonical live preview, and requires scoped credentials before doing anything. Running
it unmodified needs a token with Pages write scope.

### Artifact manifest (candidate `c735aa63`, 139 served paths)

139 paths are served: the 137 runtime files the build produces, plus `/assets/anatomy/manifest.json` and
`/assets/anatomy/CREDITS.md`. Those two are **not** in `apps/kinelab-motion/` in Git; they are the PR0 anatomy
descriptor files from `tools/kinelab-anatomy-pr0/assets/anatomy/`. Both are byte-identical to the repository copies
(SHA-256 `a8174f59…7acf` and `15e28bc4…e896c` respectively). `build.sh` now emits both at `/assets/anatomy/`, so the
artifact reproduces the deployed file set exactly rather than relying on the live deployment's file map.

**The build is now the single source of truth for the served file set.** A rebuilt artifact was compared path by path
against the live production deployment: **139 of 139 served paths byte-identical, 0 differing, 0 errors.**

## Rollback drill (2026-12-11, executed and measured)

**Result: PASS. Rollback completed in 1.8 seconds with zero downtime.**

The rollback was rehearsed against the real production project, not simulated.

### The mechanism

Cloudflare Pages exposes a first-class rollback endpoint:

```
POST /accounts/{account}/pages/projects/{project}/deployments/{deployment_id}/rollback
```

It **repoints** the project's canonical deployment at an existing successful production deployment. It does not
rebuild, re-upload assets, or create a new deployment — the target deployment's own URL keeps serving, and the
project's apex follows the canonical pointer. The target's `modified_on` timestamp is the evidence of the switch.
Preview deployments are **not** valid rollback targets; only successful production deployments are.

The endpoint is idempotent and safe to re-issue: the drill ran forward to the release and back again with no
intermediate state.

### Measured drill

| Step | Action | Result |
| --- | --- | --- |
| 1 | Roll back to `97bab679-95aa-4505-817c-69bce1f9ffbf` | `canonical_deployment` switched from `112f6cc7…` to `97bab679…`; the target's `modified_on` moved to `2026-12-11T19:54:23Z` |
| 2 | Continuous apex availability monitor, 3-second interval | **53 consecutive polls, all HTTP 200, zero non-200 responses, zero downtime** across both switch directions |
| 3 | Roll forward to `112f6cc7-3c32-4ec2-aea5-12b296d680a6` (the release) | `canonical_deployment` switched back; **measured elapsed 1,829 ms**, confirmed on the second poll |
| 4 | Content verification after roll-forward | Apex vs the merged-commit build: **139 of 139 served paths byte-identical**, 0 differing, 0 errors |
| 5 | Browser verification after roll-forward | 4 canvases, marker `cloud-preview-v1`, all three anatomy overlay controls, Study and camera controls present, illustrative-only provenance shown, 61 resources with 0 failed requests, 0 error banners |

### Recorded procedure for a future rollback

```
POST /accounts/{aid}/pages/projects/kinelab-anatomy-preview/deployments/{target_id}/rollback
```

Then confirm: `GET /pages/projects/{project}` shows `canonical_deployment.id == {target_id}`, the apex returns 200,
and a byte comparison against the target deployment's own file map passes.

### Abort criteria

Abort and escalate rather than continue if any of these are true:

- The apex does not return HTTP 200 within 60 seconds of the rollback call.
- The byte comparison against the target deployment shows any differing or missing path.
- The target deployment is a **preview** environment deployment (not a valid rollback target).
- The target's `latest_stage.status` is not `success`.
- Any recorded user data would be orphaned by the switch — never delete the deployment being rolled away from, and
  never delete `6b8b07e7…`, which holds the historical recording origin.

### Measured recovery

| Metric | Value |
| --- | --- |
| Canonical pointer switch | **1,829 ms** |
| Downtime observed | **0** (53/53 polls HTTP 200) |
| Verification cost | 139-path byte comparison, ~16 s |
| Operator | Hermes Agent, on owner request |
| Rollback targets verified | `97bab679…` (previous production) and `112f6cc7…` (current release) |

After the drill, the release deployment `112f6cc7…` was the live canonical deployment (superseded on 2026-12-12 by the
ad hoc `8545762b…`; see the provenance reconciliation), and `97bab679…` remains
available as a rollback target. Nothing was deleted; the deployment history is unchanged apart from the
`modified_on` timestamps the rollback legitimately updates.

## Rollback

The only known-good reference for this project is the pre-T36 source anchor `d2b17e11a7299322a8c18045f078afc431833280` (tree `5abab1c22fccb50feedfa58f405174b2218f41e0`, identical to `main` at `73bee9355b06463df237ee0c5943b5f3ef91b229`). That is a **source** reference, not a verified deployment target: no deployment ID, artifact digest, recovery timing or operator has been recorded for any hosted ClearCam deployment. A staged rollback drill remains outstanding and is a release blocker.

## Outstanding deployment work

- **Deploy IDs are now captured** for both live deployments, with the artifact manifest and commit SHA. Remaining:
  retain the artifact digest and operator for each.

- **Record provenance for `8545762b…` and `d45ff824…`** (operator, approval, full SHA, command, artifact digest and
  rollback reference), or replace them only through an approved, recorded deployment. G7 is met for the
  promoted builds; see the [promotion records](#production-promotion-of-07eccea9-2026-12-12).

- ~~**`build.sh` does not emit the two anatomy descriptor files**~~ — **Fixed 2026-12-11.** `build.sh` now includes
  `/assets/anatomy/CREDITS.md` and `/assets/anatomy/manifest.json` from their committed PR0-bench locations, so the
  build output reproduces the deployed file set exactly. Verified: a rebuilt artifact is **139 of 139 served paths
  byte-identical** to the live production deployment. A regression test
  (`build reproduces the full served file set including the anatomy descriptors`) pins it.

- ~~**Record a known-good deployment with digest, operator and measured recovery, then rehearse rollback.**~~
  **Done 2026-12-11** — see "Rollback drill" above. Measured: 1,829 ms to switch canonical deployment, zero
  downtime across 53 polls, 139 of 139 served paths byte-identical after roll-forward, with the operator and abort
  criteria recorded.

- **Do not delete the legacy Motion project** until historical-origin recording export and recovery checks are
  done. Its historical deployment `6b8b07e7…` still serves HTTP 200 and is deliberately preserved.

- Re-run the hosted runtime verification after any redeploy and record the result here, so the ledger stays the
  authoritative deployment record rather than a build log.

## Unified preview decision (2026-12-11)

See [Unified KineLab deployment contract](UNIFIED_KINELAB_DEPLOYMENT.md). D1 is the single canonical unified Motion + Anatomy preview. D2 is legacy and must not receive new app deployments. Candidate uploads target an isolated branch of D1; stable promotion remains governed by T36 HOLD. The one exception is the owner-authorized 2026-12-12 promotion of the preview-grade `e112c662` and `07eccea9` builds to D1, which is not a release, beta or T36 acceptance. The runtime authorization and existing deployments are unchanged. The historical D2 deployment remains available until data preservation and retirement are verified.

## ClearCam NVR stream-restart reconciliation (2026-12-13, source only)

**No deployment, promotion or rollback.** This records engineering work that reached GitHub as
[PR #92](https://github.com/sorensadrgit-art/clearcam/pull/92) (`fix/clearcam-hermes-vps-reconciliation`).
The branch was cut from `main` at `d0fae6c`; merge commit `7d86bd7` brought `origin/main` **into** the
branch (PRs #89, #90, #91 integrated), not the reverse — `main` is untouched and the PR is open. Nothing
was published to any hosted target and no camera, NVR process or real recording was touched.

| commit | content |
| --- | --- |
| `7fb8994` | same-day restarts made freshness-safe, serialised per camera and budget-bounded (`clearcam.py`) |
| `ae0e90d` | disposable synthetic FFmpeg/HLS suite plus the shared AST loader `test/restart_harness.py` |
| `36bf170` | publish the restarted writer/reader pair while holding the camera lock |
| `4aa2616` | `test/test_privacy_boundaries.py` plus `.env` ignore rules |
| `d2e0ee4` | three new steps in the `python-tests` CI job |
| `a5d2bb1` | anchor stream freshness on playlist size and inode as well as `mtime` |
| `7d86bd7` | merge `main` `5fa6a8b` into the branch (PR #89, #90, #91 integrated) |
| `2a1bdd2` | CI installs ffmpeg so the real-process cases run instead of skipping |
| `e3012c0` | the HLS suite closes the reader pipes it leaks |
| `a466ef3` | PR #92 review findings: single in-lock publish at every call site, no reader on a dead source, bounded runtime camera add, harness/AST/privacy test repairs |
| `76fd98a` | docs only (this record and checklist row E11) — CI green, run 49071075449: stub `Ran 15 tests in 7.395s`, real ffmpeg `Ran 3 tests in 41.537s`, privacy `Ran 4 tests in 0.006s`, no warnings, no errors |
| `cf89f2a` | docs only: final CI evidence (run 49071383945, all four jobs success) |
| `8294c3e` | second review pass: the dotenv-template exemption no longer waives every secret pattern (`secrets/aws.example` is flagged again), ledger rows put in commit order — CI green run 49071762404 (head until the third round) |
| `d98ab3d` | docs only: checklist row E11 and this table name `8294c3e` as head with its CI evidence |
| `a239bad` | third review pass (chatgpt-codex-connector, P1): a camera whose writer died before it muxed anything published no reader, so `frame_loop` raised `KeyError` into its own handler and never reached the failed-read counter that re-opens the camera — recovery now treats a missing reader as a failed read, and `start_time` is seeded on the first failed read |
| `05aca90` | docs only: the three review rounds recorded, stale scratch-harness claim removed |
| `672b06e` | `test(stream)`: the virtual-clock budget retires `frame_loop` through the loop's own camera-directory exit instead of raising, so the passing path no longer prints a thread traceback into the CI log (seen on run 49073510920) — CI green run 49073915004 (head until the fourth round): stub `Ran 16 tests in 6.957s`, real ffmpeg `Ran 3 tests in 41.544s` with `binary=/usr/bin/ffmpeg codec=libx264`, privacy `Ran 4 tests in 0.007s`, no warnings, no traceback, no errors |
| `f564276` | `docs(engineering)`: CI evidence for `672b06e` (run 49073915004) recorded in row E11 |
| `8ccd4ca` | `docs(engineering)`: the local ffmpeg figure replaced by the measured 36.0 s (35.8–36.3 s across runs, 41.5 s on the runner) — the published 36.3 s was carried over from a different run |
| `5f9094f` | `fix(stream)` + `test`: fourth review round — `frame_loop`'s missing-reader recovery must not fire for VOD sources. `_open_ffmpeg` never spawns a raw reader for a file source, yet `start()` launches `frame_loop` for every camera (upstream `todo non vod only`), so the fallback treated that absence as a dead live stream and terminated a healthy HLS writer roughly every 36 s, replaying the file from its top. Pinned by `test_a_vod_camera_without_a_reader_leaves_its_writer_alone`, which fails alone when the guard is removed |
| `2cf103f` | `docs(engineering)`: fourth round recorded, and the thread breakdown corrected — it summed to 27 against a stated 28, because the second round answered three threads, not two |
| `d060aa3` | `docs(engineering)`: fifth review round, three defects in the records themselves — a literal `\u2013` that should have been an en dash, an unbalanced `**` left in the `672b06e` row, and the measurement block still reporting 16 stub cases after the VOD case made it 17. CI: run 49075879655 on `d060aa3` success (stub `Ran 17 tests in 7.066s`, real ffmpeg `Ran 3 tests in 41.572s`, privacy `Ran 4 tests in 0.009s`, node 1418/1418) |
| `2802191` | `docs(engineering)`: fifth round recorded at 33 threads (docs only) |
| `fa77c20` | `test(stream)`, code head: the scratch harness's R11 stand-down check became `test_a_restart_already_in_flight_makes_frame_loop_stand_down`. A case thread holds the per-camera RLock, so `frame_loop` must stand down, must not restart, and must recover once the lock is free; replacing the non-blocking acquire with a blocking one fails the `standing down` assertion after **153 restart attempts across 1870 virtual-clock iterations** (measured: `Ran 18 tests in 27.671s FAILED (failures=1)`; the case's own 20 s wall budget ends it, so the mutant keeps restarting a stream whose restart is already running). CI green run 49077159401: stub `Ran 18 tests in 7.081s`, real ffmpeg `Ran 3 tests in 41.549s` (`/usr/bin/ffmpeg`, libx264), privacy `Ran 4 tests in 0.007s`, node 1418/1418 |
| `4d9714b` | `docs(engineering)`: sixth review round — the ledger's "current head" marker deleted rather than refreshed (a row cannot mark its own commit current), rows for `2802191`/`fa77c20` added, and two stale figures corrected. CI green 49077652267 |
| `1b0e0f6` | `docs(engineering)`: seventh review round — two of my own claims re-measured rather than re-asserted: the stand-down mutant fails the `standing down` assertion after 153 restart attempts across 1870 virtual-clock iterations (`Ran 18 tests in 27.671s FAILED (failures=1)`, ended by the case's 20 s wall budget), and the harness is "R0 through R17 with R9 absent" = 17 checks. CI green 49078292618, 49078288138 |
| `bb5ffd5` | `docs(engineering)`: the thread count scoped to a commit (`as of 1b0e0f6`) instead of restated as a live figure, and rows for `4d9714b`/`1b0e0f6` added. CI green 49078703872, 49078700130 |
| `c4b5de2` | `test(stream)`: eighth review round — the `build(tmp, "cam", ready="never")` + pop-both-dicts setup shared by the three frame_loop cases extracted as `capture_without_a_reader`. Teeth re-verified after the refactor by mutation: disabling the VOD guard still fails exactly `test_a_vod_camera_without_a_reader_leaves_its_writer_alone` (`Ran 18 tests in 8.019s FAILED (failures=1)`), and the unmutated suite is `Ran 18 tests in 7.188s OK`. CI green 49079566411, 49079562359 |

Measured at code head `fa77c20` (`python3` 3.14.9, system interpreter, no venv): stream-restart stub
suite **Ran 18 tests, OK** in 7.3–7.9 s (also OK under `-O` and under `-W error::ResourceWarning`); synthetic FFmpeg/HLS suite **Ran 3 tests, OK** in 36.0 s against `/opt/clearcam/bin/ffmpeg`
with `libx264` (the binary is host-local and ignored by `.gitignore`); privacy-boundary suite **Ran 4 tests,
OK**; Motion suite **1418 pass / 0 fail**. The third-round recovery fix is pinned by
`test_a_camera_that_never_published_a_reader_still_recovers` (real `frame_loop`, virtual clock; reverting
the fix fails it after 4001 sleeps with zero restarts). The throwaway structural harness used
during development (`hermes-verify-clearcam.py`, 17 distinct R-series checks — R0 through R17 with R9 absent, written at 19 `check()` sites; its own counter prints 31 and 25 result lines print, 3 G + 4 J + 18 R) was never committed; every check is now covered
by the committed suites, the last one standing being R11, converted in `fa77c20`. Coverage was checked
by mutation, not by assertion count: deleting the in-lock publish fails exactly
`test_the_restart_publishes_before_it_releases_the_lock`, and deleting the size/inode clause fails exactly
the two clock-tick cases while the suite slows from 7.0 s to 187.1 s.

**Deployment-trigger reading for this branch.** `render.yaml` line 17 declares `autoDeployTrigger: 'off'`,
but the PR #89 (03:19:50 UTC) and PR #90 (03:59:54 UTC) merges both published without a manual deploy.
The dashboard setting itself has not been read; what is established is the observed behaviour, which is
what a merge would repeat. *2026-12-25: this has since been read; Auto-Deploy is off ([record](#render-deployment-of-8a6fba8-2026-12-25)), so a merge no longer publishes.* This branch is not docs-only: it modifies
`apps/kinelab-motion/src/tracking/auto-frame.mjs`, which is served. A merge would therefore republish
`cam-tracker.onrender.com` with changed application bytes, not an identical publish. Either flip the
dashboard toggle to Off first, or treat the merge as a deploy decision and authorize it against the exact
reviewed SHA. CI on the pushed head is recorded in [the completion checklist](COMPLETION_CHECKLIST.md) row
E11.

**Still open after this work.** Restart behaviour is proven against a synthetic `lavfi testsrc` source only;
live-camera timing (encoder warm-up, `hls_time` granularity, network stalls) remains unverified by choice,
because running the NVR needs separate authorization. The `st_mtime + 1.0 > reclaimed_at` slack still admits
a late flush from a writer that survived `wait(5)`; the code says so at the anchor. KineLab production
qualification, T36 and every migration stay on **HOLD**.
