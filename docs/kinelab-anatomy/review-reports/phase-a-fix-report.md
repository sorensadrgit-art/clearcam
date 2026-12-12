# Phase A — qualified-provider retirement follow-up

**I1–I3 fixed and verified.** Local commit `f04ccbfc3431177400daedc93cc8dca4c1634ae0` on `feat/kinelab-provider-retirement-fix` in `C:/Users/soren/Projects/clearcam-anatomy-foundation/anatomy-provider-retirement-fix`. Direct parent: the requested clean `5fef11e2a744d8a19a80096d06b95eca97999798`. Frozen `b98733877113b80a981c957a10fb36f995132010` is unchanged and remains an ancestor. The follow-up touches exactly the six paths below; post-commit status is clean. No qualification, enablement, or deployment; T36 remains HOLD.

## Review disposition

Read the three Important findings at `phase-a-independent-review.md:8–14` and the original T07–T09, T11–T12 and T16 acceptance at `pasted_content_2026-12-06_16-57-14-411_ad0e92.txt:160–183,193–208,233–240`.

| Finding | Change and evidence |
|---|---|
| I1 — replacement before physical source cleanup | Every Vision pin returns a bytes result and a separate drain. The drain waits for the read/digest to settle and then any cancel started by the acquired reader or by rejecting a response, including a response arriving after abort. The owner vetoes readiness and aborts siblings immediately, but does not free its busy slot until all drains settle. The stream reader still unlocks without waiting for source cleanup; the scene transport still does not wait on source cancellation. Fixtures hold an acquired reader's cancel across Stop, and hold two independent cancels from an overlong or HTTP 206 body and a late sibling. Settling those in opposite orders, including rejecting the first cancel, cannot start replacement pin reads early. Strict unhandled-rejection runs passed. |
| I2 — invalid direct binding assimilated before ownership | Each owner claims its established release/disposer on the original binding before shape rejection, with the same retirement path for late handoff. Only same-realm native Promise completions are awaited; the helper uses descriptors and the native Promise brand check, not the returned object's public `then`. A direct binding with a throwing getter (even with a counterfeit `constructor: Promise`) or an inherited callable `then` is rejected without touching it or using the substitute. Original cleanup runs exactly once with its receiver. Existing late native-Promise Vision and Three lease fixtures passed. A provider that never hands off a lease remains responsible for its own resources. |
| I3 — Three decode lost the receiver | The decoder runs synchronously at the loader boundary with the exact acquired binding as `this`. The result is returned raw to the unchanged loader; raw decoder thenable and native decoder-Promise guard tests still pass. A `WeakMap` fixture verifies both decoded packs and the once-only disposer use the same binding. |

T07/T08: readiness, Stop, late attachment and scheduler borrowing remain separate from physical cleanup. T09/T11: exact verification, loader ownership, prompt scene withdrawal and renderer fallback tests remain green. T12/T16: the existing observation/face/hand/association tests ran without changing tracker defaults or claims. The browser checks were the existing routed lifecycle fixtures (in-process module fulfillment, generated frames, no physical permission); launch tests used loopback only. No SDK/GLB downloads, optical camera, licensed assets, private data, dependency install, external network calls/writes, app wiring, production or Study edits, or other worktree changes. No subagents were used. An offline Windows tool-discovery tip was staged for skill approval (`b4bf1ed4`), not applied.

## RED → GREEN

All commands below ran from the worktree above. Output excerpts are verbatim runner lines; stack traces and repetitive passing rows are omitted.

Before any source change, only the two fixture files were modified. This command returned **exit 1**, with each new fixture failing for its intended assertion:

```bash
git diff --name-only && git diff --check && node --unhandled-rejections=strict --test --test-reporter=spec --test-name-pattern='direct (runtime|Three) lease|source cancel still owns|Vision drains the|stateful decoder and' apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs
```

```text
apps/kinelab-motion/tests/anatomy-development-sdk-scene.test.mjs
apps/kinelab-motion/tests/anatomy-development-sdk-vision.test.mjs
✖ a direct Three lease with throwing accessor then is disposed without assimilation (21.076ms)
✖ a direct Three lease with inherited callable then is disposed without assimilation (1.9078ms)
✖ a stateful decoder and its disposer receive the same original Three lease (1.1383ms)
✖ a direct runtime lease with throwing accessor then is released without assimilation (19.0564ms)
✖ a direct runtime lease with inherited callable then is released without assimilation (1.6617ms)
✖ Stop unlocks the Vision reader promptly but the source cancel still owns the lane (1.8464ms)
✖ Vision drains the oversize chunk body and a late sibling body before replacement (1.1887ms)
✖ Vision drains the HTTP 206 body and a late sibling body before replacement (0.7954ms)
ℹ tests 8
ℹ suites 0
ℹ pass 0
ℹ fail 8
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 92.3548
```

