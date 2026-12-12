# Phase A round 2 — native default-species provider acquisition

**Local follow-up:** `db91c415a8db6f919019dadc5b47b11e3d7b6640` on `feat/kinelab-provider-retirement-fix` in `C:/Users/soren/Projects/clearcam-anatomy-foundation/anatomy-provider-retirement-fix`. Direct parent `f04ccbfc3431177400daedc93cc8dca4c1634ae0`; tree `9347636e0f8f554e94d7a863e4a73f265eb76bdf`; round-2 `git diff -U10 HEAD^ HEAD` SHA-256 `f62d6c61b8b7176bcc5c2d23db50a955b19cba37b1d4efae0c60f4d72f975f71`. Worktree clean. The round-1 diff still hashes to `1d55b59d0dbf57ccb6fb812087cbcf6a789b8b4709145ed34bb404888ce2cf19`, and the frozen five-set object `b98733877113b80a981c957a10fb36f995132010` still resolves and is an ancestor.

Read `phase-a-rereview.md:13–19` (file SHA-256 `a197602f5d24b41d9cccc60d88dafdb0f97d3c891cc5830c07ccea3166a4214f`) and the parent `phase-a-round2-intake.json`. Only `PHASE-A-R1-NATIVE-DEFAULT-SPECIES` was addressed. The binding helper now permits an own **data** `constructor: undefined` on a result with the local `Promise.prototype`, then still calls the captured intrinsic for the actual Promise brand check. The undefined constructor selects the intrinsic's default species without looking up a custom species. The ordinary constructor path is unchanged. Raw results are never awaited or resolved as promises; plain counterfeits with the same prototype and descriptor still fail the intrinsic brand check and remain available for the owner's original once-only cleanup.

Exactly three paths changed:

- `apps/kinelab-motion/src/anatomy/qualified-binding.mjs`
- `apps/kinelab-motion/tests/anatomy-development-sdk-scene.test.mjs`
- `apps/kinelab-motion/tests/anatomy-development-sdk-vision.test.mjs`

Both owners now have tests for a live fulfilled lease, a late fulfilled lease after prompt withdrawal, and rejection after the public withdrawal has already settled. The rejection fixtures do not attach a handler themselves. They use strict unhandled mode to fail if the owner missed the rejection. Two raw counterfeits additionally prove zero `then` reads and exactly one cleanup with the original receiver. All eight round-1 regressions still pass, including physical pin-source cancellation, original disposer identity and stateful decoder receiver; the unchanged loader's raw decoder-result tests pass in the full suite.

## RED before the helper change

All commands were run from the worktree above. In these excerpts assertion messages and summaries are verbatim; repeated traces and unrelated passing lines are omitted.

```bash
git diff --name-only && git diff --check && node --version && node --unhandled-rejections=strict --test --test-reporter=spec --test-name-pattern='native (Vision|Three) Promise with undefined constructor|counterfeit default-species accessor' apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs
NODE26='C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe'; "$NODE26" --version && "$NODE26" --unhandled-rejections=strict --test --test-reporter=spec --test-name-pattern='native (Vision|Three) Promise with undefined constructor|counterfeit default-species accessor' apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs
```

The only pre-fix changed paths were the two tests. Both processes exited **1**. The two counterfeits passed as intended. Each owner failed once for non-adoption, once for a missing cleanup, and once for the unobserved rejection:

| Owner | Fixture | Exact failure |
|---|---|---|
| Three | Live fulfillment | `AssertionError [ERR_ASSERTION]: a live native fulfillment must be adopted`; `false !== true` |
| Three | Fulfillment after withdrawal | `AssertionError [ERR_ASSERTION]: the original fulfilled lease must dispose once`; actual `[]`, expected `[ true ]` |
| Three | Rejection after withdrawal | `Error: delayed Three provider rejection` |
| Vision | Live fulfillment | `AssertionError [ERR_ASSERTION]: a live native fulfillment must be adopted`; `false !== true` |
| Vision | Fulfillment after withdrawal | `AssertionError [ERR_ASSERTION]: the original fulfilled lease must release once`; actual `[]`, expected `[ 1 ]` |
| Vision | Rejection after withdrawal | `Error: delayed Vision provider rejection` |

```text
v24.23.0
ℹ tests 8
ℹ suites 0
ℹ pass 2
ℹ fail 6
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 91.8599
```

```text
v26.12.1
ℹ tests 8
ℹ suites 0
ℹ pass 2
ℹ fail 6
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 104.3658
```

## GREEN after the helper change

The broader selector runs the same eight cases plus the original eight. Both commands exited **0**:

