# Isolated Pages staging qualification (2026-12-13 UTC)

Owner instruction on 2026-12-12: provision isolated Cloudflare staging following the authorized scope in
[`ISOLATED_STAGING.md`](../../owner-packet/ISOLATED_STAGING.md). Synthetic data only. No live project, DNS, custom
domain, Git integration, bindings, secrets, analytics or paid product was changed. The live Anatomy deployment was
only read (its asset map, to reuse verified blobs; and its canonical pointer before and after the rehearsal).

## Project

| Field | Value |
| --- | --- |
| Project | `kinelab-qualification-staging`, id `e4d62ad7-bde1-4f68-9d04-6b5c9d401579`, created 2026-12-13T02:17:46Z |
| Host | https://kinelab-qualification-staging.pages.dev (pages.dev only) |
| Internal production branch | `qualification-staging` (staging pointer only; not GitHub `main`) |
| Readback at creation | `source: null`, no env vars or bindings, no web analytics, no custom domain |

## Deployments

| Deployment | Source commit | Git tree | Canonical manifest SHA-256 | Staging `_headers` SHA-256 | Status |
| --- | --- | --- | --- | --- | --- |
| `77bd675e-8708-4c91-a453-cc0ba7b85d3c` | `07eccea919bef9d1ee9ba29c1db811fc2cc4c7d2` (baseline, the bytes live on Anatomy `5043898d`) | `f14bf437f681be8dca7b5d52009835edbc1d5610` | `a91d912acb93cae44a9033bb1f9743b63fa83e6ae05da899b4ce66128fbc3e98` | `d2bfe7ce…8237` | Rollback target |
| `4e58c8ee-d1d1-4051-89dc-c900391557da` | `00ee9e27ca43608010ea1bc28a730c0655ca0986` (main after #87) | `931f89df6a92e58e57d869c7b36ca1cc8e4c3760` | `0fc773c5cb4f0d146a7f0a930af2be0046e8b53ad7ded0a5312182d1677cfdf7` | `e1070a45…ad94` | Canonical staging candidate |
| `2b4594e1-…`, `19353056-…` | Same two sources | — | Same | Defective staging control | Superseded, retained; see finding |

Each source was built twice from a clean detached worktree with `tools/kinelab-cloud-preview/build.sh`; both
manifests matched (144 files including `_headers`). The asset map for the baseline was copied from the live `5043898d`
deployment and verified by SHA-256 of its canonical JSON before posting; the candidate map is that map plus the ten
changed entries, verified the same way. Staging `_headers` differ from the canonical file only by
`X-Robots-Tag: noindex` inside the site-wide `/*` block ([baseline](baseline-staging-headers.txt),
[candidate](candidate-staging-headers.txt)).

**Finding (staging control, fixed):** the first pair appended a second `/*` block for `noindex`. Pages then dropped the
first `/*` block, so `/` lost `Permissions-Policy` and the site `Referrer-Policy` while the export rules still applied.
The raw-header check caught it. The replacement deployments merge the line into the single `/*` block. Never add a
second identical path rule to a release `_headers` file.

## Results

- **Bytes:** [`bytecheck.py`](bytecheck.py) — baseline hash host, candidate hash host and the staging alias each served
  143 of 143 artifact paths byte-identical, 0 differing, 0 errors.
- **Hosted behavior:** [`staging_check.py`](staging_check.py) on Chrome 158.0.8127.109 and Edge 159.0.4402.55 —
  [candidate alias](candidate-alias-check.txt) and [baseline hash host](baseline-hash-check.txt): `FAILURES: none`.
  On the candidate: `/` keeps `camera=(self)`; `/export.html` 308 to `/export`; `/export` serves one hardened
  `Permissions-Policy` (camera, microphone, geolocation, accelerometer, gyroscope, magnetometer denied), the exact
  CSP and `X-Frame-Options: DENY`; framing from an opaque origin is blocked by an explicit `frame-ancestors` denial;
  a synthetic fake-device camera opens on the app origin; JSON export of two telemetry-only synthetic sessions
  leaves source storage unchanged (oversized video exports are covered only by the Node `continuity-bundle` tests,
  not by any hosted or browser check); a fresh
  profile imports 2, a duplicate re-import adds 0,
  telemetry reads back, settings are unchanged with **Also restore settings** unchecked; no outbound request and no
  page error. The baseline matches today's live export behavior (no export hardening).
- **Anatomy:** the unmodified artifact keeps the Anatomy surface gated off on this host, as designed. Full hosted
  Anatomy needs a separately reviewed staging-only artifact variant and is **NOT RUN**.
- **Rollback rehearsal (staging only):** [poll log](rehearsal-poll.jsonl), 512 polls over 150 s of
  `/src/sessions/session-storage.mjs`, 0 errors, max 125 ms. Rollback to `77bd675e` at 02:25:31.964Z: pointer readback
  1,832 ms, first baseline bytes at +2.19 s. Roll-forward to `4e58c8ee` at 02:26:13.796Z: pointer readback 1,784 ms,
  first candidate bytes at +0.92 s, three transitional baseline responses, then 240 candidate responses with no
  reversion. Live Anatomy `5043898d` and Motion `09b452f0` canonical pointers were identical before and after.

## Not covered here

The three scripts were tightened after review on PR #88 (fixed allowlisted paths, same-origin redirect check, network
errors and a missing framing denial recorded as failures). The byte and hosted results above were re-run with the
committed versions. The rehearsal poll log was captured with the earlier argument handling; its polling logic is
unchanged. New runs write a new timestamped log and never overwrite this one.

Physical cameras and devices, iOS/Android, assistive technology, the Render origin, the legacy Motion origin, real
recordings and any formal acceptance. T36 remains HOLD.