Exact RED assertions/actuals:

- I1: `AssertionError [ERR_ASSERTION]: unlock must not free the Vision slot` and two instances of `AssertionError [ERR_ASSERTION]: the remaining source cancel holds the lane`. Each actual request list was `['/assets/anatomy/vision/face.task', '/assets/anatomy/vision/hand.task', '/assets/anatomy/vision/face.task', '/assets/anatomy/vision/hand.task', '/assets/anatomy/vision/vision.mjs', '/assets/anatomy/vision/vision_wasm_internal.js', '/assets/anatomy/vision/vision_wasm_internal.wasm']` instead of just the two initial model reads.
- I2 Three actuals: `{ accepted: false, probes: 1, released: [], decodes: 0, contexts: 0 }` and `{ accepted: true, probes: 1, released: [], decodes: 2, contexts: 1 }`; expected `{ accepted: false, probes: 0, released: [ true ], decodes: 0, contexts: 0 }` in both.
- I2 Vision actuals: `{ ready: false, probes: 1, releases: [], tasks: 0 }` and `{ ready: true, probes: 1, releases: [], tasks: 2 }`; expected `{ ready: false, probes: 0, releases: [ 1 ], tasks: 0 }` in both.
- I3: `AssertionError [ERR_ASSERTION]: the stateful decoder can build a scene` with `actual: null` and `expected: true`.

After I1 alone, checked the three new drains plus existing prompt scene withdrawal/reader unlock and late sibling behavior (**6 passed, exit 0**):

```bash
node --unhandled-rejections=strict --test --test-reporter=spec --test-name-pattern='source cancel still owns|Vision drains the|remaining optional read|withdrawal cancels and unlocks|withdrawal during fetch' apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs
```

```text
ℹ tests 6
ℹ pass 6
ℹ fail 0
ℹ duration_ms 84.5418
```

After I2, checked malformed leases and existing late native-Promise paths (**8 passed, exit 0**):

```bash
node --unhandled-rejections=strict --test --test-reporter=spec --test-name-pattern='direct (runtime|Three) lease|invalid runtime bindings|reviewed revision|withdrawing while the Three binding|stuck provider and its late lease' apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs
```

```text
ℹ tests 8
ℹ pass 8
ℹ fail 0
ℹ duration_ms 80.3456
```

After I3, reran the complete RED selector (**exit 0**):

```bash
node --unhandled-rejections=strict --test --test-reporter=spec --test-name-pattern='direct (runtime|Three) lease|source cancel still owns|Vision drains the|stateful decoder and' apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs
```

```text
✔ a direct Three lease with throwing accessor then is disposed without assimilation (21.1171ms)
✔ a direct Three lease with inherited callable then is disposed without assimilation (0.9301ms)
✔ a stateful decoder and its disposer receive the same original Three lease (2.359ms)
✔ a direct runtime lease with throwing accessor then is released without assimilation (21.2345ms)
✔ a direct runtime lease with inherited callable then is released without assimilation (1.3913ms)
✔ Stop unlocks the Vision reader promptly but the source cancel still owns the lane (2.1694ms)
✔ Vision drains the oversize chunk body and a late sibling body before replacement (1.1846ms)
✔ Vision drains the HTTP 206 body and a late sibling body before replacement (0.6192ms)
ℹ tests 8
ℹ suites 0
ℹ pass 8
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 89.7959
```

## Motion and development verification

**Full Motion on Node v24.23.0 (exit 0):**

```bash
node --unhandled-rejections=strict --test --test-reporter=spec 'apps/kinelab-motion/tests/*.test.mjs'
```

```text
ℹ tests 863
ℹ suites 0
ℹ pass 863
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1449.276
```

**Full Motion on Node v26.12.1 (exit 0):**

```bash
"C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe" --version && "C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe" --unhandled-rejections=strict --test --test-reporter=spec 'apps/kinelab-motion/tests/*.test.mjs'
```

```text
v26.12.1
ℹ tests 863
ℹ suites 0
ℹ pass 863
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1809.4155
```

**Development Node subset (exit 0):**

```bash
node --unhandled-rejections=strict --test --test-reporter=spec 'apps/kinelab-motion/tests/anatomy-development-*.test.mjs'
```