```bash
node --version && node --unhandled-rejections=strict --test --test-reporter=spec --test-name-pattern='native (Vision|Three) Promise with undefined constructor|direct (runtime|Three) lease|source cancel still owns|Vision drains the|stateful decoder and' apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs
NODE26='C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe'; "$NODE26" --version && "$NODE26" --unhandled-rejections=strict --test --test-reporter=spec --test-name-pattern='native (Vision|Three) Promise with undefined constructor|direct (runtime|Three) lease|source cancel still owns|Vision drains the|stateful decoder and' apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs
```

```text
v24.23.0
ℹ tests 16
ℹ suites 0
ℹ pass 16
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 96.7612
```

```text
v26.12.1
ℹ tests 16
ℹ suites 0
ℹ pass 16
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 99.2835
```

In-memory helper guard probe, exit **0** on both runtimes; it does not modify builtins:

```bash
for engine in node 'C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe'; do "$engine" --version && "$engine" --unhandled-rejections=strict --input-type=module -e '
import assert from "node:assert/strict";
import { bindingCompletion } from "./apps/kinelab-motion/src/anatomy/qualified-binding.mjs";
let thenReads = 0, constructorReads = 0, speciesReads = 0, taken;
const native = Object.defineProperties(Promise.resolve("fixture lease"), {
  constructor: { value: undefined },
  then: { get() { thenReads++; throw new Error("public then was read"); } },
});
const observed = bindingCompletion(native, value => { taken = value; });
assert.notEqual(observed, null);
await observed;
assert.equal(taken, "fixture lease");
const accessor = Object.defineProperty(Promise.resolve(), "constructor", { get() { constructorReads++; throw new Error("constructor getter was read"); } });
const custom = Object.defineProperty(Promise.resolve(), "constructor", {
  value: { get [Symbol.species]() { speciesReads++; throw new Error("custom species getter was read"); } },
});
const never = () => assert.fail("unsupported provider return adopted");
assert.equal(bindingCompletion(accessor, never), null);
assert.equal(bindingCompletion(custom, never), null);
assert.deepEqual([thenReads, constructorReads, speciesReads], [0, 0, 0]);
console.log(JSON.stringify({ taken, thenReads, constructorReads, speciesReads }));
' || exit; done
```

```text
v24.23.0
{"taken":"fixture lease","thenReads":0,"constructorReads":0,"speciesReads":0}
v26.12.1
{"taken":"fixture lease","thenReads":0,"constructorReads":0,"speciesReads":0}
```

## Full verification

Full Motion, both strict commands exited **0**:

```bash
node --version && node --unhandled-rejections=strict --test --test-reporter=spec 'apps/kinelab-motion/tests/*.test.mjs'
"C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe" --version && "C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe" --unhandled-rejections=strict --test --test-reporter=spec 'apps/kinelab-motion/tests/*.test.mjs'
```

```text
v24.23.0
ℹ tests 871
ℹ suites 0
ℹ pass 871
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2113.7104
v26.12.1
ℹ tests 871
ℹ suites 0
ℹ pass 871
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1422.9878
```

Stock benchmark JSON on both runtimes, matched the expected byte count and frozen hash from `docs/kinelab-anatomy/DEVELOPMENT-VERIFICATION-REPORT.md`; exit **0**:

```bash
set -o pipefail; for engine in node 'C:/Users/soren/AppData/Local/hermes/tools/node-26.12.1-win32-x64/node.exe'; do "$engine" --version && "$engine" --unhandled-rejections=strict apps/kinelab-motion/bench/accuracy-bench.mjs --json | python3 -I -B -c 'from hashlib import sha256; import sys; data=sys.stdin.buffer.read(); digest=sha256(data).hexdigest(); print(f"{len(data)} bytes  sha256 {digest}"); assert len(data)==9165 and digest=="145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e", "stock output mismatch"' || exit; done
```

```text
v24.23.0
9165 bytes  sha256 145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e
v26.12.1
9165 bytes  sha256 145cb60460c6539c8f4e499f0e8f609eb92e1132acbd8f0335eef31b3c47286e
```

Existing isolated browser lifecycle fixtures; both commands exited **0**. Reused installed Playwright 1.64.0, installed Chromium executables, in-process route fulfillment, and generated canvas frames. No camera permission, asset/SDK downloads or external requests:

