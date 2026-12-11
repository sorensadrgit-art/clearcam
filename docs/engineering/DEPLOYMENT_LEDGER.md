# Deployment ledger — ClearCam / KineLab Motion

Single authoritative record of what is deployed, from which source, and how to reproduce it. This file exists because the previous release had no deployment record: the anatomy preview was live with no recoverable commit, branch or ledger entry.

## D1 — KineLab Anatomy Cloud Preview (recovered)

| Field | Value |
| --- | --- |
| Pages project | `kinelab-anatomy-preview` |
| URL | https://kinelab-anatomy-preview.pages.dev |
| Status | Live, HTTP 200, HTTPS only, camera permission header `camera=(self)` |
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

## D2 — KineLab Motion Preview

| Field | Value |
| --- | --- |
| Pages project | `kinelab-motion-preview` |
| URL | https://kinelab-motion-preview.pages.dev |
| Status | Root URL returns HTTP 404; historical deployment https://6b8b07e7.kinelab-motion-preview.pages.dev returns HTTP 200 (verified 2026-12-11). Retain as a legacy recovery/export source, not a separate app. |
| Reported deployment commit `be8bdaaa` | **Does not exist** in `sorensadrgit-art/clearcam` (HTTP 422) |

## D3 — Related previews on this account (not ClearCam)

`ironvane-preview` (https://ironvane-preview.sorensadr.workers.dev, HTTP 200) belongs to the IronVane release and is out of scope for this repository. It is listed only to keep the deployment inventory complete.

## Build and deployment method

The anatomy preview is a **static Pages upload of `apps/kinelab-motion/`** — no build step, no framework bundle, no `wrangler.toml` in the repository. The upload path is `wrangler pages project upload <dir>` driven by a scoped upload JWT, restricted by the helper at `%TEMP%/soren-cloudflare-preview-20261209/upload-preview.mjs`, which allowlists the target project names and accepts a one-shot upload credential on stdin. No Cloudflare API token is present in this environment, so the agent cannot enumerate deployments, capture a deployment ID, or perform a deployment unaided.

## Rollback

The only known-good reference for this project is the pre-T36 source anchor `d2b17e11a7299322a8c18045f078afc431833280` (tree `5abab1c22fccb50feedfa58f405174b2218f41e0`, identical to `main` at `73bee9355b06463df237ee0c5943b5f3ef91b229`). That is a **source** reference, not a verified deployment target: no deployment ID, artifact digest, recovery timing or operator has been recorded for any hosted ClearCam deployment. A staged rollback drill remains outstanding and is a release blocker.

## Outstanding deployment work

- Cloudflare deployment ID captured; retain the associated artifact digest and rollback evidence.

- Rebuild a replacement preview from a verified GitHub commit and byte-compare it against this deployment.

- Record a known-good deployment with digest, operator and measured recovery, then rehearse rollback.

- Retire the legacy Motion project only after historical-origin recording export and recovery checks.
- Re-run the hosted runtime verification after any redeploy and record the result here, so the ledger stays the
  authoritative deployment record rather than a build log.

## Unified preview decision (2026-12-11)

See [Unified KineLab deployment contract](UNIFIED_KINELAB_DEPLOYMENT.md). D1 is the single canonical unified Motion + Anatomy preview. D2 is legacy and must not receive new app deployments. Candidate uploads target an isolated branch of D1; stable promotion remains governed by T36 HOLD. The runtime authorization and existing deployments are unchanged. The historical D2 deployment remains available until data preservation and retirement are verified.
