# ClearCam / KineLab Motion — release gates

The ordered gates that must each be satisfied before any controlled beta or deploy. A gate is satisfied only with
named evidence. A merged review document, a passing unit suite or a successful deployment response is **not**
acceptance of a gate.

## Gate order

| # | Gate | Satisfied by | State |
| --- | --- | --- | --- |
| G0 | Source recoverable from GitHub | Every intended release file present in a GitHub commit and branch | **Partial** — the anatomy preview source was unrecoverable and has now been recovered on `recovery/kinelab-anatomy-cloud-preview-provenance` (PR #59); the unpublished local work in `anatomy-finalization` (40 paths) is still not on GitHub |
| G1 | Local unpublished changes reconciled | Every local commit and untracked path either pushed or explicitly written off | **Met** — all 40 unpublished paths in `anatomy-finalization` are byte-identical to blobs already published in reachable history (`050ca9c`, `48088a0`, `dfc5eaf`); nothing unique to the machine |
| G2 | Branch divergence resolved for release scope | The chosen baseline identified, with the integration candidate cut from it | **Open** — `feat/kinelab-anatomy-development` is 216 ahead / 3 behind main; `feat/kinelab-t26-schematic-shape` is 101 ahead / 3 behind; no integration candidate has been cut |
| G3 | Required CI checks pass on the exact release candidate | Automated checks on the release SHA | **Open — no CI exists.** The repository defines zero GitHub Actions workflows. Verification today is manual `node --test` on Node 24.23.0 and 26.12.1 |
| G4 | Mandatory engineering review findings resolved | Independent review verdicts recorded per finding | **Open** — 26 tasks are `IN_PROGRESS`; T30 and T19 carry outstanding review findings |
| G5 | Skeleton and muscle visualization pass deployed browser tests | Runtime evidence from a real browser against the deployed preview | **Partial** — the deployed preview loads with zero console errors and the Anatomy surface mounts (4 canvases, controls present); physical GPU, real assets and camera qualification are unqualified |
| G6 | Camera, tracking, recording and replay workflows pass | Motion suite plus browser/runtime evidence | **Open** — Motion suite green (1343/1343), but live camera, live replay, device qualification and formal record/seek/export qualification remain gated |
| G7 | Cloudflare builds reproducible from recorded GitHub commits | A rebuild from a named commit that byte-matches a recorded deployment | **Partial** — the live anatomy deployment is now reproducible and byte-verified; the motion preview has no deployment |
| G8 | Preview URLs and deployment IDs documented | Deployment ledger with URL, ID, source SHA, digest, approval state, rollback reference | **Partial** — URL, source SHA, patch and per-file digests recorded; **deployment ID uncaptured** (no API token) |
| G9 | Rollback verified and available | A rehearsal against staging with measured recovery, named operator and abort criteria | **Open** — no rollback drill has been performed for any ClearCam deployment |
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