```bash
PYTHONPATH='C:/Users/soren/AppData/Local/hermes/installs/6f623c1c0ce6b8d1/environments/f5841893680e4901a298e5f21e65b0f8/venv/Lib/site-packages' TEMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' TMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' KINELAB_FIXTURE_APP_DIR=apps/kinelab-motion KINELAB_FIXTURE_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe' KINELAB_FIXTURE_VIEWPORT=1440 python3 -B apps/kinelab-motion/tests/test_anatomy_development_lifecycle_browser.py
PYTHONPATH='C:/Users/soren/AppData/Local/hermes/installs/6f623c1c0ce6b8d1/environments/f5841893680e4901a298e5f21e65b0f8/venv/Lib/site-packages' TEMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' TMP='C:/Users/soren/AppData/Local/hermes/cache/scratch' KINELAB_FIXTURE_APP_DIR=apps/kinelab-motion KINELAB_FIXTURE_CHROME='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' KINELAB_FIXTURE_VIEWPORT=390 python3 -B apps/kinelab-motion/tests/test_anatomy_development_lifecycle_browser.py
```

```text
Chromium 158.0.8127.108; 1440px
----------------------------------------------------------------------
Ran 10 tests in 15.967s

OK
```

```text
Chromium 158.0.4370.61; 390px
----------------------------------------------------------------------
Ran 10 tests in 14.620s

OK
```

## Scope and commit readback

`node --check` on the three scoped files, `git diff --check`, `git diff --cached --check`, and `git diff HEAD^ HEAD --check` produced no diagnostics. Stage, commit, and readback commands (all exit **0**):

```bash
test "$(git rev-parse HEAD)" = f04ccbfc3431177400daedc93cc8dca4c1634ae0 && test "$(git branch --show-current)" = feat/kinelab-provider-retirement-fix && git diff --cached --quiet && git add -- apps/kinelab-motion/src/anatomy/qualified-binding.mjs apps/kinelab-motion/tests/anatomy-development-sdk-{vision,scene}.test.mjs && git diff --cached --check && git diff --cached --name-status && git diff --quiet && git status --porcelain=v1
set -o pipefail; test "$(git rev-parse HEAD)" = f04ccbfc3431177400daedc93cc8dca4c1634ae0 && test "$(git branch --show-current)" = feat/kinelab-provider-retirement-fix && git -c user.name='Hermes Agent' -c user.email='hermes-agent@users.noreply.github.com' commit -m 'fix(kinelab): observe native default-species provider promises' && git show -s --format='%H%n%P%n%T%n%an <%ae>%n%cn <%ce>%n%s' HEAD && git diff-tree --no-commit-id --name-status -r HEAD && git diff HEAD^ HEAD --check && git rev-parse b987338 && git merge-base --is-ancestor b98733877113b80a981c957a10fb36f995132010 HEAD && git diff -U10 5fef11e2a744d8a19a80096d06b95eca97999798 f04ccbfc3431177400daedc93cc8dca4c1634ae0 | sha256sum
set -o pipefail; test "$(git rev-parse HEAD)" = db91c415a8db6f919019dadc5b47b11e3d7b6640 && test "$(git rev-parse HEAD^)" = f04ccbfc3431177400daedc93cc8dca4c1634ae0 && test -z "$(git status --porcelain=v1)" && git status --short --branch && git diff -U10 HEAD^ HEAD | sha256sum
```

```text
[feat/kinelab-provider-retirement-fix db91c41] fix(kinelab): observe native default-species provider promises
 3 files changed, 80 insertions(+), 13 deletions(-)
db91c415a8db6f919019dadc5b47b11e3d7b6640
f04ccbfc3431177400daedc93cc8dca4c1634ae0
9347636e0f8f554e94d7a863e4a73f265eb76bdf
Hermes Agent <hermes-agent@users.noreply.github.com>
Hermes Agent <hermes-agent@users.noreply.github.com>
fix(kinelab): observe native default-species provider promises
M	apps/kinelab-motion/src/anatomy/qualified-binding.mjs
M	apps/kinelab-motion/tests/anatomy-development-sdk-scene.test.mjs
M	apps/kinelab-motion/tests/anatomy-development-sdk-vision.test.mjs
b98733877113b80a981c957a10fb36f995132010
1d55b59d0dbf57ccb6fb812087cbcf6a789b8b4709145ed34bb404888ce2cf19 *-
## feat/kinelab-provider-retirement-fix
f62d6c61b8b7176bcc5c2d23db50a955b19cba37b1d4efae0c60f4d72f975f71 *-
```

**Limits:** Browser runs are synthetic stock compatibility checks, not enabled-provider tests; the Vision/Three binding proof comes from the injected Node fixtures. No new support is claimed for custom species, thenables, foreign-realm/subclass providers, or the separate pack decoder Promise boundary. No stock/Study/core/provider wiring, other worktree edits, SDK/assets, dependency installs, real camera/data, publishing, or subagents. Independent round-2 review is a separate parent step. T36 remains HOLD.
