# ClearCam / KineLab Motion — release gates

The ordered gates that must each be satisfied before any controlled beta or deploy. A gate is satisfied only with
named evidence. A merged review document, a passing unit suite or a successful deployment response is **not**
acceptance of a gate.

### Unified qualification checkpoint (2026-12-12)

The historical gate results below do not transfer to a newer artifact. `integration/kinelab-unified-qualification` joins the fetched development and review heads without reapplying continuity or importing the legacy Pages config. The local candidate restores boot, carries the B1 discovery deadline, skips over-capacity continuity imports without evicting local data, and keeps the standalone exporter in the build. See [project status](PROJECT_STATUS.md#current-integration-checkpoint) and [deployment checkpoint](DEPLOYMENT_LEDGER.md#current-continuity-deployment-checkpoint-2026-12-12-read-only).

- G0–G3: source and branch provenance recorded; candidate publication, fresh hosted exact-head CI and exact-release approval remain open.
- G4–G6: independent integrated review, export/media ownership, end-to-end qualification with physical participants/devices and assistive technology remain open. Local synthetic evidence is not a clinical, privacy or release sign-off.
- G7–G9: repeatable local builds and historical byte/rollback evidence are available. No new candidate has been deployed; candidate-specific rollback operator, target and rehearsal must still be confirmed.
- G10–G12: no new formal acceptances, T36 HOLD, and no dated owner go decision. Do not ask for release sign-off against a moving or incompletely qualified artifact.

## Historical gate order and evidence

| # | Gate | Satisfied by | State |
| --- | --- | --- | --- |
| G0 | Source recoverable from GitHub | Every intended release file present in a GitHub commit and branch | **Partial** — the anatomy preview source was unrecoverable and has now been recovered on `recovery/kinelab-anatomy-cloud-preview-provenance` (PR #59). The 40 uncommitted paths in `anatomy-finalization` are recorded under G1 as byte-identical to already-published blobs (re-verification on 2026-12-12 is backlog item L-2); the remaining G0 gap is the absence of a single release commit that has been independently confirmed to contain every intended release file |
| G1 | Local unpublished changes reconciled | Every local commit and untracked path either pushed or explicitly written off | **Met** — all 40 unpublished paths in `anatomy-finalization` are byte-identical to blobs already published in reachable history (`050ca9c`, `48088a0`, `dfc5eaf`); nothing unique to the machine |
| G2 | Branch divergence resolved for release scope | The chosen baseline identified, with the integration candidate cut from it | **Met** — the integration candidate `integration/kinelab-release-candidate` is cut at `51f2078a368987a1bbda586f244736167805f258`. Its tree `95f7128a12d56abb348a7ce3632af95544013cc6` is **byte-identical** to `feat/kinelab-anatomy-development` at `ea1e981`, so no duplicate implementation or divergent feature copy exists between them. PR #59 (provenance recovery), PR #60 (integration candidate) and PR #61 (unified preview contract) are merged. |
| G3 | Required CI checks pass on the exact release candidate | Automated checks on the release SHA | **Met** — `.github/workflows/ci.yml` runs the Motion suite on Node 24 and Node 26, the offline + PR0 suites, the frozen stock-benchmark digest check, the preview-build check, the Python suites, and the Chromium browser suites. On the release SHA all jobs pass: runs `48838154309` and `48838143929`, every job `success`. |
| G4 | Mandatory engineering review findings resolved | Independent review verdicts recorded per finding | **Open** — 26 tasks are `IN_PROGRESS`; T30 carries the outstanding enumeration-availability finding (candidate fix on `feat/kinelab-mission-20261212`, unreviewed). *Reconciled 2026-12-12:* T19 has **no** outstanding finding — Round 3 `37781ba` passed independent re-review (spec PASS / quality APPROVE, `deleg_1eb91975`) and its blobs are on development at `b722ebd`; at `5498b19` `dev-qualified-reveal.mjs` and its test are byte-identical to `37781ba`, and `qualified-live-scene.mjs` differs only by the additive T20 lens apply `3019e77`. T19 is independently reviewed and dormant, **not** integrated or formally accepted. |
| G5 | Skeleton and muscle visualization pass deployed browser tests | Runtime evidence from a real browser against the deployed preview | **Partial** — verified against candidate deployment `c735aa63`: the Anatomy surface mounts with 4 canvases, the body-reference / muscle-group / joint-label controls toggle, the 3D/2D/AUTO angle-source control cycles, and the reference panel correctly states the illustrative-only provenance. MediaPipe WASM loads and a real 1280x720 webcam stream opens, but the test scene contains no body, so `NO POSE` is the correct result. **Physical-device qualification and real admitted assets remain unqualified.** |
| G6 | Camera, tracking, recording and replay workflows pass | Motion suite plus browser/runtime evidence | **Partial** — Motion suite 1343/1343 and the browser suites 13/13 + 13/13 + 40/40 + 4/4 all pass. Against the deployed candidate a real webcam opens and streams (1280x720, advancing frames) with the MediaPipe pipeline live. **Still gated:** live replay, physical-device qualification and formal record/seek/export qualification. |
| G7 | Cloudflare builds reproducible from recorded GitHub commits | A rebuild from a named commit that byte-matches a recorded deployment | **Partial — gate re-review pending** — PR #62 corrected the missing descriptor output. At `d22b424ff68cb5b097bbc618e8f776f472bed8ed`, `bash tools/kinelab-cloud-preview/build.sh` includes both `/assets/anatomy/manifest.json` and `/assets/anatomy/CREDITS.md`; the [deployment ledger](DEPLOYMENT_LEDGER.md#release-promotion-2026-12-11-deployment-112f6cc7) records 140 output files (139 served plus `_headers`), and **139/139 served paths byte-identical** to deployment `112f6cc7` and the canonical apex, with 0 differing and 0 errors. The previous build-output gap is closed in the recorded evidence; this documentation reconciliation does not independently rerun the deployment comparison or grant gate acceptance. |
| G8 | Preview URLs and deployment IDs documented | Deployment ledger with URL, ID, source SHA, digest, approval state, rollback reference | **Met** — the [deployment ledger](DEPLOYMENT_LEDGER.md) records canonical `kinelab-anatomy-preview` deployment `112f6cc7-3c32-4ec2-aea5-12b296d680a6` from `d22b424ff68cb5b097bbc618e8f776f472bed8ed`, previous production rollback target `97bab679-95aa-4505-817c-69bce1f9ffbf`, verified candidate `c735aa63-a5b6-4c28-bee6-3ec5b67dc99b`, and legacy redirect `a3274ac9-515e-46d6-ba59-ce4277f3e838`, with source and deployment evidence recorded. |
| G9 | Rollback verified and available | A rehearsal against staging with measured recovery, named operator and abort criteria | **Met** — the [deployment ledger](DEPLOYMENT_LEDGER.md#rollback-drill-2026-12-11-executed-and-measured) records a rehearsal against the real production project on 2026-12-11 using the Pages rollback endpoint (`POST /pages/projects/{project}/deployments/{id}/rollback`). The measured **1,829 ms** applies to the roll-forward switch back to `112f6cc7`; the rollback duration was not separately quantified. Across both directions, **53 consecutive apex polls at 3-second intervals returned HTTP 200 (no downtime observed at that sampling resolution)**. After roll-forward, 139/139 served paths were byte-identical; operator and abort criteria are recorded. |
| G10 | No mandatory HOLD misrepresented as accepted | Ledger states match reality; HOLD items name their exact missing evidence | **Met for this snapshot** — T36 HOLD is recorded explicitly and no task is marked accepted |
| G11 | Remaining clinical or owner approvals identified | A named list of outstanding approvals | **Met for this snapshot** — see [`PROJECT_STATUS.md`](PROJECT_STATUS.md) |
| G12 | Owner go/no-go | Dated written go/no-go from the owner naming the artifact, cohort, window, rollback operator and abort criteria | **Open** |

## Gate evidence conventions

Every gate entry must name:

1. The exact artifact (commit SHA and tree).
2. The command or measurement used.
3. The raw result, not a summary of intent.
4. Who reviewed it and when.

Where a gate depends on a person rather than a tool — an asset owner, an educator, a privacy reviewer, the owner —
the dependency is recorded as a blocker with the exact evidence requested, and the engineering work that does not
depend on it continues.

## Standing constraints

- Never force-push `main`, bypass protected branch rules, or merge an unqualified candidate.
- Never weaken or disable a test to obtain a passing result. A failing test is evidence, not an obstacle.
- Never describe synthetic fixtures, browser emulation or mocked providers as physical-device or real-provider verification.
- Never expose patient recordings, credentials, API keys or sensitive data in evidence packets.
- Do not treat merged review documentation as runtime acceptance.
- Do not present estimated or schematic anatomical structures as clinically verified measurements.
