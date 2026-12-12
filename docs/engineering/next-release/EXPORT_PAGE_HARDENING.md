# Export-page hardening (prepared; HOLD for the next approved release)

**Status: not deployed.** PR #85 merged the canonical build changes into development. The D-M1 **recovery route** is
already live on Motion `09b452f0`; the new export **headers** are not live on either origin. Qualify them on isolated
staging first. Do not deploy either origin without separate live-release authorization.

| Change | Where | Effect |
| --- | --- | --- |
| No framing | `Content-Security-Policy: … frame-ancestors 'none'` and `X-Frame-Options: DENY` on `/export` and `/export.html` | A third-party page cannot frame the export page and trick a user into clicking **Export all** (a local download). |
| Explicit permissions blocks | `! Permissions-Policy` then `camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=()` | Export denies the named browser capabilities. The main app keeps `camera=(self)`. |
| Strict CSP for the page | `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'` | Only same-origin scripts load; the inline `<style>` and `data:` favicon are the only exceptions the page needs. |
| Stale comment | `apps/kinelab-motion/export.html` | Removes "the planned redirect exception is on hold", which D-M1 made untrue. |

- **Canonical site:** `tools/kinelab-cloud-preview/build.sh` emits the rules; `build-policy.test.mjs` asserts them.
- **Motion origin:** [`motion-export-headers.proposed.txt`](motion-export-headers.proposed.txt) is the committed D-M1 `_headers` with the
  same additions on `/export-page`, `/export` and `/export.html`. Upload it only together with the then-current `_redirects.txt`.

## Verification done (local, no deployment)

`tools/kinelab-cloud-preview/hardening_check.py` serves the built artifact with its `_headers` applied in file order
(Cloudflare Pages semantics: every matching rule applies; `! Name` removes only what earlier rules added) and drives
real Chrome and Edge. It checks both export routes for camera and accelerometer policy denial and the magnetometer
header, checks a synthetic JSON download and the framing restriction, and opens a fake camera on the app origin with
the app policy intact. No physical camera or hosted header behavior is tested by this script.

## Verification required at release (cannot be done locally)

1. After staging authorization, capture GET response headers on `/export`, on `/export.html` without redirects, and
   on its final document. The final export document must return 200 with one `Permissions-Policy` denying all six named
   capabilities, the exact export CSP, and `X-Frame-Options: DENY`; `/` must still allow `camera=(self)`. Record the redirect
   separately. Check that the served bytes match the pinned artifact.
2. Use fresh Chrome and Edge profiles on staging for the browser checks. Seed only synthetic recordings; verify
   standalone JSON export, import and replay, camera startup on the app, no export camera permission, and a blocked
   cross-origin frame of the export page. Record permission and denial outcomes, download counts, and any CSP or page
   errors. `hardening_check.py` serves a **local directory**; it cannot test an HTTPS deployment.
3. If a future Motion-origin hardening release is authorized, use `motion_table.py` with its preview URL and the exact
   canonical artifact as its two arguments. Compare the resulting table against the committed `table-after-09b452f0.json`
   in `../evidence/2026-12-12-motion-export/`: the path set, status, and Location must be invariant, and only CSP,
   Permissions-Policy and X-Frame-Options may change on `/export`, `/export.html`, `/export-page` and the export query
   variant. Ignore only the Pages-added `X-Robots-Tag` mismatch on hash hosts; verify all served export documents and
   modules byte-for-byte against the reviewed artifact using the `SERVED` map in `cmp_table.py`. That historical
   comparator tests the D-M1 transition and is **not** an approval test for this header change.