```text
ℹ tests 156
ℹ suites 0
ℹ pass 156
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 330.0303
```

**Development serve (exit 0):**

```bash
python3 -I -B apps/kinelab-motion/tests/test_anatomy_development_serve.py
```

```text
....
----------------------------------------------------------------------
Ran 4 tests in 0.314s

OK
```

**Development lifecycle in Chrome and Edge (each exit 0):** PATH Python did not expose Playwright; Hermes' existing managed Python environment exposed Playwright 1.64.0. Reused it through command-scoped `PYTHONPATH`; no installs or global changes.

```bash
PYTHONPATH='C:/Users/soren/AppData/Local/hermes/installs/6f623c1c0ce6b8d1/environments/f5841893680e4901a298e5f21e65b0f8/venv/Lib/site-packages' TEMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' TMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' KINELAB_FIXTURE_APP_DIR=apps/kinelab-motion KINELAB_FIXTURE_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe' KINELAB_FIXTURE_VIEWPORT=1440 python3 -B apps/kinelab-motion/tests/test_anatomy_development_lifecycle_browser.py
PYTHONPATH='C:/Users/soren/AppData/Local/hermes/installs/6f623c1c0ce6b8d1/environments/f5841893680e4901a298e5f21e65b0f8/venv/Lib/site-packages' TEMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' TMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' KINELAB_FIXTURE_APP_DIR=apps/kinelab-motion KINELAB_FIXTURE_CHROME='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' KINELAB_FIXTURE_VIEWPORT=390 python3 -B apps/kinelab-motion/tests/test_anatomy_development_lifecycle_browser.py
```

```text
Chromium 158.0.8127.108; 1440px
----------------------------------------------------------------------
Ran 10 tests in 14.647s

OK
```

```text
Chromium 158.0.4370.61; 390px
----------------------------------------------------------------------
Ran 10 tests in 14.644s

OK
```

## Scope and commit evidence

`node --check` on each of the six paths and both `git diff --check` / `git diff --cached --check` succeeded with no diagnostics. The exact stage/commit verification commands were:

```bash
test "$(git rev-parse HEAD)" = 5fef11e2a744d8a19a80096d06b95eca97999798 && test "$(git branch --show-current)" = feat/kinelab-provider-retirement-fix && git diff --cached --quiet && git add -- apps/kinelab-motion/src/anatomy/{qualified-resources,qualified-binding,optional-vision-owner,qualified-live-scene}.mjs apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs && git diff --cached --check && git diff --cached --name-status && git diff --quiet && git status --porcelain=v1
test "$(git rev-parse HEAD)" = 5fef11e2a744d8a19a80096d06b95eca97999798 && test "$(git branch --show-current)" = feat/kinelab-provider-retirement-fix && git -c user.name='Hermes Agent' -c user.email='hermes-agent@users.noreply.github.com' commit -m 'fix(kinelab): close qualified provider retirement gaps' && git show -s --format='%H%n%P%n%an <%ae>%n%cn <%ce>%n%s' HEAD && git diff-tree --no-commit-id --name-status -r HEAD && git rev-parse b987338 && git merge-base --is-ancestor b987338 HEAD && git diff HEAD^ HEAD --check && git status --porcelain=v1
```

Commit/readback output (**exit 0**, no porcelain status lines after the frozen hash):

```text
[feat/kinelab-provider-retirement-fix f04ccbf] fix(kinelab): close qualified provider retirement gaps
 6 files changed, 222 insertions(+), 22 deletions(-)
 create mode 100644 apps/kinelab-motion/src/anatomy/qualified-binding.mjs
f04ccbfc3431177400daedc93cc8dca4c1634ae0
5fef11e2a744d8a19a80096d06b95eca97999798
Hermes Agent <hermes-agent@users.noreply.github.com>
Hermes Agent <hermes-agent@users.noreply.github.com>
fix(kinelab): close qualified provider retirement gaps
M	apps/kinelab-motion/src/anatomy/optional-vision-owner.mjs
A	apps/kinelab-motion/src/anatomy/qualified-binding.mjs
M	apps/kinelab-motion/src/anatomy/qualified-live-scene.mjs
M	apps/kinelab-motion/src/anatomy/qualified-resources.mjs
M	apps/kinelab-motion/tests/anatomy-development-sdk-scene.test.mjs
M	apps/kinelab-motion/tests/anatomy-development-sdk-vision.test.mjs
b98733877113b80a981c957a10fb36f995132010
```
