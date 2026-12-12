# Export-page hardening (prepared; HOLD for the next approved release)

**Status: not deployed.** This branch (`feat/kinelab-export-page-hardening`, from development `4261435f`) prepares two
reviewer follow-ups from the D-M1 review (`deleg_b60d293e`). Neither is a regression; both apply only when the owner
approves the next release. Applying them needs a new deployment of each project, so they must not be deployed on their own.

| Change | Where | Effect |
| --- | --- | --- |
| No framing | `Content-Security-Policy: … frame-ancestors 'none'` and `X-Frame-Options: DENY` on `/export` and `/export.html` | A third-party page cannot frame the export page and trick a user into clicking **Export all** (a local download). |
| No camera or sensors | `! Permissions-Policy` then `camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=()` | The export page cannot use the camera even if a bug or injected script tried. The main app keeps `camera=(self)`. |
| Strict CSP for the page | `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'` | Only same-origin scripts load; the inline `<style>` and `data:` favicon are the only exceptions the page needs. |
| Stale comment | `apps/kinelab-motion/export.html` | Removes "the planned redirect exception is on hold", which D-M1 made untrue. |

- **Canonical site:** `tools/kinelab-cloud-preview/build.sh` emits the rules; `build-policy.test.mjs` asserts them.
- **Motion origin:** [`motion-export-headers.proposed.txt`](motion-export-headers.proposed.txt) is the committed D-M1 `_headers` with the
  same additions on `/export-page`, `/export` and `/export.html`. Upload it only together with the then-current `_redirects.txt`.

## Verification done (local, no deployment)

`tools/kinelab-cloud-preview/hardening_check.py` serves the built artifact with its `_headers` applied in file order
(Cloudflare Pages semantics: every matching rule applies; `! Name` removes only what earlier rules added) and drives
real Chrome and Edge. It checks that the export works, that there are no CSP violations or page errors, that the camera
and accelerometer are disallowed, and that a cross-origin `<iframe>` is blocked by `frame-ancestors 'none'`. The main
app keeps `camera=(self)`.

## Verification required at release (cannot be done locally)

1. Deploy the candidate as an isolated **preview** only (never production first), then read back the real headers:
   `curl -sI https://<preview>/export` and `/export.html`. Each must show exactly one `Permissions-Policy`, with
   `camera=()`, plus the CSP and `X-Frame-Options`. `/` must still show `camera=(self)`.
2. Run `hardening_check.py`'s browser checks against the preview URL (export works; framing blocked).
3. For the Motion origin, re-run `motion_table.py` and `cmp_table.py`: the header differences must be limited to the three
   export paths.
