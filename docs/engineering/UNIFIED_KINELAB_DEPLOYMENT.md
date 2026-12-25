# Unified KineLab deployment contract

Decision: KineLab Motion and Anatomy are one product, one app runtime (`apps/kinelab-motion/`), and one canonical preview project. Anatomy, movement tracking, Study, recording, and biomechanics are modules of that same app; no duplicate camera, state, recording store, or backend is introduced.

*2026-12-25: the deployment IDs below are from 2026-12-11. The canonical preview now serves `5043898d-3096-4c23-9963-da2ed846ae03` ([record](DEPLOYMENT_LEDGER.md#production-promotion-of-07eccea9-2026-12-12)).*

| Role | URL / target |
|---|---|
| Current canonical unified preview | https://kinelab-anatomy-preview.pages.dev |
| Verified deployed artifact | https://97bab679.kinelab-anatomy-preview.pages.dev |
| Cloudflare deployment ID | `97bab679-95aa-4505-817c-69bce1f9ffbf` |
| Future isolated candidate (same project) | `kinelab-unified-candidate` branch alias; not yet deployed |
| Legacy Motion preview | https://kinelab-motion-preview.pages.dev (HTTP 404) |
| Legacy historical deployment | https://6b8b07e7.kinelab-motion-preview.pages.dev (HTTP 200); preserve for access/export |
| Eventual production | `kinelab.sorensadr.com`, subject to the existing release gates; not configured |

## Evidence and boundaries (2026-12-11)

- Cloudflare inventory confirmed the canonical deployment ID and its success status. The provider-reported commit `c463d75e...` was not available as a GitHub ref; PR #59 recovered its deployed source, and PR #60 incorporates the recovery. Base for this consolidation: `f9d66fbb80e3b20029727a178750d6e772ae6524`.
- Direct HTTPS checks from the audit workstation returned 200 for the unified preview, with the existing cloud-preview marker and camera permission policy; the legacy project's root returned 404 and its historical deployment returned 200.
- The existing preview-host runtime authorization is unchanged. The preview is not an accepted clinical release; the host/marker gate is not user authentication. Do not extend the allowlist, disable release gates, publish held assets, or claim validation from this audit.
- Motion tests: 1,343 passed. Offline/PR0 tests: 261 passed after restoring exact committed LF bytes in the isolated audit checkout (Windows autocrlf had changed fixture hashes). New deployment/build policy tests: 5 passed.
- Local recordings/settings are origin-scoped. Before retiring historical URLs, users must export recordings where applicable and verify any supported import/migration; no cross-origin copying or automatic transfer is assumed. Never delete a deployment containing the only accessible copy of user data.

## One build and deployment path

Build committed runtime files only with `bash tools/kinelab-cloud-preview/build.sh <new-output-dir>`. It writes an exact-byte SHA-256 manifest and refuses to overwrite an existing output or manifest. Tests and offline assets stay outside the package.

After the required owner/release authorization, the candidate-only deploy tool targets the existing canonical Pages project and isolated branch. It rejects the legacy project, refuses stable promotion, requires exact HEAD metadata and a clean checkout, and uses the documented Pages deploy command. Record candidate deployment ID, manifest, device tests, and rollback evidence in the deployment ledger. There is no automatic production publication.

T36 remains HOLD. Canonical production DNS, live deployment replacement, and deletion of the old preview are deferred until the required verification and acceptance are recorded. No Railway, Render, Supabase or IronVane changes are needed for this browser-only KineLab consolidation.
